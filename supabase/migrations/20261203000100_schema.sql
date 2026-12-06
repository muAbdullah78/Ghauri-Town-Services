-- Ghauri Town Services — core schema.
-- Conventions (see docs/PLAN.md):
--   * Money = whole rupees (integer). Ledger sign: + resident owes plant, - paid / credit.
--   * All business dates are Asia/Karachi. Timestamps are timestamptz.
--   * Clients never write tables directly; all writes go through SECURITY DEFINER functions.

create schema if not exists private;

-- ---------------------------------------------------------------- enums
create type public.household_status as enum ('pending', 'approved', 'rejected', 'suspended', 'deleted');
create type public.tanker_type      as enum ('full', 'half');
create type public.booking_status   as enum ('booked', 'confirmed', 'dispatched', 'delivered', 'cancelled');
create type public.payment_method   as enum ('cash', 'online');
create type public.claim_status     as enum ('pending', 'approved', 'rejected', 'withdrawn');
create type public.ledger_type      as enum ('delivery_charge', 'payment', 'manual_charge', 'adjustment', 'opening_balance');
create type public.entry_status     as enum ('posted', 'void');
create type public.day_status       as enum ('open', 'paused');

-- ---------------------------------------------------------------- plant config (singleton)
create table public.plant_config (
  id                                  smallint primary key default 1 check (id = 1),
  plant_name                          text not null default 'Ghauri Town Services'
                                        check (length(btrim(plant_name)) between 1 and 80),
  plant_phone                         text check (plant_phone is null or plant_phone ~ '^\+92[0-9]{9,10}$'),
  default_capacity                    int  not null default 100 check (default_capacity between 0 and 1000),
  default_start_time                  time not null default '07:00',
  default_minutes_per_delivery        int  not null default 45 check (default_minutes_per_delivery between 1 and 240),
  default_vehicles                    int  not null default 10 check (default_vehicles between 1 and 50),
  default_cutoff_time                 time not null default '18:00',
  max_bookings_per_household_per_day  int  not null default 2 check (max_bookings_per_household_per_day between 0 and 50),
  booking_horizon_days                int  not null default 7 check (booking_horizon_days between 0 and 30),
  wa_template_confirm                 text not null default
    'Assalam o Alaikum {name}, this is {plant}. Your {tanker} tanker booking #{queue} for {date} (approx. {window}) is in our queue. Please reply YES to confirm you still need it.',
  wa_template_dispatched              text not null default
    'Assalam o Alaikum {name}, your {tanker} tanker (booking #{queue}) is on the way. Approx. arrival {window}. - {plant}',
  wa_template_delivered               text not null default
    'Assalam o Alaikum {name}, your {tanker} tanker (booking #{queue}) has been delivered. Charge: Rs {price}. Current balance: Rs {balance}. Thank you - {plant}',
  invoice_prefix                      text not null default 'GTS' check (invoice_prefix ~ '^[A-Z0-9]{1,8}$'),
  updated_by                          uuid,
  updated_at                          timestamptz not null default now(),
  check (length(wa_template_confirm) between 1 and 1000),
  check (length(wa_template_dispatched) between 1 and 1000),
  check (length(wa_template_delivered) between 1 and 1000)
);

-- ---------------------------------------------------------------- phases (admin managed, per-phase prices)
create table public.phases (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 40),
  name_key    text generated always as (lower(regexp_replace(name, '\s+', '', 'g'))) stored,
  sort_order  int  not null default 0,
  active      boolean not null default true,
  full_price  int check (full_price is null or full_price between 1 and 1000000),
  half_price  int check (half_price is null or half_price between 1 and 1000000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint phases_name_key_unique unique (name_key)
);

-- ---------------------------------------------------------------- admins
create table public.admins (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  email          text not null,
  role           text not null default 'super_admin' check (role = 'super_admin'),
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  last_login_at  timestamptz
);

-- ---------------------------------------------------------------- households
create table public.households (
  id                      uuid primary key default gen_random_uuid(),
  auth_user_id            uuid unique references auth.users(id) on delete set null,
  name                    text not null check (length(btrim(name)) between 2 and 80),
  phone                   text check (phone is null or phone ~ '^\+923[0-9]{9}$'),
  phase_id                uuid not null references public.phases(id),
  street                  text not null check (length(btrim(street)) between 1 and 40),
  house_number            text not null check (length(btrim(house_number)) between 1 and 20),
  portion                 text check (portion is null or length(btrim(portion)) between 1 and 30),
  address_key             text not null default '',
  status                  public.household_status not null default 'pending',
  source                  text not null check (source in ('app', 'admin')),
  link_candidate_id       uuid references public.households(id) on delete set null,
  admin_notes             text check (admin_notes is null or length(admin_notes) <= 500),
  submitted_at            timestamptz not null default now(),
  approved_by             uuid,
  approved_at             timestamptz,
  rejection_reason        text,
  suspended_at            timestamptz,
  suspension_reason       text,
  app_account_deleted_at  timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint households_phone_required check (status = 'deleted' or phone is not null)
);
-- One active app account per phone number.
create unique index households_phone_app_unique on public.households (phone)
  where auth_user_id is not null and status in ('pending', 'approved', 'suspended');
-- One offline (admin-created) household per phone number. Households kept only because the app account
-- was deleted with dues outstanding are excluded, so they can never block a deletion or a new registration.
create unique index households_phone_offline_unique on public.households (phone)
  where auth_user_id is null and status in ('approved', 'suspended') and app_account_deleted_at is null;
create index households_status_idx on public.households (status);
create index households_address_key_idx on public.households (address_key);

-- ---------------------------------------------------------------- push device tokens
create table public.device_tokens (
  token       text primary key check (length(token) between 10 and 4096),
  user_id     uuid not null references auth.users(id) on delete cascade,
  platform    text not null default 'android' check (platform in ('android', 'ios', 'web')),
  updated_at  timestamptz not null default now()
);
create index device_tokens_user_idx on public.device_tokens (user_id);

-- ---------------------------------------------------------------- day plans
create table public.day_plans (
  date                  date primary key,
  capacity              int  not null check (capacity between 0 and 1000),
  start_time            time not null,
  minutes_per_delivery  int  not null check (minutes_per_delivery between 1 and 240),
  vehicles              int  not null default 1 check (vehicles between 1 and 50),
  cutoff_at             timestamptz not null,
  status                public.day_status not null default 'open',
  booked_count          int  not null default 0 check (booked_count >= 0),
  last_queue_number     int  not null default 0 check (last_queue_number >= 0),
  note                  text check (note is null or length(note) <= 200),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  updated_by            uuid,
  check (booked_count <= last_queue_number)
);

-- Per-day price override for a phase (absent row = use the phase's default price).
create table public.day_phase_prices (
  date        date not null references public.day_plans(date) on delete cascade,
  phase_id    uuid not null references public.phases(id) on delete cascade,
  full_price  int  not null check (full_price between 1 and 1000000),
  half_price  int  not null check (half_price between 1 and 1000000),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  primary key (date, phase_id)
);

-- ---------------------------------------------------------------- bookings
create table public.bookings (
  id               uuid primary key default gen_random_uuid(),
  household_id     uuid not null references public.households(id),
  date             date not null references public.day_plans(date),
  queue_number     int  not null check (queue_number > 0),
  tanker_type      public.tanker_type not null,
  price            int  not null check (price between 0 and 1000000),
  status           public.booking_status not null default 'booked',
  created_via      text not null check (created_via in ('app', 'admin')),
  created_by       uuid,
  idempotency_key  uuid not null,
  note             text check (note is null or length(note) <= 300),
  created_at       timestamptz not null default now(),
  confirmed_at     timestamptz,
  dispatched_at    timestamptz,
  delivered_at     timestamptz,
  cancelled_at     timestamptz,
  cancelled_by     uuid,
  cancel_reason    text check (cancel_reason is null or length(cancel_reason) <= 300),
  updated_at       timestamptz not null default now(),
  constraint bookings_queue_unique unique (date, queue_number),
  constraint bookings_idempotency_unique unique (household_id, idempotency_key)
);
create index bookings_household_date_idx on public.bookings (household_id, date desc);
create index bookings_date_status_idx on public.bookings (date, status);

-- ---------------------------------------------------------------- payment claims
create table public.payment_claims (
  id                uuid primary key default gen_random_uuid(),
  household_id      uuid not null references public.households(id),
  booking_id        uuid references public.bookings(id),
  method            public.payment_method not null,
  amount            int  not null check (amount between 1 and 10000000),
  transaction_ref   text check (transaction_ref is null or length(transaction_ref) between 1 and 64),
  screenshot_path   text check (screenshot_path is null or length(screenshot_path) <= 300),
  screenshot_deleted_at timestamptz,
  note              text check (note is null or length(note) <= 300),
  status            public.claim_status not null default 'pending',
  approved_amount   int,
  idempotency_key   uuid not null,
  submitted_at      timestamptz not null default now(),
  reviewed_by       uuid,
  reviewed_at       timestamptz,
  rejection_reason  text check (rejection_reason is null or length(rejection_reason) <= 300),
  review_note       text check (review_note is null or length(review_note) <= 300),
  updated_at        timestamptz not null default now(),
  constraint payment_claims_idempotency_unique unique (household_id, idempotency_key),
  constraint payment_claims_approved_amount_valid check (
    (status = 'approved' and approved_amount between 1 and amount)
    or (status <> 'approved' and approved_amount is null)
  )
);
create unique index payment_claims_screenshot_unique on public.payment_claims (screenshot_path)
  where screenshot_path is not null;
create index payment_claims_household_idx on public.payment_claims (household_id, submitted_at desc);
create index payment_claims_status_idx on public.payment_claims (status, submitted_at);
create index payment_claims_ref_idx on public.payment_claims (lower(transaction_ref)) where transaction_ref is not null;

-- ---------------------------------------------------------------- ledger (khata)
create table public.ledger_entries (
  id                 uuid primary key default gen_random_uuid(),
  household_id       uuid not null references public.households(id),
  type               public.ledger_type not null,
  amount             bigint not null check (amount <> 0),
  payment_method     public.payment_method,
  description        text not null check (length(btrim(description)) between 1 and 300),
  booking_id         uuid references public.bookings(id),
  payment_claim_id   uuid references public.payment_claims(id),
  reverses_entry_id  uuid references public.ledger_entries(id),
  entry_date         date not null,
  status             public.entry_status not null default 'posted',
  reversed_at        timestamptz,
  void_reason        text check (void_reason is null or length(void_reason) <= 300),
  voided_by          uuid,
  voided_at          timestamptz,
  idempotency_key    uuid unique,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  constraint ledger_sign_valid check (
       (type in ('delivery_charge', 'manual_charge') and amount > 0 and payment_method is null)
    or (type = 'payment' and amount < 0 and payment_method is not null)
    or (type in ('adjustment', 'opening_balance') and payment_method is null)
  ),
  constraint ledger_void_consistent check (
    (status = 'void' and voided_at is not null and void_reason is not null)
    or (status = 'posted' and voided_at is null)
  )
);
-- A delivered booking can be charged at most once (double taps can never double-bill).
create unique index ledger_one_delivery_charge on public.ledger_entries (booking_id)
  where type = 'delivery_charge' and status = 'posted' and reversed_at is null;
-- A claim can create at most one payment.
create unique index ledger_one_payment_per_claim on public.ledger_entries (payment_claim_id)
  where type = 'payment' and status = 'posted' and reversed_at is null;
-- At most one live opening balance per household.
create unique index ledger_one_opening_balance on public.ledger_entries (household_id)
  where type = 'opening_balance' and status = 'posted' and reversed_at is null;
create index ledger_household_date_idx on public.ledger_entries (household_id, entry_date, created_at);
create index ledger_type_date_idx on public.ledger_entries (type, entry_date);

-- ---------------------------------------------------------------- invoices (immutable snapshots)
create table public.invoices (
  id                  uuid primary key default gen_random_uuid(),
  household_id        uuid not null references public.households(id),
  month               date not null check (extract(day from month) = 1),
  seq                 int  not null check (seq > 0),
  invoice_number      text not null unique,
  opening_balance     bigint not null,
  charges_total       bigint not null,
  payments_total      bigint not null,
  adjustments_total   bigint not null,
  closing_balance     bigint not null,
  items               jsonb not null,
  household_snapshot  jsonb not null,
  plant_snapshot      jsonb not null,
  generated_at        timestamptz not null default now(),
  generated_by        uuid,
  constraint invoices_one_per_month unique (household_id, month),
  constraint invoices_seq_unique unique (month, seq),
  constraint invoices_totals_consistent check (
    closing_balance = opening_balance + charges_total - payments_total + adjustments_total
  )
);
create index invoices_month_idx on public.invoices (month);

-- ---------------------------------------------------------------- audit log (append only)
create table public.audit_log (
  id             bigint generated always as identity primary key,
  actor_user_id  uuid,
  actor_role     text not null check (actor_role in ('super_admin', 'resident', 'system')),
  action         text not null,
  entity_type    text not null,
  entity_id      text,
  metadata       jsonb not null default '{}'::jsonb,
  ip             text,
  user_agent     text,
  created_at     timestamptz not null default now()
);
create index audit_log_created_idx on public.audit_log (created_at desc);
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id);

-- ---------------------------------------------------------------- notifications (in-app list + push outbox)
create table public.notifications (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references auth.users(id) on delete cascade,
  household_id   uuid references public.households(id) on delete cascade,
  kind           text not null,
  title          text not null,
  body           text not null,
  data           jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  read_at        timestamptz,
  push_status    text not null default 'pending' check (push_status in ('pending', 'sent', 'failed', 'skipped')),
  push_attempts  int  not null default 0,
  push_error     text
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_push_pending_idx on public.notifications (created_at) where push_status = 'pending';

-- ---------------------------------------------------------------- account deletions (record of requests)
create table public.account_deletions (
  id                  uuid primary key default gen_random_uuid(),
  household_id        uuid references public.households(id) on delete set null,
  user_id             uuid not null,
  outcome             text not null check (outcome in ('anonymised', 'retained_dues', 'removed_unapproved', 'no_household')),
  balance_at_request  bigint,
  requested_at        timestamptz not null default now()
);
