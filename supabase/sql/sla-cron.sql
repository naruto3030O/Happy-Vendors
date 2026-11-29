-- Happy Vendors · SLA job every 15 minutes via Supabase pg_cron + pg_net (Section 7.1).
-- Vercel Hobby runs crons only once a day, so Supabase calls /api/cron/sla instead.
-- Run once in the Supabase SQL editor AFTER the first Vercel deploy. Replace the two placeholders.
-- The URL and secret are kept in Supabase Vault (encrypted), not in the job text.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('https://YOUR-APP.vercel.app/api/cron/sla', 'hv_sla_url', 'Happy Vendors SLA job URL');
select vault.create_secret('YOUR_CRON_SECRET', 'hv_cron_secret', 'Same value as CRON_SECRET in Vercel');

select cron.schedule(
  'happy-vendors-sla',
  '*/15 * * * *',
  $$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'hv_sla_url'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'hv_cron_secret')
    ),
    timeout_milliseconds := 60000
  );
  $$
);

-- Check it (after 15 minutes):
--   select jobname, status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
--   select status_code, left(content::text, 200) from net._http_response order by created desc limit 5;   -- expect 200 and {"ok":true,...}
-- Change the URL or secret later:
--   select vault.update_secret((select id from vault.secrets where name = 'hv_sla_url'), 'https://NEW-DOMAIN/api/cron/sla');
-- Stop it:
--   select cron.unschedule('happy-vendors-sla');
