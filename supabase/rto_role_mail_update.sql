-- Preserve historic master and batch data; extend only role permissions and mail settings.
alter table public.rto_lite_masters add column if not exists from_email text not null default '' check(length(from_email)<=254);
alter policy rto_gmail_read on public.rto_lite_gmail_config using ((select public.rto_lite_role()) in ('admin','warehouse_admin'));
create or replace function rto_private.rto_lite_batch_admin(p_batch uuid,p_action text,p_reason text,p_status text,p_frozen_at timestamptz,p_seen integer) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches;
begin
 if auth.uid() is null or coalesce(public.rto_lite_role(),'') not in ('admin','warehouse_admin') then raise exception 'Admin access required';end if;
 if p_action is null or p_action not in ('delete','reopen') or length(trim(coalesce(p_reason,''))) not between 1 and 200 then raise exception 'Action and reason required';end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found or b.status='deleted' then raise exception 'Batch not available';end if;
 if public.rto_lite_role()='warehouse_admin' and (p_action<>'reopen' or b.status<>'awaiting_pod') then raise exception 'Warehouse Admin can only reopen Ready to close batches';end if;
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
create or replace function rto_private.rto_lite_manage_masters(p_rows jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare x jsonb; k text; nm text; cd text; st text; rid uuid; n integer:=0; em text; ccval text; fm text;
begin
 if auth.uid() is null or coalesce(public.rto_lite_role(),'') not in ('admin','warehouse_admin') then raise exception 'Admin access required'; end if;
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
end $$;


-- Scans by actual IST scan day (including scans in batches created earlier), not receipt date.
create or replace function public.rto_lite_daily_scan_report(p_date date)
returns jsonb language sql stable security invoker set search_path='' as $$
 select case when (select public.rto_lite_role()) in ('admin','warehouse_admin') then
 coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'client_id',b.client_id,'client_name',b.client_name,'courier_name',b.courier_name,'batch_no',b.batch_no,'dock_no',b.dock_no,'receipt_date',b.receipt_date,'status',b.status,'awb',s.awb,'remark',s.remark,'operator_name',s.operator_name,'scanned_at',s.scanned_at) order by s.scanned_at,s.id)
 from public.rto_lite_scans s join public.rto_lite_batches b on b.id=s.batch_id
 where s.voided_at is null and b.status<>'deleted' and s.scanned_at >= (p_date::timestamp at time zone 'Asia/Kolkata') and s.scanned_at < ((p_date+1)::timestamp at time zone 'Asia/Kolkata')),'[]'::jsonb)
 else null end;
$$;
revoke all on function public.rto_lite_daily_scan_report(date) from public,anon;
grant execute on function public.rto_lite_daily_scan_report(date) to authenticated;
create index if not exists rto_lite_scan_day_active on public.rto_lite_scans(scanned_at,id) where voided_at is null;
