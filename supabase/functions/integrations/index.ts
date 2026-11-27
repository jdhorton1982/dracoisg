// Draco ↔ outside accounting systems. QuickBooks Online first.
//
//   GET  /integrations/qbo/connect?state=…      → Intuit sign-in (state from begin_integration())
//   GET  /integrations/qbo/callback?code&state&realmId → stores tokens, back to Draco
//   POST /integrations/qbo/invoice {pay_app_id}  → pay application as a QuickBooks invoice
//
// Secrets: QBO_CLIENT_ID, QBO_CLIENT_SECRET, QBO_ENV (sandbox | production), APP_URL.
// Provider tokens are only ever read here, through service-role-only functions.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://dracoisg.com').replace(/\/$/, '');
const QBO_ID = Deno.env.get('QBO_CLIENT_ID') ?? '';
const QBO_SECRET = Deno.env.get('QBO_CLIENT_SECRET') ?? '';
const QBO_ENV = Deno.env.get('QBO_ENV') ?? 'sandbox';
const QBO_API = QBO_ENV === 'production' ? 'https://quickbooks.api.intuit.com' : 'https://sandbox-quickbooks.api.intuit.com';
const QBO_TOKEN = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const CALLBACK = `${SB_URL}/functions/v1/integrations/qbo/callback`;

const admin = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });
const cors = { 'Access-Control-Allow-Origin': APP_URL, 'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Vary': 'Origin' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const back = (path: string, params: Record<string, string>) => {
  const u = new URL(path.startsWith('/') ? APP_URL + path : APP_URL + '/');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return Response.redirect(u.toString(), 302);
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const url = new URL(req.url);
  const route = url.pathname.replace(/^.*\/integrations/, '');
  try {
    if (req.method === 'GET' && route === '/qbo/connect') return qboConnect(url);
    if (req.method === 'GET' && route === '/qbo/callback') return await qboCallback(url);
    if (req.method === 'POST' && route === '/qbo/invoice') return await qboInvoice(req);
    return json({ error: 'not found' }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : 'failed' }, 500);
  }
});

// ------------------------------------------------------------- connect
function qboConnect(url: URL) {
  const state = url.searchParams.get('state') ?? '';
  if (!/^[0-9a-f]{48}$/.test(state)) return json({ error: 'bad state' }, 400);
  if (!QBO_ID) return back('/', { integration_error: 'QuickBooks is not set up on this Draco server yet.' });
  const u = new URL('https://appcenter.intuit.com/connect/oauth2');
  u.searchParams.set('client_id', QBO_ID);
  u.searchParams.set('redirect_uri', CALLBACK);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'com.intuit.quickbooks.accounting');
  u.searchParams.set('state', state);
  return Response.redirect(u.toString(), 302);
}

async function qboCallback(url: URL) {
  const state = url.searchParams.get('state') ?? '';
  const { data: rows } = await admin.rpc('integration_take_state', { p_state: state });
  const st = (rows ?? [])[0] as { org_id: string; provider_key: string; user_id: string; return_to: string | null } | undefined;
  if (!st) return back('/', { integration_error: 'That QuickBooks sign-in expired. Start again from Connections.' });
  const ret = st.return_to && st.return_to.startsWith('/') ? st.return_to : `/org/${st.org_id}/connections`;
  if (url.searchParams.get('error')) return back(ret, { integration_error: 'QuickBooks sign-in was cancelled.' });
  const code = url.searchParams.get('code') ?? '', realm = url.searchParams.get('realmId') ?? '';
  const tok = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK });
  let company: string | null = null;
  try {
    const info = await qboFetch(tok.access_token, realm, `/companyinfo/${realm}`);
    company = info?.CompanyInfo?.CompanyName ?? null;
  } catch { /* name is optional */ }
  await admin.rpc('integration_store_tokens', { p_org: st.org_id, p_provider: 'quickbooks_online', p_user: st.user_id,
    p_access: tok.access_token, p_refresh: tok.refresh_token, p_expires_in: tok.expires_in,
    p_refresh_expires_in: tok.x_refresh_token_expires_in, p_external_id: realm, p_external_name: company });
  return back(ret, { connected: 'quickbooks_online' });
}

async function tokenRequest(body: Record<string, string>) {
  const r = await fetch(QBO_TOKEN, { method: 'POST', headers: { 'Authorization': 'Basic ' + btoa(`${QBO_ID}:${QBO_SECRET}`),
    'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' }, body: new URLSearchParams(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`QuickBooks sign-in failed: ${j.error_description ?? j.error ?? r.status}`);
  return j as { access_token: string; refresh_token: string; expires_in: number; x_refresh_token_expires_in: number };
}

async function qboFetch(token: string, realm: string, path: string, init?: { method?: string; body?: unknown }) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${QBO_API}/v3/company/${realm}${path}${sep}minorversion=75`, {
    method: init?.method ?? 'GET',
    headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: init?.body ? JSON.stringify(init.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const f = j?.Fault?.Error?.[0];
    throw new Error(`QuickBooks: ${f?.Message ?? r.status}${f?.Detail ? ' — ' + f.Detail : ''}`);
  }
  return j;
}
const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function qboQuery(token: string, realm: string, sql: string) {
  const j = await qboFetch(token, realm, `/query?query=${encodeURIComponent(sql)}`);
  return j.QueryResponse ?? {};
}

// A valid access token for the company's QuickBooks connection.
async function qboSession(orgId: string) {
  const { data } = await admin.rpc('integration_get_tokens', { p_org: orgId, p_provider: 'quickbooks_online' });
  const t = (data ?? [])[0] as { connection_id: string; access_token: string; refresh_token: string; expires_at: string; external_id: string } | undefined;
  if (!t) throw new Error('QuickBooks is not connected for this company.');
  if (Date.parse(t.expires_at) - Date.now() > 60_000) return { token: t.access_token, realm: t.external_id, connection: t.connection_id };
  try {
    const n = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
    await admin.rpc('integration_store_tokens', { p_org: orgId, p_provider: 'quickbooks_online', p_user: null,
      p_access: n.access_token, p_refresh: n.refresh_token, p_expires_in: n.expires_in,
      p_refresh_expires_in: n.x_refresh_token_expires_in, p_external_id: t.external_id, p_external_name: null });
    return { token: n.access_token, realm: t.external_id, connection: t.connection_id };
  } catch (e) {
    await admin.rpc('integration_set_error', { p_org: orgId, p_provider: 'quickbooks_online', p_error: String(e) });
    throw new Error('QuickBooks needs to be reconnected (the sign-in expired).');
  }
}

// ---------------------------------------------- pay application → invoice
async function userClient(req: Request): Promise<{ sb: SupabaseClient; uid: string }> {
  const auth = req.headers.get('Authorization') ?? '';
  const jwt = auth.replace(/^Bearer\s+/i, '');
  const sb = createClient(SB_URL, ANON, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data, error } = await sb.auth.getUser(jwt);
  if (error || !data.user) throw new Error('Sign in again.');
  return { sb, uid: data.user.id };
}

async function qboInvoice(req: Request) {
  const { sb, uid } = await userClient(req);
  const { pay_app_id } = await req.json();
  // Read through the user's own permissions: only managers and up can see pay apps.
  const { data: app } = await sb.from('pay_apps').select('*').eq('id', pay_app_id).maybeSingle();
  if (!app) return json({ error: 'Pay application not found, or billing is not open to you.' }, 403);
  if (app.status === 'Draft') return json({ error: 'Submit the pay application before sending it to QuickBooks.' }, 400);
  const { data: p } = await sb.from('projects').select('id,org_id,name,number,client').eq('id', app.project_id).single();
  const { data: sov } = await sb.from('sov_lines').select('*').eq('project_id', app.project_id).order('sort');
  const { data: link } = await admin.from('integration_links').select('external_id')
    .eq('draco_table', 'pay_apps').eq('draco_id', app.id).maybeSingle();
  if (link) return json({ ok: true, already: true, invoice_id: link.external_id });

  const s = await qboSession(p.org_id);
  const ret = Number(app.retainage_pct) || 0;
  const lines: { desc: string; amt: number }[] = []; let retainage = 0;
  for (const l of sov ?? []) {
    const pl = (app.lines ?? []).find((x: { sov_id: string }) => x.sov_id === l.id);
    if (!pl) continue;
    const amt = (Number(pl.this_period) || 0) + (Number(pl.stored) || 0) - (Number(pl.stored_prev) || 0);
    if (Math.abs(amt) < 0.005) continue;
    lines.push({ desc: `${l.item} ${l.description}`, amt: Math.round(amt * 100) / 100 });
    if (l.retainage) retainage += amt * ret;
  }
  if (!lines.length) return json({ error: 'Nothing billed this period.' }, 400);

  // Customer (the client) and the job under it.
  const clientName = (p.client || 'Draco customer').slice(0, 100);
  let cust = (await qboQuery(s.token, s.realm, `select * from Customer where DisplayName = '${q(clientName)}'`)).Customer?.[0];
  if (!cust) cust = (await qboFetch(s.token, s.realm, '/customer', { method: 'POST', body: { DisplayName: clientName } })).Customer;
  const jobName = `${p.number ? p.number + ' ' : ''}${p.name}`.slice(0, 100);
  let job = (await qboQuery(s.token, s.realm, `select * from Customer where DisplayName = '${q(jobName)}'`)).Customer?.[0];
  if (!job) job = (await qboFetch(s.token, s.realm, '/customer', { method: 'POST',
    body: { DisplayName: jobName, Job: true, BillWithParent: true, ParentRef: { value: cust.Id } } })).Customer;
  // One service item for progress billing.
  let item = (await qboQuery(s.token, s.realm, "select * from Item where Name = 'Progress Billing'")).Item?.[0];
  if (!item) {
    const acct = (await qboQuery(s.token, s.realm, "select * from Account where AccountType = 'Income' maxresults 1")).Account?.[0];
    item = (await qboFetch(s.token, s.realm, '/item', { method: 'POST',
      body: { Name: 'Progress Billing', Type: 'Service', IncomeAccountRef: { value: acct?.Id } } })).Item;
  }
  const line = (desc: string, amt: number) => ({ DetailType: 'SalesItemLineDetail', Amount: amt, Description: desc.slice(0, 4000),
    SalesItemLineDetail: { ItemRef: { value: item.Id }, Qty: 1, UnitPrice: amt } });
  const body = {
    CustomerRef: { value: job.Id },
    DocNumber: `${p.number ?? 'PA'}-${app.number}`.slice(0, 21),
    TxnDate: app.period_to ?? undefined,
    PrivateNote: `Draco pay application #${app.number}, period ${app.period_from ?? ''} to ${app.period_to ?? ''}`,
    Line: [...lines.map((l) => line(l.desc, l.amt)),
      ...(retainage > 0.005 ? [line(`Retainage withheld (${Math.round(ret * 1000) / 10}%)`, -Math.round(retainage * 100) / 100)] : [])],
  };
  try {
    const inv = (await qboFetch(s.token, s.realm, '/invoice', { method: 'POST', body })).Invoice;
    await admin.rpc('integration_record', { p_connection: s.connection, p_org: p.org_id, p_provider: 'quickbooks_online', p_user: uid,
      p_action: 'invoice.created', p_ok: true, p_detail: { project: p.number, pay_app: app.number, total: inv.TotalAmt, doc: inv.DocNumber },
      p_draco_table: 'pay_apps', p_draco_id: app.id, p_external_type: 'Invoice', p_external_id: inv.Id });
    return json({ ok: true, invoice_id: inv.Id, doc_number: inv.DocNumber, total: inv.TotalAmt });
  } catch (e) {
    await admin.rpc('integration_record', { p_connection: s.connection, p_org: p.org_id, p_provider: 'quickbooks_online', p_user: uid,
      p_action: 'invoice.failed', p_ok: false, p_detail: { pay_app: app.number, error: String(e) } });
    throw e;
  }
}
