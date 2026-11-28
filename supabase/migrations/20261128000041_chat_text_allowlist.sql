-- Text messaging is registered with the carriers for one business only (a Sole Proprietor
-- registration). Until other companies have their own registrations, only companies on this
-- list can send texts. Rows are added by hand, never from the app.
create table private.chat_text_orgs (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  added_at timestamptz not null default now()
);
insert into private.chat_text_orgs (org_id) values ('3550132a-d3f3-4cf3-864f-246c2f18d24d') on conflict do nothing;

create function public.chat_text_allowed(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.can_access_org(p_org), false) and exists (select 1 from private.chat_text_orgs x where x.org_id = p_org)
$$;
revoke all on function public.chat_text_allowed(uuid) from public, anon;
grant execute on function public.chat_text_allowed(uuid) to authenticated;

create or replace function public.chat_open_text(p_org uuid, p_employee uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.employees; v_phone text; v_id uuid; me uuid := auth.uid();
begin
  if me is null or not private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'only managers and admins can send text messages' using errcode = '42501';
  end if;
  if not exists (select 1 from private.chat_text_orgs x where x.org_id = p_org) then
    raise exception 'text messaging is not turned on for this company' using errcode = '42501';
  end if;
  select * into e from public.employees where id = p_employee and org_id = p_org;
  if e.id is null then raise exception 'unknown employee' using errcode = '22023'; end if;
  v_phone := private.e164(e.phone);
  if v_phone is null then raise exception 'that employee has no mobile number on file' using errcode = '22023'; end if;
  select t.id into v_id from public.chat_threads t where t.org_id = p_org and t.kind = 'text' and t.sms_phone = v_phone order by t.created_at limit 1;
  if v_id is null then
    insert into public.chat_threads (org_id, kind, employee_id, sms_phone, sms_name, created_by)
    values (p_org, 'text', e.id, v_phone, left(e.name, 120), me) returning id into v_id;
    perform private.audit(p_org, 'chat.text_started', 'employee', e.id::text, jsonb_build_object('name', e.name));
  end if;
  insert into public.chat_participants (thread_id, user_id, org_id) values (v_id, me, p_org) on conflict do nothing;
  return v_id;
end $$;

create or replace function public.chat_text_people(p_org uuid)
returns table (employee_id uuid, name text, craft text, phone_tail text, opted_out boolean)
language sql stable security definer set search_path = '' as $$
  select e.id, e.name, e.craft, right(private.e164(e.phone), 4), exists (select 1 from public.chat_sms_optouts o where o.phone = private.e164(e.phone))
    from public.employees e
   where e.org_id = p_org and e.active and private.e164(e.phone) is not null
     and private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[])
     and exists (select 1 from private.chat_text_orgs x where x.org_id = p_org)
$$;

-- The server asks this before every text. No row back means nothing is sent.
create or replace function public.chat_text_check(p_thread uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('org_id', t.org_id, 'org_name', o.name, 'phone', t.sms_phone, 'sender', private.chat_name(p_user),
    'first', not exists (select 1 from public.chat_messages m where m.thread_id = t.id and m.via = 'text_out'),
    'opted_out', exists (select 1 from public.chat_sms_optouts x where x.phone = t.sms_phone),
    'today', (select count(*) from public.chat_messages m where m.org_id = t.org_id and m.via = 'text_out' and m.created_at > now() - interval '1 day'))
    from public.chat_threads t join public.organizations o on o.id = t.org_id
   where t.id = p_thread and t.kind = 'text'
     and exists (select 1 from private.chat_text_orgs a where a.org_id = t.org_id)
     and exists (select 1 from public.chat_participants c where c.thread_id = t.id and c.user_id = p_user)
     and exists (select 1 from public.org_members m where m.org_id = t.org_id and m.user_id = p_user and m.status = 'active' and m.role in ('owner', 'admin', 'manager'))
$$;
