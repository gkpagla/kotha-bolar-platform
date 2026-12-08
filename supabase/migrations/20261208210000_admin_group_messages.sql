create table support_private.group_messages (
  id uuid primary key,
  actor_id uuid not null,
  audience text not null check (audience in ('a', 'b')),
  body_hash text not null,
  recipient_count integer not null default 0,
  created_at timestamptz not null default now()
);
alter table support_private.group_messages enable row level security;
revoke all on support_private.group_messages from public, anon, authenticated;

create function public.admin_group_message(p_group text, p_id uuid default null, p_body text default null, p_expected integer default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  body text := btrim(p_body);
  recipients uuid[];
  recipient uuid;
  prior support_private.group_messages%rowtype;
begin
  if actor is null or public.is_admin() is distinct from true then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_group is null or p_group not in ('a','b') then raise exception 'Invalid group' using errcode = '22023'; end if;
  if p_id is null then
    return (select count(*)::integer from public.profiles p where p.role = p_group and not support_private.is_blocked(p.id));
  end if;
  if body is null or char_length(body) not between 1 and 1000 or p_expected is null or p_expected < 1 then
    raise exception 'Invalid message' using errcode = '22023';
  end if;
  insert into support_private.group_messages(id, actor_id, audience, body_hash)
    values (p_id, actor, p_group, md5(body)) on conflict (id) do nothing;
  if not found then
    select * into strict prior from support_private.group_messages where id = p_id;
    if prior.actor_id <> actor or prior.audience <> p_group or prior.body_hash <> md5(body) then
      raise exception 'Request ID already used' using errcode = '22023';
    end if;
    return prior.recipient_count;
  end if;
  select array(select p.id from public.profiles p where p.role = p_group and not support_private.is_blocked(p.id) order by p.id) into recipients;
  if cardinality(recipients) <> p_expected then
    raise exception 'Recipient count changed' using errcode = 'P0001';
  end if;
  foreach recipient in array recipients loop
    perform support_private.post(recipient, actor, 'message', body, 'group-message:' || p_id::text || ':' || recipient::text);
  end loop;
  update support_private.group_messages set recipient_count = cardinality(recipients) where id = p_id;
  return cardinality(recipients);
end;
$$;
revoke all on function public.admin_group_message(text,uuid,text,integer) from public, anon;
grant execute on function public.admin_group_message(text,uuid,text,integer) to authenticated;
