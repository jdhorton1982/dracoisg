-- Server-only helpers for the integrations edge function (service role), and
-- the audit entry for Draco MCP connector calls.

create function public.integration_take_state(p_state text)
returns table (org_id uuid, provider_key text, user_id uuid, return_to text)
language sql security definer set search_path = '' as $$
  delete from private.integration_oauth_states s
   where s.state = p_state and s.created_at > now() - interval '30 minutes'
  returning s.org_id, s.provider_key, s.user_id, s.return_to
$$;

create function public.integration_store_tokens(
  p_org uuid, p_provider text, p_user uuid, p_access text, p_refresh text,
  p_expires_in integer, p_refresh_expires_in integer, p_external_id text, p_external_name text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.integration_connections (org_id, provider_key, status, external_id, external_name, connected_by, connected_at, last_error)
  values (p_org, p_provider, 'connected', p_external_id, p_external_name, p_user, now(), null)
  on conflict (org_id, provider_key) do update set status = 'connected', external_id = excluded.external_id,
    external_name = coalesce(excluded.external_name, public.integration_connections.external_name),
    connected_by = excluded.connected_by, connected_at = now(), last_error = null, updated_at = now()
  returning id into v_id;
  insert into private.integration_secrets (connection_id, access_token, refresh_token, expires_at, refresh_expires_at, updated_at)
  values (v_id, p_access, p_refresh, now() + make_interval(secs => coalesce(p_expires_in, 3600)),
          now() + make_interval(secs => coalesce(p_refresh_expires_in, 8640000)), now())
  on conflict (connection_id) do update set access_token = excluded.access_token, refresh_token = excluded.refresh_token,
    expires_at = excluded.expires_at, refresh_expires_at = excluded.refresh_expires_at, updated_at = now();
  insert into public.audit_log (org_id, actor_id, action, target_type, target_id, details)
  values (p_org, p_user, 'integration.connected', 'integration', p_provider, jsonb_build_object('external', p_external_name));
  return v_id;
end $$;

create function public.integration_get_tokens(p_org uuid, p_provider text)
returns table (connection_id uuid, access_token text, refresh_token text, expires_at timestamptz, external_id text)
language sql stable security definer set search_path = '' as $$
  select c.id, s.access_token, s.refresh_token, s.expires_at, c.external_id
    from public.integration_connections c join private.integration_secrets s on s.connection_id = c.id
   where c.org_id = p_org and c.provider_key = p_provider and c.status = 'connected'
$$;

create function public.integration_set_error(p_org uuid, p_provider text, p_error text)
returns void language sql security definer set search_path = '' as $$
  update public.integration_connections set status = 'error', last_error = left(p_error, 500), updated_at = now()
   where org_id = p_org and provider_key = p_provider
$$;

create function public.integration_record(
  p_connection uuid, p_org uuid, p_provider text, p_user uuid, p_action text, p_ok boolean, p_detail jsonb,
  p_draco_table text default null, p_draco_id uuid default null, p_external_type text default null, p_external_id text default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.integration_sync_log (connection_id, org_id, provider_key, action, ok, detail, actor_id)
  values (p_connection, p_org, p_provider, p_action, p_ok, coalesce(p_detail, '{}'::jsonb), p_user);
  if p_ok and p_draco_id is not null then
    insert into public.integration_links (connection_id, org_id, draco_table, draco_id, external_type, external_id)
    values (p_connection, p_org, p_draco_table, p_draco_id, p_external_type, p_external_id)
    on conflict (connection_id, draco_table, draco_id) do update set external_id = excluded.external_id, synced_at = now();
  end if;
end $$;

revoke all on function public.integration_take_state(text),
  public.integration_store_tokens(uuid, text, uuid, text, text, integer, integer, text, text),
  public.integration_get_tokens(uuid, text), public.integration_set_error(uuid, text, text),
  public.integration_record(uuid, uuid, text, uuid, text, boolean, jsonb, text, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.integration_take_state(text),
  public.integration_store_tokens(uuid, text, uuid, text, text, integer, integer, text, text),
  public.integration_get_tokens(uuid, text), public.integration_set_error(uuid, text, text),
  public.integration_record(uuid, uuid, text, uuid, text, boolean, jsonb, text, uuid, text, text)
  to service_role;

-- Draco MCP connector: one audit row per tool call, as the signed-in user.
create function public.log_mcp_call(p_org uuid, p_tool text, p_write boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_org is null then
    insert into public.audit_log (org_id, actor_id, action, target_type, target_id, details, aal)
    select m.org_id, auth.uid(), 'mcp.call', 'mcp_tool', left(p_tool, 80), jsonb_build_object('write', p_write), private.session_aal()
      from public.org_members m where m.user_id = auth.uid() limit 1;
    return;
  end if;
  if not private.can_access_org(p_org) then return; end if;
  perform private.audit(p_org, 'mcp.call', 'mcp_tool', left(p_tool, 80), jsonb_build_object('write', p_write));
end $$;
revoke all on function public.log_mcp_call(uuid, text, boolean) from public, anon;
grant execute on function public.log_mcp_call(uuid, text, boolean) to authenticated;
