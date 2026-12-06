-- Resident API. Every function identifies the caller from the verified JWT (auth.uid()),
-- never from a client-supplied household id.

-- ---------------------------------------------------------------- registration
create or replace function public.register_household(
  p_name text, p_phone text, p_phase_id uuid, p_street text, p_house_number text, p_portion text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := private.clean_text(p_name);
  v_phone text := private.normalize_phone(p_phone);
  v_street text := private.clean_text(p_street);
  v_house text := private.clean_text(p_house_number);
  v_portion text := private.clean_text(p_portion);
  v_candidate uuid;
  h public.households;
begin
  if v_uid is null then perform private.fail('NOT_SIGNED_IN'); end if;
  if v_name is null or length(v_name) not between 2 and 80 then perform private.fail('INVALID_NAME'); end if;
  if v_phone is null then perform private.fail('INVALID_PHONE'); end if;
  if v_street is null or length(v_street) > 40 then perform private.fail('INVALID_STREET'); end if;
  if v_house is null or length(v_house) > 20 then perform private.fail('INVALID_HOUSE_NUMBER'); end if;
  if v_portion is not null and length(v_portion) > 30 then perform private.fail('INVALID_PORTION'); end if;
  if not exists (select 1 from public.phases where id = p_phase_id and active) then
    perform private.fail('INVALID_PHASE');
  end if;

  select * into h from public.households where auth_user_id = v_uid for update;
  if found and h.status in ('approved', 'suspended') then
    perform private.fail('ALREADY_REGISTERED');
  end if;

  if exists (select 1 from public.households o
             where o.phone = v_phone and o.auth_user_id is not null and o.auth_user_id <> v_uid
               and o.status in ('pending', 'approved', 'suspended')) then
    perform private.fail('PHONE_IN_USE');
  end if;

  -- Same phone as an offline household -> admin decides whether to link. Never linked automatically.
  select o.id into v_candidate from public.households o
   where o.phone = v_phone and o.auth_user_id is null and o.status in ('approved', 'suspended')
   order by (o.app_account_deleted_at is not null) desc, o.created_at   -- a returning resident's own old record first
   limit 1;

  begin
    if h.id is not null then
      update public.households
         set name = v_name, phone = v_phone, phase_id = p_phase_id, street = v_street, house_number = v_house,
             portion = v_portion, status = 'pending', rejection_reason = null, link_candidate_id = v_candidate,
             submitted_at = now()
       where id = h.id
       returning * into h;
    else
      insert into public.households (auth_user_id, name, phone, phase_id, street, house_number, portion,
                                     status, source, link_candidate_id)
      values (v_uid, v_name, v_phone, p_phase_id, v_street, v_house, v_portion, 'pending', 'app', v_candidate)
      returning * into h;
    end if;
  exception when unique_violation then
    perform private.fail('PHONE_IN_USE');
  end;

  return public.get_my_profile();
end $$;

-- ---------------------------------------------------------------- profile
create or replace function public.get_my_profile() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  h public.households;
  c public.plant_config := private.config();
begin
  if v_uid is null then perform private.fail('NOT_SIGNED_IN'); end if;
  select * into h from public.households where auth_user_id = v_uid and status <> 'deleted';
  return jsonb_build_object(
    'household', case when h.id is null then null else jsonb_build_object(
      'id', h.id, 'name', h.name, 'phone', h.phone, 'phase_id', h.phase_id,
      'phase_name', (select p.name from public.phases p where p.id = h.phase_id),
      'street', h.street, 'house_number', h.house_number, 'portion', h.portion,
      'status', h.status, 'rejection_reason', h.rejection_reason, 'suspension_reason', h.suspension_reason,
      'submitted_at', h.submitted_at, 'approved_at', h.approved_at) end,
    'balance', case when h.status in ('approved', 'suspended') then private.balance(h.id) end,
    'is_admin', public.is_admin(),
    'plant', jsonb_build_object('name', c.plant_name, 'phone', c.plant_phone,
                                'max_bookings_per_day', c.max_bookings_per_household_per_day),
    'unread_notifications', (select count(*) from public.notifications n where n.user_id = v_uid and n.read_at is null)
  );
end $$;

-- ---------------------------------------------------------------- calendar
create or replace function public.get_calendar() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  h public.households := private.require_household(array['approved']::public.household_status[]);
  c public.plant_config := private.config();
begin
  perform private.ensure_upcoming_day_plans();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'date', dp.date,
      'availability', private.day_availability(dp),
      'remaining', greatest(dp.capacity - dp.booked_count, 0),
      'capacity', dp.capacity,
      'full_price', private.effective_price(dp.date, h.phase_id, 'full'),
      'half_price', private.effective_price(dp.date, h.phase_id, 'half'),
      'start_time', dp.start_time,
      'cutoff_at', dp.cutoff_at,
      'note', dp.note,
      'my_bookings', (select count(*) from public.bookings b
                       where b.household_id = h.id and b.date = dp.date and b.status <> 'cancelled')
    ) order by dp.date)
    from public.day_plans dp
    where dp.date between private.pk_today() and private.pk_today() + c.booking_horizon_days
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- booking
-- p_expected_price: the price the resident was shown. If the admin changed it meanwhile, the booking is
-- refused with PRICE_CHANGED (detail = the new price) so the resident confirms the new price explicitly.
-- p_idempotency_key: generated once per booking attempt by the app; retries return the same booking.
create or replace function public.create_booking(
  p_date date, p_tanker_type public.tanker_type, p_expected_price int, p_idempotency_key uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  h public.households := private.require_household(array['approved']::public.household_status[]);
  c public.plant_config := private.config();
  dp public.day_plans;
  v_existing public.bookings;
  v_price int;
  v_mine int;
  v_id uuid;
begin
  if p_date is null or p_tanker_type is null or p_idempotency_key is null then
    perform private.fail('INVALID_INPUT');
  end if;

  select * into v_existing from public.bookings where household_id = h.id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.date <> p_date or v_existing.tanker_type <> p_tanker_type then
      perform private.fail('IDEMPOTENCY_KEY_REUSED');
    end if;
    return private.booking_json(v_existing.id);
  end if;

  if p_date < private.pk_today() or p_date > private.pk_today() + c.booking_horizon_days then
    perform private.fail('DATE_OUT_OF_RANGE');
  end if;

  perform private.ensure_day_plan(p_date);
  -- Row lock: all bookings / cancellations for this date are serialised from here on.
  select * into dp from public.day_plans where date = p_date for update;

  -- A concurrent retry with the same key may have committed while we waited for the lock.
  select * into v_existing from public.bookings where household_id = h.id and idempotency_key = p_idempotency_key;
  if found then return private.booking_json(v_existing.id); end if;

  if dp.status = 'paused' then perform private.fail('DAY_PAUSED'); end if;
  if private.now_ts() >= dp.cutoff_at then perform private.fail('CUTOFF_PASSED'); end if;
  if dp.booked_count >= dp.capacity then perform private.fail('DAY_FULL'); end if;

  if c.max_bookings_per_household_per_day > 0 then
    select count(*) into v_mine from public.bookings
     where household_id = h.id and date = p_date and status <> 'cancelled';
    if v_mine >= c.max_bookings_per_household_per_day then perform private.fail('DAILY_LIMIT_REACHED'); end if;
  end if;

  v_price := private.effective_price(p_date, h.phase_id, p_tanker_type);
  if v_price is null then perform private.fail('PRICE_NOT_SET'); end if;
  if p_expected_price is distinct from v_price then perform private.fail('PRICE_CHANGED', v_price::text); end if;

  update public.day_plans
     set booked_count = booked_count + 1, last_queue_number = last_queue_number + 1
   where date = p_date
   returning * into dp;

  insert into public.bookings (household_id, date, queue_number, tanker_type, price, created_via, created_by, idempotency_key)
  values (h.id, p_date, dp.last_queue_number, p_tanker_type, v_price, 'app', auth.uid(), p_idempotency_key)
  returning id into v_id;

  return private.booking_json(v_id);
end $$;

-- Resident cancellation: own booking, status booked/confirmed, before the day's cutoff.
create or replace function public.cancel_booking(p_booking_id uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  h public.households := private.require_household(array['approved', 'suspended']::public.household_status[]);
  v_date date;
  dp public.day_plans;
  b public.bookings;
  v_reason text := left(private.clean_text(p_reason), 300);
begin
  select date into v_date from public.bookings where id = p_booking_id and household_id = h.id;
  if not found then perform private.fail('NOT_FOUND'); end if;

  select * into dp from public.day_plans where date = v_date for update;      -- lock order: day, then booking
  select * into b from public.bookings where id = p_booking_id for update;

  if b.status not in ('booked', 'confirmed') then perform private.fail('CANNOT_CANCEL', b.status::text); end if;
  if private.now_ts() >= dp.cutoff_at then perform private.fail('CUTOFF_PASSED_CONTACT_PLANT'); end if;

  update public.bookings
     set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = coalesce(v_reason, 'Cancelled by resident')
   where id = b.id;
  update public.day_plans set booked_count = booked_count - 1 where date = v_date;

  perform private.audit(auth.uid(), 'resident', 'booking.cancel', 'booking', b.id::text,
                        jsonb_build_object('date', b.date, 'queue_number', b.queue_number, 'reason', v_reason));
  return private.booking_json(b.id);
end $$;

create or replace function public.get_my_bookings(p_scope text default 'upcoming', p_limit int default 50, p_offset int default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  h public.households := private.require_household(array['approved', 'suspended']::public.household_status[]);
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if p_scope not in ('upcoming', 'past') then perform private.fail('INVALID_INPUT'); end if;
  return coalesce((
    select jsonb_agg(private.booking_json(x.id) order by
             case when p_scope = 'upcoming' then x.date end asc,
             case when p_scope = 'past' then x.date end desc,
             x.queue_number)
    from (
      select b.id, b.date, b.queue_number from public.bookings b
      where b.household_id = h.id
        and ((p_scope = 'upcoming' and b.date >= private.pk_today())
          or (p_scope = 'past' and b.date < private.pk_today()))
      order by case when p_scope = 'upcoming' then b.date end asc,
               case when p_scope = 'past' then b.date end desc,
               b.queue_number
      limit v_limit offset greatest(coalesce(p_offset, 0), 0)
    ) x
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- payment claims
-- Online claims need a screenshot already uploaded to payment-proofs/<household_id>/...
create or replace function public.submit_payment_claim(
  p_method public.payment_method, p_amount int, p_transaction_ref text, p_screenshot_path text,
  p_booking_id uuid, p_note text, p_idempotency_key uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  h public.households := private.require_household(array['approved', 'suspended']::public.household_status[]);
  v_ref text := private.clean_text(p_transaction_ref);
  v_path text := private.clean_text(p_screenshot_path);
  v_note text := private.clean_text(p_note);
  v_existing public.payment_claims;
  v_id uuid;
begin
  if p_method is null or p_idempotency_key is null then perform private.fail('INVALID_INPUT'); end if;

  select * into v_existing from public.payment_claims where household_id = h.id and idempotency_key = p_idempotency_key;
  if found then return to_jsonb(v_existing); end if;

  if p_amount is null or p_amount not between 1 and 10000000 then perform private.fail('INVALID_AMOUNT'); end if;
  if v_ref is not null and length(v_ref) > 64 then perform private.fail('INVALID_TRANSACTION_REF'); end if;
  if v_note is not null and length(v_note) > 300 then perform private.fail('INVALID_NOTE'); end if;

  if p_method = 'online' and v_path is null then perform private.fail('SCREENSHOT_REQUIRED'); end if;
  if v_path is not null then
    if v_path not like h.id::text || '/%' or v_path like '%..%' then perform private.fail('INVALID_SCREENSHOT'); end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'payment-proofs' and o.name = v_path) then
      perform private.fail('SCREENSHOT_NOT_FOUND');
    end if;
    if exists (select 1 from public.payment_claims pc where pc.screenshot_path = v_path) then
      perform private.fail('SCREENSHOT_ALREADY_USED');
    end if;
  end if;

  if p_booking_id is not null
     and not exists (select 1 from public.bookings b where b.id = p_booking_id and b.household_id = h.id) then
    perform private.fail('INVALID_BOOKING');
  end if;

  if (select count(*) from public.payment_claims where household_id = h.id and status = 'pending') >= 10 then
    perform private.fail('TOO_MANY_PENDING_CLAIMS');
  end if;

  begin
    insert into public.payment_claims (household_id, booking_id, method, amount, transaction_ref, screenshot_path,
                                       note, idempotency_key)
    values (h.id, p_booking_id, p_method, p_amount, v_ref, v_path, v_note, p_idempotency_key)
    returning id into v_id;
  exception when unique_violation then
    -- concurrent retry with the same key, or the same screenshot used twice at the same moment
    select * into v_existing from public.payment_claims where household_id = h.id and idempotency_key = p_idempotency_key;
    if found then return to_jsonb(v_existing); end if;
    perform private.fail('SCREENSHOT_ALREADY_USED');
  end;

  return (select to_jsonb(pc) from public.payment_claims pc where pc.id = v_id);
end $$;

create or replace function public.withdraw_payment_claim(p_claim_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  h public.households := private.require_household(array['approved', 'suspended']::public.household_status[]);
  pc public.payment_claims;
begin
  select * into pc from public.payment_claims where id = p_claim_id and household_id = h.id for update;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if pc.status <> 'pending' then perform private.fail('CLAIM_NOT_PENDING'); end if;
  update public.payment_claims set status = 'withdrawn' where id = pc.id returning * into pc;
  return to_jsonb(pc);
end $$;

-- ---------------------------------------------------------------- khata
create or replace function public.get_my_khata() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  h public.households := private.require_household(array['approved', 'suspended']::public.household_status[]);
begin
  return jsonb_build_object(
    'balance', private.balance(h.id),
    'pending_claims_total', (select coalesce(sum(amount), 0) from public.payment_claims
                              where household_id = h.id and status = 'pending'),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'type', e.type, 'amount', e.amount, 'payment_method', e.payment_method,
        'description', e.description, 'entry_date', e.entry_date, 'status', e.status,
        'void_reason', e.void_reason, 'reversed', e.reversed_at is not null,
        'booking_id', e.booking_id, 'created_at', e.created_at) order by e.created_at desc)
      from (select * from public.ledger_entries where household_id = h.id order by created_at desc limit 500) e
    ), '[]'::jsonb),
    'claims', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pc.id, 'method', pc.method, 'amount', pc.amount, 'approved_amount', pc.approved_amount,
        'transaction_ref', pc.transaction_ref, 'status', pc.status, 'booking_id', pc.booking_id,
        'rejection_reason', pc.rejection_reason, 'review_note', pc.review_note,
        'submitted_at', pc.submitted_at, 'reviewed_at', pc.reviewed_at) order by pc.submitted_at desc)
      from (select * from public.payment_claims where household_id = h.id order by submitted_at desc limit 200) pc
    ), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------- push tokens & notifications
create or replace function public.register_device_token(p_token text, p_platform text default 'android') returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then perform private.fail('NOT_SIGNED_IN'); end if;
  if p_token is null or length(p_token) not between 10 and 4096 then perform private.fail('INVALID_INPUT'); end if;
  if coalesce(p_platform, 'android') not in ('android', 'ios', 'web') then perform private.fail('INVALID_INPUT'); end if;
  -- A token belongs to one device; if another account signed in on this device, it moves to this account.
  insert into public.device_tokens (token, user_id, platform, updated_at)
  values (p_token, v_uid, coalesce(p_platform, 'android'), now())
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end $$;

create or replace function public.unregister_device_token(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.device_tokens where token = p_token and user_id = auth.uid();
end $$;

create or replace function public.mark_notifications_read(p_ids bigint[] default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then perform private.fail('NOT_SIGNED_IN'); end if;
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
end $$;
