-- Permit automatically generated POD reports; preserve historic signed modes.
alter table public.rto_lite_batches drop constraint if exists rto_lite_batches_pod_mode_check;
alter table public.rto_lite_batches add constraint rto_lite_batches_pod_mode_check check(pod_mode in ('digital','physical','unsigned'));

create or replace function rto_private.rto_lite_close(p_batch uuid,p_path text,p_mode text) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches;
begin
 if auth.uid() is null or public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found then raise exception 'Batch not found'; end if;
 if b.status='closed' then return b; end if;
 if b.status<>'awaiting_pod' then raise exception 'Confirm and lock count first'; end if;
 if p_mode is null or p_path is null or p_mode not in ('unsigned','physical') or split_part(p_path,'/',1)<>p_batch::text or not exists(select 1 from storage.objects where bucket_id='rto-lite-pod' and name=p_path) then raise exception 'POD file required'; end if;
 update public.rto_lite_batches set status='closed',pod_path=p_path,pod_mode=p_mode,closed_at=now(),closed_by=auth.uid() where id=p_batch returning * into b;
 return b;
end $$;
