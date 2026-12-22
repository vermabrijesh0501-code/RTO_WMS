-- Existing admin values remain Super Admin. Apply after master update.

alter table public.rto_lite_members drop constraint if exists rto_lite_members_role_check;

alter table public.rto_lite_members add constraint rto_lite_members_role_check check(role in ('admin','warehouse_admin','operator'));

create or replace function rto_private.rto_lite_manage_masters(p_rows jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare x jsonb; k text; nm text; cd text; st text; rid uuid; n integer:=0; em text; ccval text;
begin
 if auth.uid() is null or coalesce(public.rto_lite_role(),'') not in ('admin','warehouse_admin') then raise exception 'Admin access required'; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>1000 then raise exception 'Import up to 1000 records at a time';end if;
 lock table public.rto_lite_masters in share row exclusive mode;
 for x in select value from jsonb_array_elements(p_rows) loop
  k:=x->>'kind'; nm:=trim(coalesce(x->>'name','')); cd:=trim(coalesce(x->>'code','')); st:=coalesce(x->>'status','Active');em:=trim(coalesce(x->>'email',''));ccval:=trim(coalesce(x->>'cc',''));
  if k is null or k not in ('client','courier','sku','warehouse','condition') or length(nm) not between 1 and 120 or st not in ('Active','On Hold','Inactive') or length(cd)>80 or length(em)>500 or length(ccval)>500 or length(coalesce(x->>'contact',''))>120 or length(coalesce(x->>'category',''))>200 then raise exception 'Invalid master record: %',nm;end if;
  if em ~ '[[:cntrl:]]' or ccval ~ '[[:cntrl:]]' then raise exception 'Invalid email field';end if;
  rid:=nullif(x->>'id','')::uuid;
  if rid is null then select id into rid from public.rto_lite_masters where kind=k and (lower(trim(name))=lower(nm) or (cd<>'' and lower(code)=lower(cd))) order by (lower(trim(name))=lower(nm)) desc limit 1;end if;
  if k='condition' and (rid is null or not exists(select 1 from public.rto_lite_masters where id=rid and kind=k and name=nm)) then raise exception 'Return condition labels are fixed for POD compatibility';end if;
  if cd='' then cd:=upper(left(k,3))||'-'||upper(left(gen_random_uuid()::text,8));end if;
  if rid is null then
   insert into public.rto_lite_masters(kind,name,code,category,email,cc,contact,active,on_hold) values(k,nm,cd,coalesce(x->>'category',''),em,ccval,coalesce(x->>'contact',''),st='Active',st='On Hold');
  else
   update public.rto_lite_masters set name=nm,code=cd,category=coalesce(x->>'category',''),email=em,cc=ccval,contact=coalesce(x->>'contact',''),active=st='Active',on_hold=st='On Hold' where id=rid and kind=k;
   if not found then raise exception 'Master record not found';end if;
  end if;
  n:=n+1;
 end loop;
 return n;
end $$;

create or replace function rto_private.rto_lite_save_master(p_kind text,p_name text,p_email text) returns public.rto_lite_masters language plpgsql security definer set search_path='' as $$
declare m public.rto_lite_masters;
begin
 if coalesce(public.rto_lite_role(),'') not in ('admin','warehouse_admin') then raise exception 'Admin access required'; end if;
 insert into public.rto_lite_masters(kind,name,email) values(p_kind,trim(p_name),trim(coalesce(p_email,'')))
 on conflict(kind,(lower(trim(name)))) do update set email=excluded.email,active=true,on_hold=false returning * into m;
 return m;
end $$;

create or replace function rto_private.rto_lite_manage_member(p_user uuid,p_email text,p_name text,p_role text,p_status text) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid;
begin
 if auth.uid() is null or public.rto_lite_role() is distinct from 'admin' then raise exception 'Admin access required';end if;
 if p_role is null or p_role not in ('admin','warehouse_admin','operator') or p_status is null or p_status not in ('Active','On Hold','Inactive') or length(trim(coalesce(p_name,''))) not between 1 and 120 then raise exception 'Invalid user details';end if;
 lock table public.rto_lite_members in share row exclusive mode;
 if p_user is null then select id into uid from auth.users where lower(email)=lower(trim(p_email)); if uid is null then raise exception 'Create or invite this email in Supabase Auth first';end if; if exists(select 1 from public.rto_lite_members where user_id=uid) then raise exception 'User already approved. Edit existing row.';end if; else uid:=p_user; if not exists(select 1 from public.rto_lite_members where user_id=uid) then raise exception 'User not found';end if;end if;
 if uid=auth.uid() and (p_role<>'admin' or p_status<>'Active') then raise exception 'You cannot deactivate or demote your own admin account';end if;
 insert into public.rto_lite_members(user_id,display_name,role,active,on_hold) values(uid,trim(p_name),p_role,p_status='Active',p_status='On Hold') on conflict(user_id) do update set display_name=excluded.display_name,role=excluded.role,active=excluded.active,on_hold=excluded.on_hold;
 return uid;
end $$;

create or replace function rto_private.rto_lite_void(p_scan uuid,p_reason text) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; s public.rto_lite_scans;
begin
 if auth.uid() is null or public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Correction reason required'; end if;
 select * into s from public.rto_lite_scans where id=p_scan;
 if not found then raise exception 'Scan not found'; end if;
 select * into b from public.rto_lite_batches where id=s.batch_id for update;
 if b.status <> 'open' then raise exception 'Batch locked'; end if;
 update public.rto_lite_scans set voided_at=now(),voided_by=auth.uid(),void_reason=trim(p_reason) where id=p_scan and voided_at is null;
 if found then update public.rto_lite_batches set received=received-1 where id=b.id returning * into b; end if;
 return b;
end $$;

create or replace function rto_private.rto_lite_close(p_batch uuid,p_path text,p_mode text) returns public.rto_lite_batches language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches;
begin
 if public.rto_lite_role() is null then raise exception 'Access denied'; end if;
 select * into b from public.rto_lite_batches where id=p_batch for update;
 if not found then raise exception 'Batch not found'; end if;
 if b.status='closed' then return b; end if;
 if b.status<>'awaiting_pod' then raise exception 'Confirm and lock count first'; end if;
 if p_mode is null or p_path is null or p_mode <> 'physical' or split_part(p_path,'/',1)<>p_batch::text or not exists(select 1 from storage.objects where bucket_id='rto-lite-pod' and name=p_path) then raise exception 'Signed POD upload required'; end if;
 update public.rto_lite_batches set status='closed',pod_path=p_path,pod_mode=p_mode,closed_at=now(),closed_by=auth.uid() where id=p_batch returning * into b;
 return b;
end $$;
