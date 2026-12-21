begin;
alter table public.rto_lite_masters add column if not exists code text not null default '';
alter table public.rto_lite_masters add column if not exists category text not null default '';
alter table public.rto_lite_masters add column if not exists contact text not null default '';
alter table public.rto_lite_masters add column if not exists cc text not null default '';
alter table public.rto_lite_masters add column if not exists on_hold boolean not null default false;
alter table public.rto_lite_masters drop constraint if exists rto_lite_masters_kind_check;
alter table public.rto_lite_masters add constraint rto_lite_masters_kind_check check(kind in ('client','courier','sku','warehouse','condition'));
alter table public.rto_lite_masters add constraint rto_lite_masters_hold_check check(not(active and on_hold));
alter table public.rto_lite_masters add constraint rto_lite_masters_condition_check check(kind<>'condition' or (name in ('Good','Damage','Open Box','Wrong Product','Other Brand','Short Qty','Others') and (name<>'Good' or active)));
update public.rto_lite_masters set code=upper(case kind when 'client' then 'CLI' else 'CR' end)||'-'||upper(left(id::text,8)) where code='';
insert into public.rto_lite_masters(kind,name,code,category) values
 ('warehouse','Saidhara Warehouse','WH-SDH','Bhiwandi'),
 ('condition','Good','QC-GOOD','Standard'),('condition','Damage','QC-DMG','Exception'),('condition','Open Box','QC-OPEN','Exception'),('condition','Wrong Product','QC-WRONG','Exception'),('condition','Other Brand','QC-BRAND','Exception'),('condition','Short Qty','QC-SHORT','Exception'),('condition','Others','QC-OTHER','Exception')
 on conflict(kind,(lower(trim(name)))) do nothing;
create unique index if not exists rto_lite_master_code on public.rto_lite_masters(kind,lower(code)) where code<>'';
alter table public.rto_lite_members add column if not exists on_hold boolean not null default false;
alter table public.rto_lite_members add constraint rto_lite_members_hold_check check(not(active and on_hold));

create or replace function rto_private.rto_lite_manage_masters(p_rows jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare x jsonb; k text; nm text; cd text; st text; rid uuid; n integer:=0; em text; ccval text;
begin
 if auth.uid() is null or public.rto_lite_role() is distinct from 'admin' then raise exception 'Admin access required'; end if;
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
create or replace function public.rto_lite_manage_masters(p_rows jsonb) returns integer language sql security invoker set search_path='' as $$ select rto_private.rto_lite_manage_masters(p_rows); $$;
create or replace function rto_private.rto_lite_list_members() returns table(user_id uuid,display_name text,email text,role text,active boolean,on_hold boolean) language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.rto_lite_role() is distinct from 'admin' then raise exception 'Admin access required';end if;
 return query select m.user_id,m.display_name,u.email::text,m.role,m.active,m.on_hold from public.rto_lite_members m join auth.users u on u.id=m.user_id order by m.display_name;
end $$;
create or replace function public.rto_lite_list_members() returns table(user_id uuid,display_name text,email text,role text,active boolean,on_hold boolean) language sql security invoker set search_path='' as $$ select * from rto_private.rto_lite_list_members(); $$;
create or replace function rto_private.rto_lite_manage_member(p_user uuid,p_email text,p_name text,p_role text,p_status text) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid;
begin
 if auth.uid() is null or public.rto_lite_role() is distinct from 'admin' then raise exception 'Admin access required';end if;
 if p_role is null or p_role not in ('admin','operator') or p_status is null or p_status not in ('Active','On Hold','Inactive') or length(trim(coalesce(p_name,''))) not between 1 and 120 then raise exception 'Invalid user details';end if;
 lock table public.rto_lite_members in share row exclusive mode;
 if p_user is null then select id into uid from auth.users where lower(email)=lower(trim(p_email)); if uid is null then raise exception 'Create or invite this email in Supabase Auth first';end if; if exists(select 1 from public.rto_lite_members where user_id=uid) then raise exception 'User already approved. Edit existing row.';end if; else uid:=p_user; if not exists(select 1 from public.rto_lite_members where user_id=uid) then raise exception 'User not found';end if;end if;
 if uid=auth.uid() and (p_role<>'admin' or p_status<>'Active') then raise exception 'You cannot deactivate or demote your own admin account';end if;
 insert into public.rto_lite_members(user_id,display_name,role,active,on_hold) values(uid,trim(p_name),p_role,p_status='Active',p_status='On Hold') on conflict(user_id) do update set display_name=excluded.display_name,role=excluded.role,active=excluded.active,on_hold=excluded.on_hold;
 return uid;
end $$;
create or replace function public.rto_lite_manage_member(p_user uuid,p_email text,p_name text,p_role text,p_status text) returns uuid language sql security invoker set search_path='' as $$ select rto_private.rto_lite_manage_member(p_user,p_email,p_name,p_role,p_status); $$;
revoke all on function rto_private.rto_lite_manage_masters(jsonb),public.rto_lite_manage_masters(jsonb),rto_private.rto_lite_list_members(),public.rto_lite_list_members(),rto_private.rto_lite_manage_member(uuid,text,text,text,text),public.rto_lite_manage_member(uuid,text,text,text,text) from public,anon;
grant execute on function rto_private.rto_lite_manage_masters(jsonb),public.rto_lite_manage_masters(jsonb),rto_private.rto_lite_list_members(),public.rto_lite_list_members(),rto_private.rto_lite_manage_member(uuid,text,text,text,text),public.rto_lite_manage_member(uuid,text,text,text,text) to authenticated;

create or replace function rto_private.rto_lite_save_master(p_kind text,p_name text,p_email text) returns public.rto_lite_masters language plpgsql security definer set search_path='' as $$
declare m public.rto_lite_masters;
begin
 if public.rto_lite_role() is distinct from 'admin' then raise exception 'Admin access required'; end if;
 insert into public.rto_lite_masters(kind,name,email) values(p_kind,trim(p_name),trim(coalesce(p_email,'')))
 on conflict(kind,(lower(trim(name)))) do update set email=excluded.email,active=true,on_hold=false returning * into m;
 return m;
end $$;

-- Only active return conditions may be applied to new scans or condition changes.
create or replace function rto_private.rto_lite_check_condition() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if TG_OP='INSERT' or new.remark is distinct from old.remark then
  if not exists(select 1 from public.rto_lite_masters where kind='condition' and name=new.remark and active) then raise exception 'Return condition is inactive. Refresh the app.';end if;
 end if;
 return new;
end $$;
drop trigger if exists rto_lite_check_condition on public.rto_lite_scans;
create trigger rto_lite_check_condition before insert or update of remark on public.rto_lite_scans for each row execute function rto_private.rto_lite_check_condition();
commit;
