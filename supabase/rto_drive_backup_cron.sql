-- The disabled config prevents backups until Super Admin connects and tests.
-- At 20:00 IST a snapshot is queued; following minutes process remaining parts.
select cron.schedule('rto-drive-backup-worker','* * * * *',
 $job$select net.http_post(
 url:='https://eedwyalkdzodoualfjlq.supabase.co/functions/v1/rto-drive-backup',
 headers:=jsonb_build_object('Content-Type','application/json','x-rto-backup-cron',(select decrypted_secret from vault.decrypted_secrets where name='rto_drive_backup_cron')),
 body:='{"action":"tick"}'::jsonb,timeout_milliseconds:=120000
 ) where exists(select 1 from public.rto_drive_backup_runs where state in ('queued','running') and (lease_until is null or lease_until<now()))
 or (exists(select 1 from public.rto_drive_backup_config where id=1 and enabled)
 and (now() at time zone 'Asia/Kolkata')::time>=time '20:00'
 and not exists(select 1 from public.rto_drive_backup_runs where backup_date=(now() at time zone 'Asia/Kolkata')::date and kind='scheduled')
 and not exists(select 1 from public.rto_drive_backup_runs where state in ('queued','running')));$job$);
