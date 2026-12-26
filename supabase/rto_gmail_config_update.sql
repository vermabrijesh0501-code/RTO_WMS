-- Only a public OAuth client ID, never a client secret or Google token.
create table public.rto_lite_gmail_config (
 id integer primary key check (id=1),
 client_id text check (client_id is null or (char_length(client_id)<=256 and client_id ~ '^[0-9]+-[A-Za-z0-9_-]+[.]apps[.]googleusercontent[.]com$'))
);
insert into public.rto_lite_gmail_config(id,client_id) values (1,null);
alter table public.rto_lite_gmail_config enable row level security;
revoke all on public.rto_lite_gmail_config from public,anon,authenticated;
grant select on public.rto_lite_gmail_config to authenticated;
grant update(client_id) on public.rto_lite_gmail_config to authenticated;
create policy rto_gmail_read on public.rto_lite_gmail_config for select to authenticated using ((select public.rto_lite_role()) is not null);
create policy rto_gmail_admin_update on public.rto_lite_gmail_config for update to authenticated using ((select public.rto_lite_role())='admin') with check ((select public.rto_lite_role())='admin');
