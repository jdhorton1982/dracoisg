-- Modules that are sold only inside the Draco Suite, and where each module opens.
-- Millwright QC is a Draco module only (decided 2026-11-26): no self-serve price,
-- no checkout of its own. Stage 1: it keeps its own database and opens inside the
-- Draco shell from standalone_url.
alter table public.modules
  add column if not exists sold_separately boolean not null default true;
comment on column public.modules.sold_separately is
  'false = only available as part of a Draco Suite contract; no single-app subscription.';

update public.modules
   set sold_separately = false,
       standalone_url  = 'https://millwrightqc.com/?signin'
 where key = 'millwright';
