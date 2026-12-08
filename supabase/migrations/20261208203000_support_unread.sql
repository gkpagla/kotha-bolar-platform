alter table public.support_threads
  add column admin_incoming_at timestamptz,
  add column user_incoming_at timestamptz,
  add column admin_seen_at timestamptz,
  add column user_seen_at timestamptz,
  add column admin_unread boolean generated always as (coalesce(admin_incoming_at > coalesce(admin_seen_at, '-infinity'::timestamptz), false)) stored,
  add column user_unread boolean generated always as (coalesce(user_incoming_at > coalesce(user_seen_at, '-infinity'::timestamptz), false)) stored;

create function support_private.track_support_unread()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.support_threads t set
    admin_incoming_at = greatest(t.admin_incoming_at, case when new.sender_id is null or new.sender_id = new.user_id then new.created_at end),
    user_incoming_at = greatest(t.user_incoming_at, case when new.sender_id is distinct from new.user_id then new.created_at end)
  where t.user_id = new.user_id;
  return new;
end;
$$;
create trigger support_track_unread after insert on public.support_messages
for each row execute function support_private.track_support_unread();

update public.support_threads t set admin_incoming_at = greatest(t.admin_incoming_at, m.admin_at),
  user_incoming_at = greatest(t.user_incoming_at, m.user_at)
from (select user_id,
  max(created_at) filter (where sender_id is null or sender_id = user_id) as admin_at,
  max(created_at) filter (where sender_id is distinct from user_id) as user_at
  from public.support_messages group by user_id) m where t.user_id = m.user_id;

create function public.mark_support_read(p_user uuid, p_message uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  cutoff timestamptz;
begin
  if actor is null or (actor is distinct from p_user and public.is_admin() is distinct from true) then
    raise exception 'Support access required' using errcode = '42501';
  end if;
  select created_at into cutoff from public.support_messages where id = p_message and user_id = p_user;
  if not found then return; end if;
  if actor = p_user then
    update public.support_threads set user_seen_at = cutoff where user_id = p_user and (user_seen_at is null or user_seen_at < cutoff);
  else
    update public.support_threads set admin_seen_at = cutoff where user_id = p_user and (admin_seen_at is null or admin_seen_at < cutoff);
  end if;
end;
$$;
revoke all on function public.mark_support_read(uuid,uuid) from public, anon;
grant execute on function public.mark_support_read(uuid,uuid) to authenticated;
