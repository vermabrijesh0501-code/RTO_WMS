-- Read-only monthly scan counts, based on actual IST scan dates.
create or replace function public.rto_lite_daily_scan_strip(p_start date,p_end date)
returns table(scan_date date,scan_count bigint)
language sql stable security invoker set search_path='' as $$
 select (s.scanned_at at time zone 'Asia/Kolkata')::date, count(*)
 from public.rto_lite_scans s
 join public.rto_lite_batches b on b.id=s.batch_id and b.status<>'deleted'
 where (select public.rto_lite_has_activity('dashboard'))
 and p_end between p_start and p_start+30
 and s.voided_at is null
 and s.scanned_at >= (p_start::timestamp at time zone 'Asia/Kolkata')
 and s.scanned_at < ((p_end+1)::timestamp at time zone 'Asia/Kolkata')
 group by 1 order by 1;
$$;
revoke all on function public.rto_lite_daily_scan_strip(date,date) from public,anon;
grant execute on function public.rto_lite_daily_scan_strip(date,date) to authenticated;
