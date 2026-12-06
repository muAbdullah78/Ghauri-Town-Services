-- Pre-release audit fixes.
--  1. Period lock covers later invoices too (an entry in May is part of June's opening balance), and one
--     lock serialises invoice generation with voids/reversals so they can never interleave.
--  2. Undoing a delivery also reverses the cash recorded at that delivery (no orphan payments).
--  3. Residents are told about every change to their khata (voids, reversals, adjustments, opening balance).
--  4. Invoice notification reads "advance" instead of a negative amount due.
--  5. Simultaneous first registrations from one account no longer report a false PHONE_IN_USE.
--  6. Upload cap: at most 20 payment screenshots per household per 24 hours (storage abuse).
--  7. Storage housekeeping: screenshots of reviewed claims are removed after 90 days, never-used uploads
--     after 1 day, and notifications after 180 days (keeps the free plan's 1 GB storage from filling up).

-- ---------------------------------------------------------------- 1. period lock
create or replace function private.cancel_ledger_entry(p_entry_id uuid, p_reason text, p_actor uuid) returns uuid
language plpgsql set search_path = '' as $$
declare
  e public.ledger_entries;
  v_month date;
  v_new uuid;
begin
  -- Same lock as invoice generation: a void can never slip in while invoices are being made.
  perform pg_advisory_xact_lock(hashtext('gts:invoices'));
  select * into e from public.ledger_entries where id = p_entry_id for update;
  if not found then perform private.fail('NOT_FOUND'); end if;
  if e.status <> 'posted' or e.reversed_at is not null then perform private.fail('ENTRY_ALREADY_CANCELLED'); end if;

  v_month := date_trunc('month', e.entry_date)::date;
  -- Any invoice for this month OR LATER already includes this entry (directly or in its opening balance).
  if exists (select 1 from public.invoices i where i.household_id = e.household_id and i.month >= v_month) then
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

create or replace function private.generate_invoices(p_month date, p_actor uuid) returns int
language plpgsql set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_next date := (date_trunc('month', p_month) + interval '1 month')::date;
  c public.plant_config := private.config();
  v_seq int;
  v_created int := 0;
  v_closing bigint;
  r record;
begin
  if v_month is null then perform private.fail('INVALID_INPUT'); end if;
  if v_month >= date_trunc('month', private.pk_today())::date then perform private.fail('MONTH_NOT_FINISHED'); end if;
  perform pg_advisory_xact_lock(hashtext('gts:invoices'));

  select coalesce(max(seq), 0) into v_seq from public.invoices where month = v_month;

  for r in
    select h.*,
           coalesce((select sum(e.amount) from public.ledger_entries e
                     where e.household_id = h.id and e.status = 'posted' and e.entry_date < v_month), 0)::bigint as opening,
           coalesce((select jsonb_agg(jsonb_build_object(
                       'id', e.id, 'date', e.entry_date, 'type', e.type, 'description', e.description,
                       'amount', e.amount, 'payment_method', e.payment_method) order by e.entry_date, e.created_at)
                     from public.ledger_entries e
                     where e.household_id = h.id and e.status = 'posted'
                       and e.entry_date >= v_month and e.entry_date < v_next), '[]'::jsonb) as items,
           coalesce((select sum(e.amount) filter (where e.type in ('delivery_charge', 'manual_charge'))
                     from public.ledger_entries e where e.household_id = h.id and e.status = 'posted'
                       and e.entry_date >= v_month and e.entry_date < v_next), 0)::bigint as charges,
           coalesce((select -sum(e.amount) filter (where e.type = 'payment')
                     from public.ledger_entries e where e.household_id = h.id and e.status = 'posted'
                       and e.entry_date >= v_month and e.entry_date < v_next), 0)::bigint as payments,
           coalesce((select sum(e.amount) filter (where e.type in ('adjustment', 'opening_balance'))
                     from public.ledger_entries e where e.household_id = h.id and e.status = 'posted'
                       and e.entry_date >= v_month and e.entry_date < v_next), 0)::bigint as adjustments
    from public.households h
    where not exists (select 1 from public.invoices i where i.household_id = h.id and i.month = v_month)
      and h.status <> 'deleted'
    order by h.name, h.id
  loop
    continue when jsonb_array_length(r.items) = 0 and r.opening = 0;
    v_seq := v_seq + 1;
    v_closing := r.opening + r.charges - r.payments + r.adjustments;
    insert into public.invoices (household_id, month, seq, invoice_number, opening_balance, charges_total, payments_total,
                                 adjustments_total, closing_balance, items, household_snapshot, plant_snapshot, generated_by)
    values (r.id, v_month, v_seq, c.invoice_prefix || '-' || to_char(v_month, 'YYYYMM') || '-' || lpad(v_seq::text, 4, '0'),
            r.opening, r.charges, r.payments, r.adjustments, v_closing, r.items,
            jsonb_build_object('name', r.name, 'phone', r.phone, 'street', r.street, 'house_number', r.house_number,
                               'portion', r.portion, 'phase_name', (select p.name from public.phases p where p.id = r.phase_id)),
            jsonb_build_object('name', c.plant_name, 'phone', c.plant_phone),
            p_actor);
    v_created := v_created + 1;
    perform private.notify_household(r.id, 'invoice_ready', 'Invoice ready',
      'Your invoice for ' || to_char(v_month, 'FMMonth YYYY') || ' is ready. '
        || case when v_closing > 0 then 'Amount due: Rs ' || private.fmt_money(v_closing) || '.'
                when v_closing < 0 then 'Advance (credit): Rs ' || private.fmt_money(-v_closing) || '.'
                else 'Nothing is due.' end,
      jsonb_build_object('month', v_month));
  end loop;

  perform private.audit(p_actor, case when p_actor is null then 'system' else 'super_admin' end,
                        'invoice.generate', 'invoice_month', v_month::text, jsonb_build_object('created', v_created));
  return v_created;
end $$;

-- ---------------------------------------------------------------- 2. undo delivery reverses cash at the door
create or replace function public.admin_set_booking_status(
  p_booking_id uuid, p_status public.booking_status, p_cash_collected int default null, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_date date;
  b public.bookings;
  v_old public.booking_status;
  v_entry public.ledger_entries;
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
      'Your ' || b.tanker_type || ' tanker (#' || b.queue_number || ') was delivered. Charge Rs ' || private.fmt_money(b.price)
        || case when p_cash_collected is not null then ', cash received Rs ' || private.fmt_money(p_cash_collected) else '' end || '.',
      jsonb_build_object('booking_id', b.id));
  elsif v_old = 'delivered' then
    -- Undo: the charge AND any cash recorded at that delivery go together.
    for v_entry in
      select * from public.ledger_entries
       where booking_id = b.id and status = 'posted' and reversed_at is null and reverses_entry_id is null
         and (type = 'delivery_charge'
              or (type = 'payment' and payment_claim_id is null and description like 'Cash collected at delivery%'))
       order by created_at
    loop
      perform private.cancel_ledger_entry(v_entry.id, 'Delivery undone by plant', v_admin);
    end loop;
    perform private.notify_household(b.household_id, 'booking_undelivered', 'Delivery corrected',
      'Booking #' || b.queue_number || ' was marked delivered by mistake. The charge has been removed from your khata.',
      jsonb_build_object('booking_id', b.id));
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

-- ---------------------------------------------------------------- 3. tell residents about khata changes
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
  perform private.notify_household(e.household_id, 'ledger_corrected', 'Khata corrected',
    'The plant cancelled "' || left(e.description, 120) || '" (Rs ' || private.fmt_money(abs(e.amount)) || '). Reason: ' || v_reason);
  return jsonb_build_object('entry_id', e.id, 'reversal_entry_id', v_reversal, 'balance', private.balance(e.household_id));
end $$;

create or replace function public.admin_add_adjustment(
  p_household_id uuid, p_amount int, p_reason text, p_idempotency_key uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_reason text := private.require_reason(p_reason);
  r jsonb;
begin
  if p_amount is null or p_amount = 0 or abs(p_amount) > 10000000 then perform private.fail('INVALID_AMOUNT'); end if;
  r := private.admin_post_entry(v_admin, p_household_id, 'adjustment', p_amount, null, v_reason, p_idempotency_key);
  perform private.notify_household(p_household_id, 'adjustment_added', 'Khata adjusted',
    case when p_amount > 0 then 'Rs ' || private.fmt_money(p_amount) || ' was added to your khata.'
         else 'Rs ' || private.fmt_money(-p_amount) || ' was taken off your khata.' end || ' Reason: ' || v_reason);
  return r;
end $$;

create or replace function public.admin_set_opening_balance(
  p_household_id uuid, p_amount int, p_note text default null, p_idempotency_key uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  r jsonb;
begin
  if p_amount is null or p_amount = 0 or abs(p_amount) > 10000000 then perform private.fail('INVALID_AMOUNT'); end if;
  if exists (select 1 from public.ledger_entries where household_id = p_household_id and type = 'opening_balance'
             and status = 'posted' and reversed_at is null) then
    perform private.fail('OPENING_BALANCE_EXISTS');
  end if;
  r := private.admin_post_entry(v_admin, p_household_id, 'opening_balance', p_amount, null,
                                left('Opening balance from old khata' || coalesce(': ' || private.clean_text(p_note), ''), 300),
                                p_idempotency_key);
  perform private.notify_household(p_household_id, 'opening_balance_set', 'Previous balance added',
    'Your balance from the old khata was added: '
      || case when p_amount > 0 then 'Rs ' || private.fmt_money(p_amount) || ' due.'
              else 'Rs ' || private.fmt_money(-p_amount) || ' advance.' end);
  return r;
end $$;

-- ---------------------------------------------------------------- 5. registration race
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
  v_constraint text;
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
   order by (o.app_account_deleted_at is not null) desc, o.created_at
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
    get stacked diagnostics v_constraint = constraint_name;
    -- A double tap on "Submit" from this same account: the first request already registered it.
    if v_constraint = 'households_auth_user_id_key' then return public.get_my_profile(); end if;
    perform private.fail('PHONE_IN_USE');
  end;

  return public.get_my_profile();
end $$;

-- ---------------------------------------------------------------- 6. upload cap
-- Counted in a SECURITY DEFINER function: a policy on storage.objects may not query storage.objects itself.
-- Only ever describes the caller's own household.
create or replace function public.my_recent_proof_uploads() returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from storage.objects o
   where o.bucket_id = 'payment-proofs'
     and (storage.foldername(o.name))[1] = (select public.my_household_id())::text
     and o.created_at > now() - interval '24 hours'
$$;
revoke execute on function public.my_recent_proof_uploads() from public, anon;
grant execute on function public.my_recent_proof_uploads() to authenticated;

drop policy if exists proofs_insert_own on storage.objects;
create policy proofs_insert_own on storage.objects for insert to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and (storage.foldername(name))[1] = (
      select h.id::text from public.households h
      where h.auth_user_id = (select auth.uid()) and h.status in ('approved', 'suspended'))
    and (select public.my_recent_proof_uploads()) < 20
  );

-- ---------------------------------------------------------------- 7. housekeeping
-- Screenshots that may be deleted from Storage now: reviewed/withdrawn claims older than 90 days, and
-- uploads that were never attached to a claim within a day. The maintenance edge function deletes the
-- files, then confirms with service_mark_screenshots_deleted.
create or replace function public.service_expired_screenshots(p_limit int default 200) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.path), '[]'::jsonb) from (
    (select pc.screenshot_path as path from public.payment_claims pc
      where pc.screenshot_path is not null and pc.screenshot_deleted_at is null
        and pc.status in ('approved', 'rejected', 'withdrawn')
        and coalesce(pc.reviewed_at, pc.updated_at) < now() - interval '90 days'
      order by coalesce(pc.reviewed_at, pc.updated_at)
      limit least(greatest(coalesce(p_limit, 200), 1), 1000))
    union all
    (select o.name from storage.objects o
      where o.bucket_id = 'payment-proofs' and o.created_at < now() - interval '1 day'
        and not exists (select 1 from public.payment_claims pc where pc.screenshot_path = o.name)
      order by o.created_at
      limit least(greatest(coalesce(p_limit, 200), 1), 1000))
  ) x
$$;

create or replace function public.service_mark_screenshots_deleted(p_paths jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if p_paths is null or jsonb_typeof(p_paths) <> 'array' then perform private.fail('INVALID_INPUT'); end if;
  update public.payment_claims set screenshot_deleted_at = now()
   where screenshot_deleted_at is null
     and screenshot_path in (select jsonb_array_elements_text(p_paths));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke execute on function public.service_expired_screenshots(int), public.service_mark_screenshots_deleted(jsonb)
  from public, anon, authenticated;
grant execute on function public.service_expired_screenshots(int), public.service_mark_screenshots_deleted(jsonb)
  to service_role;

-- Generic "call one of our edge functions" (same secret as push). Never raises.
create or replace function private.kick_function(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return; end if;
  execute $q$select max(decrypted_secret) filter (where name = 'gts_functions_url'),
                    max(decrypted_secret) filter (where name = 'gts_push_secret')
               from vault.decrypted_secrets where name in ('gts_functions_url', 'gts_push_secret')$q$
    into v_url, v_secret;
  if v_url is null or v_secret is null then return; end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 5000)'
    using rtrim(v_url, '/') || '/' || p_name,
          jsonb_build_object('Content-Type', 'application/json', 'x-gts-secret', v_secret),
          '{}'::jsonb;
exception when others then
  raise warning 'kick_function(%) failed: %', p_name, sqlerrm;
end $$;

create or replace function private.kick_push() returns void
language sql security definer set search_path = '' as $$
  select private.kick_function('push')
$$;

do $outer$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- 03:15 PKT daily.
    perform cron.schedule('gts-maintenance', '15 22 * * *', $$select private.kick_function('maintenance')$$);
    perform cron.schedule('gts-old-notifications', '30 22 * * *',
      $$delete from public.notifications where created_at < now() - interval '180 days'$$);
  end if;
end
$outer$;
