create or replace view public.public_listener_profiles
with (security_barrier = true, security_invoker = false)
as
select id, nickname, avatar_url
from public.profiles
where role = 'b';

grant select on public.public_listener_profiles to authenticated;
