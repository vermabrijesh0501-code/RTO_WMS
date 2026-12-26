CREATE OR REPLACE FUNCTION rto_private.rto_lite_create_batch_dock(p_id uuid, p_client uuid, p_courier uuid, p_vehicle text, p_expected integer, p_dock text)
 RETURNS rto_lite_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.rto_lite_batches; cn text; cr text; dock text:=trim(coalesce(p_dock,'')); vehicle_raw text:=trim(coalesce(p_vehicle,'')); vehicle_clean text:=regexp_replace(upper(vehicle_raw),'[[:space:]-]','','g');
begin
 if not public.rto_lite_has_activity('create_batch') then raise exception 'Activity access denied'; end if;
 if auth.uid() is null or public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_id;
 if found then if b.status='deleted' then raise exception 'Batch was deleted';end if;return b;end if;
 if dock not in ('4','5','7','8','9','10') then raise exception 'Select Dock No. 4, 5, 7, 8, 9 or 10';end if;
 if vehicle_raw<>'' and (vehicle_raw !~ '^[A-Za-z0-9[:space:]-]+$' or vehicle_clean !~ '^([A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$') then raise exception 'Invalid vehicle number format. Example: MH04AB1234 or 23BH1234AA.';end if;
 select name into cn from public.rto_lite_masters where id=p_client and kind='client' and active;
 select name into cr from public.rto_lite_masters where id=p_courier and kind='courier' and active;
 if cn is null or cr is null then raise exception 'Select an active client and courier';end if;
 insert into public.rto_lite_batches(id,client_id,courier_id,client_name,courier_name,vehicle,expected,created_by,dock_no)
 values(p_id,p_client,p_courier,cn,cr,vehicle_clean,p_expected,auth.uid(),dock)
 on conflict(id) do nothing returning * into b;
 if b.id is null then select * into b from public.rto_lite_batches where id=p_id;end if;
 return b;
end $function$
;
