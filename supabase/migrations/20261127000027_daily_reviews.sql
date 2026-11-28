-- Daily roll-up reviews. The roll-up itself is computed from what was entered
-- (QC records, forms, photos, documents, project logs); this table records who
-- looked at a person's day and signed it off:
--   kind 'self'  -- the person confirmed their own entries for the day
--   kind 'admin' -- an owner, admin or manager reviewed that person's day
-- One row per (org, day, person, kind); re-reviewing updates the note.

create table public.daily_reviews (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  day          date not null,
  subject_id   uuid not null references auth.users (id) on delete cascade,
  kind         text not null check (kind in ('self', 'admin')),
  reviewer_id  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  note         text check (char_length(note) <= 2000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (org_id, day, subject_id, kind)
);
create index daily_reviews_org_day_idx on public.daily_reviews (org_id, day desc);

alter table public.daily_reviews enable row level security;
revoke all on public.daily_reviews from anon, authenticated;
grant select, insert, update, delete on public.daily_reviews to authenticated;

-- Read: managers see every review in the company; anyone sees reviews of their own day.
create policy daily_reviews_select on public.daily_reviews for select to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin', 'manager']::public.org_role[])
         or subject_id = (select auth.uid()));

-- Write: a self review is your own day, by you; an admin review is by a manager, of anyone.
create policy daily_reviews_insert on public.daily_reviews for insert to authenticated
  with check (reviewer_id = (select auth.uid()) and private.can_access_org(org_id) and (
    (kind = 'self' and subject_id = (select auth.uid()))
    or (kind = 'admin' and private.has_org_role(org_id, array['owner', 'admin', 'manager']::public.org_role[]))));

create policy daily_reviews_update on public.daily_reviews for update to authenticated
  using (reviewer_id = (select auth.uid()) or
         (kind = 'admin' and private.has_org_role(org_id, array['owner', 'admin', 'manager']::public.org_role[])))
  with check (reviewer_id = (select auth.uid()) and (
    (kind = 'self' and subject_id = (select auth.uid()))
    or (kind = 'admin' and private.has_org_role(org_id, array['owner', 'admin', 'manager']::public.org_role[]))));

create policy daily_reviews_delete on public.daily_reviews for delete to authenticated
  using (reviewer_id = (select auth.uid()));

-- reviewer_id is always the caller; day cannot be in the future.
create function private.daily_reviews_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.reviewer_id := auth.uid();
  if new.day > (now() at time zone 'utc')::date + 1 then raise exception 'A day in the future cannot be reviewed.'; end if;
  if tg_op = 'UPDATE' then new.org_id := old.org_id; new.day := old.day; new.subject_id := old.subject_id; new.kind := old.kind; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger daily_reviews_guard before insert or update on public.daily_reviews for each row execute function private.daily_reviews_guard();
create trigger daily_reviews_audit after insert or update or delete on public.daily_reviews for each row execute function private.pm_audit();
revoke all on function private.daily_reviews_guard() from public, anon, authenticated;

-- The roll-up lists exactly what each person did and when, which only the
-- audit log knows. Owners and admins already read the company's log; let
-- everyone read their own entries so they can review their own day.
create policy audit_log_select_own on public.audit_log for select to authenticated
  using (org_id is not null and actor_id = (select auth.uid()) and private.can_access_org(org_id));

-- Managers review the crew's day, so they read the company's log too.
create policy audit_log_select_manager on public.audit_log for select to authenticated
  using (org_id is not null and private.has_org_role(org_id, array['manager']::public.org_role[]));
