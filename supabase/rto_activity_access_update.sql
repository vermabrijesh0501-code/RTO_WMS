alter table public.rto_lite_members add column if not exists activity_access text[];
create table if not exists rto_private.rto_activity_audit (
 id bigint generated always as identity primary key, actor uuid not null, user_id uuid not null, old_access text[], new_access text[], changed_at timestamptz not null default now()
);
create or replace function rto_private.rto_lite_has_activity(p_activity text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select case when role='admin' then p_activity=any(array['dashboard','rto_view','create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reopen_ready','reports','pod_download','client_mail','masters']::text[])
 else p_activity=any(coalesce(activity_access,case when role='warehouse_admin' then array['dashboard','rto_view','create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reopen_ready','reports','pod_download','client_mail','masters']::text[] else array['dashboard','rto_view','create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reports','pod_download']::text[] end)) end
 from public.rto_lite_members where user_id=auth.uid() and active),false);
$$;
create or replace function public.rto_lite_has_activity(p_activity text) returns boolean language sql stable security invoker set search_path='' as $$ select rto_private.rto_lite_has_activity(p_activity); $$;
revoke all on function rto_private.rto_lite_has_activity(text), public.rto_lite_has_activity(text) from public, anon;
grant execute on function rto_private.rto_lite_has_activity(text), public.rto_lite_has_activity(text) to authenticated;
create or replace function rto_private.rto_lite_set_activity_access(p_user uuid,p_access text[]) returns void language plpgsql security definer set search_path='' as $$
declare m public.rto_lite_members;
begin
 if public.rto_lite_role() is distinct from 'admin' then raise exception 'Super Admin access required'; end if;
 select * into m from public.rto_lite_members where user_id=p_user for update;
 if not found or m.role='admin' then raise exception 'Select a non-Super Admin user'; end if;
 if p_access is not null then
  if array_position(p_access,null) is not null or not p_access <@ array['dashboard','rto_view','create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reopen_ready','reports','pod_download','client_mail','masters']::text[] or cardinality(p_access)>13 then raise exception 'Invalid activity'; end if;
  if p_access && array['create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reopen_ready']::text[] and not 'rto_view'=any(p_access) then raise exception 'RTO batch access is required for batch activities'; end if;
  if 'client_mail'=any(p_access) and not 'reports'=any(p_access) then raise exception 'Reports access is required for Gmail'; end if;
  if 'pod_download'=any(p_access) and not p_access && array['rto_view','reports']::text[] then raise exception 'RTO or Reports access is required for POD'; end if;
 end if;
 update public.rto_lite_members set activity_access=p_access where user_id=p_user;
 insert into rto_private.rto_activity_audit(actor,user_id,old_access,new_access) values(auth.uid(),p_user,m.activity_access,p_access);
end $$;
create or replace function public.rto_lite_set_activity_access(p_user uuid,p_access text[]) returns void language sql security invoker set search_path='' as $$ select rto_private.rto_lite_set_activity_access(p_user,p_access); $$;
revoke all on function rto_private.rto_lite_set_activity_access(uuid,text[]), public.rto_lite_set_activity_access(uuid,text[]) from public, anon;
grant execute on function rto_private.rto_lite_set_activity_access(uuid,text[]), public.rto_lite_set_activity_access(uuid,text[]) to authenticated;
CREATE OR REPLACE FUNCTION public.rto_lite_daily_scan_report(p_date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select case when (select public.rto_lite_has_activity('client_mail')) then
 coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'client_id',b.client_id,'client_name',b.client_name,'courier_name',b.courier_name,'batch_no',b.batch_no,'dock_no',b.dock_no,'receipt_date',b.receipt_date,'status',b.status,'awb',s.awb,'remark',s.remark,'operator_name',s.operator_name,'scanned_at',s.scanned_at) order by s.scanned_at,s.id)
 from public.rto_lite_scans s join public.rto_lite_batches b on b.id=s.batch_id
 where s.voided_at is null and b.status<>'deleted' and s.scanned_at >= (p_date::timestamp at time zone 'Asia/Kolkata') and s.scanned_at < ((p_date+1)::timestamp at time zone 'Asia/Kolkata')),'[]'::jsonb)
 else null end;
$function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_dashboard(p_start date, p_end date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with selected as materialized (
  select b.id,b.batch_no,b.received,b.client_id,b.client_name,b.courier_id,b.courier_name,b.receipt_date,b.dock_no,b.status
  from public.rto_lite_batches b
  where b.status<>'deleted' and (p_start is null or b.receipt_date>=p_start) and (p_end is null or b.receipt_date<=p_end)
 ), totals as (
  select coalesce(sum(received),0) received,count(*) filter(where status='open') open,
  count(*) filter(where status='awaiting_pod') pending,count(*) filter(where status='closed') closed,
  coalesce(sum(received) filter(where status='awaiting_pod'),0) balance,count(*) batch_count from selected
 ), by_client as (
  select client_id id,(array_agg(client_name order by batch_no desc))[1] name,sum(received) received,count(*) batches from selected group by client_id
 ), accounts as (
  select coalesce(m.id,c.id) id,coalesce(m.name,c.name) name,coalesce(c.received,0) received,coalesce(c.batches,0) batches
  from (select id,name from public.rto_lite_masters where kind='client') m full join by_client c on c.id=m.id
 ), couriers as (
  select (array_agg(courier_name order by batch_no desc))[1] name,sum(received) received,count(*) batches from selected group by courier_id
 ), qc_hours as (
  select s.remark,extract(hour from s.scanned_at at time zone 'Asia/Kolkata')::int as "hour",count(*) n
  from public.rto_lite_scans s join selected b on b.id=s.batch_id where s.voided_at is null group by 1,2
 ), recent as (select * from selected order by batch_no desc limit 10)
 select case when not (select public.rto_lite_has_activity('dashboard')) then null else jsonb_build_object(
  'summary',(select to_jsonb(t) from totals t),
  'accounts',coalesce((select jsonb_agg(a order by a.received desc,a.name) from accounts a),'[]'::jsonb),
  'couriers',coalesce((select jsonb_agg(c order by c.received desc,c.name) from couriers c),'[]'::jsonb),
  'qc_hours',coalesce((select jsonb_agg(q) from qc_hours q),'[]'::jsonb),
  'recent',coalesce((select jsonb_agg(r order by r.batch_no desc) from recent r),'[]'::jsonb)
 ) end;
$function$
;
revoke all on function rto_private.rto_lite_dashboard(date,date) from public, anon;
grant execute on function rto_private.rto_lite_dashboard(date,date) to authenticated;
create or replace function public.rto_lite_dashboard(p_start date,p_end date) returns jsonb language sql stable security invoker set search_path='' as $$ select rto_private.rto_lite_dashboard(p_start,p_end); $$;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_batch_admin(p_batch uuid, p_action text, p_reason text, p_status text, p_frozen_at timestamp with time zone, p_seen integer)
 RETURNS rto_lite_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches;
begin
 if not public.rto_lite_has_activity('reopen_ready') then raise exception 'Activity access denied'; end if;
 if p_action is null or p_action not in ('delete','reopen') or length(trim(coalesce(p_reason,''))) not between 1 and 200 then raise exception 'Action and reason required';end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found or b.status='deleted' then raise exception 'Batch not available';end if;
 if public.rto_lite_role() is distinct from 'admin' and (p_action<>'reopen' or b.status<>'awaiting_pod') then raise exception 'Warehouse Admin can only reopen Ready to close batches';end if;
 if b.status is distinct from p_status or b.frozen_at is distinct from p_frozen_at or b.received is distinct from p_seen then raise exception 'Batch changed. Refresh before continuing';end if;
 if p_action='reopen' and b.status not in ('awaiting_pod','closed') then raise exception 'Only locked or closed batches can be reopened';end if;
 insert into rto_private.rto_lite_batch_history(batch_id,action,reason,actor,previous_batch) values(b.id,p_action,trim(p_reason),auth.uid(),to_jsonb(b));
 if p_action='delete' then
   update public.rto_lite_batches set status='deleted' where id=b.id returning * into b;
 else
   update public.rto_lite_batches set status='open',frozen_at=null,closed_at=null,closed_by=null,pod_path=null,pod_mode=null where id=b.id returning * into b;
 end if;
 return b;
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_close(p_batch uuid, p_path text, p_mode text)
 RETURNS rto_lite_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches;
begin
 if not public.rto_lite_has_activity('close_batch') then raise exception 'Activity access denied'; end if;
 if auth.uid() is null or public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found then raise exception 'Batch not found'; end if;
 if b.status='closed' then return b; end if;
 if b.status<>'awaiting_pod' then raise exception 'Confirm and lock count first'; end if;
 if p_mode is null or p_path is null or p_mode not in ('unsigned','physical') or split_part(p_path,'/',1)<>p_batch::text or not exists(select 1 from storage.objects where bucket_id='rto-lite-pod' and name=p_path) then raise exception 'POD file required'; end if;
 update public.rto_lite_batches set status='closed',pod_path=p_path,pod_mode=p_mode,closed_at=now(),closed_by=auth.uid() where id=p_batch returning * into b;
 return b;
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_close_revision(p_batch uuid, p_path text, p_mode text, p_frozen_at timestamp with time zone)
 RETURNS rto_lite_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches;
begin
 if not public.rto_lite_has_activity('close_batch') then raise exception 'Activity access denied'; end if;
 if auth.uid() is null or public.rto_lite_role() is null then raise exception 'Access denied';end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found or b.status='deleted' then raise exception 'Batch not available';end if;
 if b.frozen_at is distinct from p_frozen_at then raise exception 'Batch changed. Generate POD again';end if;
 return rto_private.rto_lite_close(p_batch,p_path,p_mode);
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_create_batch(p_id uuid, p_client uuid, p_courier uuid, p_vehicle text, p_expected integer)
 RETURNS rto_lite_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches; cn text; cr text;
begin
 if not public.rto_lite_has_activity('create_batch') then raise exception 'Activity access denied'; end if;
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
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_create_batch_dock(p_id uuid, p_client uuid, p_courier uuid, p_vehicle text, p_expected integer, p_dock text)
 RETURNS rto_lite_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches; cn text; cr text; dock text:=trim(coalesce(p_dock,''));
begin
 if not public.rto_lite_has_activity('create_batch') then raise exception 'Activity access denied'; end if;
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
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_edit_remark(p_scan uuid, p_remark text, p_previous text)
 RETURNS rto_lite_scans
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.rto_lite_scans; b public.rto_lite_batches;
begin
 if not public.rto_lite_has_activity('edit_awb') then raise exception 'Activity access denied'; end if;
 if auth.uid() is null or public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 if p_remark is null or p_remark not in ('Good','Damage','Open Box','Wrong Product','Other Brand','Short Qty','Others') then raise exception 'Invalid shipment status'; end if;
 select * into s from public.rto_lite_scans where id=p_scan;
 if not found then raise exception 'Shipment not found'; end if;
 select * into b from public.rto_lite_batches where id=s.batch_id for update;
 if b.status is distinct from 'open' then raise exception 'Batch is locked for POD'; end if;
 select * into s from public.rto_lite_scans where id=p_scan and voided_at is null for update;
 if not found then raise exception 'Shipment no longer active'; end if;
 if s.remark=p_remark then return s; end if;
 if s.remark is distinct from p_previous then raise exception 'Status changed on another device. Close this dialog and refresh.'; end if;
 insert into rto_private.rto_lite_remark_history(scan_id,previous_remark,new_remark,changed_by) values(s.id,s.remark,p_remark,auth.uid());
 update public.rto_lite_scans set remark=p_remark where id=p_scan returning * into s;
 return s;
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_freeze(p_batch uuid, p_seen integer, p_representative text, p_note text)
 RETURNS rto_lite_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches; actual integer;
begin
 if not public.rto_lite_has_activity('lock_batch') then raise exception 'Activity access denied'; end if;
 if public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found then raise exception 'Batch not found'; end if;
 if b.status <> 'open' then return b; end if;
 select count(*) into actual from public.rto_lite_scans where batch_id=p_batch and voided_at is null;
 if actual <> p_seen then raise exception 'Count changed. Refresh and reconcile before closing.'; end if;
 if length(trim(coalesce(p_representative,'')))=0 then raise exception 'Courier representative name required'; end if;
 update public.rto_lite_batches set received=actual,status='awaiting_pod',frozen_at=now(),representative=trim(p_representative),mismatch_note=trim(coalesce(p_note,'')) where id=p_batch returning * into b;
 return b;
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_manage_masters(p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare x jsonb; k text; nm text; cd text; st text; rid uuid; n integer:=0; em text; ccval text; fm text;
begin
 if not public.rto_lite_has_activity('masters') then raise exception 'Activity access denied'; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>1000 then raise exception 'Import up to 1000 records at a time';end if;
 lock table public.rto_lite_masters in share row exclusive mode;
 for x in select value from jsonb_array_elements(p_rows) loop
  k:=x->>'kind'; nm:=trim(coalesce(x->>'name','')); cd:=trim(coalesce(x->>'code','')); st:=coalesce(x->>'status','Active');em:=trim(coalesce(x->>'email',''));ccval:=trim(coalesce(x->>'cc',''));
  if k is null or k not in ('client','courier','sku','warehouse','condition') or length(nm) not between 1 and 120 or st not in ('Active','On Hold','Inactive') or length(cd)>80 or length(em)>500 or length(ccval)>500 or length(coalesce(x->>'contact',''))>120 or length(coalesce(x->>'category',''))>200 then raise exception 'Invalid master record: %',nm;end if;
  if em ~ '[[:cntrl:]]' or ccval ~ '[[:cntrl:]]' then raise exception 'Invalid email field';end if;
  fm:=nullif(trim(coalesce(x->>'from_email','')),'');
  if fm is not null and (length(fm)>254 or fm !~ '^[A-Za-z0-9_.+''-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}$') then raise exception 'Invalid From email';end if;
  rid:=nullif(x->>'id','')::uuid;
  if rid is null then select id into rid from public.rto_lite_masters where kind=k and (lower(trim(name))=lower(nm) or (cd<>'' and lower(code)=lower(cd))) order by (lower(trim(name))=lower(nm)) desc limit 1;end if;
  if k='condition' and (rid is null or not exists(select 1 from public.rto_lite_masters where id=rid and kind=k and name=nm)) then raise exception 'Return condition labels are fixed for POD compatibility';end if;
  if cd='' then cd:=upper(left(k,3))||'-'||upper(left(gen_random_uuid()::text,8));end if;
  if rid is null then
   insert into public.rto_lite_masters(kind,name,code,category,email,cc,from_email,contact,active,on_hold) values(k,nm,cd,coalesce(x->>'category',''),em,ccval,coalesce(fm,''),coalesce(x->>'contact',''),st='Active',st='On Hold');
  else
   update public.rto_lite_masters set name=nm,code=cd,category=coalesce(x->>'category',''),email=em,cc=ccval,from_email=case when x ? 'from_email' then coalesce(fm,'') else from_email end,contact=coalesce(x->>'contact',''),active=st='Active',on_hold=st='On Hold' where id=rid and kind=k;
   if not found then raise exception 'Master record not found';end if;
  end if;
  n:=n+1;
 end loop;
 return n;
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_save_master(p_kind text, p_name text, p_email text)
 RETURNS rto_lite_masters
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m public.rto_lite_masters;
begin
 if not public.rto_lite_has_activity('masters') then raise exception 'Activity access denied'; end if;
 insert into public.rto_lite_masters(kind,name,email) values(p_kind,trim(p_name),trim(coalesce(p_email,'')))
 on conflict(kind,(lower(trim(name)))) do update set email=excluded.email,active=true,on_hold=false returning * into m;
 return m;
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_scan(p_batch uuid, p_awb text, p_remark text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches; s public.rto_lite_scans; who text; code text:=upper(trim(p_awb));
begin
 if not public.rto_lite_has_activity('scan_awb') then raise exception 'Activity access denied'; end if;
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
end $function$
;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_void(p_scan uuid, p_reason text)
 RETURNS rto_lite_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches; s public.rto_lite_scans;
begin
 if not public.rto_lite_has_activity('delete_awb') then raise exception 'Activity access denied'; end if;
 if auth.uid() is null or public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Correction reason required'; end if;
 select * into s from public.rto_lite_scans where id=p_scan;
 if not found then raise exception 'Scan not found'; end if;
 select * into b from public.rto_lite_batches where id=s.batch_id for update;
 if b.status <> 'open' then raise exception 'Batch locked'; end if;
 update public.rto_lite_scans set voided_at=now(),voided_by=auth.uid(),void_reason=trim(p_reason) where id=p_scan and voided_at is null;
 if found then update public.rto_lite_batches set received=received-1 where id=b.id returning * into b; end if;
 return b;
end $function$
;
alter policy rto_lite_batch_read on public.rto_lite_batches using ((select public.rto_lite_has_activity('rto_view') or public.rto_lite_has_activity('reports')) and status<>'deleted');
alter policy rto_lite_scan_read on public.rto_lite_scans using ((select public.rto_lite_has_activity('rto_view') or public.rto_lite_has_activity('reports')) and exists(select 1 from public.rto_lite_batches b where b.id=batch_id and b.status<>'deleted'));
alter policy rto_lite_pod_read on storage.objects using (bucket_id='rto-lite-pod' and (select public.rto_lite_has_activity('pod_download') or public.rto_lite_has_activity('close_batch')));
alter policy rto_lite_pod_write on storage.objects with check (bucket_id='rto-lite-pod' and (select public.rto_lite_has_activity('close_batch')) and exists(select 1 from public.rto_lite_batches b where b.id::text=split_part(objects.name,'/',1) and b.status='awaiting_pod'));
alter policy rto_gmail_read on public.rto_lite_gmail_config using ((select public.rto_lite_has_activity('client_mail')));

