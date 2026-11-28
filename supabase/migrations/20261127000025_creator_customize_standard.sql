-- 025: a company customizes a standard form in Creator. The copy carries every
-- field type the standard forms use (tables included) and names the standard
-- form it replaces (schema.replaces), which the app uses to hide the standard
-- form once the company's version is published.

create or replace function private.validate_creator_schema(p_schema jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare f jsonb;
begin
  if jsonb_typeof(p_schema) <> 'object' or jsonb_typeof(p_schema -> 'fields') <> 'array' then
    raise exception 'schema must be an object with a fields array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_schema -> 'fields') > 300 or pg_column_size(p_schema) > 256000 then
    raise exception 'form is too large' using errcode = '22023';
  end if;
  if p_schema ? 'replaces' and (jsonb_typeof(p_schema -> 'replaces') <> 'string'
       or (p_schema ->> 'replaces') !~ '^[a-z0-9_]{2,40}\.[a-z0-9_]{2,40}$') then
    raise exception 'invalid standard form reference' using errcode = '22023';
  end if;
  for f in select * from jsonb_array_elements(p_schema -> 'fields') loop
    if jsonb_typeof(f) <> 'object'
       or coalesce(f ->> 'type', '') not in ('section', 'text', 'textarea', 'number', 'date', 'time', 'passfail', 'yesno', 'picklist', 'checkbox',
                                            'table', 'weld_number', 'heat_number', 'photo', 'signature', 'hold_point', 'people')
       or length(coalesce(f ->> 'label', '')) not between 1 and 200
       or length(coalesce(f ->> 'id', '')) not between 1 and 64
       or (f ? 'columns' and (jsonb_typeof(f -> 'columns') <> 'array' or jsonb_array_length(f -> 'columns') > 20)) then
      raise exception 'invalid field in form' using errcode = '22023';
    end if;
  end loop;
end $$;
