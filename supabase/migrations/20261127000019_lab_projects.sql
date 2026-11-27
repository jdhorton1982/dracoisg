-- Lab uploads tied to a real project, and accepted results filed into its documents.
alter table public.lab_upload_links add column project_id uuid references public.projects(id) on delete set null;
alter table public.lab_submissions add column project_id uuid references public.projects(id) on delete set null;
alter table public.lab_submissions add column document_id uuid references public.documents(id) on delete set null;
grant select (project_id) on public.lab_upload_links to authenticated;

drop function public.create_lab_upload_link(uuid, text, text, text[], text, int);
create function public.create_lab_upload_link(
  p_org uuid, p_lab_name text, p_project_label text, p_test_types text[] default '{}',
  p_lab_email text default null, p_days int default 90, p_project uuid default null
) returns table (link_id uuid, token text)
language plpgsql security definer set search_path = '' as $$
declare v_token text; v_id uuid; v_label text := btrim(coalesce(p_project_label, ''));
begin
  if not private.has_org_role(p_org, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_project is not null then
    select coalesce(nullif(v_label, ''), coalesce(number || ' · ', '') || name) into v_label from public.projects where id = p_project and org_id = p_org;
    if not found then raise exception 'project not found' using errcode = '22023'; end if;
  end if;
  if p_days is null or p_days < 1 or p_days > 365 then raise exception 'link lasts 1 to 365 days' using errcode = '22023'; end if;
  if cardinality(coalesce(p_test_types, '{}')) > 20 then raise exception 'too many test types' using errcode = '22023'; end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.lab_upload_links (org_id, project_id, lab_name, lab_email, project_label, test_types, token_hash, created_by, expires_at)
  values (p_org, p_project, btrim(p_lab_name), nullif(lower(btrim(p_lab_email)), ''), v_label,
          coalesce(p_test_types, '{}'), encode(extensions.digest(v_token, 'sha256'), 'hex'), auth.uid(),
          now() + make_interval(days => p_days))
  returning id into v_id;
  perform private.audit(p_org, 'lab_link.created', 'lab_upload_link', v_id::text,
    jsonb_build_object('lab', btrim(p_lab_name), 'project', v_label, 'days', p_days));
  return query select v_id, v_token;
end $$;
revoke all on function public.create_lab_upload_link(uuid, text, text, text[], text, int, uuid) from public, anon;
grant execute on function public.create_lab_upload_link(uuid, text, text, text[], text, int, uuid) to authenticated;

-- Copy the link's project onto each submission as it comes in.
create function private.lab_submission_project() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select project_id into new.project_id from public.lab_upload_links where id = new.link_id;
  return new;
end $$;
create trigger lab_submissions_project before insert on public.lab_submissions for each row execute function private.lab_submission_project();

-- After a manager files an accepted result into the project's documents.
create function public.file_lab_submission(p_submission uuid, p_document uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.lab_submissions;
begin
  select * into v from public.lab_submissions where id = p_submission for update;
  if v.id is null or not private.has_org_role(v.org_id, array['owner', 'admin', 'manager']::public.org_role[]) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v.status <> 'accepted' then raise exception 'accept the result before filing it' using errcode = '22023'; end if;
  if not exists (select 1 from public.documents where id = p_document and org_id = v.org_id) then
    raise exception 'document not found' using errcode = '22023';
  end if;
  update public.lab_submissions set document_id = p_document where id = p_submission;
  perform private.audit(v.org_id, 'lab_result.filed', 'lab_submission', p_submission::text, jsonb_build_object('document', p_document));
end $$;
revoke all on function public.file_lab_submission(uuid, uuid) from public, anon;
grant execute on function public.file_lab_submission(uuid, uuid) to authenticated;
