-- Row Level Security, privileges, storage bucket and seed data.
-- Principle: clients may only SELECT their own rows; every write goes through a SECURITY DEFINER function.

-- ---------------------------------------------------------------- RLS on every table
alter table public.plant_config      enable row level security;
alter table public.phases            enable row level security;
alter table public.admins            enable row level security;
alter table public.households        enable row level security;
alter table public.device_tokens     enable row level security;
alter table public.day_plans         enable row level security;
alter table public.day_phase_prices  enable row level security;
alter table public.bookings          enable row level security;
alter table public.payment_claims    enable row level security;
alter table public.ledger_entries    enable row level security;
alter table public.invoices          enable row level security;
alter table public.audit_log         enable row level security;
alter table public.notifications     enable row level security;
alter table public.account_deletions enable row level security;

-- ---------------------------------------------------------------- table privileges
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated, public;

grant select on public.plant_config, public.admins, public.day_plans, public.bookings,
                public.payment_claims, public.ledger_entries, public.invoices, public.audit_log,
                public.notifications, public.account_deletions
  to authenticated;
-- Households: admin-only columns (admin_notes, link_candidate_id, approved_by) are never readable directly,
-- not even by the household itself. Admin screens read households through admin_* functions.
grant select (id, auth_user_id, name, phone, phase_id, street, house_number, portion, status, source,
              submitted_at, approved_at, rejection_reason, suspended_at, suspension_reason,
              app_account_deleted_at, created_at, updated_at)
  on public.households to authenticated;
-- Phase prices are not readable directly (residents see only their own phase's price via get_calendar).
grant select (id, name, sort_order, active) on public.phases to authenticated;

-- ---------------------------------------------------------------- policies (SELECT only)
create policy config_read on public.plant_config for select to authenticated using (true);
create policy phases_read on public.phases for select to authenticated using (true);
create policy day_plans_read on public.day_plans for select to authenticated using (true);

create policy admins_read on public.admins for select to authenticated using ((select public.is_admin()));
create policy audit_read on public.audit_log for select to authenticated using ((select public.is_admin()));
create policy deletions_read on public.account_deletions for select to authenticated using ((select public.is_admin()));

create policy households_read on public.households for select to authenticated
  using (auth_user_id = (select auth.uid()) or (select public.is_admin()));
create policy bookings_read on public.bookings for select to authenticated
  using (household_id = (select public.my_household_id()) or (select public.is_admin()));
create policy claims_read on public.payment_claims for select to authenticated
  using (household_id = (select public.my_household_id()) or (select public.is_admin()));
create policy ledger_read on public.ledger_entries for select to authenticated
  using (household_id = (select public.my_household_id()) or (select public.is_admin()));
create policy invoices_read on public.invoices for select to authenticated
  using (household_id = (select public.my_household_id()) or (select public.is_admin()));
create policy notifications_read on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
-- device_tokens, day_phase_prices: no client access at all (RLS on, no policy).

-- ---------------------------------------------------------------- function privileges
revoke all on schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.is_admin(), public.my_household_id(),
  -- resident
  public.register_household(text, text, uuid, text, text, text), public.get_my_profile(), public.get_calendar(),
  public.create_booking(date, public.tanker_type, int, uuid), public.cancel_booking(uuid, text),
  public.get_my_bookings(text, int, int),
  public.submit_payment_claim(public.payment_method, int, text, text, uuid, text, uuid),
  public.withdraw_payment_claim(uuid), public.get_my_khata(),
  public.register_device_token(text, text), public.unregister_device_token(text), public.mark_notifications_read(bigint[]),
  -- admin (each checks the admins table itself)
  public.admin_dashboard(), public.admin_list_households(public.household_status, text, int, int),
  public.admin_get_household(uuid), public.admin_approve_household(uuid, uuid), public.admin_reject_household(uuid, text),
  public.admin_suspend_household(uuid, text), public.admin_reactivate_household(uuid),
  public.admin_create_household(text, text, uuid, text, text, text, text),
  public.admin_update_household(uuid, text, text, uuid, text, text, text, text),
  public.admin_get_phases(), public.admin_upsert_phase(uuid, text, int, boolean, int, int),
  public.admin_update_config(jsonb),
  public.admin_get_day_plans(),
  public.admin_update_day_plan(date, int, time, int, int, timestamptz, public.day_status, text, timestamptz),
  public.admin_set_day_phase_price(date, uuid, int, int),
  public.admin_create_booking(uuid, date, public.tanker_type, int, boolean, text, uuid),
  public.admin_set_booking_status(uuid, public.booking_status, int, text), public.admin_cancel_booking(uuid, text),
  public.admin_get_dispatch_queue(date),
  public.admin_list_claims(public.claim_status, int, int), public.admin_approve_claim(uuid, int, text),
  public.admin_reject_claim(uuid, text),
  public.admin_record_payment(uuid, int, public.payment_method, text, text, uuid),
  public.admin_add_manual_charge(uuid, int, text, uuid), public.admin_add_adjustment(uuid, int, text, uuid),
  public.admin_set_opening_balance(uuid, int, text, uuid), public.admin_void_entry(uuid, text),
  public.admin_generate_invoices(date), public.admin_list_invoices(date),
  public.admin_report(date, date), public.admin_report_outstanding()
to authenticated;

-- Account deletion is performed by the edge function with the service role only.
grant usage on schema private to service_role;
grant execute on function private.delete_household_account(uuid) to service_role;

-- ---------------------------------------------------------------- storage: private payment proofs
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

-- Residents (approved or suspended) may upload only into their own folder: <household_id>/<file>.
create policy proofs_insert_own on storage.objects for insert to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and (storage.foldername(name))[1] = (
      select h.id::text from public.households h
      where h.auth_user_id = (select auth.uid()) and h.status in ('approved', 'suspended'))
  );
-- Residents may view their own proofs; the admin may view all. Nobody can update or delete via the API.
create policy proofs_read on storage.objects for select to authenticated
  using (
    bucket_id = 'payment-proofs'
    and ((storage.foldername(name))[1] = (select public.my_household_id())::text or (select public.is_admin()))
  );

-- ---------------------------------------------------------------- seed data
insert into public.plant_config (id) values (1) on conflict (id) do nothing;

insert into public.phases (name, sort_order)
select v.name, v.ord from (values
  ('Phase 1', 10), ('Phase 2', 20), ('Phase 3', 30), ('Phase 4', 40), ('Phase 4A', 45),
  ('Phase 5', 50), ('Phase 5A', 55), ('Phase 6', 60), ('Phase 7', 70), ('Phase 8', 80)
) as v(name, ord)
on conflict (name_key) do nothing;
