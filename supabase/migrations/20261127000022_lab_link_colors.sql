-- The public lab upload page wears the company's colour scheme.
drop function public.lab_link_info(text);
create function public.lab_link_info(p_token text)
returns table (company text, project_label text, lab_name text, test_types text[], expires_at timestamptz, doc_colors jsonb)
language sql stable security definer set search_path = '' as $$
  select o.name, l.project_label, l.lab_name, l.test_types, l.expires_at, o.doc_colors
    from public.lab_link_for_token(p_token) l join public.organizations o on o.id = l.org_id
   where l.id is not null
$$;
revoke all on function public.lab_link_info(text) from public, anon, authenticated;
grant execute on function public.lab_link_info(text) to service_role;
