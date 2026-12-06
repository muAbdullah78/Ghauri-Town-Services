-- Service announcements (plant-wide notices shown in the app) and the admin money overview.

-- ---------------------------------------------------------------- announcements
create table public.announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(btrim(title)) between 2 and 80),
  body        text not null check (length(btrim(body)) between 2 and 500),
  tone        text not null default 'info' check (tone in ('info', 'warning')),
  show_until  date not null,                 -- last day it is shown (Pakistan date, inclusive)
  notified    int  not null default 0,       -- residents who got a push / in-app notification
  created_at  timestamptz not null default now(),
  created_by  uuid,
  ended_at    timestamptz,                   -- taken down early by the plant
  ended_by    uuid
);
create index announcements_active_idx on public.announcements (show_until) where ended_at is null;

-- No client reads the table directly: residents and admins go through the functions below.
alter table public.announcements enable row level security;
revoke all on public.announcements from anon, authenticated;

-- Residents: notices that are live today, newest first.
create or replace function public.get_announcements() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  h public.households := private.require_household(array['approved', 'suspended']::public.household_status[]);
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'body', a.body, 'tone', a.tone,
        'show_until', a.show_until, 'created_at', a.created_at) order by a.created_at desc)
      from (select * from public.announcements
             where ended_at is null and show_until >= private.pk_today()
             order by created_at desc limit 5) a), '[]'::jsonb);
end $$;

create or replace function public.admin_create_announcement(
  p_title text, p_body text, p_tone text default 'info', p_show_until date default null, p_notify boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_title text := private.clean_text(p_title);
  v_body text := btrim(coalesce(p_body, ''));
  v_until date := coalesce(p_show_until, private.pk_today() + 1);
  a public.announcements;
  v_sent int := 0;
begin
  if v_title is null or length(v_title) not between 2 and 80 then perform private.fail('INVALID_TITLE'); end if;
  if length(v_body) not between 2 and 500 then perform private.fail('INVALID_MESSAGE'); end if;
  if coalesce(p_tone, '') not in ('info', 'warning') then perform private.fail('INVALID_INPUT'); end if;
  if v_until < private.pk_today() or v_until > private.pk_today() + 60 then perform private.fail('INVALID_RANGE'); end if;
  if (select count(*) from public.announcements where ended_at is null and show_until >= private.pk_today()) >= 5 then
    perform private.fail('TOO_MANY_ANNOUNCEMENTS');
  end if;

  insert into public.announcements (title, body, tone, show_until, created_by)
  values (v_title, v_body, p_tone, v_until, v_admin) returning * into a;

  if p_notify then
    -- One statement, so the push function is woken once for everyone.
    insert into public.notifications (user_id, household_id, kind, title, body, data)
    select h.auth_user_id, h.id, 'announcement', v_title, v_body, jsonb_build_object('announcement_id', a.id)
      from public.households h
     where h.auth_user_id is not null and h.status in ('approved', 'suspended');
    get diagnostics v_sent = row_count;
    update public.announcements set notified = v_sent where id = a.id returning * into a;
  end if;

  perform private.audit(v_admin, 'super_admin', 'announcement.create', 'announcement', a.id::text,
    jsonb_build_object('title', v_title, 'show_until', v_until, 'notified', v_sent));
  return to_jsonb(a);
end $$;

create or replace function public.admin_end_announcement(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  a public.announcements;
begin
  update public.announcements set ended_at = now(), ended_by = v_admin
   where id = p_id and ended_at is null returning * into a;
  if not found then
    select * into a from public.announcements where id = p_id;
    if not found then perform private.fail('NOT_FOUND'); end if;
    return to_jsonb(a);   -- already ended: nothing to do
  end if;
  perform private.audit(v_admin, 'super_admin', 'announcement.end', 'announcement', a.id::text, '{}'::jsonb);
  return to_jsonb(a);
end $$;

create or replace function public.admin_list_announcements(p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_admin uuid := private.require_admin();
begin
  return coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object(
        'live', a.ended_at is null and a.show_until >= private.pk_today()) order by a.created_at desc)
      from (select * from public.announcements order by created_at desc
             limit least(greatest(coalesce(p_limit, 30), 1), 100)) a), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- money overview
-- Collected vs owed, ageing of unpaid charges (oldest charges are treated as paid first), monthly trend,
-- dues by phase and household counts. Reversed entries and their reversals cancel out, so both are left out.
create or replace function public.admin_finance_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_today date := private.pk_today();
  v_month date := date_trunc('month', private.pk_today())::date;
  v_last date := (date_trunc('month', private.pk_today()) - interval '1 month')::date;
begin
  return (
    with live as (
      select e.id, e.household_id, e.type, e.amount, e.payment_method, e.entry_date
        from public.ledger_entries e
       where e.status = 'posted' and e.reversed_at is null and e.reverses_entry_id is null
    ),
    bal as (
      select household_id, sum(amount)::bigint as balance from public.ledger_entries
       where status = 'posted' group by household_id having sum(amount) <> 0
    ),
    charges as (
      select l.household_id, l.id, l.entry_date, l.amount, b.balance,
             sum(l.amount) over (partition by l.household_id order by l.entry_date desc, l.id desc
                                 rows between unbounded preceding and current row) as run
        from live l join bal b on b.household_id = l.household_id
       where b.balance > 0 and l.amount > 0
    ),
    unpaid as (
      select household_id, entry_date, least(amount, balance - (run - amount))::bigint as amount
        from charges where run - amount < balance
    ),
    oldest as (
      select household_id, min(entry_date) as oldest_unpaid from unpaid group by household_id
    ),
    months as (
      select (v_month - make_interval(months => g))::date as m from generate_series(0, 5) g
    )
    select jsonb_build_object(
      'today', v_today,
      'month', (select jsonb_build_object(
          'from', v_month,
          'billed', coalesce(sum(amount) filter (where type in ('delivery_charge', 'manual_charge')), 0),
          'collected', coalesce(-sum(amount) filter (where type = 'payment'), 0),
          'collected_cash', coalesce(-sum(amount) filter (where type = 'payment' and payment_method = 'cash'), 0),
          'collected_online', coalesce(-sum(amount) filter (where type = 'payment' and payment_method = 'online'), 0))
          from live where entry_date >= v_month),
      'last_month', (select jsonb_build_object(
          'from', v_last,
          'billed', coalesce(sum(amount) filter (where type in ('delivery_charge', 'manual_charge')), 0),
          'collected', coalesce(-sum(amount) filter (where type = 'payment'), 0))
          from live where entry_date >= v_last and entry_date < v_month),
      'deliveries', (select jsonb_build_object(
          'delivered', count(*) filter (where status = 'delivered'),
          'full', count(*) filter (where status = 'delivered' and tanker_type = 'full'),
          'half', count(*) filter (where status = 'delivered' and tanker_type = 'half'),
          'cancelled', count(*) filter (where status = 'cancelled'))
          from public.bookings where date >= v_month and date <= v_today),
      'trend', (select jsonb_agg(jsonb_build_object(
          'month', mo.m,
          'billed', coalesce((select sum(amount) from live where type in ('delivery_charge', 'manual_charge')
                               and entry_date >= mo.m and entry_date < (mo.m + interval '1 month')::date), 0),
          'collected', coalesce((select -sum(amount) from live where type = 'payment'
                               and entry_date >= mo.m and entry_date < (mo.m + interval '1 month')::date), 0))
          order by mo.m) from months mo),
      'outstanding', (select jsonb_build_object(
          'owed_total', coalesce(sum(balance) filter (where balance > 0), 0),
          'owed_households', count(*) filter (where balance > 0),
          'advance_total', coalesce(-sum(balance) filter (where balance < 0), 0),
          'advance_households', count(*) filter (where balance < 0))
          from bal),
      'aging', (select jsonb_build_object(
          'd0_30', coalesce(sum(amount) filter (where v_today - entry_date <= 30), 0),
          'd31_60', coalesce(sum(amount) filter (where v_today - entry_date between 31 and 60), 0),
          'd61_90', coalesce(sum(amount) filter (where v_today - entry_date between 61 and 90), 0),
          'd90_plus', coalesce(sum(amount) filter (where v_today - entry_date > 90), 0))
          from unpaid),
      'oldest_dues', coalesce((select jsonb_agg(x order by x.oldest_unpaid, x.balance desc) from (
          select h.id, h.name, h.phone, h.street, h.house_number, h.portion, p.name as phase_name, h.status,
                 h.auth_user_id is not null as has_app, b.balance, o.oldest_unpaid,
                 v_today - o.oldest_unpaid as days,
                 (select max(e.entry_date) from live e where e.household_id = h.id and e.type = 'payment') as last_payment_date
            from oldest o
            join bal b on b.household_id = o.household_id
            join public.households h on h.id = o.household_id
            join public.phases p on p.id = h.phase_id
           order by o.oldest_unpaid, b.balance desc
           limit 10) x), '[]'::jsonb),
      'by_phase', coalesce((select jsonb_agg(x order by x.owed desc, x.phase_name) from (
          select p.name as phase_name, count(*) as households, sum(b.balance)::bigint as owed
            from bal b join public.households h on h.id = b.household_id join public.phases p on p.id = h.phase_id
           where b.balance > 0 group by p.name) x), '[]'::jsonb),
      'households', (select jsonb_build_object(
          'approved', count(*) filter (where status = 'approved'),
          'suspended', count(*) filter (where status = 'suspended'),
          'pending', count(*) filter (where status = 'pending'),
          'without_app', count(*) filter (where status in ('approved', 'suspended') and auth_user_id is null),
          'new_this_month', count(*) filter (where status in ('approved', 'suspended')
                                              and (created_at at time zone 'Asia/Karachi')::date >= v_month))
          from public.households)
    )
  );
end $$;

-- ---------------------------------------------------------------- permissions
revoke execute on function
  public.get_announcements(), public.admin_create_announcement(text, text, text, date, boolean),
  public.admin_end_announcement(uuid), public.admin_list_announcements(int), public.admin_finance_overview()
  from public, anon;
grant execute on function
  public.get_announcements(), public.admin_create_announcement(text, text, text, date, boolean),
  public.admin_end_announcement(uuid), public.admin_list_announcements(int), public.admin_finance_overview()
  to authenticated;
