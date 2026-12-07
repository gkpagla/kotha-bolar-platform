/*
  Isolated calling foundation. This migration is staged on feature/webrtc-calling
  and must be reviewed before it is applied to the live Supabase project.
  Existing auth, profile, wallet and transaction data are not modified.
*/
alter table public.call_requests
  add column if not exists media_type text not null default 'video'
  check (media_type in ('audio','video'));

create table if not exists public.call_signals (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.calls(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  signal_type text not null check (signal_type in ('offer','answer','ice','hangup')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint call_signals_distinct_parties check (sender_id <> recipient_id)
);

create index if not exists idx_call_signals_call_created
  on public.call_signals(call_id, created_at);

alter table public.call_signals enable row level security;

drop policy if exists call_signals_select_participants on public.call_signals;
create policy call_signals_select_participants on public.call_signals
for select to authenticated
using (
  auth.uid() = sender_id or auth.uid() = recipient_id
);

drop policy if exists call_signals_insert_sender on public.call_signals;
create policy call_signals_insert_sender on public.call_signals
for insert to authenticated
with check (
  auth.uid() = sender_id
  and exists (
    select 1 from public.calls c
    where c.id = call_id
      and c.ended_at is null
      and (
        (c.caller_id = sender_id and c.listener_id = recipient_id)
        or (c.listener_id = sender_id and c.caller_id = recipient_id)
      )
  )
);

grant select, insert on public.call_signals to authenticated;

-- Remove the broad client-side update policy. State transitions are performed
-- only by the participant-checked RPC functions below.
drop policy if exists call_requests_update_parties on public.call_requests;
-- All new call requests must pass through the role and availability checked RPC.
drop policy if exists call_requests_insert_caller on public.call_requests;

create or replace function public.request_call(p_listener_id uuid, p_media_type text default 'video')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_request_id uuid;
begin
  if v_caller is null then raise exception 'Authentication required'; end if;
  if p_media_type not in ('audio','video') then raise exception 'Invalid call type'; end if;
  if v_caller = p_listener_id then raise exception 'Cannot call yourself'; end if;
  if not exists (select 1 from profiles where id = v_caller and role = 'a') then
    raise exception 'Only callers can start calls';
  end if;
  if not exists (
    select 1 from profiles p join presence pr on pr.user_id = p.id
    where p.id = p_listener_id and p.role = 'b'
      and pr.is_online = true and pr.is_busy = false
  ) then raise exception 'Listener is not available'; end if;
  if exists (
    select 1 from call_requests
    where caller_id = v_caller and status = 'pending'
  ) then raise exception 'You already have a pending request'; end if;

  insert into call_requests(caller_id, listener_id, status, media_type)
  values (v_caller, p_listener_id, 'pending', p_media_type)
  returning id into v_request_id;
  return v_request_id;
end;
$$;

create or replace function public.respond_call(p_request_id uuid, p_accept boolean)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_listener uuid := auth.uid();
  v_request call_requests%rowtype;
  v_call_id uuid;
begin
  if v_listener is null then raise exception 'Authentication required'; end if;
  select * into v_request from call_requests
   where id = p_request_id for update;
  if not found or v_request.listener_id <> v_listener then
    raise exception 'Call request not found';
  end if;
  if v_request.status <> 'pending' then raise exception 'Request is no longer pending'; end if;

  if not p_accept then
    update call_requests set status = 'rejected' where id = p_request_id;
    return null;
  end if;

  if not exists (select 1 from profiles where id = v_listener and role = 'b') then
    raise exception 'Only listeners can accept calls';
  end if;
  update presence set is_busy = true
    where user_id = v_listener and is_online = true and is_busy = false;
  if not found then raise exception 'Listener is not available'; end if;

  update call_requests set status = 'accepted' where id = p_request_id;
  insert into calls(call_request_id, caller_id, listener_id)
  values (p_request_id, v_request.caller_id, v_listener)
  returning id into v_call_id;
  return v_call_id;
end;
$$;


create or replace function public.cancel_call_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  update call_requests set status = 'cancelled'
   where id = p_request_id and caller_id = auth.uid() and status = 'pending';
  if not found then raise exception 'Pending request not found'; end if;
end;
$$;

create or replace function public.finish_call(p_call_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_call calls%rowtype;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  select * into v_call from calls where id = p_call_id for update;
  if not found or (v_call.caller_id <> v_user and v_call.listener_id <> v_user) then
    raise exception 'Call not found';
  end if;
  if v_call.ended_at is null then
    update calls set ended_at = now(),
      duration_minutes = greatest(0, ceil(extract(epoch from (now() - started_at)) / 60.0)::integer)
    where id = p_call_id;
  end if;
  update presence set is_busy = false where user_id = v_call.listener_id;
  update call_requests set status = 'cancelled'
   where id = v_call.call_request_id and status = 'pending';
end;
$$;

revoke all on function public.request_call(uuid, text) from public;
revoke all on function public.respond_call(uuid, boolean) from public;
revoke all on function public.finish_call(uuid) from public;
revoke all on function public.cancel_call_request(uuid) from public;
grant execute on function public.request_call(uuid, text) to authenticated;
grant execute on function public.respond_call(uuid, boolean) to authenticated;
grant execute on function public.finish_call(uuid) to authenticated;
grant execute on function public.cancel_call_request(uuid) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'call_requests'
  ) then
    alter publication supabase_realtime add table public.call_requests;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'calls'
  ) then
    alter publication supabase_realtime add table public.calls;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'call_signals'
  ) then
    alter publication supabase_realtime add table public.call_signals;
  end if;
end $$;
