-- Company document colours: the header and accent colours every PDF and Excel
-- file Draco prints uses (proposals, workbooks; more documents to follow).
alter table public.organizations add column doc_colors jsonb not null default '{}'::jsonb
  check (jsonb_typeof(doc_colors) = 'object' and pg_column_size(doc_colors) < 2000);

create function public.set_org_doc_colors(p_org uuid, p_colors jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if not private.has_org_role(p_org, array['owner', 'admin']::public.org_role[]) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_colors is null or jsonb_typeof(p_colors) <> 'object' then raise exception 'bad colours' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_colors) loop
    if k not in ('preset', 'header', 'accent') then raise exception 'unknown colour setting %', k using errcode = '22023'; end if;
  end loop;
  if coalesce(p_colors->>'header', '#000000') !~ '^#[0-9a-fA-F]{6}$' or coalesce(p_colors->>'accent', '#000000') !~ '^#[0-9a-fA-F]{6}$'
     or char_length(coalesce(p_colors->>'preset', '')) > 30 then
    raise exception 'colours must be #rrggbb' using errcode = '22023';
  end if;
  update public.organizations set doc_colors = p_colors, updated_at = now() where id = p_org;
  perform private.audit(p_org, 'org.doc_colors', 'organization', p_org::text, p_colors);
end $$;
revoke all on function public.set_org_doc_colors(uuid, jsonb) from public, anon;
grant execute on function public.set_org_doc_colors(uuid, jsonb) to authenticated;
