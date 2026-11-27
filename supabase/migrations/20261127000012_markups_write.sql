-- Draco Viewer: people who can write in a company can add markups to its
-- document revisions; authors edit or delete their own, managers any.
-- Replies thread under a markup (reviewer comments back and forth).

create function private.markup_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.document_revisions where id = new.revision_id;
  if v_org is null or v_org is distinct from new.org_id then
    raise exception 'markup must belong to the revision''s company' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    new.author_id := auth.uid(); new.created_at := now();
  else
    if new.revision_id is distinct from old.revision_id or new.org_id is distinct from old.org_id then
      raise exception 'markups cannot move' using errcode = '42501';
    end if;
    new.author_id := old.author_id; new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger document_markups_guard before insert or update on public.document_markups
  for each row execute function private.markup_guard();

create policy document_markups_insert on public.document_markups for insert to authenticated
  with check (private.can_write_org(org_id));
-- Anyone who can write may change status (resolve / reject); content edits are limited in the UI to the author.
create policy document_markups_update on public.document_markups for update to authenticated
  using (private.can_write_org(org_id)) with check (private.can_write_org(org_id));
create policy document_markups_delete on public.document_markups for delete to authenticated
  using (author_id = auth.uid() or private.can_manage_org(org_id));
grant insert, update, delete on public.document_markups to authenticated;

create table public.document_markup_replies (
  id         uuid primary key default gen_random_uuid(),
  markup_id  uuid not null references public.document_markups (id) on delete cascade,
  org_id     uuid not null references public.organizations (id) on delete cascade,
  body       text not null check (char_length(btrim(body)) between 1 and 2000),
  author_id  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index document_markup_replies_idx on public.document_markup_replies (markup_id, created_at);
alter table public.document_markup_replies enable row level security;
create policy markup_replies_select on public.document_markup_replies for select to authenticated using (private.can_access_org(org_id));
create policy markup_replies_insert on public.document_markup_replies for insert to authenticated
  with check (private.can_write_org(org_id) and author_id = auth.uid()
    and exists (select 1 from public.document_markups m where m.id = markup_id and m.org_id = document_markup_replies.org_id));
revoke all on public.document_markup_replies from anon, authenticated;
grant select, insert on public.document_markup_replies to authenticated;

-- Who wrote what, for the markup list (names only, same company).
create function public.org_member_names(p_org uuid)
returns table (user_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, coalesce(nullif(p.full_name, ''), p.email::text)
    from public.org_members m left join public.profiles p on p.id = m.user_id
   where m.org_id = p_org and private.can_access_org(p_org)
$$;
revoke all on function public.org_member_names(uuid) from public, anon;
grant execute on function public.org_member_names(uuid) to authenticated;
