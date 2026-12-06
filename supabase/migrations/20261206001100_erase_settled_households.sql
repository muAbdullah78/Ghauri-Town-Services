-- Erase households that were kept only because money was still owed when the resident deleted their app
-- account (outcome 'retained_dues'), once that is settled, as the privacy policy and /delete-account promise.
--
-- "Settled" means: nothing is owed (balance <= 0), no booking is still open, no claim is pending, and there
-- has been no money or booking activity for 30 days. The 30 days give the plant time to correct a wrongly
-- recorded payment, and keep a household that still orders by phone from being erased while it is served.
--
-- The personal data is erased exactly as an immediate deletion does it (private.delete_household_account).
-- Payment screenshots are removed from Storage by the nightly maintenance function, which now also lists
-- every screenshot that still belongs to a deleted household (this also retries any file the delete-account
-- function failed to remove).

-- ---------------------------------------------------------------- the erase step
create or replace function private.erase_settled_households(p_limit int default 500) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_cutoff timestamptz := private.now_ts() - interval '30 days';
  v_id uuid;
  v_n int := 0;
begin
  for v_id in
    select h.id from public.households h
     where h.app_account_deleted_at is not null
       and h.app_account_deleted_at < v_cutoff
       and h.auth_user_id is null
       and h.status in ('approved', 'suspended')
     order by h.app_account_deleted_at
  loop
    exit when v_n >= least(greatest(coalesce(p_limit, 500), 1), 5000);

    -- Lock the household first, then check everything again: an admin may be recording a payment or a
    -- booking for it right now.
    perform 1 from public.households
     where id = v_id and auth_user_id is null and status in ('approved', 'suspended')
     for update skip locked;
    continue when not found;

    continue when private.balance(v_id) > 0;
    continue when exists (select 1 from public.bookings b where b.household_id = v_id
                           and (b.status in ('booked', 'confirmed', 'dispatched') or b.updated_at >= v_cutoff));
    continue when exists (select 1 from public.ledger_entries e where e.household_id = v_id and e.created_at >= v_cutoff);
    continue when exists (select 1 from public.payment_claims pc where pc.household_id = v_id and pc.status = 'pending');

    update public.payment_claims set transaction_ref = null, note = null where household_id = v_id;
    update public.households set link_candidate_id = null where link_candidate_id = v_id;
    update public.households
       set status = 'deleted', name = 'Deleted household', phone = null, street = '-', house_number = '-',
           portion = null, admin_notes = null, link_candidate_id = null, suspension_reason = null
     where id = v_id;
    update public.invoices set household_snapshot = jsonb_build_object('name', 'Deleted household')
     where household_id = v_id;
    perform private.audit(null, 'system', 'account.erase_settled', 'household', v_id::text, '{}'::jsonb);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke execute on function private.erase_settled_households(int) from public, anon, authenticated;

-- ---------------------------------------------------------------- screenshots of deleted households
-- Same as before, plus: any screenshot still in Storage whose claim belongs to a deleted household.
-- Listed from storage.objects, so a file that is already gone is never listed again.
create or replace function public.service_expired_screenshots(p_limit int default 200) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.path), '[]'::jsonb) from (
    (select pc.screenshot_path as path from public.payment_claims pc
      where pc.screenshot_path is not null and pc.screenshot_deleted_at is null
        and pc.status in ('approved', 'rejected', 'withdrawn')
        and coalesce(pc.reviewed_at, pc.updated_at) < now() - interval '90 days'
      order by coalesce(pc.reviewed_at, pc.updated_at)
      limit least(greatest(coalesce(p_limit, 200), 1), 1000))
    union
    (select o.name from storage.objects o
      where o.bucket_id = 'payment-proofs' and o.created_at < now() - interval '1 day'
        and not exists (select 1 from public.payment_claims pc where pc.screenshot_path = o.name)
      order by o.created_at
      limit least(greatest(coalesce(p_limit, 200), 1), 1000))
    union
    (select o.name from storage.objects o
       join public.payment_claims pc on pc.screenshot_path = o.name
       join public.households h on h.id = pc.household_id
      where o.bucket_id = 'payment-proofs' and h.status = 'deleted'
      order by o.created_at
      limit least(greatest(coalesce(p_limit, 200), 1), 1000))
  ) x
$$;

revoke execute on function public.service_expired_screenshots(int) from public, anon, authenticated;
grant execute on function public.service_expired_screenshots(int) to service_role;

-- ---------------------------------------------------------------- schedule
do $outer$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- 03:00 PKT daily, just before gts-maintenance (03:15), which then removes the screenshots.
    perform cron.schedule('gts-erase-settled', '0 22 * * *', $$select private.erase_settled_households()$$);
  end if;
end
$outer$;
