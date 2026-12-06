-- Monthly invoices, reports, account deletion.

-- ---------------------------------------------------------------- invoices
-- Generates one immutable invoice per household for a finished month. Idempotent: existing invoices are
-- skipped. Households with no entries in the month and a zero opening balance get no invoice.
create or replace function private.generate_invoices(p_month date, p_actor uuid) returns int
language plpgsql set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_next date := (date_trunc('month', p_month) + interval '1 month')::date;
  c public.plant_config := private.config();
  v_seq int;
  v_created int := 0;
  r record;
begin
  if v_month is null then perform private.fail('INVALID_INPUT'); end if;
  if v_month >= date_trunc('month', private.pk_today())::date then perform private.fail('MONTH_NOT_FINISHED'); end if;
  perform pg_advisory_xact_lock(hashtext('invoices:' || v_month::text));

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
    insert into public.invoices (household_id, month, seq, invoice_number, opening_balance, charges_total, payments_total,
                                 adjustments_total, closing_balance, items, household_snapshot, plant_snapshot, generated_by)
    values (r.id, v_month, v_seq, c.invoice_prefix || '-' || to_char(v_month, 'YYYYMM') || '-' || lpad(v_seq::text, 4, '0'),
            r.opening, r.charges, r.payments, r.adjustments, r.opening + r.charges - r.payments + r.adjustments, r.items,
            jsonb_build_object('name', r.name, 'phone', r.phone, 'street', r.street, 'house_number', r.house_number,
                               'portion', r.portion, 'phase_name', (select p.name from public.phases p where p.id = r.phase_id)),
            jsonb_build_object('name', c.plant_name, 'phone', c.plant_phone),
            p_actor);
    v_created := v_created + 1;
    perform private.notify_household(r.id, 'invoice_ready', 'Invoice ready',
      'Your invoice for ' || to_char(v_month, 'FMMonth YYYY') || ' is ready. Total due: Rs '
        || private.fmt_money(r.opening + r.charges - r.payments + r.adjustments) || '.',
      jsonb_build_object('month', v_month));
  end loop;

  perform private.audit(p_actor, case when p_actor is null then 'system' else 'super_admin' end,
                        'invoice.generate', 'invoice_month', v_month::text, jsonb_build_object('created', v_created));
  return v_created;
end $$;

create or replace function public.admin_generate_invoices(p_month date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_admin uuid := private.require_admin();
begin
  return jsonb_build_object('month', date_trunc('month', p_month)::date,
                            'created', private.generate_invoices(p_month, v_admin));
end $$;

-- Called by the monthly cron job: invoices for the previous month.
create or replace function private.generate_previous_month_invoices() returns int
language sql set search_path = '' as $$
  select private.generate_invoices((date_trunc('month', private.pk_today()) - interval '1 month')::date, null)
$$;

create or replace function public.admin_list_invoices(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_admin uuid := private.require_admin();
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', i.id, 'household_id', i.household_id, 'invoice_number', i.invoice_number, 'month', i.month,
      'name', i.household_snapshot ->> 'name', 'phone', i.household_snapshot ->> 'phone',
      'opening_balance', i.opening_balance, 'charges_total', i.charges_total, 'payments_total', i.payments_total,
      'adjustments_total', i.adjustments_total, 'closing_balance', i.closing_balance, 'generated_at', i.generated_at
    ) order by i.seq)
    from public.invoices i where i.month = date_trunc('month', p_month)::date), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- reports
create or replace function public.admin_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_admin uuid := private.require_admin();
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then perform private.fail('INVALID_RANGE'); end if;
  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    -- Deliveries by delivery date (Karachi) and tanker type.
    'deliveries', coalesce((select jsonb_agg(x order by x.day) from (
        select (b.delivered_at at time zone 'Asia/Karachi')::date as day,
               count(*) filter (where b.tanker_type = 'full') as full_count,
               count(*) filter (where b.tanker_type = 'half') as half_count,
               count(*) as total_count,
               sum(b.price) as amount
        from public.bookings b
        where b.status = 'delivered' and (b.delivered_at at time zone 'Asia/Karachi')::date between p_from and p_to
        group by 1) x), '[]'::jsonb),
    -- Money received (approved / recorded payments, excluding voided or reversed ones), by date and method.
    'payments', coalesce((select jsonb_agg(x order by x.day) from (
        select e.entry_date as day,
               coalesce(-sum(e.amount) filter (where e.payment_method = 'cash'), 0) as cash,
               coalesce(-sum(e.amount) filter (where e.payment_method = 'online'), 0) as online,
               -sum(e.amount) as total
        from public.ledger_entries e
        where e.type = 'payment' and e.status = 'posted' and e.reversed_at is null
          and e.entry_date between p_from and p_to
        group by 1) x), '[]'::jsonb),
    'totals', (select jsonb_build_object(
        'delivered_count', count(*), 'delivered_amount', coalesce(sum(b.price), 0))
        from public.bookings b where b.status = 'delivered'
          and (b.delivered_at at time zone 'Asia/Karachi')::date between p_from and p_to),
    'payment_totals', (select jsonb_build_object(
        'cash', coalesce(-sum(e.amount) filter (where e.payment_method = 'cash'), 0),
        'online', coalesce(-sum(e.amount) filter (where e.payment_method = 'online'), 0))
        from public.ledger_entries e where e.type = 'payment' and e.status = 'posted' and e.reversed_at is null
          and e.entry_date between p_from and p_to)
  );
end $$;

create or replace function public.admin_report_outstanding() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_admin uuid := private.require_admin();
begin
  return coalesce((select jsonb_agg(x order by x.balance desc) from (
      select h.id, h.name, h.phone, h.street, h.house_number, h.portion, p.name as phase_name, h.status,
             h.auth_user_id is not null as has_app, s.balance,
             (select max(e.entry_date) from public.ledger_entries e
               where e.household_id = h.id and e.type = 'payment' and e.status = 'posted') as last_payment_date
      from (select household_id, sum(amount)::bigint as balance from public.ledger_entries
            where status = 'posted' group by household_id having sum(amount) <> 0) s
      join public.households h on h.id = s.household_id
      join public.phases p on p.id = h.phase_id
    ) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- account deletion
-- Called ONLY by the delete-account edge function (service role) after it verified the user's JWT.
-- Returns screenshot paths that the edge function must delete from Storage (SQL must not delete objects).
create or replace function private.delete_household_account(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  h public.households;
  v_balance bigint;
  v_outcome text;
  v_paths text[];
  b record;
begin
  if p_user_id is null then perform private.fail('INVALID_INPUT'); end if;
  if exists (select 1 from public.admins where user_id = p_user_id) then
    perform private.fail('ADMIN_ACCOUNT');   -- admin accounts are never deleted through the resident flow
  end if;
  delete from public.device_tokens where user_id = p_user_id;

  select * into h from public.households where auth_user_id = p_user_id for update;
  if not found then
    insert into public.account_deletions (user_id, outcome) values (p_user_id, 'no_household');
    return jsonb_build_object('outcome', 'no_household', 'screenshot_paths', '[]'::jsonb);
  end if;

  if h.status in ('pending', 'rejected') then
    -- Never approved: no bookings, claims or ledger exist. Remove completely.
    delete from public.notifications where household_id = h.id;
    update public.households set link_candidate_id = null where link_candidate_id = h.id;
    delete from public.households where id = h.id;
    insert into public.account_deletions (user_id, outcome) values (p_user_id, 'removed_unapproved');
    perform private.audit(p_user_id, 'resident', 'account.delete', 'household', h.id::text,
                          jsonb_build_object('outcome', 'removed_unapproved'));
    return jsonb_build_object('outcome', 'removed_unapproved', 'screenshot_paths', '[]'::jsonb);
  end if;

  -- Cancel upcoming bookings that are not on the way yet (day rows locked in date order).
  for b in select bk.id, bk.date from public.bookings bk
           where bk.household_id = h.id and bk.status in ('booked', 'confirmed') and bk.date >= private.pk_today()
           order by bk.date, bk.queue_number loop
    perform 1 from public.day_plans where date = b.date for update;
    update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = p_user_id,
                               cancel_reason = 'Account deleted by resident'
     where id = b.id and status in ('booked', 'confirmed');
    if found then update public.day_plans set booked_count = booked_count - 1 where date = b.date; end if;
  end loop;

  update public.payment_claims set status = 'withdrawn' where household_id = h.id and status = 'pending';
  delete from public.notifications where household_id = h.id;

  v_balance := private.balance(h.id);
  if v_balance <= 0 and not exists (select 1 from public.bookings where household_id = h.id and status = 'dispatched') then
    select coalesce(array_agg(screenshot_path), '{}') into v_paths from public.payment_claims
     where household_id = h.id and screenshot_path is not null and screenshot_deleted_at is null;
    update public.payment_claims set screenshot_deleted_at = now(), transaction_ref = null, note = null
     where household_id = h.id;
    update public.households
       set auth_user_id = null, status = 'deleted', name = 'Deleted household', phone = null,
           street = '-', house_number = '-', portion = null, admin_notes = null, link_candidate_id = null,
           app_account_deleted_at = now()
     where id = h.id;
    update public.invoices set household_snapshot = jsonb_build_object('name', 'Deleted household')
     where household_id = h.id;
    v_outcome := 'anonymised';
  else
    -- Dues outstanding: the app login is removed, the debt record is kept (disclosed in the privacy policy).
    v_paths := '{}';
    -- (households_phone_offline_unique ignores these rows, so a same-phone offline household can't block this.)
    update public.households set auth_user_id = null, app_account_deleted_at = now(), link_candidate_id = null
     where id = h.id;
    v_outcome := 'retained_dues';
  end if;

  insert into public.account_deletions (household_id, user_id, outcome, balance_at_request)
  values (h.id, p_user_id, v_outcome, v_balance);
  perform private.audit(p_user_id, 'resident', 'account.delete', 'household', h.id::text,
                        jsonb_build_object('outcome', v_outcome, 'balance', v_balance));
  return jsonb_build_object('outcome', v_outcome, 'balance', v_balance, 'screenshot_paths', to_jsonb(v_paths));
end $$;
