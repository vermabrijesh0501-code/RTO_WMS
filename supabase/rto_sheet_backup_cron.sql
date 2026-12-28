select cron.schedule('rto-readable-sheet-backup-worker','* * * * *',
 $job$select net.http_post(
 url:='https://eedwyalkdzodoualfjlq.supabase.co/functions/v1/rto-sheet-backup',
 headers:=jsonb_build_object('Content-Type','application/json','x-rto-backup-cron',(select decrypted_secret from vault.decrypted_secrets where name='rto_drive_backup_cron')),
 body:='{"action":"tick"}'::jsonb,timeout_milliseconds:=145000
 ) where exists(select 1 from public.rto_drive_backup_runs where state='success' and sheet_state in ('pending','running') and (sheet_lease_until is null or sheet_lease_until<now()));$job$);
