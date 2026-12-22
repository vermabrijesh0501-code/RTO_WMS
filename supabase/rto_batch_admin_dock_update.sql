-- Add dock to new batches; historical rows remain blank.
alter table public.rto_lite_batches add column if not exists dock_no text not null default '' check(length(dock_no)<=40);
alter table public.rto_lite_batches drop constraint if exists rto_lite_batches_status_check;
alter table public.rto_lite_batches add constraint rto_lite_batches_status_check check(status in ('open','awaiting_pod','closed','deleted'));

create table if not exists rto_private.rto_lite_batch_history (
 id uuid primary key default gen_random_uuid(),
 batch_id uuid not null references public.rto_lite_batches(id),
 action text not null check(action in ('delete','reopen')),
 reason text not null,
 actor uuid not null references auth.users(id),
 changed_at timestamptz not null default now(),
 previous_batch jsonb not null
);
alter table rto_private.rto_lite_batch_history enable row level security;
revoke all on rto_private.rto_lite_batch_history from public,anon,authenticated;

-- Deleted batches and their scans are excluded even for older browser builds.
drop policy if exists rto_lite_batch_read on public.rto_lite_batches;
create policy rto_lite_batch_read on public.rto_lite_batches for select to authenticated using(public.rto_lite_role() is not null and status<>'deleted');
drop policy if exists rto_lite_scan_read on public.rto_lite_scans;
create policy rto_lite_scan_read on public.rto_lite_scans for select to authenticated using(public.rto_lite_role() is not null and exists(select 1 from public.rto_lite_batches b where b.id=batch_id and b.status<>'deleted'));

create or replace function rto_private.rto_lite_create_batch_dock(p_id uuid,p_client uuid,p_courier uuid,p_vehicle text,p_expected integer,p_dock text) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; cn text; cr text; dock text:=trim(coalesce(p_dock,''));
begin
 if auth.uid() is null or public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 if length(dock) not between 1 and 40 then raise exception 'Enter a valid dock number';end if;
 select * into b from public.rto_lite_batches where id=p_id;
 if found then if b.status='deleted' then raise exception 'Batch was deleted';end if;return b;end if;
 select name into cn from public.rto_lite_masters where id=p_client and kind='client' and active;
 select name into cr from public.rto_lite_masters where id=p_courier and kind='courier' and active;
 if cn is null or cr is null then raise exception 'Select an active client and courier';end if;
 insert into public.rto_lite_batches(id,client_id,courier_id,client_name,courier_name,vehicle,expected,created_by,dock_no)
 values(p_id,p_client,p_courier,cn,cr,trim(coalesce(p_vehicle,'')),p_expected,auth.uid(),dock)
 on conflict(id) do nothing returning * into b;
 if b.id is null then select * into b from public.rto_lite_batches where id=p_id;end if;
 return b;
end $$;
create or replace function public.rto_lite_create_batch_dock(p_id uuid,p_client uuid,p_courier uuid,p_vehicle text,p_expected integer,p_dock text) returns public.rto_lite_batches language sql security invoker set search_path='' as $$ select rto_private.rto_lite_create_batch_dock(p_id,p_client,p_courier,p_vehicle,p_expected,p_dock); $$;

create or replace function rto_private.rto_lite_batch_admin(p_batch uuid,p_action text,p_reason text,p_status text,p_frozen_at timestamptz,p_seen integer) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches;
begin
 if auth.uid() is null or public.rto_lite_role() is distinct from 'admin' then raise exception 'Super Admin access required';end if;
 if p_action is null or p_action not in ('delete','reopen') or length(trim(coalesce(p_reason,''))) not between 1 and 200 then raise exception 'Action and reason required';end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found or b.status='deleted' then raise exception 'Batch not available';end if;
 if b.status is distinct from p_status or b.frozen_at is distinct from p_frozen_at or b.received is distinct from p_seen then raise exception 'Batch changed. Refresh before continuing';end if;
 if p_action='reopen' and b.status not in ('awaiting_pod','closed') then raise exception 'Only locked or closed batches can be reopened';end if;
 insert into rto_private.rto_lite_batch_history(batch_id,action,reason,actor,previous_batch) values(b.id,p_action,trim(p_reason),auth.uid(),to_jsonb(b));
 if p_action='delete' then
   update public.rto_lite_batches set status='deleted' where id=b.id returning * into b;
 else
   update public.rto_lite_batches set status='open',frozen_at=null,closed_at=null,closed_by=null,pod_path=null,pod_mode=null where id=b.id returning * into b;
 end if;
 return b;
end $$;
create or replace function public.rto_lite_batch_admin(p_batch uuid,p_action text,p_reason text,p_status text,p_frozen_at timestamptz,p_seen integer) returns public.rto_lite_batches language sql security invoker set search_path='' as $$ select rto_private.rto_lite_batch_admin(p_batch,p_action,p_reason,p_status,p_frozen_at,p_seen); $$;

-- Protect new clients from closing with a PDF generated before an intervening reopen.
create or replace function rto_private.rto_lite_close_revision(p_batch uuid,p_path text,p_mode text,p_frozen_at timestamptz) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches;
begin
 if auth.uid() is null or public.rto_lite_role() is null then raise exception 'Access denied';end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found or b.status='deleted' then raise exception 'Batch not available';end if;
 if b.frozen_at is distinct from p_frozen_at then raise exception 'Batch changed. Generate POD again';end if;
 return rto_private.rto_lite_close(p_batch,p_path,p_mode);
end $$;
create or replace function public.rto_lite_close_revision(p_batch uuid,p_path text,p_mode text,p_frozen_at timestamptz) returns public.rto_lite_batches language sql security invoker set search_path='' as $$ select rto_private.rto_lite_close_revision(p_batch,p_path,p_mode,p_frozen_at); $$;
revoke all on function rto_private.rto_lite_create_batch_dock(uuid,uuid,uuid,text,integer,text),public.rto_lite_create_batch_dock(uuid,uuid,uuid,text,integer,text),rto_private.rto_lite_batch_admin(uuid,text,text,text,timestamptz,integer),public.rto_lite_batch_admin(uuid,text,text,text,timestamptz,integer),rto_private.rto_lite_close_revision(uuid,text,text,timestamptz),public.rto_lite_close_revision(uuid,text,text,timestamptz) from public,anon;
grant execute on function rto_private.rto_lite_create_batch_dock(uuid,uuid,uuid,text,integer,text),public.rto_lite_create_batch_dock(uuid,uuid,uuid,text,integer,text),rto_private.rto_lite_batch_admin(uuid,text,text,text,timestamptz,integer),public.rto_lite_batch_admin(uuid,text,text,text,timestamptz,integer),rto_private.rto_lite_close_revision(uuid,text,text,timestamptz),public.rto_lite_close_revision(uuid,text,text,timestamptz) to authenticated;

create or replace function rto_private.rto_lite_scan(p_batch uuid,p_awb text,p_remark text,p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; s public.rto_lite_scans; who text; code text:=upper(trim(p_awb));
begin
 if public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select display_name into who from public.rto_lite_members where user_id=auth.uid() and active;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found or b.status='deleted' then raise exception 'Batch not available'; end if;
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
