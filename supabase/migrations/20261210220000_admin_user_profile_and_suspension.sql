alter table support_private.closed_accounts add column temporary boolean not null default false;

create table support_private.account_suspension_events (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  actor_id uuid not null,
  suspended boolean not null,
  reason text,
  created_at timestamptz not null default now()
);
alter table support_private.account_suspension_events enable row level security;
revoke all on support_private.account_suspension_events from public, anon, authenticated;
create index account_suspension_events_user on support_private.account_suspension_events (user_id, id desc);

create function public.admin_user_profile(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if public.is_admin() is distinct from true then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'id', p.id, 'nickname', p.nickname, 'role', p.role, 'is_verified', p.is_verified,
      'avatar_url', p.avatar_url, 'language', p.language, 'registered_at', u.created_at,
      'phone', coalesce(nullif(p.phone, ''), nullif(u.phone, '')),
      'email', u.email,
      'balance', coalesce(w.balance_paisa, 0), 'total_earned', coalesce(t.earned, 0),
      'total_spent', coalesce(t.spent, 0),
      'status', case when c.temporary then 'suspended' when c.user_id is not null then 'closed'
        when u.banned_until > now() then 'restricted' else 'active' end,
      'suspension', (select jsonb_build_object('suspended', e.suspended, 'reason', e.reason,
        'at', e.created_at, 'actor_id', e.actor_id)
        from support_private.account_suspension_events e
        where e.user_id = p.id order by e.id desc limit 1))
    from public.profiles p
    join auth.users u on u.id = p.id
    left join public.cash_wallets w on w.user_id = p.id
    left join support_private.closed_accounts c on c.user_id = p.id
    left join lateral (
      select sum(l.paisa) filter (where l.kind in ('earning', 'bonus')) as earned,
             -sum(l.paisa) filter (where l.kind = 'charge') as spent
      from public.cash_ledger l where l.user_id = p.id
    ) t on true
    where p.id = p_user
  );
end;
$$;

create function public.admin_set_account_suspended(p_user uuid, p_suspended boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  existing support_private.closed_accounts%rowtype;
  reason_text text := nullif(btrim(p_reason), '');
begin
  if public.is_admin() is distinct from true then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_suspended is null or (p_suspended and reason_text is null) or char_length(reason_text) > 500 then
    raise exception 'Invalid suspension request' using errcode = '22023';
  end if;
  perform 1 from public.profiles where id = p_user and role in ('a', 'b') for update;
  if not found then raise exception 'Account not found'; end if;
  select * into existing from support_private.closed_accounts where user_id = p_user;
  if found then
    if not existing.temporary then raise exception 'Account already closed'; end if;
    if p_suspended then return; end if;
  elsif not p_suspended then
    return;
  end if;
  perform public.admin_set_account_closed(p_user, p_suspended);
  if p_suspended then
    update support_private.closed_accounts set temporary = true where user_id = p_user;
  end if;
  insert into support_private.account_suspension_events(user_id, actor_id, suspended, reason)
    values (p_user, auth.uid(), p_suspended, reason_text);
end;
$$;

revoke all on function public.admin_user_profile(uuid), public.admin_set_account_suspended(uuid, boolean, text) from public, anon;
grant execute on function public.admin_user_profile(uuid), public.admin_set_account_suspended(uuid, boolean, text) to authenticated;
