create or replace function rto_private.rto_lite_has_activity(p_activity text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select case when p_activity='delete_batch' and role not in ('admin','warehouse_admin') then false when role='admin' then p_activity=any(array['dashboard','rto_view','create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reopen_ready','reports','pod_download','client_mail','masters','delete_batch']::text[])
 else p_activity=any(coalesce(activity_access,case when role='warehouse_admin' then array['dashboard','rto_view','create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reopen_ready','reports','pod_download','client_mail','masters','delete_batch']::text[] else array['dashboard','rto_view','create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reports','pod_download']::text[] end)) end
 from public.rto_lite_members where user_id=auth.uid() and active),false);
$$;
create or replace function rto_private.rto_lite_set_activity_access(p_user uuid,p_access text[]) returns void language plpgsql security definer set search_path='' as $$
declare m public.rto_lite_members;
begin
 if public.rto_lite_role() is distinct from 'admin' then raise exception 'Super Admin access required'; end if;
 select * into m from public.rto_lite_members where user_id=p_user for update;
 if not found or m.role='admin' then raise exception 'Select a non-Super Admin user'; end if;
 if p_access is not null then
  if 'delete_batch'=any(p_access) and m.role<>'warehouse_admin' then raise exception 'Batch deletion can only be assigned to Admin'; end if;
  if array_position(p_access,null) is not null or not p_access <@ array['dashboard','rto_view','create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reopen_ready','reports','pod_download','client_mail','masters','delete_batch']::text[] or cardinality(p_access)>14 then raise exception 'Invalid activity'; end if;
  if p_access && array['create_batch','scan_awb','edit_awb','delete_awb','lock_batch','close_batch','reopen_ready','delete_batch']::text[] and not 'rto_view'=any(p_access) then raise exception 'RTO batch access is required for batch activities'; end if;
  if 'client_mail'=any(p_access) and not 'reports'=any(p_access) then raise exception 'Reports access is required for Gmail'; end if;
  if 'pod_download'=any(p_access) and not p_access && array['rto_view','reports']::text[] then raise exception 'RTO or Reports access is required for POD'; end if;
 end if;
 update public.rto_lite_members set activity_access=p_access where user_id=p_user;
 insert into rto_private.rto_activity_audit(actor,user_id,old_access,new_access) values(auth.uid(),p_user,m.activity_access,p_access);
end $$;
CREATE OR REPLACE FUNCTION rto_private.rto_lite_batch_admin(p_batch uuid, p_action text, p_reason text, p_status text, p_frozen_at timestamp with time zone, p_seen integer)
 RETURNS rto_lite_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches;
begin
 if p_action is null or p_action not in ('delete','reopen') or length(trim(coalesce(p_reason,''))) not between 1 and 200 then raise exception 'Action and reason required';end if;
 if (p_action='delete' and not public.rto_lite_has_activity('delete_batch')) or (p_action='reopen' and not public.rto_lite_has_activity('reopen_ready')) then raise exception 'Activity access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found or b.status='deleted' then raise exception 'Batch not available';end if;
 if p_action='reopen' and public.rto_lite_role() is distinct from 'admin' and b.status<>'awaiting_pod' then raise exception 'Warehouse Admin can only reopen Ready to close batches';end if;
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

-- One-time, requested initial grant for current active Admin users already permitted
-- to view RTO batches. Preserve all other explicit checkboxes. The nil actor identifies
-- the system migration, not an interactive user.
with eligible as materialized (
 select user_id,activity_access as old_access from public.rto_lite_members
 where active and role='warehouse_admin' and 'rto_view'=any(activity_access)
 and not 'delete_batch'=any(activity_access)
), changed as (
 update public.rto_lite_members m set activity_access=array_append(e.old_access,'delete_batch')
 from eligible e where m.user_id=e.user_id returning m.user_id,e.old_access,m.activity_access
)
insert into rto_private.rto_activity_audit(actor,user_id,old_access,new_access)
select '00000000-0000-0000-0000-000000000000'::uuid,user_id,old_access,activity_access from changed;
