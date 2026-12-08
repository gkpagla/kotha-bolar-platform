create function public.admin_set_listener_rate(p_media text, p_paisa integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_rate public.cash_rates%rowtype;
begin
  if auth.uid() is null or public.is_admin() is distinct from true then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into strict current_rate from public.cash_rates where media = p_media for update;
  if p_paisa is null or p_paisa <= 0 or p_paisa > current_rate.customer_paisa then
    raise exception 'Listener rate must be positive and cannot exceed customer rate' using errcode = '22023';
  end if;
  if p_paisa = current_rate.listener_paisa then return; end if;
  update public.cash_rates set listener_paisa = p_paisa where media = p_media;
end;
$$;
revoke all on function public.admin_set_listener_rate(text,integer) from public, anon;
grant execute on function public.admin_set_listener_rate(text,integer) to authenticated;
