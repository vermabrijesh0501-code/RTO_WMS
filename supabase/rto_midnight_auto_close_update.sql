-- Auto closure preserves the confirmed scan count and makes the unsigned POD
-- reproducible on demand. Existing manually saved PODs are not modified.
alter table public.rto_lite_batches drop constraint if exists rto_lite_batches_pod_mode_check;
alter table public.rto_lite_batches add constraint rto_lite_batches_pod_mode_check
 check(pod_mode in ('digital','physical','unsigned','auto'));
alter table rto_private.rto_lite_batch_history alter column actor drop not null;
alter table rto_private.rto_lite_batch_history drop constraint if exists rto_lite_batch_history_action_check;
alter table rto_private.rto_lite_batch_history add constraint rto_lite_batch_history_action_check
 check((action in ('delete','reopen') and actor is not null) or (action='auto_close' and actor is null));

-- Not exposed through the public Data API. Only the privileged scheduler can execute.
create or replace function rto_private.rto_lite_midnight_auto_close()
returns integer language plpgsql security invoker set search_path='' as $$
declare
 b public.rto_lite_batches;
 today_ist date := (now() at time zone 'Asia/Kolkata')::date;
 cutoff timestamptz := today_ist::timestamp at time zone 'Asia/Kolkata';
 changed integer := 0;
begin
 for b in
   select * from public.rto_lite_batches
   where status='awaiting_pod' and receipt_date<today_ist
     and frozen_at is not null and frozen_at<cutoff
   order by id for update
 loop
   -- Never close an inconsistent locked manifest.
   if (select count(*) from public.rto_lite_scans s where s.batch_id=b.id and s.voided_at is null) <> b.received then
     continue;
   end if;
   insert into rto_private.rto_lite_batch_history(batch_id,action,reason,actor,previous_batch)
   values(b.id,'auto_close','Auto Closed by System (00:00 IST)',null,to_jsonb(b));
   update public.rto_lite_batches
     set status='closed',closed_at=now(),closed_by=null,pod_mode='auto'
     where id=b.id;
   changed:=changed+1;
 end loop;
 return changed;
end;
$$;
revoke all on function rto_private.rto_lite_midnight_auto_close() from public,anon,authenticated;
-- Midnight IST = 18:30 UTC. Do not execute the job immediately on installation.
select cron.schedule('rto-midnight-auto-close-ist','30 18 * * *',
  $job$select rto_private.rto_lite_midnight_auto_close();$job$);
