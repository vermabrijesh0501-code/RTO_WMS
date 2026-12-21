-- Keep the legacy expected column for compatibility; it is no longer required by the workflow.
begin;
alter table public.rto_lite_scans drop constraint if exists rto_lite_scans_remark_check;
alter table public.rto_lite_scans add constraint rto_lite_scans_remark_check check (remark in ('Good','Damage','Open Box','Wrong Product','Other Brand','Short Qty','Others'));
create table if not exists rto_private.rto_lite_remark_history (
 id bigint generated always as identity primary key,
 scan_id uuid not null references public.rto_lite_scans(id),
 previous_remark text not null, new_remark text not null,
 changed_by uuid not null references auth.users(id),
 changed_at timestamptz not null default now()
);
alter table rto_private.rto_lite_remark_history enable row level security;
revoke all on rto_private.rto_lite_remark_history from public,anon,authenticated;
create or replace function rto_private.rto_lite_freeze(p_batch uuid,p_seen integer,p_representative text,p_note text) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; actual integer;
begin
 if public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found then raise exception 'Batch not found'; end if;
 if b.status <> 'open' then return b; end if;
 select count(*) into actual from public.rto_lite_scans where batch_id=p_batch and voided_at is null;
 if actual <> p_seen then raise exception 'Count changed. Refresh and reconcile before closing.'; end if;
 if length(trim(coalesce(p_representative,'')))=0 then raise exception 'Courier representative name required'; end if;
 update public.rto_lite_batches set received=actual,status='awaiting_pod',frozen_at=now(),representative=trim(p_representative),mismatch_note=trim(coalesce(p_note,'')) where id=p_batch returning * into b;
 return b;
end $$;


create or replace function rto_private.rto_lite_edit_remark(p_scan uuid,p_remark text,p_previous text)
returns public.rto_lite_scans language plpgsql security definer set search_path='' as $$
declare s public.rto_lite_scans; b public.rto_lite_batches;
begin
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
end $$;
create or replace function public.rto_lite_edit_remark(p_scan uuid,p_remark text,p_previous text)
returns public.rto_lite_scans language sql security invoker set search_path='' as $$
 select rto_private.rto_lite_edit_remark(p_scan,p_remark,p_previous);
$$;
revoke all on function rto_private.rto_lite_edit_remark(uuid,text,text),public.rto_lite_edit_remark(uuid,text,text) from public,anon;
grant execute on function rto_private.rto_lite_edit_remark(uuid,text,text),public.rto_lite_edit_remark(uuid,text,text) to authenticated;
commit;
