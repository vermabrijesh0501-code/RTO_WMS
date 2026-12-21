-- EMIZA RTO Lite: additive installation. Legacy tables/data are untouched.
-- Run in the existing Supabase SQL Editor as project owner, after taking a backup.
begin;
create schema if not exists rto_private;
revoke all on schema rto_private from public,anon;
grant usage on schema rto_private to authenticated;
create table if not exists public.rto_lite_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null check(role in ('admin','operator')),
  active boolean not null default true
);
create table if not exists public.rto_lite_masters (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('client','courier')),
  name text not null check(length(trim(name)) between 1 and 120),
  email text not null default '',
  active boolean not null default true
);
create unique index if not exists rto_lite_master_unique on public.rto_lite_masters(kind, lower(trim(name)));
create table if not exists public.rto_lite_batches (
  id uuid primary key default gen_random_uuid(),
  batch_no bigint generated always as identity unique,
  client_id uuid not null references public.rto_lite_masters(id),
  courier_id uuid not null references public.rto_lite_masters(id),
  client_name text not null, courier_name text not null,
  vehicle text not null default '', expected integer not null check(expected >= 0),
  received integer not null default 0 check(received >= 0),
  receipt_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  status text not null default 'open' check(status in ('open','awaiting_pod','closed')),
  mismatch_note text not null default '', representative text not null default '',
  pod_path text, pod_mode text check(pod_mode in ('digital','physical')),
  created_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
  frozen_at timestamptz, closed_at timestamptz, closed_by uuid references auth.users(id)
);
create index if not exists rto_lite_batch_day on public.rto_lite_batches(receipt_date,status);
create table if not exists public.rto_lite_scans (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.rto_lite_batches(id),
  awb text not null check(length(awb) between 1 and 120),
  remark text not null check(remark in ('Good','Damage','Open Box','Wrong Product','Short Qty','Others')),
  operator_id uuid not null references auth.users(id), operator_name text not null,
  scanned_at timestamptz not null default now(),
  voided_at timestamptz, voided_by uuid references auth.users(id), void_reason text
);
create unique index if not exists rto_lite_awb_batch_unique on public.rto_lite_scans(batch_id,awb) where voided_at is null;
create index if not exists rto_lite_awb_lookup on public.rto_lite_scans(awb);
create index if not exists rto_lite_batch_scan on public.rto_lite_scans(batch_id,scanned_at,id);

-- Existing Supabase Auth accounts are reused; only explicitly approved users have access.
create or replace function rto_private.rto_lite_role() returns text language sql stable security definer set search_path='' as $$
 select role from public.rto_lite_members where user_id=auth.uid() and active;
$$;
create or replace function public.rto_lite_role() returns text language sql stable security invoker set search_path='' as $$ select rto_private.rto_lite_role(); $$;
revoke all on function rto_private.rto_lite_role() from public,anon; grant execute on function rto_private.rto_lite_role() to authenticated;
revoke all on function public.rto_lite_role() from public,anon;
grant execute on function public.rto_lite_role() to authenticated;

alter table public.rto_lite_members enable row level security;
alter table public.rto_lite_masters enable row level security;
alter table public.rto_lite_batches enable row level security;
alter table public.rto_lite_scans enable row level security;
revoke all on public.rto_lite_members,public.rto_lite_masters,public.rto_lite_batches,public.rto_lite_scans from anon,authenticated;
grant select on public.rto_lite_members,public.rto_lite_masters,public.rto_lite_batches,public.rto_lite_scans to authenticated;
drop policy if exists rto_lite_member_read on public.rto_lite_members;
create policy rto_lite_member_read on public.rto_lite_members for select to authenticated using(user_id=auth.uid() or public.rto_lite_role()='admin');
drop policy if exists rto_lite_master_read on public.rto_lite_masters;
create policy rto_lite_master_read on public.rto_lite_masters for select to authenticated using(public.rto_lite_role() is not null);
drop policy if exists rto_lite_batch_read on public.rto_lite_batches;
create policy rto_lite_batch_read on public.rto_lite_batches for select to authenticated using(public.rto_lite_role() is not null);
drop policy if exists rto_lite_scan_read on public.rto_lite_scans;
create policy rto_lite_scan_read on public.rto_lite_scans for select to authenticated using(public.rto_lite_role() is not null);

create or replace function rto_private.rto_lite_save_master(p_kind text,p_name text,p_email text) returns public.rto_lite_masters language plpgsql security definer set search_path='' as $$
declare m public.rto_lite_masters;
begin
 if public.rto_lite_role() is distinct from 'admin' then raise exception 'Admin access required'; end if;
 insert into public.rto_lite_masters(kind,name,email) values(p_kind,trim(p_name),trim(coalesce(p_email,'')))
 on conflict(kind,(lower(trim(name)))) do update set email=excluded.email,active=true returning * into m;
 return m;
end $$;
create or replace function rto_private.rto_lite_create_batch(p_id uuid,p_client uuid,p_courier uuid,p_vehicle text,p_expected integer) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; cn text; cr text;
begin
 if public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_id;
 if found then return b; end if;
 select name into cn from public.rto_lite_masters where id=p_client and kind='client' and active;
 select name into cr from public.rto_lite_masters where id=p_courier and kind='courier' and active;
 if cn is null or cr is null then raise exception 'Select an active client and courier'; end if;
 insert into public.rto_lite_batches(id,client_id,courier_id,client_name,courier_name,vehicle,expected,created_by)
 values(p_id,p_client,p_courier,cn,cr,trim(coalesce(p_vehicle,'')),p_expected,auth.uid())
 on conflict(id) do nothing returning * into b;
 if b.id is null then select * into b from public.rto_lite_batches where id=p_id; end if;
 return b;
end $$;
-- Transactional row lock serializes all scan, void and freeze operations per batch.
create or replace function rto_private.rto_lite_scan(p_batch uuid,p_awb text,p_remark text,p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; s public.rto_lite_scans; who text; code text:=upper(trim(p_awb));
begin
 if public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select display_name into who from public.rto_lite_members where user_id=auth.uid() and active;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found then raise exception 'Batch not found'; end if;
 -- Same operation ID can safely retry if its first response was lost.
 select * into s from public.rto_lite_scans where id=p_id and batch_id=p_batch and awb=code and voided_at is null and operator_id=auth.uid();
 if found then return jsonb_build_object('result','saved','scan',to_jsonb(s),'received',b.received); end if;
 if b.status <> 'open' then raise exception 'Batch is locked for POD'; end if;
 if exists(select 1 from public.rto_lite_scans where batch_id=p_batch and awb=code and voided_at is null) then
 return jsonb_build_object('result','duplicate','received',b.received); end if;
 insert into public.rto_lite_scans(id,batch_id,awb,remark,operator_id,operator_name) values(p_id,p_batch,code,p_remark,auth.uid(),who) returning * into s;
 update public.rto_lite_batches set received=received+1 where id=p_batch returning * into b;
 return jsonb_build_object('result','saved','scan',to_jsonb(s),'received',b.received);
end $$;
create or replace function rto_private.rto_lite_void(p_scan uuid,p_reason text) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; s public.rto_lite_scans;
begin
 if public.rto_lite_role() is distinct from 'admin' then raise exception 'Admin access required'; end if;
 if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Correction reason required'; end if;
 select * into s from public.rto_lite_scans where id=p_scan;
 if not found then raise exception 'Scan not found'; end if;
 select * into b from public.rto_lite_batches where id=s.batch_id for update;
 if b.status <> 'open' then raise exception 'Batch locked'; end if;
 update public.rto_lite_scans set voided_at=now(),voided_by=auth.uid(),void_reason=trim(p_reason) where id=p_scan and voided_at is null;
 if found then update public.rto_lite_batches set received=received-1 where id=b.id returning * into b; end if;
 return b;
end $$;
create or replace function rto_private.rto_lite_freeze(p_batch uuid,p_seen integer,p_representative text,p_note text) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; actual integer;
begin
 if public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found then raise exception 'Batch not found'; end if;
 if b.status <> 'open' then return b; end if;
 select count(*) into actual from public.rto_lite_scans where batch_id=p_batch and voided_at is null;
 if actual <> p_seen then raise exception 'Count changed. Refresh and reconcile before closing.'; end if;
 if length(trim(coalesce(p_representative,'')))=0 then raise exception 'Courier representative name required'; end if;
 if actual<>b.expected and length(trim(coalesce(p_note,'')))=0 then raise exception 'Record shortage/excess reason'; end if;
 update public.rto_lite_batches set received=actual,status='awaiting_pod',frozen_at=now(),representative=trim(p_representative),mismatch_note=trim(coalesce(p_note,'')) where id=p_batch returning * into b;
 return b;
end $$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('rto-lite-pod','rto-lite-pod',false,10485760,array['application/pdf']) on conflict(id) do nothing;
drop policy if exists rto_lite_pod_read on storage.objects;
create policy rto_lite_pod_read on storage.objects for select to authenticated using(bucket_id='rto-lite-pod' and public.rto_lite_role() is not null);
drop policy if exists rto_lite_pod_write on storage.objects;
create policy rto_lite_pod_write on storage.objects for insert to authenticated with check(bucket_id='rto-lite-pod' and public.rto_lite_role() is not null and exists(select 1 from public.rto_lite_batches b where b.id::text=split_part(name,'/',1) and b.status='awaiting_pod'));
create or replace function rto_private.rto_lite_close(p_batch uuid,p_path text,p_mode text) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches;
begin
 if public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found then raise exception 'Batch not found'; end if;
 if b.status='closed' then return b; end if;
 if b.status<>'awaiting_pod' then raise exception 'Confirm and lock count first'; end if;
 if p_mode is null or p_path is null or p_mode not in ('digital','physical') or split_part(p_path,'/',1)<>p_batch::text or not exists(select 1 from storage.objects where bucket_id='rto-lite-pod' and name=p_path) then raise exception 'Signed POD upload required'; end if;
 update public.rto_lite_batches set status='closed',pod_path=p_path,pod_mode=p_mode,closed_at=now(),closed_by=auth.uid() where id=p_batch returning * into b;
 return b;
end $$;
create or replace function public.rto_lite_save_master(p_kind text,p_name text,p_email text) returns public.rto_lite_masters language sql security invoker set search_path='' as $$ select rto_private.rto_lite_save_master(p_kind,p_name,p_email); $$;
revoke all on function rto_private.rto_lite_save_master(text,text,text) from public,anon; grant execute on function rto_private.rto_lite_save_master(text,text,text) to authenticated;
create or replace function public.rto_lite_create_batch(p_id uuid,p_client uuid,p_courier uuid,p_vehicle text,p_expected integer) returns public.rto_lite_batches language sql security invoker set search_path='' as $$ select rto_private.rto_lite_create_batch(p_id,p_client,p_courier,p_vehicle,p_expected); $$;
revoke all on function rto_private.rto_lite_create_batch(uuid,uuid,uuid,text,integer) from public,anon; grant execute on function rto_private.rto_lite_create_batch(uuid,uuid,uuid,text,integer) to authenticated;
create or replace function public.rto_lite_scan(p_batch uuid,p_awb text,p_remark text,p_id uuid) returns jsonb language sql security invoker set search_path='' as $$ select rto_private.rto_lite_scan(p_batch,p_awb,p_remark,p_id); $$;
revoke all on function rto_private.rto_lite_scan(uuid,text,text,uuid) from public,anon; grant execute on function rto_private.rto_lite_scan(uuid,text,text,uuid) to authenticated;
create or replace function public.rto_lite_void(p_scan uuid,p_reason text) returns public.rto_lite_batches language sql security invoker set search_path='' as $$ select rto_private.rto_lite_void(p_scan,p_reason); $$;
revoke all on function rto_private.rto_lite_void(uuid,text) from public,anon; grant execute on function rto_private.rto_lite_void(uuid,text) to authenticated;
create or replace function public.rto_lite_freeze(p_batch uuid,p_seen integer,p_representative text,p_note text) returns public.rto_lite_batches language sql security invoker set search_path='' as $$ select rto_private.rto_lite_freeze(p_batch,p_seen,p_representative,p_note); $$;
revoke all on function rto_private.rto_lite_freeze(uuid,integer,text,text) from public,anon; grant execute on function rto_private.rto_lite_freeze(uuid,integer,text,text) to authenticated;
create or replace function public.rto_lite_close(p_batch uuid,p_path text,p_mode text) returns public.rto_lite_batches language sql security invoker set search_path='' as $$ select rto_private.rto_lite_close(p_batch,p_path,p_mode); $$;
revoke all on function rto_private.rto_lite_close(uuid,text,text) from public,anon; grant execute on function rto_private.rto_lite_close(uuid,text,text) to authenticated;
revoke all on function public.rto_lite_save_master(text,text,text),public.rto_lite_create_batch(uuid,uuid,uuid,text,integer),public.rto_lite_scan(uuid,text,text,uuid),public.rto_lite_void(uuid,text),public.rto_lite_freeze(uuid,integer,text,text),public.rto_lite_close(uuid,text,text) from public,anon;
grant execute on function public.rto_lite_save_master(text,text,text),public.rto_lite_create_batch(uuid,uuid,uuid,text,integer),public.rto_lite_scan(uuid,text,text,uuid),public.rto_lite_void(uuid,text),public.rto_lite_freeze(uuid,integer,text,text),public.rto_lite_close(uuid,text,text) to authenticated;
do $$ begin if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='rto_lite_batches') then alter publication supabase_realtime add table public.rto_lite_batches; end if; end $$;
commit;
-- Owner-only setup: add the appropriate existing Auth user UUIDs, not email/passwords.
-- insert into public.rto_lite_members(user_id,display_name,role) values ('<AUTH USER UUID>','Management','admin');
-- insert into public.rto_lite_members(user_id,display_name,role) values ('<AUTH USER UUID>','Gate Operator 1','operator');
