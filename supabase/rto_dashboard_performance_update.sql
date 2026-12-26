-- Dashboard: one authorized read, no per-batch downloads.
-- Keep the same RLS access boundaries, cache session checks per statement.
alter policy rto_lite_member_read on public.rto_lite_members using (user_id=(select auth.uid()) or (select public.rto_lite_role())='admin');
alter policy rto_lite_master_read on public.rto_lite_masters using ((select public.rto_lite_role()) is not null);
alter policy rto_lite_batch_read on public.rto_lite_batches using ((select public.rto_lite_role()) is not null and status<>'deleted');
alter policy rto_lite_scan_read on public.rto_lite_scans using ((select public.rto_lite_role()) is not null and exists(select 1 from public.rto_lite_batches b where b.id=rto_lite_scans.batch_id and b.status<>'deleted'));

create or replace function public.rto_lite_dashboard(p_start date,p_end date)
returns jsonb language sql stable security invoker set search_path='' as $$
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
 select case when (select public.rto_lite_role()) is null then null else jsonb_build_object(
  'summary',(select to_jsonb(t) from totals t),
  'accounts',coalesce((select jsonb_agg(a order by a.received desc,a.name) from accounts a),'[]'::jsonb),
  'couriers',coalesce((select jsonb_agg(c order by c.received desc,c.name) from couriers c),'[]'::jsonb),
  'qc_hours',coalesce((select jsonb_agg(q) from qc_hours q),'[]'::jsonb),
  'recent',coalesce((select jsonb_agg(r order by r.batch_no desc) from recent r),'[]'::jsonb)
 ) end;
$$;
revoke all on function public.rto_lite_dashboard(date,date) from public,anon;
grant execute on function public.rto_lite_dashboard(date,date) to authenticated;
