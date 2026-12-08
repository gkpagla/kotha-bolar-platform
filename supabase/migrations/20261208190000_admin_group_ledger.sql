create function public.admin_group_ledger(p_group text, p_from date, p_to date, p_page integer)
returns table(id bigint, user_id uuid, kind text, paisa bigint, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.is_admin() is distinct from true then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_group is null or p_group not in ('a','b') or p_page is null or p_page < 0
     or ((p_from is null) <> (p_to is null)) or p_from > p_to then
    raise exception 'Invalid ledger filters' using errcode = '22023';
  end if;
  return query
    select l.id, l.user_id, l.kind, l.paisa, l.created_at
    from public.cash_ledger l join public.profiles p on p.id = l.user_id
    where p.role = p_group
      and (p_from is null or l.created_at >= (p_from::timestamp at time zone 'Asia/Dhaka'))
      and (p_to is null or l.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Dhaka'))
    order by l.id desc limit 26 offset (p_page::bigint * 25);
end;
$$;
revoke all on function public.admin_group_ledger(text,date,date,integer) from public, anon;
grant execute on function public.admin_group_ledger(text,date,date,integer) to authenticated;
