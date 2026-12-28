-- Compact QC counts by batch for date/client/courier/status report filters.
-- Only report-enabled active members can read, under existing RLS.
create or replace function public.rto_lite_report_qc(p_start date,p_end date,p_dates date[],p_client uuid,p_courier uuid,p_status text)
returns jsonb language sql stable security invoker set search_path='' as $$
 with picked as materialized (
   select b.id from public.rto_lite_batches b
   where (select public.rto_lite_has_activity('reports'))
     and p_end between p_start and p_start+89
     and (p_dates is null or cardinality(p_dates) between 1 and 31)
     and b.status<>'deleted' and b.receipt_date between p_start and p_end
     and (p_dates is null or b.receipt_date=any(p_dates))
     and (p_client is null or b.client_id=p_client)
     and (p_courier is null or b.courier_id=p_courier)
     and (p_status is null or b.status=p_status)
 ), counts as (
   select s.batch_id,s.remark,count(*) n
   from public.rto_lite_scans s join picked b on b.id=s.batch_id
   where s.voided_at is null group by s.batch_id,s.remark
 ), per_batch as (
   select batch_id,jsonb_object_agg(remark,n) qc from counts group by batch_id
 )
 select case when (select public.rto_lite_has_activity('reports')) then coalesce((select jsonb_object_agg(batch_id,qc) from per_batch),'{}'::jsonb) else null end;
$$;
revoke all on function public.rto_lite_report_qc(date,date,date[],uuid,uuid,text) from public,anon;
grant execute on function public.rto_lite_report_qc(date,date,date[],uuid,uuid,text) to authenticated;
