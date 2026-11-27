-- Lab upload links (2026-11-27). Testing labs (compaction, concrete, asphalt,
-- aggregate; later NDE) submit results through a link, with no Draco login.
-- A submission lands in a review queue; the QC Manager accepts or rejects it.
--
-- The link carries a random token; only its SHA-256 is stored, and the token is
-- shown once, when the link is made. The public side is the lab-upload edge
-- function, which calls the service-role-only functions below; browsers never
-- touch these tables or the bucket directly.

create table public.lab_upload_links (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  lab_name       text not null check (char_length(btrim(lab_name)) between 2 and 120),
  lab_email      text check (lab_email is null or (char_length(lab_email) <= 254 and lab_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  project_label  text not null check (char_length(btrim(project_label)) between 2 and 160),
  test_types     text[] not null default '{}',
  token_hash     text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  revoked_at     timestamptz,
  last_used_at   timestamptz,
  submission_count int not null default 0,
  constraint lab_upload_links_expiry_ck check (expires_at > created_at and expires_at <= created_at + interval '400 days')
);
create index lab_upload_links_org_idx on public.lab_upload_links (org_id, created_at desc);

create table public.lab_submissions (
  id                 uuid primary key default gen_random_uuid(),
  link_id            uuid not null references public.lab_upload_links (id) on delete cascade,
  org_id             uuid not null references public.organizations (id) on delete cascade,
  project_label      text not null,
  lab_name           text not null,
  test_type          text not null check (char_length(test_type) <= 60),
  test_date          date not null,
  reference          text check (char_length(reference) <= 200),
  result_summary     text check (char_length(result_summary) <= 500),
  passed             boolean,
  notes              text check (char_length(notes) <= 2000),
  submitted_by_name  text not null check (char_length(btrim(submitted_by_name)) between 2 and 120),
  submitted_by_email text check (submitted_by_email is null or char_length(submitted_by_email) <= 254),
  files              jsonb not null default '[]'::jsonb,
  status             text not null default 'uploading' check (status in ('uploading', 'pending', 'accepted', 'rejected')),
  review_note        text check (char_length(review_note) <= 1000),
  reviewed_by        uuid references auth.users (id) on delete set null,
  reviewed_at        timestamptz,
  created_at         timestamptz not null default now(),
  completed_at       timestamptz
);
create index lab_submissions_org_idx on public.lab_submissions (org_id, status, created_at desc);
comment on table public.lab_submissions is 'Test results a lab submitted through an upload link. status uploading -> pending (files in) -> accepted / rejected by the QC Manager.';

alter table public.lab_upload_links enable row level security;
alter table public.lab_submissions enable row level security;

-- Links: managers and up see them (never the token). Submissions: anyone in the company.
create policy lab_upload_links_select on public.lab_upload_links for select to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin', 'manager']::public.org_role[]));
create policy lab_submissions_select on public.lab_submissions for select to authenticated
  using (private.can_access_org(org_id) and status <> 'uploading');

revoke all on public.lab_upload_links, public.lab_submissions from anon, authenticated;
grant select (id, org_id, lab_name, lab_email, project_label, test_types, created_by, created_at,
              expires_at, revoked_at, last_used_at, submission_count)
  on public.lab_upload_links to authenticated;
grant select on public.lab_submissions to authenticated;

-- Private bucket. Files live under <org_id>/<submission_id>/. Company members
-- can read their own company's files; nobody writes from a browser session
-- (the edge function hands the lab one-time signed upload URLs).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lab-uploads', 'lab-uploads', false, 26214400,
        array['application/pdf', 'image/jpeg', 'image/png', 'text/csv',
              'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do nothing;

create policy "lab uploads readable by the company" on storage.objects for select to authenticated
  using (bucket_id = 'lab-uploads'
         and private.can_access_org(((storage.foldername(name))[1])::uuid));

-- ---------------------------------------------------------------- staff side
create function public.create_lab_upload_link(
  p_org uuid, p_lab_name text, p_project_label text, p_test_types text[] default '{}',
  p_lab_email text default null, p_days int default 90
) returns table (link_id uuid, token text)
language plpgsql security definer set search_path = '' as $$
declare v_token text; v_id uuid;
begin
  if not private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_days is null or p_days < 1 or p_days > 365 then raise exception 'link lasts 1 to 365 days' using errcode = '22023'; end if;
  if cardinality(coalesce(p_test_types, '{}')) > 20 then raise exception 'too many test types' using errcode = '22023'; end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.lab_upload_links (org_id, lab_name, lab_email, project_label, test_types, token_hash, created_by, expires_at)
  values (p_org, btrim(p_lab_name), nullif(lower(btrim(p_lab_email)), ''), btrim(p_project_label),
          coalesce(p_test_types, '{}'), encode(extensions.digest(v_token, 'sha256'), 'hex'), auth.uid(),
          now() + make_interval(days => p_days))
  returning id into v_id;
  perform private.audit(p_org, 'lab_link.created', 'lab_upload_link', v_id::text,
    jsonb_build_object('lab', btrim(p_lab_name), 'project', btrim(p_project_label), 'days', p_days));
  return query select v_id, v_token;
end $$;

create function public.revoke_lab_upload_link(p_link uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.lab_upload_links where id = p_link;
  if v_org is null or not private.has_org_role(v_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.lab_upload_links set revoked_at = now() where id = p_link and revoked_at is null;
  perform private.audit(v_org, 'lab_link.revoked', 'lab_upload_link', p_link::text, '{}'::jsonb);
end $$;

create function public.review_lab_submission(p_submission uuid, p_accept boolean, p_note text default null)
returns public.lab_submissions
language plpgsql security definer set search_path = '' as $$
declare v_row public.lab_submissions;
begin
  select * into v_row from public.lab_submissions where id = p_submission for update;
  if v_row.id is null or not private.has_org_role(v_row.org_id, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then raise exception 'this submission is not waiting for review' using errcode = '22023'; end if;
  if not p_accept and char_length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception 'say why it is rejected, so the lab can fix it' using errcode = '22023';
  end if;
  update public.lab_submissions
     set status = case when p_accept then 'accepted' else 'rejected' end,
         review_note = nullif(btrim(coalesce(p_note, '')), ''), reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_submission returning * into v_row;
  perform private.audit(v_row.org_id, case when p_accept then 'lab_result.accepted' else 'lab_result.rejected' end,
    'lab_submission', p_submission::text,
    jsonb_build_object('lab', v_row.lab_name, 'test_type', v_row.test_type, 'reference', v_row.reference, 'note', v_row.review_note));
  return v_row;
end $$;

revoke all on function public.create_lab_upload_link(uuid, text, text, text[], text, int),
  public.revoke_lab_upload_link(uuid), public.review_lab_submission(uuid, boolean, text) from public, anon;
grant execute on function public.create_lab_upload_link(uuid, text, text, text[], text, int),
  public.revoke_lab_upload_link(uuid), public.review_lab_submission(uuid, boolean, text) to authenticated;

-- ------------------------------------------- public side (edge function only)
-- Resolves a token to a live link; null when unknown, revoked or expired.
create function public.lab_link_for_token(p_token text) returns public.lab_upload_links
language sql stable security definer set search_path = '' as $$
  select l.* from public.lab_upload_links l
   where p_token ~ '^[0-9a-f]{64}$'
     and l.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and l.revoked_at is null and l.expires_at > now()
$$;

create function public.lab_link_info(p_token text)
returns table (company text, project_label text, lab_name text, test_types text[], expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.name, l.project_label, l.lab_name, l.test_types, l.expires_at
    from public.lab_link_for_token(p_token) l join public.organizations o on o.id = l.org_id
   where l.id is not null
$$;

create function public.lab_submit(
  p_token text, p_test_type text, p_test_date date, p_reference text, p_result_summary text,
  p_passed boolean, p_notes text, p_name text, p_email text, p_files jsonb
) returns public.lab_submissions
language plpgsql security definer set search_path = '' as $$
declare v_link public.lab_upload_links; v_row public.lab_submissions; v_today int;
begin
  v_link := public.lab_link_for_token(p_token);
  if v_link.id is null then raise exception 'this upload link is not valid any more' using errcode = '42501'; end if;
  select count(*) into v_today from public.lab_submissions
   where link_id = v_link.id and created_at > now() - interval '1 day';
  if v_today >= 50 then raise exception 'too many uploads on this link today' using errcode = '54000'; end if;
  if cardinality(v_link.test_types) > 0 and not (p_test_type = any (v_link.test_types)) then
    raise exception 'that test type is not on this link' using errcode = '22023';
  end if;
  if p_test_date is null or p_test_date > current_date + 1 or p_test_date < current_date - 730 then
    raise exception 'check the test date' using errcode = '22023';
  end if;
  if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) not between 1 and 10 then
    raise exception 'attach 1 to 10 files' using errcode = '22023';
  end if;
  insert into public.lab_submissions (link_id, org_id, project_label, lab_name, test_type, test_date, reference,
      result_summary, passed, notes, submitted_by_name, submitted_by_email, files)
  values (v_link.id, v_link.org_id, v_link.project_label, v_link.lab_name, btrim(p_test_type), p_test_date,
      nullif(btrim(coalesce(p_reference, '')), ''), nullif(btrim(coalesce(p_result_summary, '')), ''), p_passed,
      nullif(btrim(coalesce(p_notes, '')), ''), btrim(p_name), nullif(lower(btrim(coalesce(p_email, ''))), ''), p_files)
  returning * into v_row;
  update public.lab_upload_links set last_used_at = now(), submission_count = submission_count + 1 where id = v_link.id;
  return v_row;
end $$;

-- Called after the files are in storage; moves the submission into review.
create function public.lab_submit_complete(p_token text, p_submission uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_link public.lab_upload_links; v_row public.lab_submissions;
begin
  v_link := public.lab_link_for_token(p_token);
  select * into v_row from public.lab_submissions where id = p_submission;
  if v_link.id is null or v_row.id is null or v_row.link_id <> v_link.id or v_row.status <> 'uploading' then
    raise exception 'not valid' using errcode = '42501';
  end if;
  update public.lab_submissions set status = 'pending', completed_at = now() where id = p_submission;
  insert into public.audit_log (org_id, actor_id, action, target_type, target_id, details)
  values (v_row.org_id, null, 'lab_result.submitted', 'lab_submission', p_submission::text,
    jsonb_build_object('lab', v_row.lab_name, 'by', v_row.submitted_by_name, 'test_type', v_row.test_type,
                       'reference', v_row.reference, 'files', jsonb_array_length(v_row.files)));
end $$;

revoke all on function public.lab_link_for_token(text), public.lab_link_info(text),
  public.lab_submit(text, text, date, text, text, boolean, text, text, text, jsonb),
  public.lab_submit_complete(text, uuid) from public, anon, authenticated;
grant execute on function public.lab_link_for_token(text), public.lab_link_info(text),
  public.lab_submit(text, text, date, text, text, boolean, text, text, text, jsonb),
  public.lab_submit_complete(text, uuid) to service_role;
