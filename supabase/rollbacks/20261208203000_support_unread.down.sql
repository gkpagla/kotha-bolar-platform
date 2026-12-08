drop trigger if exists support_track_unread on public.support_messages;
drop function if exists support_private.track_support_unread();
drop function if exists public.mark_support_read(uuid,uuid);
alter table public.support_threads drop column if exists admin_unread, drop column if exists user_unread,
  drop column if exists admin_incoming_at, drop column if exists user_incoming_at,
  drop column if exists admin_seen_at, drop column if exists user_seen_at;
