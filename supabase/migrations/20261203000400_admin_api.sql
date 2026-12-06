-- Super admin API. Every function starts with private.require_admin() and every mutation is audited.

-- ---------------------------------------------------------------- shared helpers
create or replace function private.require_reason(p_reason text) returns text
language plpgsql set search_path = '' as $$
declare v text := private.clean_text(p_reason);
begin
  if v is null or length(v) < 3 or length(v) > 300 then perform private.fail('REASON_REQUIRED'); end if;
  return v;
end $$;

create or replace function private.household_json(h public.households) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', h.id, 'auth_user_id', h.auth_user_id, 'has_app', h.auth_user_id is not null,
    'name', h.name, 'phone', h.phone, 'phase_id', h.phase_id,
    'phase_name', (select p.name from public.phases p where p.id = h.phase_id),
    'street', h.street, 'house_number', h.house_number, 'portion', h.portion,
    'status', h.status, 'source', h.source, 'admin_notes', h.admin_notes,
    'link_candidate_id', h.link_candidate_id,
    'submitted_at', h.submitted_at, 'approved_at', h.approved_at, 'rejection_reason', h.rejection_reason,
    'suspended_at', h.suspended_at, 'suspension_reason', h.suspension_reason,
    'app_account_deleted_at', h.app_account_deleted_at, 'created_at', h.created_at,
    'balance', private.balance(h.id),
    'possible_duplicates', (select count(*) from public.households o
                             where o.id <> h.id and o.address_key = h.address_key
                               and o.status in ('pending', 'approved', 'suspended'))
  )
$$;

-- ---------------------------------------------------------------- dashboard
create or replace function public.admin_dashboard() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_today date := private.pk_today();
  dp public.day_plans;
begin
  perform private.ensure_upcoming_day_plans();
  update public.admins set last_login_at = now() where user_id = v_admin
    and (last_login_at is null or last_login_at < now() - interval '10 minutes');
  select * into dp from public.day_plans where date = v_today;
  return jsonb_build_object(
    'today', v_today,
    'today_plan', jsonb_build_object(
      'capacity', dp.capacity, 'booked', dp.booked_count, 'remaining', greatest(dp.capacity - dp.booked_count, 0),
      'availability', private.day_availability(dp), 'cutoff_at', dp.cutoff_at, 'start_time', dp.start_time),
    'today_status', (select coalesce(jsonb_object_agg(s, n), '{}'::jsonb) from (
        select status::text s, count(*) n from public.bookings where date = v_today group by status) x),
    'tomorrow_booked', (select booked_count from public.day_plans where date = v_today + 1),
    'pending_households', (select count(*) from public.households where status = 'pending'),
    'pending_claims', (select count(*) from public.payment_claims where status = 'pending'),
    'pending_claims_amount', (select coalesce(sum(amount), 0) from public.payment_claims where status = 'pending'),
    'outstanding_total', (select coalesce(sum(b), 0) from (
        select sum(amount) b from public.ledger_entries where status = 'posted' group by household_id having sum(amount) > 0) x),
    'households_with_dues', (select count(*) from (
        select 1 from public.ledger_entries where status = 'posted' group by household_id having sum(amount) > 0) x),
    'active_households', (select count(*) from public.households where status = 'approved'),
    'stale_undelivered', (select count(*) from public.bookings
                           where date < v_today and status in ('booked', 'confirmed', 'dispatched')),
    'prices_missing', (select count(*) from public.phases where active and (full_price is null or half_price is null))
  );
end $$;

-- ---------------------------------------------------------------- households
create or replace function public.admin_list_households(
  p_status public.household_status default null, p_search text default null, p_limit int default 100, p_offset int default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_q text := lower(private.clean_text(p_search));
  v_digits text := regexp_replace(coalesce(p_search, ''), '[^0-9]', '', 'g');
begin
  return jsonb_build_object(
    'total', (select count(*) from public.households h
              where ((p_status is null and h.status <> 'deleted') or h.status = p_status)
                and (v_q is null
                     or lower(h.name) like '%' || v_q || '%'
                     or lower(h.street) like '%' || v_q || '%'
                     or lower(h.house_number) like '%' || v_q || '%'
                     or (length(v_digits) >= 4 and h.phone like '%' || v_digits || '%'))),
    'items', coalesce((
      select jsonb_agg(private.household_json(h) order by h.status = 'pending' desc, h.submitted_at desc)
      from (
        select h.* from public.households h
        where ((p_status is null and h.status <> 'deleted') or h.status = p_status)
          and (v_q is null
               or lower(h.name) like '%' || v_q || '%'
               or lower(h.street) like '%' || v_q || '%'
               or lower(h.house_number) like '%' || v_q || '%'
               or (length(v_digits) >= 4 and h.phone like '%' || v_digits || '%'))
        order by h.status = 'pending' desc, h.submitted_at desc
        limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)
      ) h
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.admin_get_household(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  h public.households;
begin
  select * into h from public.households where id = p_id;
  if not found then perform private.fail('NOT_FOUND'); end if;
  return jsonb_build_object(
    'household', private.household_json(h),
    'link_candidate', (select private.household_json(c) from public.households c where c.id = h.link_candidate_id),
    'duplicates', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'phone', o.phone, 'status', o.status))
                   from public.households o where o.id <> h.id and o.address_key = h.address_key
                     and o.status in ('pending', 'approved', 'suspended')), '[]'::jsonb),
    'bookings', coalesce((select jsonb_agg(private.booking_json(b.id) order by b.date desc, b.queue_number desc)
                 from (select id, date, queue_number from public.bookings where household_id = h.id
                       order by date desc, queue_number desc limit 200) b), '[]'::jsonb),
    'ledger', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc)
               from (select * from public.ledger_entries where household_id = h.id order by created_at desc limit 500) e), '[]'::jsonb),
    'claims', coalesce((select jsonb_agg(to_jsonb(pc) order by pc.submitted_at desc)
               from (select * from public.payment_claims where household_id = h.id order by submitted_at desc limit 200) pc), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'month', i.month, 'invoice_number', i.invoice_number,
                                                              'closing_balance', i.closing_balance) order by i.month desc)
                 from public.invoices i where i.household_id = h.id), '[]'::jsonb)
  );
end $$;

-- p_link_to: approve this app registration by attaching the app account to an existing offline household.
create or replace function public.admin_approve_household(p_id uuid, p_link_to uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  h public.households;
  t public.households;
  v_uid uuid;
begin
  select * into h from public.households where id = p_id for update;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if h.status <> 'pending' then perform private.fail('INVALID_STATE', h.status::text); end if;

  if p_link_to is null then
    update public.households
       set status = 'approved', approved_by = v_admin, approved_at = now(), link_candidate_id = null
     where id = h.id returning * into h;
    perform private.audit(v_admin, 'super_admin', 'household.approve', 'household', h.id::text,
                          jsonb_build_object('name', h.name, 'phone', h.phone));
    perform private.notify_household(h.id, 'household_approved', 'Account approved',
                                     'Your account is approved. You can now book tankers.');
    return private.household_json(h);
  end if;

  select * into t from public.households where id = p_link_to for update;
  if not found or t.auth_user_id is not null or t.status not in ('approved', 'suspended') or t.id = h.id then
    perform private.fail('INVALID_LINK_TARGET');
  end if;

  v_uid := h.auth_user_id;
  -- The pending registration never had bookings, claims or ledger entries (pending cannot transact).
  delete from public.households where id = h.id;
  update public.households
     set auth_user_id = v_uid, approved_by = coalesce(approved_by, v_admin), approved_at = coalesce(approved_at, now()),
         app_account_deleted_at = null
   where id = t.id returning * into t;

  perform private.audit(v_admin, 'super_admin', 'household.link_app_account', 'household', t.id::text,
                        jsonb_build_object('registration_id', h.id, 'registration_name', h.name,
                                           'registration_phone', h.phone, 'household_name', t.name));
  perform private.notify_household(t.id, 'household_approved', 'Account approved',
                                   'Your account is approved and linked to your existing record.');
  return private.household_json(t);
end $$;

create or replace function public.admin_reject_household(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_reason text := private.require_reason(p_reason);
  h public.households;
begin
  select * into h from public.households where id = p_id for update;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if h.status <> 'pending' then perform private.fail('INVALID_STATE', h.status::text); end if;
  update public.households set status = 'rejected', rejection_reason = v_reason, link_candidate_id = null
   where id = h.id returning * into h;
  perform private.audit(v_admin, 'super_admin', 'household.reject', 'household', h.id::text,
                        jsonb_build_object('reason', v_reason, 'name', h.name));
  perform private.notify_household(h.id, 'household_rejected', 'Registration not approved',
                                   'Reason: ' || v_reason || '. You can correct your details and submit again.');
  return private.household_json(h);
end $$;

create or replace function public.admin_suspend_household(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_reason text := private.require_reason(p_reason);
  h public.households;
begin
  select * into h from public.households where id = p_id for update;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if h.status <> 'approved' then perform private.fail('INVALID_STATE', h.status::text); end if;
  update public.households set status = 'suspended', suspended_at = now(), suspension_reason = v_reason
   where id = h.id returning * into h;
  perform private.audit(v_admin, 'super_admin', 'household.suspend', 'household', h.id::text,
                        jsonb_build_object('reason', v_reason));
  perform private.notify_household(h.id, 'household_suspended', 'Account suspended', 'Reason: ' || v_reason);
  return private.household_json(h);
end $$;

create or replace function public.admin_reactivate_household(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  h public.households;
begin
  select * into h from public.households where id = p_id for update;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if h.status <> 'suspended' then perform private.fail('INVALID_STATE', h.status::text); end if;
  begin
    update public.households set status = 'approved', suspended_at = null, suspension_reason = null
     where id = h.id returning * into h;
  exception when unique_violation then
    perform private.fail('PHONE_IN_USE');
  end;
  perform private.audit(v_admin, 'super_admin', 'household.reactivate', 'household', h.id::text, '{}'::jsonb);
  perform private.notify_household(h.id, 'household_reactivated', 'Account reactivated', 'You can book tankers again.');
  return private.household_json(h);
end $$;

-- Offline household (phone orders / no app). Created approved.
create or replace function public.admin_create_household(
  p_name text, p_phone text, p_phase_id uuid, p_street text, p_house_number text,
  p_portion text default null, p_admin_notes text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_phone text := private.normalize_phone(p_phone);
  h public.households;
begin
  if private.clean_text(p_name) is null or length(private.clean_text(p_name)) not between 2 and 80 then perform private.fail('INVALID_NAME'); end if;
  if v_phone is null then perform private.fail('INVALID_PHONE'); end if;
  if private.clean_text(p_street) is null or length(private.clean_text(p_street)) > 40 then perform private.fail('INVALID_STREET'); end if;
  if private.clean_text(p_house_number) is null or length(private.clean_text(p_house_number)) > 20 then perform private.fail('INVALID_HOUSE_NUMBER'); end if;
  if not exists (select 1 from public.phases where id = p_phase_id) then perform private.fail('INVALID_PHASE'); end if;
  if exists (select 1 from public.households where phone = v_phone and status in ('pending', 'approved', 'suspended')) then
    perform private.fail('PHONE_IN_USE');
  end if;
  begin
    insert into public.households (name, phone, phase_id, street, house_number, portion, status, source,
                                   admin_notes, approved_by, approved_at)
    values (private.clean_text(p_name), v_phone, p_phase_id, private.clean_text(p_street), private.clean_text(p_house_number),
            private.clean_text(p_portion), 'approved', 'admin', left(private.clean_text(p_admin_notes), 500), v_admin, now())
    returning * into h;
  exception when unique_violation then
    perform private.fail('PHONE_IN_USE');
  end;
  perform private.audit(v_admin, 'super_admin', 'household.create_offline', 'household', h.id::text,
                        jsonb_build_object('name', h.name, 'phone', h.phone));
  return private.household_json(h);
end $$;

create or replace function public.admin_update_household(
  p_id uuid, p_name text, p_phone text, p_phase_id uuid, p_street text, p_house_number text,
  p_portion text default null, p_admin_notes text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_phone text := private.normalize_phone(p_phone);
  h public.households;
  v_before jsonb;
begin
  select * into h from public.households where id = p_id for update;
  if not found or h.status = 'deleted' then perform private.fail('NOT_FOUND'); end if;
  if private.clean_text(p_name) is null or length(private.clean_text(p_name)) not between 2 and 80 then perform private.fail('INVALID_NAME'); end if;
  if v_phone is null then perform private.fail('INVALID_PHONE'); end if;
  if private.clean_text(p_street) is null or length(private.clean_text(p_street)) > 40 then perform private.fail('INVALID_STREET'); end if;
  if private.clean_text(p_house_number) is null or length(private.clean_text(p_house_number)) > 20 then perform private.fail('INVALID_HOUSE_NUMBER'); end if;
  if not exists (select 1 from public.phases where id = p_phase_id) then perform private.fail('INVALID_PHASE'); end if;
  v_before := jsonb_build_object('name', h.name, 'phone', h.phone, 'phase_id', h.phase_id, 'street', h.street,
                                 'house_number', h.house_number, 'portion', h.portion, 'admin_notes', h.admin_notes);
  begin
    update public.households
       set name = private.clean_text(p_name), phone = v_phone, phase_id = p_phase_id, street = private.clean_text(p_street),
           house_number = private.clean_text(p_house_number), portion = private.clean_text(p_portion),
           admin_notes = left(private.clean_text(p_admin_notes), 500)
     where id = h.id returning * into h;
  exception when unique_violation then
    perform private.fail('PHONE_IN_USE');
  end;
  perform private.audit(v_admin, 'super_admin', 'household.update', 'household', h.id::text,
                        jsonb_build_object('before', v_before));
  return private.household_json(h);
end $$;

-- ---------------------------------------------------------------- phases & settings
create or replace function public.admin_get_phases() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_admin uuid := private.require_admin();
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'sort_order', p.sort_order, 'active', p.active,
      'full_price', p.full_price, 'half_price', p.half_price,
      'households', (select count(*) from public.households h where h.phase_id = p.id and h.status in ('approved', 'suspended'))
    ) order by p.sort_order, p.name) from public.phases p), '[]'::jsonb);
end $$;

-- p_id null = create. Prices may be null (not set yet -> residents of that phase cannot book).
create or replace function public.admin_upsert_phase(
  p_id uuid, p_name text, p_sort_order int, p_active boolean, p_full_price int, p_half_price int
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_name text := private.clean_text(p_name);
  p public.phases;
  v_before jsonb;
begin
  if v_name is null or length(v_name) > 40 then perform private.fail('INVALID_NAME'); end if;
  if p_full_price is not null and p_full_price not between 1 and 1000000 then perform private.fail('INVALID_PRICE'); end if;
  if p_half_price is not null and p_half_price not between 1 and 1000000 then perform private.fail('INVALID_PRICE'); end if;
  begin
    if p_id is null then
      insert into public.phases (name, sort_order, active, full_price, half_price)
      values (v_name, coalesce(p_sort_order, 0), coalesce(p_active, true), p_full_price, p_half_price)
      returning * into p;
    else
      select to_jsonb(x) into v_before from public.phases x where x.id = p_id;
      if v_before is null then perform private.fail('NOT_FOUND'); end if;
      update public.phases
         set name = v_name, sort_order = coalesce(p_sort_order, sort_order), active = coalesce(p_active, active),
             full_price = p_full_price, half_price = p_half_price
       where id = p_id returning * into p;
    end if;
  exception when unique_violation then
    perform private.fail('PHASE_NAME_EXISTS');
  end;
  perform private.audit(v_admin, 'super_admin', case when p_id is null then 'phase.create' else 'phase.update' end,
                        'phase', p.id::text, jsonb_build_object('before', v_before, 'after', to_jsonb(p)));
  return to_jsonb(p);
end $$;

create or replace function public.admin_update_config(p_config jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_before public.plant_config := private.config();
  v_allowed text[] := array['plant_name', 'plant_phone', 'default_capacity', 'default_start_time',
    'default_minutes_per_delivery', 'default_vehicles', 'default_cutoff_time', 'max_bookings_per_household_per_day',
    'booking_horizon_days', 'wa_template_confirm', 'wa_template_dispatched', 'wa_template_delivered', 'invoice_prefix'];
  k text;
  c public.plant_config;
begin
  if p_config is null or jsonb_typeof(p_config) <> 'object' then perform private.fail('INVALID_INPUT'); end if;
  for k in select jsonb_object_keys(p_config) loop
    if not (k = any (v_allowed)) then perform private.fail('INVALID_INPUT', k); end if;
  end loop;
  begin
    update public.plant_config set
      plant_name = coalesce(private.clean_text(p_config ->> 'plant_name'), plant_name),
      plant_phone = case when p_config ? 'plant_phone' then private.normalize_phone(p_config ->> 'plant_phone') else plant_phone end,
      default_capacity = coalesce((p_config ->> 'default_capacity')::int, default_capacity),
      default_start_time = coalesce((p_config ->> 'default_start_time')::time, default_start_time),
      default_minutes_per_delivery = coalesce((p_config ->> 'default_minutes_per_delivery')::int, default_minutes_per_delivery),
      default_vehicles = coalesce((p_config ->> 'default_vehicles')::int, default_vehicles),
      default_cutoff_time = coalesce((p_config ->> 'default_cutoff_time')::time, default_cutoff_time),
      max_bookings_per_household_per_day = coalesce((p_config ->> 'max_bookings_per_household_per_day')::int, max_bookings_per_household_per_day),
      booking_horizon_days = coalesce((p_config ->> 'booking_horizon_days')::int, booking_horizon_days),
      wa_template_confirm = coalesce(p_config ->> 'wa_template_confirm', wa_template_confirm),
      wa_template_dispatched = coalesce(p_config ->> 'wa_template_dispatched', wa_template_dispatched),
      wa_template_delivered = coalesce(p_config ->> 'wa_template_delivered', wa_template_delivered),
      invoice_prefix = coalesce(upper(p_config ->> 'invoice_prefix'), invoice_prefix),
      updated_by = v_admin, updated_at = now()
    where id = 1 returning * into c;
  exception when check_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow
                 or numeric_value_out_of_range then
    perform private.fail('INVALID_INPUT');
  end;
  if p_config ? 'plant_phone' and private.clean_text(p_config ->> 'plant_phone') is not null and c.plant_phone is null then
    perform private.fail('INVALID_PHONE');
  end if;
  perform private.audit(v_admin, 'super_admin', 'config.update', 'plant_config', '1',
                        jsonb_build_object('changes', p_config, 'before', to_jsonb(v_before)));
  return to_jsonb(c);
end $$;

-- ---------------------------------------------------------------- day planner
create or replace function private.day_plan_admin_json(dp public.day_plans) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'date', dp.date, 'capacity', dp.capacity, 'start_time', dp.start_time,
    'minutes_per_delivery', dp.minutes_per_delivery, 'vehicles', dp.vehicles, 'cutoff_at', dp.cutoff_at,
    'status', dp.status, 'availability', private.day_availability(dp), 'note', dp.note,
    'booked_count', dp.booked_count, 'last_queue_number', dp.last_queue_number,
    'remaining', greatest(dp.capacity - dp.booked_count, 0),
    'counts', (select coalesce(jsonb_object_agg(s, n), '{}'::jsonb) from (
                 select status::text s, count(*) n from public.bookings where date = dp.date group by status) x),
    -- When the last booked slot would finish if the plan is full (to warn about running past midnight).
    'estimated_end_if_full', private.pk_ts(dp.date, dp.start_time)
        + make_interval(mins => ceil(greatest(dp.capacity, dp.booked_count)::numeric / dp.vehicles)::int * dp.minutes_per_delivery),
    'price_overrides', coalesce((select jsonb_agg(jsonb_build_object('phase_id', o.phase_id, 'full_price', o.full_price,
                                                                      'half_price', o.half_price))
                                 from public.day_phase_prices o where o.date = dp.date), '[]'::jsonb),
    'updated_at', dp.updated_at
  )
$$;

create or replace function public.admin_get_day_plans() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  c public.plant_config := private.config();
begin
  perform private.ensure_upcoming_day_plans();
  return coalesce((select jsonb_agg(private.day_plan_admin_json(dp) order by dp.date)
                   from public.day_plans dp
                   where dp.date between private.pk_today() and private.pk_today() + c.booking_horizon_days), '[]'::jsonb);
end $$;

-- Full replacement of a day's settings. Past days cannot be changed.
-- p_expected_updated_at (optional) protects against two browser tabs overwriting each other (CONFLICT).
create or replace function public.admin_update_day_plan(
  p_date date, p_capacity int, p_start_time time, p_minutes_per_delivery int, p_vehicles int,
  p_cutoff_at timestamptz, p_status public.day_status, p_note text default null,
  p_expected_updated_at timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  c public.plant_config := private.config();
  dp public.day_plans;
  v_before jsonb;
begin
  if p_date is null or p_date < private.pk_today() or p_date > private.pk_today() + c.booking_horizon_days then
    perform private.fail('DATE_OUT_OF_RANGE');
  end if;
  if p_capacity is null or p_capacity not between 0 and 1000 then perform private.fail('INVALID_CAPACITY'); end if;
  if p_minutes_per_delivery is null or p_minutes_per_delivery not between 1 and 240 then perform private.fail('INVALID_MINUTES'); end if;
  if p_vehicles is null or p_vehicles not between 1 and 50 then perform private.fail('INVALID_VEHICLES'); end if;
  if p_start_time is null or p_status is null or p_cutoff_at is null then perform private.fail('INVALID_INPUT'); end if;
  -- Cutoff must be no later than the end of that day (it may be earlier, e.g. the previous evening).
  if p_cutoff_at > private.pk_ts(p_date + 1, '00:00') then perform private.fail('INVALID_CUTOFF'); end if;

  perform private.ensure_day_plan(p_date);
  select * into dp from public.day_plans where date = p_date for update;
  if p_expected_updated_at is not null and dp.updated_at <> p_expected_updated_at then
    perform private.fail('CONFLICT');
  end if;
  v_before := to_jsonb(dp);

  update public.day_plans
     set capacity = p_capacity, start_time = p_start_time, minutes_per_delivery = p_minutes_per_delivery,
         vehicles = p_vehicles, cutoff_at = p_cutoff_at, status = p_status,
         note = left(private.clean_text(p_note), 200), updated_by = v_admin
   where date = p_date returning * into dp;

  perform private.audit(v_admin, 'super_admin', 'day_plan.update', 'day_plan', p_date::text,
                        jsonb_build_object('before', v_before, 'after', to_jsonb(dp)));
  return private.day_plan_admin_json(dp);
end $$;

-- Override a phase's prices for one day. Both prices null = remove the override.
create or replace function public.admin_set_day_phase_price(p_date date, p_phase_id uuid, p_full_price int, p_half_price int)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  c public.plant_config := private.config();
  dp public.day_plans;
begin
  if p_date is null or p_date < private.pk_today() or p_date > private.pk_today() + c.booking_horizon_days then
    perform private.fail('DATE_OUT_OF_RANGE');
  end if;
  if not exists (select 1 from public.phases where id = p_phase_id) then perform private.fail('INVALID_PHASE'); end if;
  perform private.ensure_day_plan(p_date);
  if p_full_price is null and p_half_price is null then
    delete from public.day_phase_prices where date = p_date and phase_id = p_phase_id;
  else
    if p_full_price is null or p_half_price is null or p_full_price not between 1 and 1000000
       or p_half_price not between 1 and 1000000 then
      perform private.fail('INVALID_PRICE');
    end if;
    insert into public.day_phase_prices (date, phase_id, full_price, half_price, updated_by)
    values (p_date, p_phase_id, p_full_price, p_half_price, v_admin)
    on conflict (date, phase_id) do update
      set full_price = excluded.full_price, half_price = excluded.half_price, updated_by = v_admin, updated_at = now();
  end if;
  perform private.audit(v_admin, 'super_admin', 'day_price.set', 'day_plan', p_date::text,
                        jsonb_build_object('phase_id', p_phase_id, 'full_price', p_full_price, 'half_price', p_half_price));
  select * into dp from public.day_plans where date = p_date;
  return private.day_plan_admin_json(dp);
end $$;

-- ---------------------------------------------------------------- bookings (admin)
-- Booking on behalf of a household (phone order). Takes the next queue number like everyone else.
-- p_override = true lets the admin book a paused / full / past-cutoff day (audited).
-- p_price null = the effective price for the household's phase.
create or replace function public.admin_create_booking(
  p_household_id uuid, p_date date, p_tanker_type public.tanker_type, p_price int default null,
  p_override boolean default false, p_note text default null, p_idempotency_key uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  c public.plant_config := private.config();
  h public.households;
  dp public.day_plans;
  v_price int;
  v_key uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_existing uuid;
  v_id uuid;
  v_mine int;
begin
  select * into h from public.households where id = p_household_id;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if h.status <> 'approved' then perform private.fail('HOUSEHOLD_NOT_APPROVED'); end if;
  if p_date is null or p_tanker_type is null then perform private.fail('INVALID_INPUT'); end if;
  if p_date < private.pk_today() or p_date > private.pk_today() + c.booking_horizon_days then
    perform private.fail('DATE_OUT_OF_RANGE');
  end if;
  if p_price is not null and p_price not between 0 and 1000000 then perform private.fail('INVALID_PRICE'); end if;

  select id into v_existing from public.bookings where household_id = h.id and idempotency_key = v_key;
  if found then return private.booking_json(v_existing); end if;

  perform private.ensure_day_plan(p_date);
  select * into dp from public.day_plans where date = p_date for update;

  select id into v_existing from public.bookings where household_id = h.id and idempotency_key = v_key;
  if found then return private.booking_json(v_existing); end if;

  if not coalesce(p_override, false) then
    if dp.status = 'paused' then perform private.fail('DAY_PAUSED'); end if;
    if private.now_ts() >= dp.cutoff_at then perform private.fail('CUTOFF_PASSED'); end if;
    if dp.booked_count >= dp.capacity then perform private.fail('DAY_FULL'); end if;
    if c.max_bookings_per_household_per_day > 0 then
      select count(*) into v_mine from public.bookings where household_id = h.id and date = p_date and status <> 'cancelled';
      if v_mine >= c.max_bookings_per_household_per_day then perform private.fail('DAILY_LIMIT_REACHED'); end if;
    end if;
  end if;

  v_price := coalesce(p_price, private.effective_price(p_date, h.phase_id, p_tanker_type));
  if v_price is null then perform private.fail('PRICE_NOT_SET'); end if;

  update public.day_plans set booked_count = booked_count + 1, last_queue_number = last_queue_number + 1
   where date = p_date returning * into dp;
  insert into public.bookings (household_id, date, queue_number, tanker_type, price, created_via, created_by,
                               idempotency_key, note)
  values (h.id, p_date, dp.last_queue_number, p_tanker_type, v_price, 'admin', v_admin, v_key,
          left(private.clean_text(p_note), 300))
  returning id into v_id;

  perform private.audit(v_admin, 'super_admin', 'booking.create_for_household', 'booking', v_id::text,
                        jsonb_build_object('household_id', h.id, 'date', p_date, 'queue_number', dp.last_queue_number,
                                           'tanker_type', p_tanker_type, 'price', v_price,
                                           'override', coalesce(p_override, false)));
  perform private.notify_household(h.id, 'booking_created', 'Tanker booked',
    'The plant booked a ' || p_tanker_type || ' tanker for you on ' || private.fmt_date(p_date) || ', queue #' || dp.last_queue_number || '.',
    jsonb_build_object('booking_id', v_id));
  return private.booking_json(v_id);
end $$;

-- Status changes from the dispatch queue.
-- Forward: booked -> confirmed -> dispatched -> delivered (steps may be skipped).
-- Undo:    confirmed -> booked, dispatched -> booked/confirmed, delivered -> dispatched (charge reversed).
-- p_cash_collected: when marking delivered, records cash taken at the door as a payment.
create or replace function public.admin_set_booking_status(
  p_booking_id uuid, p_status public.booking_status, p_cash_collected int default null, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_date date;
  b public.bookings;
  v_old public.booking_status;
  v_charge public.ledger_entries;
  v_rank int;
  v_old_rank int;
begin
  if p_status is null or p_status = 'cancelled' then perform private.fail('INVALID_INPUT'); end if;
  if p_cash_collected is not null and (p_cash_collected not between 1 and 10000000 or p_status <> 'delivered') then
    perform private.fail('INVALID_AMOUNT');
  end if;

  select date into v_date from public.bookings where id = p_booking_id;
  if not found then perform private.fail('NOT_FOUND'); end if;
  perform 1 from public.day_plans where date = v_date for update;
  select * into b from public.bookings where id = p_booking_id for update;
  v_old := b.status;

  if v_old = 'cancelled' then perform private.fail('BOOKING_CANCELLED'); end if;
  if v_old = p_status then return private.booking_json(b.id); end if;   -- idempotent double tap

  v_rank := array_position(array['booked', 'confirmed', 'dispatched', 'delivered']::public.booking_status[], p_status);
  v_old_rank := array_position(array['booked', 'confirmed', 'dispatched', 'delivered']::public.booking_status[], v_old);
  if v_old = 'delivered' and p_status <> 'dispatched' then
    perform private.fail('INVALID_TRANSITION', v_old::text || '->' || p_status::text);
  end if;

  update public.bookings set
    status = p_status,
    confirmed_at  = case when v_rank >= 2 then coalesce(confirmed_at, case when p_status = 'confirmed' then now() end) else null end,
    dispatched_at = case when v_rank >= 3 then coalesce(dispatched_at, case when p_status = 'dispatched' then now() end) else null end,
    delivered_at  = case when v_rank >= 4 then now() else null end
  where id = b.id returning * into b;

  if p_status = 'delivered' then
    if b.price > 0 then
      insert into public.ledger_entries (household_id, type, amount, description, booking_id, entry_date, created_by)
      values (b.household_id, 'delivery_charge', b.price,
              initcap(b.tanker_type::text) || ' tanker delivered (booking #' || b.queue_number || ', ' || private.fmt_date(b.date) || ')',
              b.id, private.pk_today(), v_admin);
    end if;
    if p_cash_collected is not null then
      insert into public.ledger_entries (household_id, type, amount, payment_method, description, booking_id, entry_date, created_by)
      values (b.household_id, 'payment', -p_cash_collected, 'cash',
              'Cash collected at delivery (booking #' || b.queue_number || ')', b.id, private.pk_today(), v_admin);
    end if;
    perform private.notify_household(b.household_id, 'booking_delivered', 'Tanker delivered',
      'Your ' || b.tanker_type || ' tanker (#' || b.queue_number || ') was delivered. Charge Rs ' || private.fmt_money(b.price) || '.',
      jsonb_build_object('booking_id', b.id));
  elsif v_old = 'delivered' then
    select * into v_charge from public.ledger_entries
     where booking_id = b.id and type = 'delivery_charge' and status = 'posted' and reversed_at is null;
    if found then
      perform private.cancel_ledger_entry(v_charge.id, 'Delivery undone by admin', v_admin);
    end if;
  elsif p_status = 'confirmed' and v_rank > v_old_rank then
    perform private.notify_household(b.household_id, 'booking_confirmed', 'Booking confirmed',
      'Your tanker booking #' || b.queue_number || ' for ' || private.fmt_date(b.date) || ' is confirmed.',
      jsonb_build_object('booking_id', b.id));
  elsif p_status = 'dispatched' and v_rank > v_old_rank then
    perform private.notify_household(b.household_id, 'booking_dispatched', 'Tanker on the way',
      'Your ' || b.tanker_type || ' tanker (#' || b.queue_number || ') is on the way.',
      jsonb_build_object('booking_id', b.id));
  end if;

  perform private.audit(v_admin, 'super_admin', 'booking.status', 'booking', b.id::text,
                        jsonb_build_object('from', v_old, 'to', p_status, 'cash_collected', p_cash_collected,
                                           'note', private.clean_text(p_note)));
  return private.booking_json(b.id);
end $$;

create or replace function public.admin_cancel_booking(p_booking_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_reason text := private.require_reason(p_reason);
  v_date date;
  b public.bookings;
begin
  select date into v_date from public.bookings where id = p_booking_id;
  if not found then perform private.fail('NOT_FOUND'); end if;
  perform 1 from public.day_plans where date = v_date for update;
  select * into b from public.bookings where id = p_booking_id for update;
  if b.status in ('delivered', 'cancelled') then perform private.fail('CANNOT_CANCEL', b.status::text); end if;

  update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = v_admin, cancel_reason = v_reason
   where id = b.id;
  update public.day_plans set booked_count = booked_count - 1 where date = v_date;

  perform private.audit(v_admin, 'super_admin', 'booking.cancel', 'booking', b.id::text,
                        jsonb_build_object('date', b.date, 'queue_number', b.queue_number, 'reason', v_reason,
                                           'previous_status', b.status));
  perform private.notify_household(b.household_id, 'booking_cancelled', 'Booking cancelled',
    'Your tanker booking #' || b.queue_number || ' for ' || private.fmt_date(b.date) || ' was cancelled by the plant. Reason: ' || v_reason,
    jsonb_build_object('booking_id', b.id));
  return private.booking_json(b.id);
end $$;

-- Dispatch queue for a date, in queue order, with prepared WhatsApp texts.
create or replace function public.admin_get_dispatch_queue(p_date date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  c public.plant_config := private.config();
  dp public.day_plans;
begin
  select * into dp from public.day_plans where date = p_date;
  if not found then
    return jsonb_build_object('date', p_date, 'plan', null, 'items', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'date', p_date,
    'plan', private.day_plan_admin_json(dp),
    'items', coalesce((
      select jsonb_agg(x.item order by x.queue_number) from (
        select b.queue_number, jsonb_build_object(
          'booking', private.booking_json(b.id),
          'household', jsonb_build_object('id', h.id, 'name', h.name, 'phone', h.phone, 'has_app', h.auth_user_id is not null,
                                          'phase_name', p.name, 'street', h.street, 'house_number', h.house_number,
                                          'portion', h.portion, 'balance', private.balance(h.id)),
          'messages', jsonb_build_object(
            'confirm',    private.fill_template(c.wa_template_confirm, v.vars),
            'dispatched', private.fill_template(c.wa_template_dispatched, v.vars),
            'delivered',  private.fill_template(c.wa_template_delivered, v.vars))
        ) as item
        from public.bookings b
        join public.households h on h.id = b.household_id
        join public.phases p on p.id = h.phase_id
        left join lateral (select * from private.queue_for_date(b.date) q where q.booking_id = b.id) q on true
        cross join lateral (select jsonb_build_object(
            'name', h.name, 'plant', c.plant_name, 'queue', b.queue_number, 'date', private.fmt_date(b.date),
            'tanker', b.tanker_type, 'price', private.fmt_money(b.price),
            'balance', private.fmt_money(private.balance(h.id)),
            'window', coalesce(private.fmt_time(q.window_start) || ' - ' || private.fmt_time(q.window_end), '-')) as vars) v
        where b.date = p_date
      ) x
    ), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------- payment claims (admin)
create or replace function public.admin_list_claims(p_status public.claim_status default 'pending', p_limit int default 100, p_offset int default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_admin uuid := private.require_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'claim', to_jsonb(pc),
      'household', jsonb_build_object('id', h.id, 'name', h.name, 'phone', h.phone, 'street', h.street,
                                      'house_number', h.house_number, 'phase_name', ph.name, 'balance', private.balance(h.id)),
      'booking', case when pc.booking_id is not null then private.booking_json(pc.booking_id) end,
      'duplicate_ref_claims', case when pc.transaction_ref is null then 0 else
          (select count(*) from public.payment_claims o where o.id <> pc.id
             and lower(o.transaction_ref) = lower(pc.transaction_ref) and o.status in ('pending', 'approved')) end
    ) order by pc.submitted_at)
    from (select * from public.payment_claims where p_status is null or status = p_status
          order by submitted_at limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) pc
    join public.households h on h.id = pc.household_id
    join public.phases ph on ph.id = h.phase_id
  ), '[]'::jsonb);
end $$;

-- p_amount: approve a lower amount than claimed (e.g. screenshot shows less). Null = full claimed amount.
create or replace function public.admin_approve_claim(p_claim_id uuid, p_amount int default null, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  pc public.payment_claims;
  v_amount int;
begin
  select * into pc from public.payment_claims where id = p_claim_id for update;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if pc.status <> 'pending' then perform private.fail('CLAIM_NOT_PENDING', pc.status::text); end if;
  v_amount := coalesce(p_amount, pc.amount);
  if v_amount not between 1 and pc.amount then perform private.fail('INVALID_AMOUNT'); end if;

  update public.payment_claims
     set status = 'approved', approved_amount = v_amount, reviewed_by = v_admin, reviewed_at = now(),
         review_note = left(private.clean_text(p_note), 300)
   where id = pc.id returning * into pc;

  insert into public.ledger_entries (household_id, type, amount, payment_method, description, booking_id,
                                     payment_claim_id, entry_date, created_by)
  values (pc.household_id, 'payment', -v_amount, pc.method,
          initcap(pc.method::text) || ' payment' || coalesce(' (ref ' || pc.transaction_ref || ')', ''),
          pc.booking_id, pc.id, private.pk_today(), v_admin);

  perform private.audit(v_admin, 'super_admin', 'claim.approve', 'payment_claim', pc.id::text,
                        jsonb_build_object('household_id', pc.household_id, 'claimed', pc.amount, 'approved', v_amount,
                                           'method', pc.method, 'note', pc.review_note));
  perform private.notify_household(pc.household_id, 'claim_approved', 'Payment approved',
    'Your payment of Rs ' || private.fmt_money(v_amount) || ' was approved.'
      || case when v_amount < pc.amount then ' (Claimed Rs ' || private.fmt_money(pc.amount) || ')' else '' end,
    jsonb_build_object('claim_id', pc.id));
  return to_jsonb(pc);
end $$;

create or replace function public.admin_reject_claim(p_claim_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_reason text := private.require_reason(p_reason);
  pc public.payment_claims;
begin
  select * into pc from public.payment_claims where id = p_claim_id for update;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if pc.status <> 'pending' then perform private.fail('CLAIM_NOT_PENDING', pc.status::text); end if;
  update public.payment_claims set status = 'rejected', rejection_reason = v_reason, reviewed_by = v_admin, reviewed_at = now()
   where id = pc.id returning * into pc;
  perform private.audit(v_admin, 'super_admin', 'claim.reject', 'payment_claim', pc.id::text,
                        jsonb_build_object('household_id', pc.household_id, 'amount', pc.amount, 'reason', v_reason));
  perform private.notify_household(pc.household_id, 'claim_rejected', 'Payment not approved',
    'Your payment claim of Rs ' || private.fmt_money(pc.amount) || ' was not approved. Reason: ' || v_reason,
    jsonb_build_object('claim_id', pc.id));
  return to_jsonb(pc);
end $$;

-- ---------------------------------------------------------------- khata (admin)
create or replace function private.admin_post_entry(
  p_admin uuid, p_household_id uuid, p_type public.ledger_type, p_amount bigint, p_method public.payment_method,
  p_description text, p_idempotency_key uuid
) returns jsonb
language plpgsql set search_path = '' as $$
declare
  e public.ledger_entries;
begin
  if not exists (select 1 from public.households where id = p_household_id and status <> 'deleted') then
    perform private.fail('NOT_FOUND');
  end if;
  if p_idempotency_key is not null then
    select * into e from public.ledger_entries where idempotency_key = p_idempotency_key;
    if found then
      if e.household_id <> p_household_id then perform private.fail('IDEMPOTENCY_KEY_REUSED'); end if;
      return to_jsonb(e);
    end if;
  end if;
  begin
    insert into public.ledger_entries (household_id, type, amount, payment_method, description, entry_date,
                                       idempotency_key, created_by)
    values (p_household_id, p_type, p_amount, p_method, p_description, private.pk_today(), p_idempotency_key, p_admin)
    returning * into e;
  exception when unique_violation then
    if p_type = 'opening_balance' then perform private.fail('OPENING_BALANCE_EXISTS'); end if;
    select * into e from public.ledger_entries where idempotency_key = p_idempotency_key;
    if not found then raise; end if;
    return to_jsonb(e);
  end;
  perform private.audit(p_admin, 'super_admin', 'ledger.' || p_type::text, 'ledger_entry', e.id::text,
                        jsonb_build_object('household_id', p_household_id, 'amount', p_amount, 'method', p_method,
                                           'description', p_description));
  return to_jsonb(e);
end $$;

create or replace function public.admin_record_payment(
  p_household_id uuid, p_amount int, p_method public.payment_method, p_reference text default null,
  p_note text default null, p_idempotency_key uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_desc text;
  r jsonb;
begin
  if p_amount is null or p_amount not between 1 and 10000000 then perform private.fail('INVALID_AMOUNT'); end if;
  if p_method is null then perform private.fail('INVALID_INPUT'); end if;
  v_desc := left(initcap(p_method::text) || ' payment recorded by plant'
                 || coalesce(' (ref ' || private.clean_text(p_reference) || ')', '')
                 || coalesce(': ' || private.clean_text(p_note), ''), 300);
  r := private.admin_post_entry(v_admin, p_household_id, 'payment', -p_amount, p_method, v_desc, p_idempotency_key);
  perform private.notify_household(p_household_id, 'payment_recorded', 'Payment recorded',
    'The plant recorded your ' || p_method || ' payment of Rs ' || private.fmt_money(p_amount) || '.');
  return r;
end $$;

create or replace function public.admin_add_manual_charge(
  p_household_id uuid, p_amount int, p_reason text, p_idempotency_key uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_reason text := private.require_reason(p_reason);
  r jsonb;
begin
  if p_amount is null or p_amount not between 1 and 10000000 then perform private.fail('INVALID_AMOUNT'); end if;
  r := private.admin_post_entry(v_admin, p_household_id, 'manual_charge', p_amount, null, v_reason, p_idempotency_key);
  perform private.notify_household(p_household_id, 'manual_charge', 'Charge added to khata',
    'Rs ' || private.fmt_money(p_amount) || ' was added to your khata. Reason: ' || v_reason);
  return r;
end $$;

-- Signed adjustment: positive increases what the resident owes, negative reduces it (e.g. discount).
create or replace function public.admin_add_adjustment(
  p_household_id uuid, p_amount int, p_reason text, p_idempotency_key uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_reason text := private.require_reason(p_reason);
begin
  if p_amount is null or p_amount = 0 or abs(p_amount) > 10000000 then perform private.fail('INVALID_AMOUNT'); end if;
  return private.admin_post_entry(v_admin, p_household_id, 'adjustment', p_amount, null, v_reason, p_idempotency_key);
end $$;

-- Balance carried over from the old notebook khata (positive = owes, negative = advance). One per household.
create or replace function public.admin_set_opening_balance(
  p_household_id uuid, p_amount int, p_note text default null, p_idempotency_key uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
begin
  if p_amount is null or p_amount = 0 or abs(p_amount) > 10000000 then perform private.fail('INVALID_AMOUNT'); end if;
  if exists (select 1 from public.ledger_entries where household_id = p_household_id and type = 'opening_balance'
             and status = 'posted' and reversed_at is null) then
    perform private.fail('OPENING_BALANCE_EXISTS');
  end if;
  return private.admin_post_entry(v_admin, p_household_id, 'opening_balance', p_amount, null,
                                  left('Opening balance from old khata' || coalesce(': ' || private.clean_text(p_note), ''), 300),
                                  p_idempotency_key);
end $$;

-- Void (or, in an invoiced month, reverse) an incorrect entry. Delivery charges are undone from the
-- dispatch queue instead (so the booking status and the khata stay consistent).
create or replace function public.admin_void_entry(p_entry_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_reason text := private.require_reason(p_reason);
  e public.ledger_entries;
  v_reversal uuid;
begin
  select * into e from public.ledger_entries where id = p_entry_id;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if e.type = 'delivery_charge' then perform private.fail('UNDO_DELIVERY_INSTEAD'); end if;
  if e.reverses_entry_id is not null then perform private.fail('CANNOT_VOID_REVERSAL'); end if;

  v_reversal := private.cancel_ledger_entry(e.id, v_reason, v_admin);

  if e.payment_claim_id is not null then
    update public.payment_claims
       set review_note = left('Payment reversed by plant: ' || v_reason, 300)
     where id = e.payment_claim_id;
  end if;

  perform private.audit(v_admin, 'super_admin', case when v_reversal is null then 'ledger.void' else 'ledger.reverse' end,
                        'ledger_entry', e.id::text,
                        jsonb_build_object('household_id', e.household_id, 'type', e.type, 'amount', e.amount,
                                           'reason', v_reason, 'reversal_entry_id', v_reversal));
  return jsonb_build_object('entry_id', e.id, 'reversal_entry_id', v_reversal, 'balance', private.balance(e.household_id));
end $$;
