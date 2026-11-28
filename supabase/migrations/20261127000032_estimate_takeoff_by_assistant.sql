-- Bid documents can be read by any AI assistant, not only Draco's own reader
-- (2026-11-27). The company connects its assistant to Draco's MCP connector; the
-- assistant lists the documents uploaded to an estimate, reads them, and submits
-- what it found. It lands in the same review list as Draco's own reading, and the
-- estimator still decides what reaches the estimate.
--
-- So a document can now sit on an estimate before anything has read it
-- ('uploaded'), and a reading can come from an assistant ('assistant') for a file
-- that was only ever attached in the assistant's chat (file_path '').

alter table public.estimate_imports
  add column source text not null default 'draco' check (source in ('draco', 'assistant')),
  add column extracted_text text check (extracted_text is null or char_length(extracted_text) <= 400000);
comment on column public.estimate_imports.source is 'Who read it: Draco''s own reader, or an AI assistant through the MCP connector.';
comment on column public.estimate_imports.extracted_text is 'The file''s text, pulled out in the browser at upload, so an assistant can read it without downloading the file.';
alter table public.estimate_imports drop constraint estimate_imports_status_check;
alter table public.estimate_imports add constraint estimate_imports_status_check
  check (status in ('uploaded', 'reading', 'done', 'failed'));

-- Record a file the browser has just put in the estimate-imports bucket.
create function public.register_estimate_upload(
  p_estimate uuid, p_name text, p_path text, p_mime text, p_size bigint, p_text text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_est public.estimates; v_id uuid;
begin
  if not private.can_manage_estimate(p_estimate) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_est from public.estimates where id = p_estimate;
  -- The path must be this estimate's own folder, and the file must really be there:
  -- otherwise a row could point an assistant at another estimate's file.
  if p_path is null or position(v_est.org_id::text || '/' || v_est.id::text || '/' in p_path) <> 1 or p_path like '%..%' then
    raise exception 'that file does not belong to this estimate' using errcode = '22023';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'estimate-imports' and o.name = p_path) then
    raise exception 'the file did not finish uploading' using errcode = 'P0002';
  end if;
  if (select count(*) from public.estimate_imports i where i.estimate_id = p_estimate) >= 300 then
    raise exception 'this estimate already has 300 documents' using errcode = '54000';
  end if;
  insert into public.estimate_imports (org_id, estimate_id, file_name, file_path, mime_type, size_bytes, status, extracted_text, created_by)
  values (v_est.org_id, v_est.id, left(btrim(p_name), 255), p_path, coalesce(nullif(p_mime, ''), 'application/octet-stream'),
          greatest(coalesce(p_size, 0), 0), 'uploaded', nullif(left(p_text, 400000), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.register_estimate_upload(uuid, text, text, text, bigint, text) from public, anon;
grant execute on function public.register_estimate_upload(uuid, text, text, text, bigint, text) to authenticated;

-- An assistant's reading of a document. p_import names an uploaded file; without it
-- the reading is of a file the assistant was given directly, named by p_file_name.
-- A file Draco has already read is not overwritten: the assistant's reading is kept
-- beside it, so a review in progress cannot be swapped out from under the estimator.
-- This only stores a proposal. It never touches the estimate.
create function public.submit_estimate_takeoff(
  p_estimate uuid, p_import uuid, p_file_name text, p_result jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_est public.estimates; v_row public.estimate_imports; v_id uuid; v_name text;
begin
  if not private.can_manage_estimate(p_estimate) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_est from public.estimates where id = p_estimate;
  if p_result is null or jsonb_typeof(p_result) <> 'object' or jsonb_typeof(p_result -> 'lines') is distinct from 'array' then
    raise exception 'the takeoff must have a list of lines' using errcode = '22023';
  end if;
  if jsonb_array_length(p_result -> 'lines') > 400 then raise exception 'too many lines; submit the document in parts' using errcode = '22023'; end if;
  if pg_column_size(p_result) > 600000 then raise exception 'the takeoff is too large' using errcode = '22023'; end if;

  if p_import is not null then
    select * into v_row from public.estimate_imports where id = p_import and estimate_id = p_estimate;
    if not found then raise exception 'that document is not on this estimate' using errcode = 'P0002'; end if;
  end if;

  if p_import is not null and v_row.status <> 'done' then
    update public.estimate_imports set status = 'done', result = p_result, source = 'assistant', error = null, finished_at = now()
     where id = p_import returning id into v_id;
    v_name := v_row.file_name;
  else
    v_name := left(btrim(coalesce(v_row.file_name, p_file_name, '')), 255);
    if v_name = '' then raise exception 'name the document the takeoff came from' using errcode = '22023'; end if;
    if (select count(*) from public.estimate_imports i where i.estimate_id = p_estimate) >= 300 then
      raise exception 'this estimate already has 300 documents' using errcode = '54000';
    end if;
    insert into public.estimate_imports (org_id, estimate_id, file_name, file_path, mime_type, size_bytes, status, result, source, created_by, finished_at)
    values (v_est.org_id, v_est.id, v_name, coalesce(v_row.file_path, ''), coalesce(v_row.mime_type, 'application/octet-stream'),
            coalesce(v_row.size_bytes, 0), 'done', p_result, 'assistant', auth.uid(), now())
    returning id into v_id;
  end if;
  perform private.audit(v_est.org_id, 'estimate.takeoff_submitted', 'estimate', v_est.id::text,
    jsonb_build_object('file', v_name, 'lines', jsonb_array_length(p_result -> 'lines'), 'estimate', v_est.name));
  return v_id;
end $$;
revoke all on function public.submit_estimate_takeoff(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.submit_estimate_takeoff(uuid, uuid, text, jsonb) to authenticated;
