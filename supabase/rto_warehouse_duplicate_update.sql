-- Cross-batch duplicate guard. Warehouse-wide: receipt date + normalized AWB, irrespective of account or courier.
-- No existing scans are modified. Compatible with already-open clients.
create or replace function rto_private.rto_lite_scan(p_batch uuid,p_awb text,p_remark text,p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; s public.rto_lite_scans; who text; code text:=upper(trim(p_awb)); patterns text[]; enabled boolean; issue text; existing_batch_no bigint; existing_account text;
begin
 if not public.rto_lite_has_activity('scan_awb') then raise exception 'Activity access denied'; end if;
 if public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select display_name into who from public.rto_lite_members where user_id=auth.uid() and active;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found or b.status='deleted' then raise exception 'Batch not available'; end if;
 select * into s from public.rto_lite_scans where id=p_id and batch_id=p_batch and awb=code and voided_at is null and operator_id=auth.uid();
 if found then return jsonb_build_object('result','saved','scan',to_jsonb(s),'received',b.received); end if;
 if b.status <> 'open' then raise exception 'Batch is locked for POD'; end if;
 if exists(select 1 from public.rto_lite_scans where batch_id=p_batch and awb=code and voided_at is null) then
  return jsonb_build_object('result','duplicate','received',b.received); end if;
 -- Serialize the same receipt-date/AWB across devices and batches. Existing
 -- row locks and operation-ID retry handling are preserved above.
 perform pg_advisory_xact_lock(hashtextextended('rto-warehouse-awb|'||(b.receipt_date-date '2000-01-01')::text||'|'||code, 0));
 select other.batch_no,other.client_name into existing_batch_no,existing_account
 from public.rto_lite_scans prior
 join public.rto_lite_batches other on other.id=prior.batch_id
 where prior.awb=code and prior.voided_at is null
   and other.status<>'deleted' and other.id<>b.id
   and other.receipt_date=b.receipt_date
 order by prior.scanned_at,other.batch_no limit 1;
 if found then
  return jsonb_build_object('result','rejected',
    'duplicate_batch_no',existing_batch_no,
    'reason','AWB '||code||' already scanned in RTO-'||lpad(existing_batch_no::text,greatest(6,length(existing_batch_no::text)),'0')||' | Account: '||coalesce(existing_account,'Unknown')||' | Already received on this date. Do not scan again.',
    'received',b.received);
 end if;
 select awb_patterns,awb_validation_active into patterns,enabled from public.rto_lite_masters where id=b.courier_id and kind='courier';
 if coalesce(enabled,false) then
  issue:=rto_private.rto_awb_issue(code,patterns);
  if issue is not null then return jsonb_build_object('result','rejected','reason',issue,'received',b.received); end if;
 end if;
 insert into public.rto_lite_scans(id,batch_id,awb,remark,operator_id,operator_name) values(p_id,p_batch,code,p_remark,auth.uid(),who) returning * into s;
 update public.rto_lite_batches set received=received+1 where id=p_batch returning * into b;
 return jsonb_build_object('result','saved','scan',to_jsonb(s),'received',b.received);
end $$;
