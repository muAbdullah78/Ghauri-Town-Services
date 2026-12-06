-- Service-only API used by the edge functions (called with the service role; never by app or web clients).
--   service_delete_account   -> delete-account function
--   service_claim_push_batch -> push function: lease pending notifications with their device tokens
--   service_finish_push      -> push function: record results and drop dead tokens
-- Plus a trigger + sweep that wake the push function through pg_net (Supabase only; skipped elsewhere).

alter table public.notifications add column if not exists push_claimed_at timestamptz;

-- ---------------------------------------------------------------- account deletion
create or replace function public.service_delete_account(p_user_id uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select private.delete_household_account(p_user_id)
$$;

-- ---------------------------------------------------------------- push outbox
-- Leases up to p_limit pending notifications for 2 minutes so parallel runs never send the same one twice.
-- Stale (older than 1 day) notifications and users without devices are marked 'skipped' (they still show
-- in the in-app list); after 5 attempts a notification is 'failed'.
create or replace function public.service_claim_push_batch(p_limit int default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_items jsonb;
begin
  update public.notifications set push_status = 'skipped', push_error = 'expired'
   where push_status = 'pending' and created_at < now() - interval '1 day';

  update public.notifications n set push_status = 'skipped', push_error = 'no device'
   where n.push_status = 'pending'
     and not exists (select 1 from public.device_tokens t where t.user_id = n.user_id);

  with picked as (
    select n.id from public.notifications n
     where n.push_status = 'pending'
       and (n.push_claimed_at is null or n.push_claimed_at < now() - interval '2 minutes')
     order by n.created_at
     limit least(greatest(coalesce(p_limit, 50), 1), 200)
     for update skip locked
  ), claimed as (
    update public.notifications n
       set push_claimed_at = now(), push_attempts = n.push_attempts + 1
      from picked where n.id = picked.id
    returning n.id, n.user_id, n.kind, n.title, n.body, n.data, n.push_attempts
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'kind', c.kind, 'title', c.title, 'body', c.body, 'data', c.data, 'attempt', c.push_attempts,
           'tokens', (select coalesce(jsonb_agg(t.token), '[]'::jsonb) from public.device_tokens t where t.user_id = c.user_id)
         ) order by c.id), '[]'::jsonb)
    into v_items
    from claimed c;
  return v_items;
end $$;

-- p_results: [{ "id": 1, "status": "sent"|"retry"|"failed", "error": "...", "invalid_tokens": ["..."] }]
create or replace function public.service_finish_push(p_results jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
begin
  if p_results is null or jsonb_typeof(p_results) <> 'array' then perform private.fail('INVALID_INPUT'); end if;
  for r in select value from jsonb_array_elements(p_results) loop
    if r ? 'invalid_tokens' and jsonb_typeof(r -> 'invalid_tokens') = 'array' then
      delete from public.device_tokens
       where token in (select jsonb_array_elements_text(r -> 'invalid_tokens'));
    end if;
    update public.notifications n
       set push_status = case
             when r ->> 'status' = 'sent' then 'sent'
             when r ->> 'status' = 'failed' or n.push_attempts >= 5 then 'failed'
             else 'pending' end,
           push_error = left(r ->> 'error', 300),
           -- a retry becomes claimable again after a short back-off
           push_claimed_at = case when r ->> 'status' = 'retry' then now() - interval '90 seconds' else n.push_claimed_at end
     where n.id = (r ->> 'id')::bigint and n.push_status = 'pending';
  end loop;
end $$;

revoke execute on function public.service_delete_account(uuid), public.service_claim_push_batch(int),
                           public.service_finish_push(jsonb) from public, anon, authenticated;
grant execute on function public.service_delete_account(uuid), public.service_claim_push_batch(int),
                          public.service_finish_push(jsonb) to service_role;

-- ---------------------------------------------------------------- waking the push function
-- Needs two Vault secrets (see docs/MANUAL_STEPS.md):
--   gts_functions_url   e.g. https://<project-ref>.supabase.co/functions/v1
--   gts_push_secret     random string, same value as the push function's PUSH_WEBHOOK_SECRET
-- Until they exist this does nothing and notifications simply wait in the outbox.
-- pg_net (outgoing HTTP from the database) is available on Supabase but not enabled by default.
do $outer$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end
$outer$;

create or replace function private.kick_push() returns void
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
    using rtrim(v_url, '/') || '/push',
          jsonb_build_object('Content-Type', 'application/json', 'x-gts-secret', v_secret),
          '{}'::jsonb;
exception when others then
  -- Never let a notification problem break the business transaction that created it.
  raise warning 'kick_push failed: %', sqlerrm;
end $$;

create or replace function private.notifications_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.kick_push();
  return null;
end $$;

drop trigger if exists notifications_kick_push on public.notifications;
create trigger notifications_kick_push after insert on public.notifications
  for each statement execute function private.notifications_after_insert();

-- Safety net: retry anything still pending every 2 minutes (only calls out when there is work).
do $outer$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('gts-push-sweep', '*/2 * * * *',
      $$select private.kick_push() where exists (select 1 from public.notifications
          where push_status = 'pending' and created_at > now() - interval '1 day')$$);
  end if;
end
$outer$;
