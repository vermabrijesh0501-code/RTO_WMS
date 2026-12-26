begin;
set local lock_timeout='5s';
alter table public.rto_lite_masters drop constraint rto_lite_masters_condition_check;
alter table public.rto_lite_masters add constraint rto_lite_masters_condition_check check(kind<>'condition' or (name in ('Good','Damage','Open Box','Damage Box','Wrong Product','Other Brand','Short Qty','Others') and (name<>'Good' or active)));
alter table public.rto_lite_scans drop constraint rto_lite_scans_remark_check;
alter table public.rto_lite_scans add constraint rto_lite_scans_remark_check check(remark in ('Good','Damage','Open Box','Damage Box','Wrong Product','Other Brand','Short Qty','Others'));
insert into public.rto_lite_masters(kind,name,code,category) values('condition','Damage Box','QC-DMGBOX','Exception') on conflict(kind,(lower(trim(name)))) do nothing;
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
 if p_remark is null or p_remark not in ('Good','Damage','Open Box','Damage Box','Wrong Product','Other Brand','Short Qty','Others') then raise exception 'Invalid shipment status'; end if;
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

commit;
