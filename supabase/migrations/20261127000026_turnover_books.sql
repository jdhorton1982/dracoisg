-- 026: turnover books. A book is a project's chosen sections, in order; Draco
-- compiles it from the project's own records (locked forms, QC records and
-- their attachments, documents, lab results) into one PDF with a cover, index
-- and bookmarks, saved as a revision in the project's Documents.

create table public.turnover_books (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  project_id   uuid not null references public.projects (id) on delete cascade,
  module_key   text references public.modules (key) on update cascade,
  name         text not null check (char_length(btrim(name)) between 2 and 160),
  subtitle     text check (char_length(subtitle) <= 200),
  sections     jsonb not null default '[]'::jsonb
                 check (jsonb_typeof(sections) = 'array' and jsonb_array_length(sections) <= 120 and pg_column_size(sections) < 120000),
  options      jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object'),
  status       text not null default 'Draft' check (status in ('Draft', 'Compiled', 'Issued')),
  document_id  uuid references public.documents (id) on delete set null,
  compiled_at  timestamptz,
  compiled_by  uuid references auth.users (id) on delete set null,
  page_count   integer check (page_count >= 0),
  open_items   integer check (open_items >= 0),
  created_by   uuid references auth.users (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index turnover_books_project_idx on public.turnover_books (project_id, created_at);
create index turnover_books_org_idx on public.turnover_books (org_id);
alter table public.turnover_books enable row level security;

-- Anyone on the project can read a book; people who can write on the project build and compile it; managers remove it.
create policy turnover_books_select on public.turnover_books for select to authenticated using (private.can_read_project(project_id));
create policy turnover_books_insert on public.turnover_books for insert to authenticated
  with check (private.can_write_project(project_id) and exists (select 1 from public.projects where id = project_id and org_id = turnover_books.org_id));
create policy turnover_books_update on public.turnover_books for update to authenticated
  using (private.can_write_project(project_id)) with check (private.can_write_project(project_id));
create policy turnover_books_delete on public.turnover_books for delete to authenticated using (private.can_manage_project(project_id));

create function private.turnover_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.org_id := old.org_id; new.project_id := old.project_id; new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  if new.document_id is not null and not exists (
       select 1 from public.documents d where d.id = new.document_id and d.org_id = new.org_id and d.project_id = new.project_id) then
    raise exception 'the compiled book must be a document on this project' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger turnover_books_guard before insert or update on public.turnover_books for each row execute function private.turnover_guard();
create trigger turnover_books_touch before update on public.turnover_books for each row execute function private.touch_updated_at();
create trigger turnover_books_audit after insert or update or delete on public.turnover_books for each row execute function private.pm_audit();

grant select, insert, update, delete on public.turnover_books to authenticated;
revoke all on public.turnover_books from anon;
