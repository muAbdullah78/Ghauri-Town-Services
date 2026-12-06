-- Internal helpers. Everything in schema `private` is NOT exposed through the Supabase API.

-- ---------------------------------------------------------------- time (Asia/Karachi)
-- now_ts(): the server clock. The test suite may fake it with `set app.fake_now`; this is honoured only
-- for direct database sessions (tests / SQL editor), never for API traffic (session_user = authenticator).
create or replace function private.now_ts() returns timestamptz
language plpgsql stable set search_path = '' as $$
declare v text := current_setting('app.fake_now', true);
begin
  if v is not null and v <> '' and session_user <> 'authenticator' then
    return v::timestamptz;
  end if;
  return now();
end $$;

create or replace function private.pk_today() returns date
language sql stable set search_path = '' as $$
  select (private.now_ts() at time zone 'Asia/Karachi')::date
$$;

-- Local Karachi date + time -> absolute timestamp.
create or replace function private.pk_ts(p_date date, p_time time) returns timestamptz
language sql stable set search_path = '' as $$
  select (p_date + p_time) at time zone 'Asia/Karachi'
$$;

create or replace function private.fmt_time(p_ts timestamptz) returns text
language sql stable set search_path = '' as $$
  select to_char(p_ts at time zone 'Asia/Karachi', 'FMHH12:MI AM')
$$;

create or replace function private.fmt_date(p_date date) returns text
language sql immutable set search_path = '' as $$
  select to_char(p_date, 'Dy DD Mon YYYY')
$$;

create or replace function private.fmt_money(p_amount bigint) returns text
language sql immutable set search_path = '' as $$
  select case when p_amount < 0 then '-' else '' end || to_char(abs(p_amount), 'FM999,999,999,990')
$$;

-- ---------------------------------------------------------------- errors
-- All business errors are raised as SQLSTATE P0001 with a stable machine-readable code in `message`.
-- Clients translate codes into friendly text. `detail` may carry extra data (e.g. the new price).
create or replace function private.fail(p_code text, p_detail text default null) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'P0001', message = p_code, detail = coalesce(p_detail, '');
end $$;

-- ---------------------------------------------------------------- text normalisation
create or replace function private.clean_text(p text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), '')
$$;

-- Pakistani mobile number -> +923XXXXXXXXX, or NULL if invalid.
-- Accepts 03001234567, 0300-1234567, 3001234567, 923001234567, +92 300 1234567, 0092300...
create or replace function private.normalize_phone(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare d text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g');
begin
  if d like '0092%' then d := substr(d, 3); end if;
  if length(d) = 11 and d like '03%' then d := '92' || substr(d, 2);
  elsif length(d) = 10 and d like '3%' then d := '92' || d;
  end if;
  if d ~ '^923[0-9]{9}$' then return '+' || d; end if;
  return null;
end $$;

-- Address part normalisation for duplicate detection: "Street # 12", "St 12", "st-12" -> "12".
create or replace function private.norm_addr_part(p text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(
           regexp_replace(lower(coalesce(p, '')), '\m(street|st|gali|house|hno|h|no|number|plot)\M', '', 'g'),
           '[^a-z0-9]', '', 'g')
$$;

create or replace function private.address_key(p_phase uuid, p_street text, p_house text, p_portion text) returns text
language sql immutable set search_path = '' as $$
  select p_phase::text || '|' || private.norm_addr_part(p_street) || '|' || private.norm_addr_part(p_house)
         || '|' || private.norm_addr_part(p_portion)
$$;

create or replace function private.households_set_address_key() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.address_key := private.address_key(new.phase_id, new.street, new.house_number, new.portion);
  return new;
end $$;
create trigger households_address_key before insert or update of phase_id, street, house_number, portion
  on public.households for each row execute function private.households_set_address_key();

-- ---------------------------------------------------------------- updated_at
create or replace function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger touch before update on public.phases         for each row execute function private.touch_updated_at();
create trigger touch before update on public.households     for each row execute function private.touch_updated_at();
create trigger touch before update on public.day_plans      for each row execute function private.touch_updated_at();
create trigger touch before update on public.bookings       for each row execute function private.touch_updated_at();
create trigger touch before update on public.payment_claims for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------- immutability guards
create or replace function private.audit_log_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'P0001', message = 'AUDIT_LOG_IS_APPEND_ONLY';
end $$;
create trigger audit_log_no_update before update or delete on public.audit_log
  for each row execute function private.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function private.audit_log_immutable();

-- Ledger entries: only status / void / reversal fields may ever change.
create or replace function private.ledger_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = 'P0001', message = 'LEDGER_IS_IMMUTABLE';
  end if;
  if new.household_id is distinct from old.household_id or new.type is distinct from old.type
     or new.amount is distinct from old.amount or new.entry_date is distinct from old.entry_date
     or new.booking_id is distinct from old.booking_id or new.payment_claim_id is distinct from old.payment_claim_id
     or new.payment_method is distinct from old.payment_method or new.created_at is distinct from old.created_at
     or (old.status = 'void' and new.status = 'posted') then
    raise exception using errcode = 'P0001', message = 'LEDGER_IS_IMMUTABLE';
  end if;
  return new;
end $$;
create trigger ledger_guard before update or delete on public.ledger_entries
  for each row execute function private.ledger_immutable();

create or replace function private.invoice_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Only the household snapshot may be rewritten (anonymisation after account deletion).
  if tg_op = 'DELETE' or new.items is distinct from old.items or new.closing_balance is distinct from old.closing_balance
     or new.opening_balance is distinct from old.opening_balance or new.month is distinct from old.month
     or new.household_id is distinct from old.household_id or new.invoice_number is distinct from old.invoice_number then
    raise exception using errcode = 'P0001', message = 'INVOICE_IS_IMMUTABLE';
  end if;
  return new;
end $$;
create trigger invoice_guard before update or delete on public.invoices
  for each row execute function private.invoice_immutable();

-- ---------------------------------------------------------------- identity
-- Exposed (public) because RLS policies need them; both only ever describe the caller.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid() and a.active)
$$;

create or replace function public.my_household_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select h.id from public.households h where h.auth_user_id = auth.uid() and h.status <> 'deleted'
$$;

create or replace function private.require_admin() returns uuid
language plpgsql set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then perform private.fail('NOT_SIGNED_IN'); end if;
  if not exists (select 1 from public.admins a where a.user_id = v_uid and a.active) then
    perform private.fail('NOT_ADMIN');
  end if;
  return v_uid;
end $$;

-- The caller's household, which must be in one of the allowed states.
create or replace function private.require_household(p_allowed public.household_status[]) returns public.households
language plpgsql set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  h public.households;
begin
  if v_uid is null then perform private.fail('NOT_SIGNED_IN'); end if;
  select * into h from public.households where auth_user_id = v_uid;
  if not found then perform private.fail('NOT_REGISTERED'); end if;
  if not (h.status = any (p_allowed)) then
    perform private.fail(case h.status
      when 'pending'   then 'NOT_APPROVED'
      when 'rejected'  then 'REGISTRATION_REJECTED'
      when 'suspended' then 'ACCOUNT_SUSPENDED'
      else 'NOT_APPROVED' end);
  end if;
  return h;
end $$;

-- ---------------------------------------------------------------- audit + notifications
create or replace function private.audit(
  p_actor uuid, p_role text, p_action text, p_entity_type text, p_entity_id text, p_metadata jsonb default '{}'::jsonb
) returns void
language plpgsql set search_path = '' as $$
declare v_headers jsonb;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  insert into public.audit_log (actor_user_id, actor_role, action, entity_type, entity_id, metadata, ip, user_agent)
  values (p_actor, p_role, p_action, p_entity_type, p_entity_id, coalesce(p_metadata, '{}'::jsonb),
          left(btrim(split_part(v_headers ->> 'x-forwarded-for', ',', 1)), 64),
          left(v_headers ->> 'user-agent', 300));
end $$;

create or replace function private.notify_household(
  p_household_id uuid, p_kind text, p_title text, p_body text, p_data jsonb default '{}'::jsonb
) returns void
language plpgsql set search_path = '' as $$
declare v_uid uuid;
begin
  select auth_user_id into v_uid from public.households where id = p_household_id;
  if v_uid is null then return; end if;   -- offline household: nobody to notify
  insert into public.notifications (user_id, household_id, kind, title, body, data)
  values (v_uid, p_household_id, p_kind, p_title, p_body, coalesce(p_data, '{}'::jsonb));
end $$;

-- ---------------------------------------------------------------- balances
create or replace function private.balance(p_household_id uuid) returns bigint
language sql stable set search_path = '' as $$
  select coalesce(sum(amount), 0)::bigint from public.ledger_entries
  where household_id = p_household_id and status = 'posted'
$$;

-- ---------------------------------------------------------------- day plans
create or replace function private.config() returns public.plant_config
language sql stable set search_path = '' as $$
  select * from public.plant_config where id = 1
$$;

-- Creates the day plan from current defaults if it does not exist yet. Never modifies an existing plan.
create or replace function private.ensure_day_plan(p_date date) returns void
language plpgsql set search_path = '' as $$
declare c public.plant_config := private.config();
begin
  insert into public.day_plans (date, capacity, start_time, minutes_per_delivery, vehicles, cutoff_at)
  values (p_date, c.default_capacity, c.default_start_time, c.default_minutes_per_delivery, c.default_vehicles,
          private.pk_ts(p_date, c.default_cutoff_time))
  on conflict (date) do nothing;
end $$;

create or replace function private.ensure_upcoming_day_plans() returns void
language plpgsql set search_path = '' as $$
declare
  c public.plant_config := private.config();
  d date;
begin
  for d in select generate_series(private.pk_today(), private.pk_today() + c.booking_horizon_days, interval '1 day')::date loop
    perform private.ensure_day_plan(d);
  end loop;
end $$;

-- 'closed' (past or cutoff passed) > 'paused' > 'full' > 'open'
create or replace function private.day_availability(dp public.day_plans) returns text
language sql stable set search_path = '' as $$
  select case
    when dp.date < private.pk_today() or private.now_ts() >= dp.cutoff_at then 'closed'
    when dp.status = 'paused' then 'paused'
    when dp.booked_count >= dp.capacity then 'full'
    else 'open' end
$$;

-- Effective price of a tanker type for a phase on a date (day override, else phase default). NULL = not set.
create or replace function private.effective_price(p_date date, p_phase_id uuid, p_type public.tanker_type) returns int
language sql stable set search_path = '' as $$
  select case p_type when 'full' then coalesce(o.full_price, p.full_price) else coalesce(o.half_price, p.half_price) end
  from public.phases p
  left join public.day_phase_prices o on o.phase_id = p.id and o.date = p_date
  where p.id = p_phase_id
$$;

-- ---------------------------------------------------------------- queue maths (computed on read, never stored)
-- slot_index        = position among the day's non-cancelled bookings (0-based, queue-number order)
-- undelivered_ahead = booked/confirmed/dispatched bookings with a lower queue number ("people ahead")
-- window_start      = start_time + floor(slot_index / vehicles) * minutes; for TODAY, pushed later when
--                     the plant is behind: max(planned, now + floor(undelivered_ahead / vehicles) * minutes)
create or replace function private.queue_for_date(p_date date)
returns table (booking_id uuid, slot_index int, undelivered_ahead int, window_start timestamptz, window_end timestamptz)
language sql stable set search_path = '' as $$
  with dp as (
    select * from public.day_plans where date = p_date
  ), b as (
    select bk.id, bk.status,
           (row_number() over w - 1)::int as slot_index,
           coalesce(count(*) filter (where bk.status in ('booked', 'confirmed', 'dispatched'))
                    over (w rows between unbounded preceding and 1 preceding), 0)::int as undelivered_ahead
    from public.bookings bk
    where bk.date = p_date and bk.status <> 'cancelled'
    window w as (order by bk.queue_number)
  ), s as (
    select b.id, b.status, b.slot_index, b.undelivered_ahead, dp.date, dp.vehicles, dp.minutes_per_delivery,
           private.pk_ts(dp.date, dp.start_time)
             + make_interval(mins => (b.slot_index / dp.vehicles) * dp.minutes_per_delivery) as planned
    from b cross join dp
  )
  select s.id, s.slot_index, s.undelivered_ahead,
         case when s.status in ('booked', 'confirmed', 'dispatched') and s.date = private.pk_today()
              then greatest(s.planned, date_trunc('minute', private.now_ts())
                                       + make_interval(mins => (s.undelivered_ahead / s.vehicles) * s.minutes_per_delivery))
              else s.planned end,
         case when s.status in ('booked', 'confirmed', 'dispatched') and s.date = private.pk_today()
              then greatest(s.planned, date_trunc('minute', private.now_ts())
                                       + make_interval(mins => (s.undelivered_ahead / s.vehicles) * s.minutes_per_delivery))
              else s.planned end + make_interval(mins => s.minutes_per_delivery)
  from s
$$;

create or replace function private.booking_json(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', b.id, 'household_id', b.household_id, 'date', b.date, 'queue_number', b.queue_number,
    'tanker_type', b.tanker_type, 'price', b.price, 'status', b.status, 'created_via', b.created_via,
    'note', b.note, 'created_at', b.created_at, 'confirmed_at', b.confirmed_at,
    'dispatched_at', b.dispatched_at, 'delivered_at', b.delivered_at, 'cancelled_at', b.cancelled_at,
    'cancel_reason', b.cancel_reason,
    'people_ahead', case when b.status in ('booked', 'confirmed', 'dispatched') then q.undelivered_ahead end,
    'window_start', case when b.status in ('booked', 'confirmed', 'dispatched') then q.window_start end,
    'window_end',   case when b.status in ('booked', 'confirmed', 'dispatched') then q.window_end end,
    'cutoff_at', dp.cutoff_at,
    'can_cancel', (b.status in ('booked', 'confirmed') and private.now_ts() < dp.cutoff_at)
  )
  from public.bookings b
  join public.day_plans dp on dp.date = b.date
  left join lateral (select * from private.queue_for_date(b.date) x where x.booking_id = b.id) q on true
  where b.id = p_id
$$;

-- Fill a WhatsApp / message template.
create or replace function private.fill_template(p_template text, p_vars jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare
  k text;
  v text;
  r text := p_template;
begin
  for k, v in select key, value from jsonb_each_text(p_vars) loop
    r := replace(r, '{' || k || '}', coalesce(v, ''));
  end loop;
  return r;
end $$;

-- Reverses (period-locked) or voids a posted ledger entry. Returns the reversal entry id, or NULL if voided.
-- Entries in a month that already has an invoice for the household are never voided — a reversing
-- adjustment is posted today instead, so issued invoices always match the ledger.
create or replace function private.cancel_ledger_entry(p_entry_id uuid, p_reason text, p_actor uuid) returns uuid
language plpgsql set search_path = '' as $$
declare
  e public.ledger_entries;
  v_month date;
  v_new uuid;
begin
  select * into e from public.ledger_entries where id = p_entry_id for update;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if e.status <> 'posted' or e.reversed_at is not null then perform private.fail('ENTRY_ALREADY_CANCELLED'); end if;

  v_month := date_trunc('month', e.entry_date)::date;
  perform pg_advisory_xact_lock(hashtext('invoices:' || v_month::text));

  if exists (select 1 from public.invoices i where i.household_id = e.household_id and i.month = v_month) then
    insert into public.ledger_entries (household_id, type, amount, description, booking_id, reverses_entry_id,
                                       entry_date, created_by)
    values (e.household_id, 'adjustment', -e.amount,
            left('Reversal of ' || replace(e.type::text, '_', ' ') || ' (' || private.fmt_date(e.entry_date) || '): ' || p_reason, 300),
            e.booking_id, e.id, private.pk_today(), p_actor)
    returning id into v_new;
    update public.ledger_entries set reversed_at = now() where id = e.id;
    return v_new;
  end if;

  update public.ledger_entries
     set status = 'void', void_reason = p_reason, voided_by = p_actor, voided_at = now()
   where id = e.id;
  return null;
end $$;
