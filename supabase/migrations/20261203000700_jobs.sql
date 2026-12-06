-- Scheduled jobs (pg_cron runs in UTC; Karachi = UTC+5).
--   00:05 PKT daily      -> make sure day plans exist for today .. today + horizon
--   05:00 PKT on 1st/2nd -> generate last month's invoices (idempotent; the 2nd is a retry safety net)
-- Guarded so environments without pg_cron (the local test database) still apply this migration.
do $outer$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('gts-ensure-day-plans', '5 19 * * *', $$select private.ensure_upcoming_day_plans()$$);
    perform cron.schedule('gts-monthly-invoices', '0 0 1,2 * *', $$select private.generate_previous_month_invoices()$$);
  end if;
end
$outer$;
