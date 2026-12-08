create table support_private.call_answer_reservations (
  dispatch_id uuid primary key,
  listener_id uuid not null,
  token uuid not null,
  hold_until timestamptz not null
);
alter table support_private.call_answer_reservations enable row level security;
revoke all on support_private.call_answer_reservations from public, anon, authenticated;

create function public.cash_reserve_call_answer(p_dispatch uuid, p_token uuid, p_release boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  d public.cash_dispatches%rowtype;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.cash_offers where dispatch_id = p_dispatch and listener_id = actor) then return 'unavailable'; end if;
  select * into d from public.cash_dispatches where id = p_dispatch for update;
  if p_release then
    delete from support_private.call_answer_reservations where dispatch_id = p_dispatch and listener_id = actor and token = p_token;
    return 'released';
  end if;
  if d.listener_id is distinct from actor and d.state = 'connected' then return 'taken'; end if;
  if d.state is distinct from 'ringing' or d.expires_at <= clock_timestamp()
    or support_private.is_blocked(actor) or support_private.is_blocked(d.caller_id)
    or not exists (select 1 from public.cash_offers where dispatch_id = p_dispatch and listener_id = actor and state = 'ringing')
    or not exists (select 1 from public.presence where user_id = actor and is_online and not is_busy and support_private.presence_reachable(actor,last_seen))
  then return 'unavailable'; end if;

  insert into support_private.call_answer_reservations as r (dispatch_id,listener_id,token,hold_until)
    values (d.id, actor, p_token, least(d.expires_at, clock_timestamp() + interval '12 seconds'))
    on conflict (dispatch_id) do update set listener_id = excluded.listener_id, token = excluded.token, hold_until = excluded.hold_until
    where r.hold_until <= clock_timestamp();
  if found then return 'reserved'; end if;
  return 'held';
end;
$$;
revoke all on function public.cash_reserve_call_answer(uuid,uuid,boolean) from public, anon;
grant execute on function public.cash_reserve_call_answer(uuid,uuid,boolean) to authenticated;

create function public.cash_confirm_call_answer(p_dispatch uuid, p_token uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.cash_offers where dispatch_id = p_dispatch and listener_id = auth.uid()) then return null; end if;
  perform 1 from public.cash_dispatches where id = p_dispatch for update;
  if not exists (select 1 from support_private.call_answer_reservations
    where dispatch_id = p_dispatch and listener_id = auth.uid() and token = p_token and hold_until > clock_timestamp())
  then return null; end if;
  return public.cash_answer_call(p_dispatch, true);
end;
$$;
revoke all on function public.cash_confirm_call_answer(uuid,uuid) from public, anon;
grant execute on function public.cash_confirm_call_answer(uuid,uuid) to authenticated;

create function support_private.guard_call_answer_reservation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.state = 'connected' and old.state = 'ringing' and exists (
    select 1 from support_private.call_answer_reservations r
    where r.dispatch_id = old.id and r.hold_until > clock_timestamp() and r.listener_id <> new.listener_id
  ) then raise exception 'Call answer temporarily reserved' using errcode = '55000'; end if;
  if new.state <> 'ringing' and old.state = 'ringing' then
    delete from support_private.call_answer_reservations where dispatch_id = old.id;
  end if;
  return new;
end;
$$;
create trigger guard_call_answer_reservation before update of state on public.cash_dispatches
for each row execute function support_private.guard_call_answer_reservation();
