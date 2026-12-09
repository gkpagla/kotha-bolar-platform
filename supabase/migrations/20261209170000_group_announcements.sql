create table public.group_announcements (
  id uuid primary key default gen_random_uuid(),
  audience text not null check (audience in ('a', 'b')),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index group_announcements_audience_date on public.group_announcements (audience, created_at desc, id desc);
alter table public.group_announcements enable row level security;
revoke all on public.group_announcements from public, anon, authenticated;
grant select on public.group_announcements to authenticated;
grant insert (id, audience, body) on public.group_announcements to authenticated;

create policy group_announcements_read on public.group_announcements
for select to authenticated using (
  (select public.is_admin()) or exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role::text = group_announcements.audience
  )
);

create policy group_announcements_publish on public.group_announcements
for insert to authenticated with check ((select public.is_admin()));
