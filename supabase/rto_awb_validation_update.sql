-- Add editable courier masks. Install rules disabled until compatible UI is deployed.
alter table public.rto_lite_masters add column if not exists awb_patterns text[] not null default '{}';
alter table public.rto_lite_masters add column if not exists awb_validation_active boolean not null default false;
-- A=ASCII letter, 9=digit, X=letter/digit; optional literal prefix followed by colon.
create or replace function rto_private.rto_awb_mask_valid(p text) returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(p ~ '^([A-Z0-9]{1,10}:)?[A9X]{1,20}$' and length(replace(p,':','')) between 8 and 20,false)
$$;
create or replace function rto_private.rto_awb_issue(p_awb text,p_patterns text[]) returns text language plpgsql immutable security invoker set search_path='' as $$
declare code text:=upper(trim(coalesce(p_awb,''))); p text; mask text; prefix text; rx text;
begin
 if length(code) not between 8 and 20 then return 'AWB must contain 8–20 characters.'; end if;
 if code !~ '^[A-Z0-9]+$' then return 'Only letters A–Z and digits 0–9 are allowed.'; end if;
 if coalesce(cardinality(p_patterns),0)=0 then return null; end if;
 foreach p in array p_patterns loop
  if not rto_private.rto_awb_mask_valid(p) then continue; end if;
  prefix:=case when strpos(p,':')>0 then split_part(p,':',1) else '' end;
  mask:=case when strpos(p,':')>0 then split_part(p,':',2) else p end;
  rx:='^'||prefix;
  for i in 1..length(mask) loop
   rx:=rx||case substr(mask,i,1) when 'A' then '[A-Z]' when '9' then '[0-9]' else '[A-Z0-9]' end;
  end loop;
  if code ~ (rx||'$') then return null;end if;
 end loop;
 return 'AWB does not match the selected courier format. Scan the correct shipping label.';
end $$;
revoke all on function rto_private.rto_awb_mask_valid(text),rto_private.rto_awb_issue(text,text[]) from public,anon,authenticated;

-- Candidates inferred from repeated observed shapes; singleton outliers excluded unless
-- they match a corroborated family. Unknown couriers have only the general guard.
update public.rto_lite_masters m set awb_patterns=v.patterns
from (values
 ('Amazon',array['999999999999']),
 ('Blitz',array['GS:9999999999']),
 ('Bluedart',array['99999999999']),
 ('Delivery',array['999999999999','9999999999999','99999999999999','999999999999999','9999999999999999','KEKKA:999999','SXD:99999']),
 ('DTDC',array['9A999999999','999999999999','99999999','A99999999','KEKKA:999999']),
 ('E-kart',array['AAAA9999999999','9999999999999','SF:9999999999A','ST:9AAA99999999999','SB:9A99AA99999999','SB:9AA99AA99999999','SB:9A99AA999999999']),
 ('Elastic Run',array['YR:9999999999999999AA','ILER:99999999','EZ:XXXXXXXXXXXX']),
 ('India post',array['AA999999999AA','KEKKA:999999','SXD:99999']),
 ('Pickndel',array['PA:9999999']),
 ('Shadowfax _Messho',array['SF:9999999999AAA','SF:9999999999AA','SF:99999999AAA','R:9999999999AAA','R:9999999999AA','RT:999999999','99999999999999']),
 ('Shadowfax _NDD',array['SF:9999999999AAA','R:9999999999AA','R:9999999999AAA','R:999999999AA']),
 ('Shirocket',array['RX:9999AA999999','KEKKA:999999']),
 ('Volmo',array['VL:9999999999999']),
 ('Xpressbess',array['999999999999','9999999999999','99999999999999','999999999999999','KEKKA:999999'])
) v(name,patterns) where m.kind='courier' and m.name=v.name and cardinality(m.awb_patterns)=0;

create or replace function rto_private.rto_lite_set_awb_rules(p_courier uuid,p_patterns text[],p_enabled boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.rto_lite_role() is distinct from 'admin' then raise exception 'Super Admin access required';end if;
 if p_patterns is null or p_enabled is null or cardinality(p_patterns)>40 or exists(select 1 from unnest(p_patterns) p where not rto_private.rto_awb_mask_valid(p)) then raise exception 'Invalid AWB pattern. Use A, 9, X and optional literal prefix; total length 8–20.';end if;
 update public.rto_lite_masters set awb_patterns=p_patterns,awb_validation_active=p_enabled where id=p_courier and kind='courier';
 if not found then raise exception 'Courier not found';end if;
end $$;
create or replace function public.rto_lite_set_awb_rules(p_courier uuid,p_patterns text[],p_enabled boolean) returns void language sql security invoker set search_path='' as $$select rto_private.rto_lite_set_awb_rules(p_courier,p_patterns,p_enabled)$$;
revoke all on function rto_private.rto_lite_set_awb_rules(uuid,text[],boolean),public.rto_lite_set_awb_rules(uuid,text[],boolean) from public,anon,authenticated;
grant execute on function rto_private.rto_lite_set_awb_rules(uuid,text[],boolean),public.rto_lite_set_awb_rules(uuid,text[],boolean) to authenticated;

-- Read-only review. No historic scans are deleted or changed.
create or replace function rto_private.rto_lite_awb_suspects(p_courier uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare patterns text[]; result jsonb;
begin
 if auth.uid() is null or public.rto_lite_role() is distinct from 'admin' then raise exception 'Super Admin access required';end if;
 select awb_patterns into patterns from public.rto_lite_masters where id=p_courier and kind='courier';
 if not found then raise exception 'Courier not found';end if;
 with flagged as materialized (
  select s.awb,b.batch_no,b.client_name,b.receipt_date,s.scanned_at,rto_private.rto_awb_issue(s.awb,patterns) as reason
  from public.rto_lite_scans s join public.rto_lite_batches b on b.id=s.batch_id
  where b.courier_id=p_courier and b.status<>'deleted' and s.voided_at is null
 ), issues as (select * from flagged where reason is not null)
 select jsonb_build_object('total',(select count(*) from issues),'rows',coalesce((select jsonb_agg(to_jsonb(x)) from (select * from issues order by scanned_at desc limit 500) x),'[]'::jsonb)) into result;
 return result;
end $$;
create or replace function public.rto_lite_awb_suspects(p_courier uuid) returns jsonb language sql stable security invoker set search_path='' as $$select rto_private.rto_lite_awb_suspects(p_courier)$$;
revoke all on function rto_private.rto_lite_awb_suspects(uuid),public.rto_lite_awb_suspects(uuid) from public,anon,authenticated;
grant execute on function rto_private.rto_lite_awb_suspects(uuid),public.rto_lite_awb_suspects(uuid) to authenticated;

-- Preserve operation ID idempotency, batch locking, duplicate detection and counters.
create or replace function rto_private.rto_lite_scan(p_batch uuid,p_awb text,p_remark text,p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.rto_lite_batches; s public.rto_lite_scans; who text; code text:=upper(trim(p_awb)); patterns text[]; enabled boolean; issue text;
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
 select awb_patterns,awb_validation_active into patterns,enabled from public.rto_lite_masters where id=b.courier_id and kind='courier';
 if coalesce(enabled,false) then
  issue:=rto_private.rto_awb_issue(code,patterns);
  if issue is not null then return jsonb_build_object('result','rejected','reason',issue,'received',b.received); end if;
 end if;
 insert into public.rto_lite_scans(id,batch_id,awb,remark,operator_id,operator_name) values(p_id,p_batch,code,p_remark,auth.uid(),who) returning * into s;
 update public.rto_lite_batches set received=received+1 where id=p_batch returning * into b;
 return jsonb_build_object('result','saved','scan',to_jsonb(s),'received',b.received);
end $$;
