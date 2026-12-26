-- Config is visible to Super Admin only. No tokens or secrets in the public table.
create table public.rto_lite_daily_mail (
 id integer primary key check(id=1),
 sender_email text not null default '',
 to_emails text not null default '',
 cc_emails text not null default '',
 connected_sender text not null default '',
 enabled boolean not null default false,
 check(not enabled or (sender_email<>'' and lower(sender_email)=lower(connected_sender) and to_emails<>''))
);
insert into public.rto_lite_daily_mail(id,to_emails) values(1,'Haresh.bhoir@emizainc.com, Brijesh.verma@emizainc.com');
alter table public.rto_lite_daily_mail enable row level security;
revoke all on public.rto_lite_daily_mail from public,anon,authenticated;
grant select on public.rto_lite_daily_mail to authenticated;
grant update(sender_email,to_emails,cc_emails,enabled) on public.rto_lite_daily_mail to authenticated;
grant all on public.rto_lite_daily_mail to service_role;
create policy daily_mail_read on public.rto_lite_daily_mail for select to authenticated using ((select public.rto_lite_role())='admin');
create policy daily_mail_write on public.rto_lite_daily_mail for update to authenticated using ((select public.rto_lite_role())='admin') with check ((select public.rto_lite_role())='admin');

create table public.rto_lite_daily_mail_log (
 report_date date primary key,
 state text not null check(state in ('processing','sent','failed','unknown')),
 count integer not null default 0,
 detail text not null default '',
 updated_at timestamptz not null default now()
);
alter table public.rto_lite_daily_mail_log enable row level security;
revoke all on public.rto_lite_daily_mail_log from public,anon,authenticated;
grant select on public.rto_lite_daily_mail_log to authenticated;
grant all on public.rto_lite_daily_mail_log to service_role;
create policy daily_mail_log_read on public.rto_lite_daily_mail_log for select to authenticated using ((select public.rto_lite_role())='admin');

-- Vault read/write functions are service-role only. The cron key is generated inside Postgres.
do $$begin
 if not exists(select 1 from vault.secrets where name='rto_daily_cron_key') then
 perform vault.create_secret(gen_random_uuid()::text||gen_random_uuid()::text,'rto_daily_cron_key','RTO daily scheduler authentication');
 end if;
end$$;
create or replace function rto_private.rto_daily_secret(p_name text,p_value text default null)
returns text language plpgsql security definer set search_path='' as $$
declare sid uuid; val text;
begin
 if p_name not in ('rto_daily_cron_key','rto_daily_google_credentials') then raise exception 'Invalid secret';end if;
 select id,decrypted_secret into sid,val from vault.decrypted_secrets where name=p_name;
 if p_value is not null then
  if p_name='rto_daily_cron_key' then raise exception 'Cron key cannot be modified';end if;
  if sid is null then perform vault.create_secret(p_value,p_name,'RTO offline Google authorization');else perform vault.update_secret(sid,p_value);end if;
  return null;
 end if;
 return val;
end$$;
create or replace function public.rto_daily_secret(p_name text,p_value text default null)
returns text language sql security invoker set search_path='' as $$select rto_private.rto_daily_secret(p_name,p_value);$$;
revoke all on function rto_private.rto_daily_secret(text,text),public.rto_daily_secret(text,text) from public,anon,authenticated;
grant usage on schema rto_private to service_role;
grant execute on function rto_private.rto_daily_secret(text,text),public.rto_daily_secret(text,text) to service_role;

create or replace function public.rto_daily_warehouse_report(p_date date)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'client_id',b.client_id,'client_name',b.client_name,'courier_name',b.courier_name,'batch_no',b.batch_no,'dock_no',b.dock_no,'receipt_date',b.receipt_date,'status',b.status,'awb',s.awb,'remark',s.remark,'operator_name',s.operator_name,'scanned_at',s.scanned_at) order by s.scanned_at,s.id),'[]'::jsonb)
 from public.rto_lite_scans s join public.rto_lite_batches b on b.id=s.batch_id
 where s.voided_at is null and b.status<>'deleted'
 and s.scanned_at >= (p_date::timestamp at time zone 'Asia/Kolkata')
 and s.scanned_at < ((p_date::timestamp+interval '22 hours') at time zone 'Asia/Kolkata');
$$;
revoke all on function public.rto_daily_warehouse_report(date) from public,anon,authenticated;
grant execute on function public.rto_daily_warehouse_report(date) to service_role;
