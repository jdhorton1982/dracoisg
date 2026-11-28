-- Team chat (2026-11-28). People in a company message each other: one to one, in
-- groups (optionally tied to a project), and by text message to an employee's
-- phone. Each person has a status (available, in a meeting, do not disturb, away)
-- and shows as online while the app is open.
--
-- Messages are a record: there is no edit and no delete. Every write goes through
-- the functions below; the tables are read-only to signed-in users, and only for
-- conversations they are in. Text messages are sent and received by the chat
-- server function (service role), never straight from the browser.

-- ---- Status ----
create table public.chat_status (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  status     text not null default 'available' check (status in ('available', 'meeting', 'dnd', 'away')),
  note       text check (char_length(note) <= 80),
  until      timestamptz,
  last_seen  timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.chat_status enable row level security;
revoke all on public.chat_status from public, anon, authenticated;

-- ---- Conversations ----
create table public.chat_threads (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations (id) on delete cascade,
  kind            text not null check (kind in ('direct', 'group', 'text')),
  title           text check (char_length(title) <= 80),
  project_id      uuid references public.projects (id) on delete set null,
  direct_key      text unique,
  employee_id     uuid references public.employees (id) on delete set null,
  sms_phone       text check (sms_phone ~ '^\+[1-9][0-9]{7,14}$'),
  sms_name        text check (char_length(sms_name) <= 120),
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  check ((kind = 'direct') = (direct_key is not null)),
  check ((kind = 'text') = (sms_phone is not null))
);
create index chat_threads_org_idx on public.chat_threads (org_id, last_message_at desc);
create index chat_threads_project_idx on public.chat_threads (project_id);
create index chat_threads_employee_idx on public.chat_threads (employee_id);
create index chat_threads_creator_idx on public.chat_threads (created_by);
create index chat_threads_phone_idx on public.chat_threads (sms_phone, last_message_at desc) where sms_phone is not null;

create table public.chat_participants (
  thread_id    uuid not null references public.chat_threads (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  org_id       uuid not null references public.organizations (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  notified_at  timestamptz,
  muted        boolean not null default false,
  joined_at    timestamptz not null default now(),
  primary key (thread_id, user_id)
);
create index chat_participants_user_idx on public.chat_participants (user_id, org_id);
create index chat_participants_org_idx on public.chat_participants (org_id);

create table public.chat_messages (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  thread_id   uuid not null references public.chat_threads (id) on delete cascade,
  sender_id   uuid references auth.users (id) on delete set null,
  sender_name text not null check (char_length(sender_name) <= 120),
  body        text not null default '' check (char_length(body) <= 4000),
  file_path   text check (char_length(file_path) <= 400),
  file_name   text check (char_length(file_name) <= 200),
  via         text not null default 'app' check (via in ('app', 'text_out', 'text_in', 'system')),
  created_at  timestamptz not null default now(),
  check (body <> '' or file_path is not null)
);
create index chat_messages_thread_idx on public.chat_messages (thread_id, created_at desc);
create index chat_messages_org_idx on public.chat_messages (org_id, created_at desc);
create index chat_messages_sender_idx on public.chat_messages (sender_id, created_at desc);

-- Phone numbers that replied STOP. No text goes to them until they reply START.
create table public.chat_sms_optouts (
  phone      text primary key check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  created_at timestamptz not null default now()
);
alter table public.chat_sms_optouts enable row level security;
revoke all on public.chat_sms_optouts from public, anon, authenticated;

-- Is the signed-in person in this conversation (and allowed into its company)?
create function private.chat_member(p_thread uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.chat_participants c
                  where c.thread_id = p_thread and c.user_id = (select auth.uid()) and private.can_access_org(c.org_id))
$$;

alter table public.chat_threads enable row level security;
alter table public.chat_participants enable row level security;
alter table public.chat_messages enable row level security;
create policy chat_threads_select on public.chat_threads for select to authenticated using (private.chat_member(id));
create policy chat_participants_select on public.chat_participants for select to authenticated using (private.chat_member(thread_id));
create policy chat_messages_select on public.chat_messages for select to authenticated using (private.chat_member(thread_id));
revoke all on public.chat_threads, public.chat_participants, public.chat_messages from public, anon, authenticated;
grant select on public.chat_threads, public.chat_participants, public.chat_messages to authenticated;

-- New messages reach open browsers live. Row-level security still decides who gets each one.
alter publication supabase_realtime add table public.chat_messages;

-- Attachments: chat-files/<org>/<thread>/<file>, for people in the conversation only.
insert into storage.buckets (id, name, public, file_size_limit) values ('chat-files', 'chat-files', false, 26214400) on conflict (id) do nothing;
create policy "chat files readable in the conversation" on storage.objects for select to authenticated
  using (bucket_id = 'chat-files' and private.chat_member(((storage.foldername(name))[2])::uuid));
create policy "chat files added in the conversation" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-files' and private.chat_member(((storage.foldername(name))[2])::uuid)
    and exists (select 1 from public.chat_threads t where t.id = ((storage.foldername(name))[2])::uuid and t.org_id = ((storage.foldername(name))[1])::uuid));

-- ---- Helpers ----
create function private.chat_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select coalesce(nullif(btrim(full_name), ''), email::text) from public.profiles where id = p_user), 'Someone')
$$;

-- A phone number as +countrynumber. Ten digits are read as a US number. Null if it cannot be one.
create function private.e164(p text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p is null then null
    when btrim(p) ~ '^\+' and regexp_replace(p, '\D', '', 'g') ~ '^[1-9][0-9]{7,14}$' then '+' || regexp_replace(p, '\D', '', 'g')
    when regexp_replace(p, '\D', '', 'g') ~ '^[2-9][0-9]{9}$' then '+1' || regexp_replace(p, '\D', '', 'g')
    when regexp_replace(p, '\D', '', 'g') ~ '^1[2-9][0-9]{9}$' then '+' || regexp_replace(p, '\D', '', 'g')
    else null end
$$;

-- The status to show: a timed status falls back to available when its time is up.
create function private.chat_effective(s public.chat_status) returns text
language sql stable set search_path = '' as $$
  select case when s.user_id is null then 'available' when s.until is not null and s.until <= now() then 'available' else s.status end
$$;

-- ---- Status ----
create function public.chat_set_status(p_status text, p_note text default null, p_minutes int default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status not in ('available', 'meeting', 'dnd', 'away') then raise exception 'unknown status' using errcode = '22023'; end if;
  if p_minutes is not null and (p_minutes < 5 or p_minutes > 1440) then raise exception 'pick a time between 5 minutes and a day' using errcode = '22023'; end if;
  insert into public.chat_status (user_id, status, note, until, last_seen)
  values (auth.uid(), p_status, nullif(left(btrim(coalesce(p_note, '')), 80), ''),
          case when p_status = 'available' or p_minutes is null then null else now() + make_interval(mins => p_minutes) end, now())
  on conflict (user_id) do update set status = excluded.status, note = excluded.note, until = excluded.until, last_seen = now(), updated_at = now();
end $$;

-- Called by the open app about once a minute: marks the person online and returns their unread count.
create function public.chat_heartbeat(p_org uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_unread int; s public.chat_status;
begin
  if auth.uid() is null or not private.can_access_org(p_org) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.chat_status (user_id, last_seen) values (auth.uid(), now())
  on conflict (user_id) do update set last_seen = now(),
    status = case when public.chat_status.until is not null and public.chat_status.until <= now() then 'available' else public.chat_status.status end,
    note   = case when public.chat_status.until is not null and public.chat_status.until <= now() then null else public.chat_status.note end,
    until  = case when public.chat_status.until is not null and public.chat_status.until <= now() then null else public.chat_status.until end
  returning * into s;
  select count(*) into v_unread from public.chat_participants c join public.chat_messages m on m.thread_id = c.thread_id
   where c.user_id = auth.uid() and c.org_id = p_org and not c.muted and m.created_at > c.last_read_at and m.sender_id is distinct from auth.uid();
  return jsonb_build_object('unread', v_unread, 'status', s.status, 'note', s.note, 'until', s.until);
end $$;

-- Everyone in the company, with status and whether they are online right now.
create function public.chat_directory(p_org uuid)
returns table (user_id uuid, name text, role text, status text, note text, until timestamptz, online boolean, last_seen timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id, private.chat_name(m.user_id), m.role::text, private.chat_effective(s),
         case when private.chat_effective(s) = coalesce(s.status, 'available') then s.note end,
         case when s.until > now() then s.until end,
         coalesce(s.last_seen > now() - interval '150 seconds', false), s.last_seen
    from public.org_members m left join public.chat_status s on s.user_id = m.user_id
   where m.org_id = p_org and m.status = 'active' and private.can_access_org(p_org)
$$;

-- ---- Conversations ----
create function public.chat_open_direct(p_org uuid, p_user uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_key text; v_id uuid; me uuid := auth.uid();
begin
  if me is null or not private.can_access_org(p_org) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_user = me then raise exception 'pick someone else to message' using errcode = '22023'; end if;
  if not exists (select 1 from public.org_members where org_id = p_org and user_id = p_user and status = 'active') then
    raise exception 'that person is not in this company' using errcode = '22023';
  end if;
  v_key := p_org::text || ':' || least(me::text, p_user::text) || ':' || greatest(me::text, p_user::text);
  select id into v_id from public.chat_threads where direct_key = v_key;
  if v_id is null then
    insert into public.chat_threads (org_id, kind, direct_key, created_by) values (p_org, 'direct', v_key, me)
    on conflict (direct_key) do update set direct_key = excluded.direct_key returning id into v_id;
    insert into public.chat_participants (thread_id, user_id, org_id) values (v_id, me, p_org), (v_id, p_user, p_org) on conflict do nothing;
  end if;
  return v_id;
end $$;

create function public.chat_create_group(p_org uuid, p_title text, p_users uuid[], p_project uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; me uuid := auth.uid(); v_title text := btrim(coalesce(p_title, ''));
begin
  if me is null or not private.can_access_org(p_org) then raise exception 'not allowed' using errcode = '42501'; end if;
  if char_length(v_title) < 2 or char_length(v_title) > 80 then raise exception 'give the group a name' using errcode = '22023'; end if;
  if coalesce(array_length(p_users, 1), 0) < 1 or array_length(p_users, 1) > 200 then raise exception 'pick at least one person' using errcode = '22023'; end if;
  if p_project is not null and not (private.can_read_project(p_project) and exists (select 1 from public.projects where id = p_project and org_id = p_org)) then
    raise exception 'you cannot use that project' using errcode = '42501';
  end if;
  insert into public.chat_threads (org_id, kind, title, project_id, created_by) values (p_org, 'group', v_title, p_project, me) returning id into v_id;
  insert into public.chat_participants (thread_id, user_id, org_id)
  select v_id, m.user_id, p_org from public.org_members m
   where m.org_id = p_org and m.status = 'active' and (m.user_id = me or m.user_id = any (p_users));
  insert into public.chat_messages (org_id, thread_id, sender_id, sender_name, body, via)
  values (p_org, v_id, me, private.chat_name(me), private.chat_name(me) || ' started this group.', 'system');
  return v_id;
end $$;

create function public.chat_add_people(p_thread uuid, p_users uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.chat_threads; me uuid := auth.uid(); v_names text;
begin
  select * into t from public.chat_threads where id = p_thread;
  if t.id is null or not private.chat_member(p_thread) then raise exception 'not allowed' using errcode = '42501'; end if;
  if t.kind = 'direct' then raise exception 'start a group to add more people' using errcode = '22023'; end if;
  with added as (
    insert into public.chat_participants (thread_id, user_id, org_id)
    select t.id, m.user_id, t.org_id from public.org_members m
     where m.org_id = t.org_id and m.status = 'active' and m.user_id = any (p_users)
    on conflict do nothing returning user_id)
  select string_agg(private.chat_name(user_id), ', ') into v_names from added;
  if v_names is not null then
    insert into public.chat_messages (org_id, thread_id, sender_id, sender_name, body, via)
    values (t.org_id, t.id, me, private.chat_name(me), private.chat_name(me) || ' added ' || v_names || '.', 'system');
    update public.chat_threads set last_message_at = now() where id = t.id;
  end if;
end $$;

create function public.chat_leave(p_thread uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.chat_threads; me uuid := auth.uid();
begin
  select * into t from public.chat_threads where id = p_thread;
  if t.id is null or not private.chat_member(p_thread) then raise exception 'not allowed' using errcode = '42501'; end if;
  if t.kind = 'direct' then raise exception 'a one-to-one conversation cannot be left' using errcode = '22023'; end if;
  insert into public.chat_messages (org_id, thread_id, sender_id, sender_name, body, via)
  values (t.org_id, t.id, me, private.chat_name(me), private.chat_name(me) || ' left.', 'system');
  delete from public.chat_participants where thread_id = p_thread and user_id = me;
end $$;

create function public.chat_mute(p_thread uuid, p_muted boolean) returns void
language sql security definer set search_path = '' as $$
  update public.chat_participants set muted = coalesce(p_muted, false) where thread_id = p_thread and user_id = auth.uid()
$$;

create function public.chat_mark_read(p_thread uuid) returns void
language sql security definer set search_path = '' as $$
  update public.chat_participants set last_read_at = now() where thread_id = p_thread and user_id = auth.uid()
$$;

create function public.chat_send(p_thread uuid, p_body text, p_file_path text default null, p_file_name text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.chat_threads; me uuid := auth.uid(); v_id uuid; v_body text := btrim(coalesce(p_body, ''));
begin
  select * into t from public.chat_threads where id = p_thread;
  if t.id is null or not private.chat_member(p_thread) then raise exception 'not allowed' using errcode = '42501'; end if;
  if t.kind = 'text' then raise exception 'text messages are sent by the server' using errcode = '22023'; end if;
  if char_length(v_body) > 4000 then raise exception 'that message is too long' using errcode = '22023'; end if;
  if v_body = '' and p_file_path is null then raise exception 'type a message' using errcode = '22023'; end if;
  if p_file_path is not null and p_file_path not like t.org_id::text || '/' || t.id::text || '/%' then raise exception 'bad attachment' using errcode = '22023'; end if;
  if (select count(*) from public.chat_messages where sender_id = me and created_at > now() - interval '1 minute') >= 60 then
    raise exception 'slow down: too many messages in a minute' using errcode = '22023';
  end if;
  insert into public.chat_messages (org_id, thread_id, sender_id, sender_name, body, file_path, file_name)
  values (t.org_id, t.id, me, private.chat_name(me), v_body, p_file_path, left(p_file_name, 200)) returning id into v_id;
  update public.chat_threads set last_message_at = now() where id = t.id;
  update public.chat_participants set last_read_at = now() where thread_id = t.id and user_id = me;
  return v_id;
end $$;

-- The signed-in person's conversations in a company, newest first.
create function public.chat_threads_list(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by (x ->> 'last_message_at') desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', t.id, 'kind', t.kind, 'title', t.title, 'project_id', t.project_id, 'last_message_at', t.last_message_at,
      'muted', c.muted, 'sms_name', t.sms_name, 'sms_phone', t.sms_phone,
      'people', (select coalesce(jsonb_agg(jsonb_build_object('user_id', o.user_id, 'name', private.chat_name(o.user_id)) order by o.joined_at), '[]'::jsonb)
                   from public.chat_participants o where o.thread_id = t.id),
      'unread', (select count(*) from public.chat_messages m where m.thread_id = t.id and m.created_at > c.last_read_at and m.sender_id is distinct from auth.uid()),
      'last', (select jsonb_build_object('body', left(m.body, 140), 'file_name', m.file_name, 'sender_id', m.sender_id, 'sender_name', m.sender_name, 'via', m.via)
                 from public.chat_messages m where m.thread_id = t.id order by m.created_at desc limit 1)) x
      from public.chat_participants c join public.chat_threads t on t.id = c.thread_id
     where c.user_id = auth.uid() and c.org_id = p_org and private.can_access_org(p_org)) q
$$;

-- A project's group conversations, for the project record. Owners and admins only.
create function public.chat_project_export(p_project uuid)
returns table (conversation text, sent_at timestamptz, sender text, message text, attachment text)
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.projects where id = p_project;
  if v_org is null or not private.has_org_role(v_org, array['owner', 'admin']::public.org_role[]) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform private.audit(v_org, 'chat.exported', 'project', p_project::text, '{}'::jsonb);
  return query select t.title, m.created_at, m.sender_name, m.body, m.file_name
    from public.chat_threads t join public.chat_messages m on m.thread_id = t.id
   where t.project_id = p_project and t.kind = 'group' order by t.created_at, m.created_at;
end $$;

-- ---- Text messages ----
-- Opens (or finds) the text conversation with an employee. Managers and above, since each text costs money.
create function public.chat_open_text(p_org uuid, p_employee uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.employees; v_phone text; v_id uuid; me uuid := auth.uid();
begin
  if me is null or not private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'only managers and admins can send text messages' using errcode = '42501';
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

-- Employees who can be texted (they have a usable mobile number).
create function public.chat_text_people(p_org uuid)
returns table (employee_id uuid, name text, craft text, phone_tail text, opted_out boolean)
language sql stable security definer set search_path = '' as $$
  select e.id, e.name, e.craft, right(private.e164(e.phone), 4), exists (select 1 from public.chat_sms_optouts o where o.phone = private.e164(e.phone))
    from public.employees e
   where e.org_id = p_org and e.active and private.e164(e.phone) is not null
     and private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[])
$$;

-- Service role only: what the server needs before it sends a text.
create function public.chat_text_check(p_thread uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('org_id', t.org_id, 'org_name', o.name, 'phone', t.sms_phone, 'sender', private.chat_name(p_user),
    'first', not exists (select 1 from public.chat_messages m where m.thread_id = t.id and m.via = 'text_out'),
    'opted_out', exists (select 1 from public.chat_sms_optouts x where x.phone = t.sms_phone),
    'today', (select count(*) from public.chat_messages m where m.org_id = t.org_id and m.via = 'text_out' and m.created_at > now() - interval '1 day'))
    from public.chat_threads t join public.organizations o on o.id = t.org_id
   where t.id = p_thread and t.kind = 'text'
     and exists (select 1 from public.chat_participants c where c.thread_id = t.id and c.user_id = p_user)
     and exists (select 1 from public.org_members m where m.org_id = t.org_id and m.user_id = p_user and m.status = 'active' and m.role in ('owner', 'admin', 'manager'))
$$;

create function public.chat_text_log(p_thread uuid, p_user uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.chat_threads; v_id uuid;
begin
  select * into t from public.chat_threads where id = p_thread and kind = 'text';
  if t.id is null then raise exception 'unknown conversation' using errcode = '22023'; end if;
  insert into public.chat_messages (org_id, thread_id, sender_id, sender_name, body, via)
  values (t.org_id, t.id, p_user, private.chat_name(p_user), left(p_body, 4000), 'text_out') returning id into v_id;
  update public.chat_threads set last_message_at = now() where id = t.id;
  update public.chat_participants set last_read_at = now() where thread_id = t.id and user_id = p_user;
  return v_id;
end $$;

-- A text came in. It lands in the most recent text conversation with that number.
-- STOP and START are recorded so nothing more is sent to a number that opted out.
create function public.chat_text_inbound(p_from text, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_phone text := private.e164(p_from); t public.chat_threads; v_word text := upper(btrim(coalesce(p_body, ''))); v_id uuid;
begin
  if v_phone is null then return jsonb_build_object('ok', false); end if;
  if v_word in ('STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT') then
    insert into public.chat_sms_optouts (phone) values (v_phone) on conflict do nothing;
  elsif v_word in ('START', 'UNSTOP', 'YES') then
    delete from public.chat_sms_optouts where phone = v_phone;
  end if;
  select * into t from public.chat_threads where kind = 'text' and sms_phone = v_phone order by last_message_at desc limit 1;
  if t.id is null then return jsonb_build_object('ok', false); end if;
  insert into public.chat_messages (org_id, thread_id, sender_id, sender_name, body, via)
  values (t.org_id, t.id, null, coalesce(t.sms_name, v_phone), left(coalesce(nullif(btrim(p_body), ''), '(no text)'), 4000), 'text_in') returning id into v_id;
  update public.chat_threads set last_message_at = now() where id = t.id;
  return jsonb_build_object('ok', true, 'message', v_id);
end $$;

-- Service role only: who should get an email about a message. That is everyone in the
-- conversation who is not the sender, is not online, has not silenced notifications,
-- and has not already been emailed about this conversation since they last read it.
-- Marks them as notified so a busy conversation sends one email, not fifty.
create function public.chat_notify_targets(p_message uuid, p_sender uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.chat_messages; t public.chat_threads; v jsonb;
begin
  select * into m from public.chat_messages where id = p_message;
  if m.id is null or (p_sender is not null and m.sender_id is distinct from p_sender) or m.created_at < now() - interval '10 minutes' then return null; end if;
  select * into t from public.chat_threads where id = m.thread_id;
  with picked as (
    update public.chat_participants c set notified_at = now()
     where c.thread_id = m.thread_id and c.user_id is distinct from m.sender_id and not c.muted
       and (c.notified_at is null or c.notified_at < c.last_read_at)
       and not exists (select 1 from public.chat_status s where s.user_id = c.user_id
                        and (s.last_seen > now() - interval '150 seconds' or (s.status = 'dnd' and (s.until is null or s.until > now()))))
       and exists (select 1 from public.org_members om where om.org_id = c.org_id and om.user_id = c.user_id and om.status = 'active')
    returning c.user_id)
  select jsonb_agg(p.email::text) into v from picked k join public.profiles p on p.id = k.user_id;
  return jsonb_build_object('to', coalesce(v, '[]'::jsonb), 'thread', t.id, 'org_id', t.org_id, 'kind', t.kind, 'title', t.title,
    'org_name', (select name from public.organizations where id = t.org_id), 'sender', m.sender_name, 'body', left(m.body, 500), 'file_name', m.file_name);
end $$;

revoke all on function public.chat_set_status(text, text, int), public.chat_heartbeat(uuid), public.chat_directory(uuid), public.chat_open_direct(uuid, uuid),
  public.chat_create_group(uuid, text, uuid[], uuid), public.chat_add_people(uuid, uuid[]), public.chat_leave(uuid), public.chat_mute(uuid, boolean),
  public.chat_mark_read(uuid), public.chat_send(uuid, text, text, text), public.chat_threads_list(uuid), public.chat_project_export(uuid),
  public.chat_open_text(uuid, uuid), public.chat_text_people(uuid),
  public.chat_text_check(uuid, uuid), public.chat_text_log(uuid, uuid, text), public.chat_text_inbound(text, text), public.chat_notify_targets(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.chat_set_status(text, text, int), public.chat_heartbeat(uuid), public.chat_directory(uuid), public.chat_open_direct(uuid, uuid),
  public.chat_create_group(uuid, text, uuid[], uuid), public.chat_add_people(uuid, uuid[]), public.chat_leave(uuid), public.chat_mute(uuid, boolean),
  public.chat_mark_read(uuid), public.chat_send(uuid, text, text, text), public.chat_threads_list(uuid), public.chat_project_export(uuid),
  public.chat_open_text(uuid, uuid), public.chat_text_people(uuid) to authenticated;
grant execute on function public.chat_text_check(uuid, uuid), public.chat_text_log(uuid, uuid, text), public.chat_text_inbound(text, text), public.chat_notify_targets(uuid, uuid) to service_role;
