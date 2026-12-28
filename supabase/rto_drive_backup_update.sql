-- Separate, disabled-by-default operational backup. No changes to receiving or daily mail.
begin;
create table if not exists public.rto_drive_backup_config (
 id integer primary key check(id=1),
 enabled boolean not null default false,
 connected_email text not null default '',
 root_id text not null default '',
 check(not enabled or (connected_email='return.saidhara@emizainc.com' and root_id<>''))
);
insert into public.rto_drive_backup_config(id) values(1) on conflict do nothing;
create table if not exists public.rto_drive_backup_runs (
 id uuid primary key default gen_random_uuid(),
 backup_date date not null,
 kind text not null check(kind in ('manual','scheduled')),
 snapshot_at timestamptz not null default now(),
 state text not null default 'queued' check(state in ('queued','running','success','failed')),
 root_id text not null,
 folder_id text not null default '',
 manifest_id text not null default '',
 counts jsonb not null default '{}'::jsonb,
 total_parts integer not null default 0,
 completed_parts integer not null default 0,
 attempts integer not null default 0,
 lease_token uuid,
 lease_until timestamptz,
 updated_at timestamptz not null default now(),
 detail text not null default ''
);
create unique index if not exists rto_drive_backup_one_daily on public.rto_drive_backup_runs(backup_date) where kind='scheduled';
create table if not exists public.rto_drive_backup_parts (
 run_id uuid not null references public.rto_drive_backup_runs(id) on delete cascade,
 source text not null,
 part_no integer not null,
 row_count integer not null,
 payload jsonb not null,
 file_id text not null default '',
 checksum text not null default '',
 byte_count integer,
 uploaded boolean not null default false,
 primary key(run_id,source,part_no)
);
alter table public.rto_drive_backup_config enable row level security;
alter table public.rto_drive_backup_runs enable row level security;
alter table public.rto_drive_backup_parts enable row level security;
revoke all on public.rto_drive_backup_config, public.rto_drive_backup_runs, public.rto_drive_backup_parts from public,anon,authenticated;
grant select on public.rto_drive_backup_config,public.rto_drive_backup_runs to authenticated;
grant all on public.rto_drive_backup_config,public.rto_drive_backup_runs,public.rto_drive_backup_parts to service_role;
drop policy if exists drive_backup_config_admin_read on public.rto_drive_backup_config;
create policy drive_backup_config_admin_read on public.rto_drive_backup_config for select to authenticated using ((select public.rto_lite_role())='admin');
drop policy if exists drive_backup_runs_admin_read on public.rto_drive_backup_runs;
create policy drive_backup_runs_admin_read on public.rto_drive_backup_runs for select to authenticated using ((select public.rto_lite_role())='admin');
grant usage on schema rto_private to service_role;
grant select on public.rto_lite_members,public.rto_lite_masters,public.rto_lite_batches,public.rto_lite_scans,rto_private.rto_lite_remark_history,rto_private.rto_lite_batch_history,rto_private.rto_activity_audit to service_role;

do $$begin
 if not exists(select 1 from vault.secrets where name='rto_drive_backup_cron') then
 perform vault.create_secret(gen_random_uuid()::text||gen_random_uuid()::text,'rto_drive_backup_cron','Drive backup scheduler key');
 end if;
end$$;
create or replace function rto_private.rto_drive_backup_secret(p_name text)
returns text language sql security definer set search_path='' as $$
 select decrypted_secret from vault.decrypted_secrets where name=p_name and p_name in ('rto_drive_backup_cron','rto_drive_backup_google')
$$;
create or replace function public.rto_drive_backup_secret(p_name text)
returns text language sql security invoker set search_path='' as $$select rto_private.rto_drive_backup_secret(p_name)$$;
create or replace function rto_private.rto_drive_backup_connect(p_credentials jsonb,p_root text)
returns void language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
 perform 1 from public.rto_drive_backup_config where id=1 for update;
 if exists(select 1 from public.rto_drive_backup_runs where state in ('queued','running')) then raise exception 'Backup running; wait before reconnecting';end if;
 if p_credentials->>'account' is distinct from 'return.saidhara@emizainc.com' or coalesce(p_root,'')='' or p_credentials->>'root_id' is distinct from p_root then raise exception 'Invalid backup destination';end if;
 select id into sid from vault.secrets where name='rto_drive_backup_google';
 if sid is null then perform vault.create_secret(p_credentials::text,'rto_drive_backup_google','Drive-only offline authorization');
 else perform vault.update_secret(sid,p_credentials::text);end if;
 update public.rto_drive_backup_config set connected_email='return.saidhara@emizainc.com',root_id=p_root,enabled=false where id=1;
end$$;
create or replace function public.rto_drive_backup_connect(p_credentials jsonb,p_root text)
returns void language sql security invoker set search_path='' as $$select rto_private.rto_drive_backup_connect(p_credentials,p_root)$$;
revoke all on function rto_private.rto_drive_backup_secret(text),public.rto_drive_backup_secret(text),rto_private.rto_drive_backup_connect(jsonb,text),public.rto_drive_backup_connect(jsonb,text) from public,anon,authenticated;
grant execute on function rto_private.rto_drive_backup_secret(text),public.rto_drive_backup_secret(text),rto_private.rto_drive_backup_connect(jsonb,text),public.rto_drive_backup_connect(jsonb,text) to service_role;

-- Every part is captured by one INSERT statement (a single MVCC snapshot).
-- Chunked exports avoid large Edge requests and can resume after interruptions.
create or replace function public.rto_drive_backup_start(p_kind text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare cfg public.rto_drive_backup_config; rid uuid; d date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 if p_kind not in ('manual','scheduled') then raise exception 'Invalid backup type';end if;
 select * into cfg from public.rto_drive_backup_config where id=1 for update;
 if cfg.root_id='' or cfg.connected_email='' then return null;end if;
 if exists(select 1 from public.rto_drive_backup_runs where state in ('queued','running')) then return null;end if;
 if p_kind='scheduled' and (not cfg.enabled or (now() at time zone 'Asia/Kolkata')::time<time '20:00' or exists(select 1 from public.rto_drive_backup_runs where backup_date=d and kind='scheduled')) then return null;end if;
 insert into public.rto_drive_backup_runs(backup_date,kind,root_id) values(d,p_kind,cfg.root_id) returning id into rid;
 insert into public.rto_drive_backup_parts(run_id,source,part_no,row_count,payload)
 with rows(source,k,payload) as (
 select 'public.rto_lite_members',user_id::text,to_jsonb(m) from public.rto_lite_members m
 union all select 'public.rto_lite_masters',id::text,to_jsonb(m) from public.rto_lite_masters m
 union all select 'public.rto_lite_batches',id::text,to_jsonb(b) from public.rto_lite_batches b
 union all select 'public.rto_lite_scans',id::text,to_jsonb(s) from public.rto_lite_scans s
 union all select 'rto_private.rto_lite_remark_history',id::text,to_jsonb(h) from rto_private.rto_lite_remark_history h
 union all select 'rto_private.rto_lite_batch_history',id::text,to_jsonb(h) from rto_private.rto_lite_batch_history h
 union all select 'rto_private.rto_activity_audit',id::text,to_jsonb(a) from rto_private.rto_activity_audit a
 ), numbered as (
 select source,k,payload,((row_number() over(partition by source order by k)-1)/500+1)::integer part_no from rows
 )
 select rid,source,part_no,count(*)::integer,jsonb_agg(payload order by k) from numbered group by source,part_no;
 update public.rto_drive_backup_runs set total_parts=(select count(*) from public.rto_drive_backup_parts where run_id=rid),counts=
 '{"public.rto_lite_members":0,"public.rto_lite_masters":0,"public.rto_lite_batches":0,"public.rto_lite_scans":0,"rto_private.rto_lite_remark_history":0,"rto_private.rto_lite_batch_history":0,"rto_private.rto_activity_audit":0}'::jsonb ||
 coalesce((select jsonb_object_agg(source,n) from (select source,sum(row_count) n from public.rto_drive_backup_parts where run_id=rid group by source) t),'{}'::jsonb)
 where id=rid;
 return rid;
end$$;
create or replace function public.rto_drive_backup_claim()
returns setof public.rto_drive_backup_runs language sql security invoker set search_path='' as $$
 update public.rto_drive_backup_runs set state='running',lease_token=gen_random_uuid(),lease_until=now()+interval '110 seconds',updated_at=now()
 where id=(select id from public.rto_drive_backup_runs where state in ('queued','running') and (lease_until is null or lease_until<now()) order by snapshot_at limit 1 for update skip locked)
 returning *
$$;
-- Empty payload after a terminal state, but preserve history and checksums.
create or replace function public.rto_drive_backup_finish(p_run uuid,p_lease uuid,p_success boolean,p_detail text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 update public.rto_drive_backup_runs set state=case when p_success then 'success' else 'failed' end,detail=left(p_detail,300),lease_token=null,lease_until=null,updated_at=now()
 where id=p_run and lease_token=p_lease and (not p_success or (manifest_id<>'' and not exists(select 1 from public.rto_drive_backup_parts where run_id=p_run and not uploaded)));
 if not found then return false;end if;
 update public.rto_drive_backup_parts set payload='[]'::jsonb where run_id=p_run;
 return true;
end$$;
revoke all on function public.rto_drive_backup_start(text),public.rto_drive_backup_claim(),public.rto_drive_backup_finish(uuid,uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.rto_drive_backup_start(text),public.rto_drive_backup_claim(),public.rto_drive_backup_finish(uuid,uuid,boolean,text) to service_role;
commit;
