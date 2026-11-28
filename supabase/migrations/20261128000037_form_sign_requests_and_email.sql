-- Signature requests and form email (2026-11-28). A person who can write to a form
-- asks someone outside Draco (a client rep, a third-party inspector) to sign one
-- of its signature lines. The signer gets a link; the link's token is the only
-- key and only its SHA-256 is kept. Opening the link shows the form read-only and
-- lets that one line be signed. Emails go out through the form-mail server
-- function, which logs each one here.

create table public.form_sign_requests (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  project_id   uuid references public.projects (id) on delete cascade,
  record_id    uuid not null references public.form_records (id) on delete cascade,
  field        text not null check (char_length(field) between 1 and 64),
  field_label  text not null check (char_length(field_label) <= 200),
  signer_name  text not null check (char_length(btrim(signer_name)) between 2 and 120),
  signer_email text not null check (signer_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(signer_email) <= 254),
  message      text check (char_length(message) <= 1000),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  status       text not null default 'pending' check (status in ('pending', 'signed', 'cancelled')),
  expires_at   timestamptz not null,
  emailed_at   timestamptz,
  signed_at    timestamptz,
  signed_name  text,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index form_sign_requests_record_idx on public.form_sign_requests (record_id, created_at desc);
create index form_sign_requests_org_idx on public.form_sign_requests (org_id);
create index form_sign_requests_project_idx on public.form_sign_requests (project_id);
alter table public.form_sign_requests enable row level security;
create policy form_sign_requests_select on public.form_sign_requests for select to authenticated using (private.form_read(org_id, project_id));
revoke all on public.form_sign_requests from public, anon, authenticated;
grant select (id, org_id, project_id, record_id, field, field_label, signer_name, signer_email, message, status, expires_at, emailed_at, signed_at, signed_name, created_by, created_at)
  on public.form_sign_requests to authenticated;

-- Every email Draco sends about a form: who sent what to whom.
create table public.form_emails (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  record_id  uuid references public.form_records (id) on delete set null,
  kind       text not null check (kind in ('copy', 'sign_request')),
  recipients text[] not null,
  subject    text not null,
  sent_by    uuid references auth.users (id) on delete set null,
  sent_at    timestamptz not null default now()
);
create index form_emails_record_idx on public.form_emails (record_id, sent_at desc);
create index form_emails_org_idx on public.form_emails (org_id, sent_at desc);
create index form_emails_project_idx on public.form_emails (project_id);
create index form_emails_sender_idx on public.form_emails (sent_by, sent_at desc);
alter table public.form_emails enable row level security;
create policy form_emails_select on public.form_emails for select to authenticated using (private.form_read(org_id, project_id));
revoke all on public.form_emails from public, anon, authenticated;
grant select on public.form_emails to authenticated;

-- Ask for a signature. Returns the link token once; it is not stored.
create function public.create_form_sign_request(p_record uuid, p_field text, p_name text, p_email text, p_message text default null, p_days int default 14)
returns table (request_id uuid, token text)
language plpgsql security definer set search_path = '' as $$
declare v public.form_records; f jsonb; v_token text; v_id uuid;
begin
  select * into v from public.form_records where id = p_record;
  if v.id is null or not private.form_write(v.org_id, v.project_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status in ('locked', 'void') then raise exception 'this form is already locked' using errcode = '22023'; end if;
  select x into f from jsonb_array_elements(v.schema -> 'fields') x where x ->> 'id' = p_field;
  if f is null or f ->> 'type' not in ('signature', 'hold_point') then raise exception 'not a signature line' using errcode = '22023'; end if;
  if p_days is null or p_days < 1 or p_days > 60 then raise exception 'a signing link lasts 1 to 60 days' using errcode = '22023'; end if;
  if (select count(*) from public.form_sign_requests where record_id = p_record and created_at > now() - interval '1 day') >= 20 then
    raise exception 'too many signature requests on this form today' using errcode = '22023';
  end if;
  update public.form_sign_requests set status = 'cancelled' where record_id = p_record and field = p_field and status = 'pending';
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.form_sign_requests (org_id, project_id, record_id, field, field_label, signer_name, signer_email, message, token_hash, expires_at, created_by)
  values (v.org_id, v.project_id, v.id, p_field, left(f ->> 'label', 200), btrim(p_name), lower(btrim(p_email)), nullif(left(btrim(coalesce(p_message, '')), 1000), ''),
          encode(extensions.digest(v_token, 'sha256'), 'hex'), now() + make_interval(days => p_days), auth.uid())
  returning id into v_id;
  perform private.audit(v.org_id, 'form.sign_requested', 'form_record', v.id::text,
    jsonb_build_object('form', v.template_name, 'number', v.number, 'line', f ->> 'label', 'signer', btrim(p_name), 'email', lower(btrim(p_email))));
  return query select v_id, v_token;
end $$;
revoke all on function public.create_form_sign_request(uuid, text, text, text, text, int) from public, anon;
grant execute on function public.create_form_sign_request(uuid, text, text, text, text, int) to authenticated;

create function public.cancel_form_sign_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.form_sign_requests;
begin
  select * into r from public.form_sign_requests where id = p_id;
  if r.id is null or not private.form_write(r.org_id, r.project_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.form_sign_requests set status = 'cancelled' where id = p_id and status = 'pending';
end $$;
revoke all on function public.cancel_form_sign_request(uuid) from public, anon;
grant execute on function public.cancel_form_sign_request(uuid) to authenticated;

-- ---- Called only by the form-mail server function (service role) ----

-- What the signing page shows. Null when the link is unknown, cancelled or expired.
create function public.form_sign_request_info(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'status', case when q.status = 'pending' and (r.status in ('locked', 'void')) then 'closed' else q.status end,
    'field', q.field, 'field_label', q.field_label, 'signer_name', q.signer_name, 'signed_at', q.signed_at, 'signed_name', q.signed_name, 'expires_at', q.expires_at,
    'org_name', o.name, 'doc_colors', o.doc_colors,
    'project', case when p.id is null then null else btrim(coalesce(p.number, '') || ' ' || p.name) end,
    'record', jsonb_build_object('id', r.id, 'template_name', r.template_name, 'template_version', r.template_version, 'number', r.number, 'record_date', r.record_date,
      'status', r.status, 'schema', r.schema, 'data', r.data,
      'signatures', (select coalesce(jsonb_agg(s - 'user_id'), '[]'::jsonb) from jsonb_array_elements(r.signatures) s)))
  from public.form_sign_requests q
  join public.form_records r on r.id = q.record_id
  join public.organizations o on o.id = q.org_id
  left join public.projects p on p.id = q.project_id
  where q.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and q.status in ('pending', 'signed') and (q.status = 'signed' or q.expires_at > now())
$$;

create function public.form_sign_by_request(p_token text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare q public.form_sign_requests; v public.form_records;
begin
  select * into q from public.form_sign_requests where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') for update;
  if q.id is null or q.status <> 'pending' or q.expires_at <= now() then raise exception 'this signing link is no longer valid' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'type your name to sign' using errcode = '22023'; end if;
  select * into v from public.form_records where id = q.record_id for update;
  if v.id is null or v.status in ('locked', 'void') then raise exception 'this form is already closed' using errcode = '22023'; end if;
  perform set_config('draco.form_rpc', 'on', true);
  update public.form_records set
    signatures = (select coalesce(jsonb_agg(s), '[]'::jsonb) from jsonb_array_elements(v.signatures) s where s ->> 'field' <> q.field)
      || jsonb_build_array(jsonb_build_object('field', q.field, 'name', left(btrim(p_name), 120), 'user_id', null, 'at', now(),
           'aal', 'link', 'role', 'signed by emailed link', 'email', q.signer_email)),
    status = case when status = 'draft' then 'submitted' else status end
  where id = v.id;
  perform set_config('draco.form_rpc', 'off', true);
  update public.form_sign_requests set status = 'signed', signed_at = now(), signed_name = left(btrim(p_name), 120) where id = q.id;
  insert into public.audit_log (org_id, actor_id, action, target_type, target_id, details)
  values (q.org_id, null, 'form.signed_by_link', 'form_record', v.id::text,
    jsonb_build_object('form', v.template_name, 'number', v.number, 'line', q.field_label, 'name', left(btrim(p_name), 120), 'email', q.signer_email));
  return jsonb_build_object('ok', true, 'signed_at', now());
end $$;

-- Checks a sender's token against the request it claims, and that the link is still open.
create function public.form_sign_request_check(p_request uuid, p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.form_sign_requests where id = p_request and status = 'pending' and expires_at > now()
                   and token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex'))
$$;

create function public.log_form_email(p_org uuid, p_project uuid, p_record uuid, p_kind text, p_to text[], p_subject text, p_by uuid, p_request uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.form_emails (org_id, project_id, record_id, kind, recipients, subject, sent_by) values (p_org, p_project, p_record, p_kind, p_to, left(p_subject, 300), p_by);
  if p_request is not null then update public.form_sign_requests set emailed_at = now() where id = p_request; end if;
  insert into public.audit_log (org_id, actor_id, action, target_type, target_id, details)
  values (p_org, p_by, 'form.emailed', 'form_record', p_record::text, jsonb_build_object('kind', p_kind, 'to', to_jsonb(p_to), 'subject', left(p_subject, 300)));
end $$;

revoke all on function public.form_sign_request_info(text), public.form_sign_by_request(text, text), public.form_sign_request_check(uuid, text),
  public.log_form_email(uuid, uuid, uuid, text, text[], text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.form_sign_request_info(text), public.form_sign_by_request(text, text), public.form_sign_request_check(uuid, text),
  public.log_form_email(uuid, uuid, uuid, text, text[], text, uuid, uuid) to service_role;
