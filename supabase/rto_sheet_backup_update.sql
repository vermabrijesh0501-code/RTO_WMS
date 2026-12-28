-- Readable native Google Sheets export of completed, verified recovery snapshots.
alter table public.rto_drive_backup_runs
 add column if not exists sheet_state text not null default 'pending' check(sheet_state in ('pending','running','success','failed')),
 add column if not exists sheet_files jsonb not null default '[]'::jsonb,
 add column if not exists sheet_detail text not null default '',
 add column if not exists sheet_lease uuid,
 add column if not exists sheet_lease_until timestamptz,
 add column if not exists sheet_attempts integer not null default 0,
 add column if not exists sheet_inflight jsonb;
create or replace function public.rto_sheet_backup_claim()
returns setof public.rto_drive_backup_runs language sql security invoker set search_path='' as $$
 update public.rto_drive_backup_runs set sheet_state='running',sheet_lease=gen_random_uuid(),sheet_lease_until=now()+interval '160 seconds'
 where id=(select id from public.rto_drive_backup_runs where state='success' and sheet_state in ('pending','running') and (sheet_lease_until is null or sheet_lease_until<now()) order by snapshot_at limit 1 for update skip locked)
 returning *
$$;
revoke all on function public.rto_sheet_backup_claim() from public,anon,authenticated;
grant execute on function public.rto_sheet_backup_claim() to service_role;
