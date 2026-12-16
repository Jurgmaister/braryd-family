-- BraRyd – send varsler hvert 5. minutt fra Supabase selv
--
-- Hvorfor: GitHub kjører planlagte jobber når det passer dem. «Hvert kvarter» ble i praksis
-- 1–3 ganger i døgnet, så påminnelser kom timer for sent eller ikke i det hele tatt.
-- Supabase har en egen klokke (pg_cron) som kaller funksjonen på minuttet.
--
-- Lim inn hele filen i Supabase: SQL Editor → New query → Run. Kan kjøres flere ganger.
-- Nøkkelen under er den offentlige «publishable»-nøkkelen (den samme som ligger i appen), ikke en hemmelighet.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'braryd-varsle';
end $$;

select cron.schedule(
  'braryd-varsle',
  '*/5 * * * *',
  $cron$
  select net.http_post(
    url := 'https://padhmtysbhvtivolnlwu.supabase.co/functions/v1/braryd',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', 'sb_publishable_Y0N2A65C1cQ4ZAcReAK4UA_uw32PTG7'),
    body := '{"action":"varsle"}'::jsonb,
    timeout_milliseconds := 60000
  );
  $cron$
);

-- Sjekk at det virker (etter 5–10 minutter):
--   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
--   select status_code, content, created from net._http_response order by created desc limit 5;
