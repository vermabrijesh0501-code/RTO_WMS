-- Daily 22:00 IST (16:30 UTC). No email is sent unless Super Admin enables a verified sender.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('rto-daily-mail-2200-ist','30 16 * * *',
 $job$select net.http_post(
 url:='https://eedwyalkdzodoualfjlq.supabase.co/functions/v1/rto-daily-mail',
 headers:=jsonb_build_object('Content-Type','application/json','x-rto-cron-key',(select decrypted_secret from vault.decrypted_secrets where name='rto_daily_cron_key')),
 body:='{"action":"scheduled"}'::jsonb,
 timeout_milliseconds:=120000
 ) where exists(select 1 from public.rto_lite_daily_mail where id=1 and enabled);$job$);
