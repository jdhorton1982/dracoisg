// Draco ↔ outside accounting and payroll systems: QuickBooks Online, Xero, Sage Intacct,
// Oracle NetSuite and Gusto.
//
//   GET  /integrations/qbo/connect?state=…      → Intuit sign-in (state from begin_integration())
//   GET  /integrations/qbo/callback?code&state&realmId → stores tokens, back to Draco
//   POST /integrations/qbo/invoice {pay_app_id}  → pay application as a QuickBooks invoice
//
//   GET  /integrations/{xero|intacct|netsuite|gusto}/connect?state=…   → that system's sign-in
//   GET  /integrations/{…}/callback                                    → stores tokens, back to Draco
//   POST /integrations/{xero|intacct|netsuite}/invoice {pay_app_id}    → pay application as a draft invoice
//   POST /integrations/gusto/employees {org_id}                        → match Gusto employees to the crew list
//   POST /integrations/gusto/hours {org_id, week_ending}               → approved hours as Gusto time sheets
//
// Secrets: QBO_CLIENT_ID, QBO_CLIENT_SECRET, QBO_ENV (sandbox | production), APP_URL.
//          XERO_CLIENT_ID/_SECRET, INTACCT_CLIENT_ID/_SECRET, NETSUITE_CLIENT_ID/_SECRET,
//          GUSTO_CLIENT_ID/_SECRET, GUSTO_ENV (demo | production).
// Each system's app registration must list {SUPABASE_URL}/functions/v1/integrations/<name>/callback
// as its redirect address. A system whose secrets are not set answers "not set up yet".
// Provider tokens are only ever read here, through service-role-only functions.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://draco.build').replace(/\/$/, '');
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
    // Which systems this Draco server has app registrations for (true / false only, never the keys).
    if (req.method === 'GET' && route === '/ready') return json({ quickbooks_online: !!(QBO_ID && QBO_SECRET),
      ...Object.fromEntries(Object.values(SYSTEMS).map((x) => [x.key, !!(x.id && x.secret)])) });
    if (req.method === 'GET' && route === '/qbo/connect') return qboConnect(url);
    if (req.method === 'GET' && route === '/qbo/callback') return await qboCallback(url);
    if (req.method === 'POST' && route === '/qbo/invoice') return await qboInvoice(req);
    const m = route.match(/^\/(xero|intacct|netsuite|gusto)\/(connect|callback|invoice|employees|hours)$/);
    if (m) {
      const sys = SYSTEMS[m[1]!]!;
      if (req.method === 'GET' && m[2] === 'connect') return sysConnect(sys, url);
      if (req.method === 'GET' && m[2] === 'callback') return await sysCallback(sys, url);
      if (req.method === 'POST' && m[2] === 'invoice' && sys.invoice) return await sysInvoice(sys, req);
      if (req.method === 'POST' && m[2] === 'employees' && sys.code === 'gusto') return await gustoEmployees(req);
      if (req.method === 'POST' && m[2] === 'hours' && sys.code === 'gusto') return await gustoHours(req);
    }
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


// =====================================================================
// Xero, Sage Intacct, Oracle NetSuite, Gusto
// =====================================================================
type Tok = { access_token: string; refresh_token: string; expires_in: number; refresh_expires_in?: number };
type Session = { token: string; ext: string; connection: string; settings: Record<string, string> };
type Bill = { org: string; number: string | null; name: string; client: string; doc: string; date: string | null; due: string | null; memo: string;
  lines: { desc: string; amt: number }[] };
interface Sys {
  code: string; key: string; name: string; id: string; secret: string;
  authorize: string; scope?: string;
  /** Token endpoint; NetSuite's depends on the account. */
  tokenUrl: (ext?: string) => string;
  tokenBody: 'form-basic' | 'form-body' | 'json';
  refreshDays: number;
  /** After sign-in: which company was connected. */
  identify: (tok: Tok, url: URL) => Promise<{ id: string; name: string | null }>;
  invoice?: (s: Session, b: Bill) => Promise<{ id: string; doc: string; total: number }>;
}
const env = (k: string) => Deno.env.get(k) ?? '';
const GUSTO_API = env('GUSTO_ENV') === 'production' ? 'https://api.gusto.com' : 'https://api.gusto-demo.com';
const GUSTO_VER = '2024-04-01';
const nsHost = (acct: string) => acct.toLowerCase().replace(/_/g, '-');
const cb = (code: string) => `${SB_URL}/functions/v1/integrations/${code}/callback`;

async function api(name: string, url: string, token: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const r = await fetch(url, { method: init.method ?? 'GET',
    headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    body: init.body ? JSON.stringify(init.body) : undefined });
  const text = await r.text(); let j: any = {}; try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text.slice(0, 300) }; }
  if (!r.ok) {
    const why = j?.Elements?.[0]?.ValidationErrors?.[0]?.Message ?? j?.Message ?? j?.Detail ?? j?.['o:errorDetails']?.[0]?.detail ?? j?.['ia::result']?.['ia::error']?.message
      ?? j?.errors?.[0]?.message ?? j?.error_description ?? j?.title ?? j?.error ?? j?.raw ?? r.status;
    throw new Error(`${name}: ${typeof why === 'string' ? why : JSON.stringify(why).slice(0, 300)}`);
  }
  return { j, headers: r.headers };
}

const SYSTEMS: Record<string, Sys> = {
  xero: {
    code: 'xero', key: 'xero', name: 'Xero', id: env('XERO_CLIENT_ID'), secret: env('XERO_CLIENT_SECRET'),
    authorize: 'https://login.xero.com/identity/connect/authorize', scope: 'offline_access accounting.invoices accounting.contacts',
    tokenUrl: () => 'https://identity.xero.com/connect/token', tokenBody: 'form-basic', refreshDays: 60,
    identify: async (tok) => {
      const { j } = await api('Xero', 'https://api.xero.com/connections', tok.access_token);
      const t = (Array.isArray(j) ? j : []).find((x: any) => x.tenantType === 'ORGANISATION') ?? j?.[0];
      if (!t) throw new Error('Xero: no organisation was selected.');
      return { id: t.tenantId, name: t.tenantName ?? null };
    },
    // A draft invoice: the bookkeeper picks the accounts and approves it in Xero.
    invoice: async (s, b) => {
      const { j } = await api('Xero', 'https://api.xero.com/api.xro/2.0/Invoices', s.token, { method: 'POST', headers: { 'Xero-tenant-id': s.ext },
        body: { Invoices: [{ Type: 'ACCREC', Status: 'DRAFT', Contact: { Name: b.client }, InvoiceNumber: b.doc, Reference: `${b.number ?? ''} ${b.name}`.trim().slice(0, 255),
          ...(b.date ? { Date: b.date } : {}), ...(b.due ? { DueDate: b.due } : {}),
          LineItems: b.lines.map((l) => ({ Description: l.desc.slice(0, 4000), Quantity: 1, UnitAmount: l.amt,
            ...(s.settings.income_account ? { AccountCode: s.settings.income_account } : {}) })) }] } });
      const inv = j?.Invoices?.[0]; if (!inv?.InvoiceID) throw new Error('Xero did not return an invoice.');
      return { id: inv.InvoiceID, doc: inv.InvoiceNumber ?? b.doc, total: Number(inv.Total) || 0 };
    },
  },
  intacct: {
    code: 'intacct', key: 'sage_intacct', name: 'Sage Intacct', id: env('INTACCT_CLIENT_ID'), secret: env('INTACCT_CLIENT_SECRET'),
    authorize: 'https://api.intacct.com/ia/api/v1/oauth2/authorize',
    tokenUrl: () => 'https://api.intacct.com/ia/api/v1/oauth2/token', tokenBody: 'form-body', refreshDays: 180,
    identify: async () => ({ id: 'intacct', name: null }),
    invoice: async (s, b) => {
      const base = 'https://api.intacct.com/ia/api/v1';
      if (!s.settings.income_account) throw new Error('Sage Intacct: enter the revenue GL account under Connections first.');
      const { j: q } = await api('Sage Intacct', `${base}/services/core/query`, s.token, { method: 'POST',
        body: { object: 'accounts-receivable/customer', fields: ['id', 'name'], filters: [{ '$eq': { name: b.client } }], size: 1 } });
      let cust: string | undefined = q?.['ia::result']?.[0]?.id;
      if (!cust) {
        const { j: c } = await api('Sage Intacct', `${base}/objects/accounts-receivable/customer`, s.token, { method: 'POST', body: { name: b.client, status: 'active' } });
        cust = c?.['ia::result']?.id;
      }
      if (!cust) throw new Error('Sage Intacct: could not find or create the customer.');
      const dims = s.settings.location ? { dimensions: { location: { id: s.settings.location } } } : {};
      const date = b.date ?? new Date().toISOString().slice(0, 10);
      const { j } = await api('Sage Intacct', `${base}/objects/accounts-receivable/invoice`, s.token, { method: 'POST',
        body: { state: 'draft', invoiceNumber: b.doc, invoiceDate: date, dueDate: b.due ?? date, customer: { id: cust }, description: b.memo.slice(0, 1000),
          lines: b.lines.map((l) => ({ txnAmount: l.amt.toFixed(2), memo: l.desc.slice(0, 1000), glAccount: { id: s.settings.income_account }, ...dims })) } });
      const id = j?.['ia::result']?.id ?? j?.['ia::result']?.key; if (!id) throw new Error('Sage Intacct did not return an invoice.');
      return { id: String(id), doc: b.doc, total: b.lines.reduce((t, l) => t + l.amt, 0) };
    },
  },
  netsuite: {
    code: 'netsuite', key: 'netsuite', name: 'Oracle NetSuite', id: env('NETSUITE_CLIENT_ID'), secret: env('NETSUITE_CLIENT_SECRET'),
    authorize: 'https://system.netsuite.com/app/login/oauth2/authorize.nl', scope: 'rest_webservices',
    tokenUrl: (acct) => `https://${nsHost(acct ?? '')}.suitetalk.api.netsuite.com/services/rest/auth/oauth2/v1/token`, tokenBody: 'form-basic', refreshDays: 7,
    identify: async (_tok, url) => {
      const acct = url.searchParams.get('company') ?? '';
      if (!/^[A-Za-z0-9_-]{3,30}$/.test(acct)) throw new Error('NetSuite did not say which account was connected.');
      return { id: acct, name: `Account ${acct}` };
    },
    invoice: async (s, b) => {
      const base = `https://${nsHost(s.ext)}.suitetalk.api.netsuite.com/services/rest`;
      if (!s.settings.item) throw new Error('NetSuite: enter the internal ID of your progress-billing service item under Connections first.');
      const { j: q } = await api('NetSuite', `${base}/query/v1/suiteql?limit=1`, s.token, { method: 'POST', headers: { Prefer: 'transient' },
        body: { q: `SELECT id FROM customer WHERE companyname = '${b.client.replace(/'/g, "''")}'` } });
      let cust: string | undefined = q?.items?.[0]?.id;
      if (!cust) {
        const { headers } = await api('NetSuite', `${base}/record/v1/customer`, s.token, { method: 'POST',
          body: { companyName: b.client, ...(s.settings.subsidiary ? { subsidiary: { id: s.settings.subsidiary } } : {}) } });
        cust = (headers.get('Location') ?? '').split('/').pop();
      }
      if (!cust) throw new Error('NetSuite: could not find or create the customer.');
      const { headers } = await api('NetSuite', `${base}/record/v1/invoice`, s.token, { method: 'POST',
        body: { entity: { id: cust }, tranId: b.doc, ...(b.date ? { tranDate: b.date } : {}), ...(b.due ? { dueDate: b.due } : {}), memo: b.memo.slice(0, 999),
          item: { items: b.lines.map((l) => ({ item: { id: s.settings.item }, quantity: 1, rate: l.amt, amount: l.amt, description: l.desc.slice(0, 4000) })) } } });
      const id = (headers.get('Location') ?? '').split('/').pop(); if (!id) throw new Error('NetSuite did not return an invoice.');
      return { id, doc: b.doc, total: b.lines.reduce((t, l) => t + l.amt, 0) };
    },
  },
  gusto: {
    code: 'gusto', key: 'gusto', name: 'Gusto', id: env('GUSTO_CLIENT_ID'), secret: env('GUSTO_CLIENT_SECRET'),
    authorize: `${GUSTO_API}/oauth/authorize`, tokenUrl: () => `${GUSTO_API}/oauth/token`, tokenBody: 'json', refreshDays: 3650,
    identify: async (tok) => {
      const { j } = await api('Gusto', `${GUSTO_API}/v1/token_info`, tok.access_token, { headers: { 'X-Gusto-API-Version': GUSTO_VER } });
      const id = j?.resource?.uuid; if (!id) throw new Error('Gusto did not say which company was connected.');
      let name: string | null = null;
      try { name = (await api('Gusto', `${GUSTO_API}/v1/companies/${id}`, tok.access_token, { headers: { 'X-Gusto-API-Version': GUSTO_VER } })).j?.name ?? null; } catch { /* optional */ }
      return { id, name };
    },
  },
};

async function sysToken(sys: Sys, body: Record<string, string>, ext?: string): Promise<Tok> {
  const headers: Record<string, string> = { 'Accept': 'application/json' }; let payload: string | URLSearchParams;
  if (sys.tokenBody === 'json') { headers['Content-Type'] = 'application/json'; payload = JSON.stringify({ ...body, client_id: sys.id, client_secret: sys.secret }); }
  else {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (sys.tokenBody === 'form-basic') { headers['Authorization'] = 'Basic ' + btoa(`${sys.id}:${sys.secret}`); payload = new URLSearchParams(body); }
    else payload = new URLSearchParams({ ...body, client_id: sys.id, client_secret: sys.secret });
  }
  const r = await fetch(sys.tokenUrl(ext), { method: 'POST', headers, body: payload });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`${sys.name} sign-in failed: ${j.error_description ?? j.error ?? r.status}`);
  return j as Tok;
}

function sysConnect(sys: Sys, url: URL) {
  const state = url.searchParams.get('state') ?? '';
  if (!/^[0-9a-f]{48}$/.test(state)) return json({ error: 'bad state' }, 400);
  if (!sys.id || !sys.secret) return back('/', { integration_error: `${sys.name} is not set up on this Draco server yet.` });
  const u = new URL(sys.authorize);
  u.searchParams.set('client_id', sys.id); u.searchParams.set('redirect_uri', cb(sys.code)); u.searchParams.set('response_type', 'code');
  if (sys.scope) u.searchParams.set('scope', sys.scope);
  u.searchParams.set('state', state);
  return Response.redirect(u.toString(), 302);
}

async function sysCallback(sys: Sys, url: URL) {
  const { data: rows } = await admin.rpc('integration_take_state', { p_state: url.searchParams.get('state') ?? '' });
  const st = (rows ?? [])[0] as { org_id: string; provider_key: string; user_id: string; return_to: string | null } | undefined;
  if (!st || st.provider_key !== sys.key) return back('/', { integration_error: `That ${sys.name} sign-in expired. Start again from Connections.` });
  const ret = st.return_to && st.return_to.startsWith('/') ? st.return_to : `/org/${st.org_id}/connections`;
  if (url.searchParams.get('error')) return back(ret, { integration_error: `${sys.name} sign-in was cancelled.` });
  try {
    const acct = sys.code === 'netsuite' ? (url.searchParams.get('company') ?? '') : undefined;
    const tok = await sysToken(sys, { grant_type: 'authorization_code', code: url.searchParams.get('code') ?? '', redirect_uri: cb(sys.code) }, acct);
    const who = await sys.identify(tok, url);
    await admin.rpc('integration_store_tokens', { p_org: st.org_id, p_provider: sys.key, p_user: st.user_id, p_access: tok.access_token, p_refresh: tok.refresh_token,
      p_expires_in: Number(tok.expires_in) || 1800, p_refresh_expires_in: sys.refreshDays * 86400, p_external_id: who.id, p_external_name: who.name });
    return back(ret, { connected: sys.key });
  } catch (e) {
    console.error(e);
    return back(ret, { integration_error: e instanceof Error ? e.message : `${sys.name} sign-in failed.` });
  }
}

async function sysSession(sys: Sys, orgId: string): Promise<Session> {
  const { data } = await admin.rpc('integration_get_tokens', { p_org: orgId, p_provider: sys.key });
  const t = (data ?? [])[0] as { connection_id: string; access_token: string; refresh_token: string; expires_at: string; external_id: string } | undefined;
  if (!t) throw new Error(`${sys.name} is not connected for this company.`);
  const { data: c } = await admin.from('integration_connections').select('settings').eq('id', t.connection_id).maybeSingle();
  const settings = (c?.settings ?? {}) as Record<string, string>;
  if (Date.parse(t.expires_at) - Date.now() > 60_000) return { token: t.access_token, ext: t.external_id, connection: t.connection_id, settings };
  try {
    const n = await sysToken(sys, { grant_type: 'refresh_token', refresh_token: t.refresh_token, ...(sys.tokenBody === 'json' ? { redirect_uri: cb(sys.code) } : {}) }, t.external_id);
    await admin.rpc('integration_store_tokens', { p_org: orgId, p_provider: sys.key, p_user: null, p_access: n.access_token, p_refresh: n.refresh_token ?? t.refresh_token,
      p_expires_in: Number(n.expires_in) || 1800, p_refresh_expires_in: sys.refreshDays * 86400, p_external_id: t.external_id, p_external_name: null });
    return { token: n.access_token, ext: t.external_id, connection: t.connection_id, settings };
  } catch (e) {
    await admin.rpc('integration_set_error', { p_org: orgId, p_provider: sys.key, p_error: String(e) });
    throw new Error(`${sys.name} needs to be reconnected (the sign-in expired).`);
  }
}

// ---------------------------------------------- pay application → draft invoice
async function sysInvoice(sys: Sys, req: Request) {
  const { sb, uid } = await userClient(req);
  const { pay_app_id } = await req.json();
  const { data: app } = await sb.from('pay_apps').select('*').eq('id', pay_app_id).maybeSingle();
  if (!app) return json({ error: 'Pay application not found, or billing is not open to you.' }, 403);
  if (app.status === 'Draft') return json({ error: `Submit the pay application before sending it to ${sys.name}.` }, 400);
  const { data: p } = await sb.from('projects').select('id,org_id,name,number,client').eq('id', app.project_id).single();
  const { data: sov } = await sb.from('sov_lines').select('*').eq('project_id', app.project_id).order('sort');
  const s = await sysSession(sys, p.org_id);
  const { data: link } = await admin.from('integration_links').select('external_id')
    .eq('connection_id', s.connection).eq('draco_table', 'pay_apps').eq('draco_id', app.id).maybeSingle();
  if (link) return json({ ok: true, already: true, invoice_id: link.external_id });

  const ret = Number(app.retainage_pct) || 0; const lines: { desc: string; amt: number }[] = []; let retainage = 0;
  for (const l of sov ?? []) {
    const pl = (app.lines ?? []).find((x: { sov_id: string }) => x.sov_id === l.id);
    if (!pl) continue;
    const amt = (Number(pl.this_period) || 0) + (Number(pl.stored) || 0) - (Number(pl.stored_prev) || 0);
    if (Math.abs(amt) < 0.005) continue;
    lines.push({ desc: `${l.item} ${l.description}`, amt: Math.round(amt * 100) / 100 });
    if (l.retainage) retainage += amt * ret;
  }
  if (!lines.length) return json({ error: 'Nothing billed this period.' }, 400);
  if (retainage > 0.005) lines.push({ desc: `Retainage withheld (${Math.round(ret * 1000) / 10}%)`, amt: -Math.round(retainage * 100) / 100 });
  const bill: Bill = { org: p.org_id, number: p.number, name: p.name, client: (p.client || 'Draco customer').slice(0, 100),
    doc: `${p.number ?? 'PA'}-${app.number}`.slice(0, 21), date: app.period_to ?? null, due: null,
    memo: `Draco pay application #${app.number}, period ${app.period_from ?? ''} to ${app.period_to ?? ''}`, lines };
  try {
    const inv = await sys.invoice!(s, bill);
    await admin.rpc('integration_record', { p_connection: s.connection, p_org: p.org_id, p_provider: sys.key, p_user: uid, p_action: 'invoice.created', p_ok: true,
      p_detail: { project: p.number, pay_app: app.number, total: inv.total, doc: inv.doc }, p_draco_table: 'pay_apps', p_draco_id: app.id, p_external_type: 'Invoice', p_external_id: inv.id });
    return json({ ok: true, invoice_id: inv.id, doc_number: inv.doc, total: inv.total });
  } catch (e) {
    await admin.rpc('integration_record', { p_connection: s.connection, p_org: p.org_id, p_provider: sys.key, p_user: uid, p_action: 'invoice.failed', p_ok: false,
      p_detail: { pay_app: app.number, error: String(e) } });
    throw e;
  }
}

// ---------------------------------------------- Gusto: crew list and hours
const gh = { 'X-Gusto-API-Version': GUSTO_VER };
const norm = (n: string) => n.toLowerCase().replace(/[^a-z ]/g, '').split(' ').filter(Boolean).sort().join(' ');
async function gustoPeople(s: Session) {
  const out: { uuid: string; name: string; job: string | null }[] = [];
  for (let page = 1; page <= 20; page++) {
    const { j } = await api('Gusto', `${GUSTO_API}/v1/companies/${s.ext}/employees?per=100&page=${page}`, s.token, { headers: gh });
    const list = Array.isArray(j) ? j : [];
    for (const e of list) { const jobs = (e.jobs ?? []) as { uuid: string; primary?: boolean }[];
      out.push({ uuid: e.uuid, name: `${e.first_name ?? ''} ${e.last_name ?? ''}`.trim(), job: (jobs.find((x) => x.primary) ?? jobs[0])?.uuid ?? null }); }
    if (list.length < 100) break;
  }
  return out;
}
/** Managers and up only: reading the crew list through the caller's own permissions proves it. */
async function gustoGate(req: Request) {
  const { sb, uid } = await userClient(req);
  const body = await req.json();
  const org = String(body.org_id ?? '');
  const { data: role } = await sb.from('org_members').select('role').eq('org_id', org).eq('user_id', uid).maybeSingle();
  if (!role || !['owner', 'admin', 'manager'].includes(role.role)) throw new Error('Only managers, admins and owners can send payroll.');
  return { sb, uid, org, body };
}
async function gustoEmployees(req: Request) {
  const { sb, uid, org } = await gustoGate(req);
  const s = await sysSession(SYSTEMS.gusto!, org);
  const people = await gustoPeople(s);
  const { data: emps } = await sb.from('employees').select('id,name').eq('org_id', org);
  const by = new Map(people.map((p) => [norm(p.name), p])); let matched = 0; const missing: string[] = [];
  for (const e of emps ?? []) {
    const g = by.get(norm(e.name));
    if (!g) { missing.push(e.name); continue; }
    await admin.from('integration_links').upsert({ connection_id: s.connection, org_id: org, draco_table: 'employees', draco_id: e.id,
      external_type: g.job ? `Employee:${g.job}` : 'Employee', external_id: g.uuid, synced_at: new Date().toISOString() });
    matched++;
  }
  await admin.rpc('integration_record', { p_connection: s.connection, p_org: org, p_provider: 'gusto', p_user: uid, p_action: 'employees.matched', p_ok: true,
    p_detail: { matched, in_gusto: people.length, not_in_gusto: missing.length } });
  return json({ ok: true, matched, in_gusto: people.length, missing: missing.slice(0, 50) });
}
async function gustoHours(req: Request) {
  const { sb, uid, org, body } = await gustoGate(req);
  const week = String(body.week_ending ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) return json({ error: 'Pick a week ending date.' }, 400);
  const s = await sysSession(SYSTEMS.gusto!, org);
  const { data: sheets } = await sb.from('timesheets').select('id,rows,status').eq('org_id', org).eq('week_ending', week).eq('status', 'Approved');
  if (!sheets?.length) return json({ error: `No approved timesheets for the week ending ${week}.` }, 400);
  const { data: links } = await admin.from('integration_links').select('draco_id,external_type,external_id').eq('connection_id', s.connection).in('draco_table', ['employees', 'timesheets']);
  type Link = { draco_id: string; external_type: string; external_id: string };
  const emp = new Map(((links ?? []) as Link[]).filter((l) => l.external_type.startsWith('Employee')).map((l) => [l.draco_id, l]));
  const sent = new Set(((links ?? []) as Link[]).filter((l) => l.external_type === 'TimeSheets').map((l) => l.draco_id));
  const tz = String(s.settings.time_zone || 'America/Chicago');
  const days = [6, 5, 4, 3, 2, 1, 0].map((n) => { const d = new Date(week + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); });
  let made = 0, skipped = 0; const unmatched = new Set<string>(); const errors: string[] = [];
  for (const t of sheets) {
    if (sent.has(t.id)) { skipped++; continue; }
    // one time sheet per person per day, regular and overtime as separate entries
    const per = new Map<string, { st: number; ot: number }>();
    for (const r of (t.rows ?? []) as { empId: string; st?: number[]; ot?: number[] }[]) days.forEach((d, i) => {
      const st = Number(r.st?.[i]) || 0, ot = Number(r.ot?.[i]) || 0; if (!st && !ot) return;
      const k = `${r.empId}|${d}`; const o = per.get(k) ?? { st: 0, ot: 0 }; o.st += st; o.ot += ot; per.set(k, o); });
    let ok = true;
    for (const [k, h] of per) {
      const [empId, day] = k.split('|') as [string, string]; const g = emp.get(empId);
      if (!g) { unmatched.add(empId); ok = false; continue; }
      const start = new Date(`${day}T12:00:00Z`), end = new Date(start.getTime() + (h.st + h.ot) * 3600_000);
      try {
        await api('Gusto', `${GUSTO_API}/v1/companies/${s.ext}/time_tracking/time_sheets`, s.token, { method: 'POST', headers: gh,
          body: { entity_uuid: g.external_id, entity_type: 'Employee', ...(g.external_type.includes(':') ? { job_uuid: g.external_type.split(':')[1] } : {}),
            time_zone: tz, shift_started_at: start.toISOString(), shift_ended_at: end.toISOString(),
            entries: [...(h.st ? [{ hours_worked: h.st, pay_classification: 'Regular' }] : []), ...(h.ot ? [{ hours_worked: h.ot, pay_classification: 'Overtime' }] : [])] } });
        made++;
      } catch (e) { ok = false; errors.push(String(e instanceof Error ? e.message : e).slice(0, 200)); }
    }
    if (ok) await admin.from('integration_links').upsert({ connection_id: s.connection, org_id: org, draco_table: 'timesheets', draco_id: t.id,
      external_type: 'TimeSheets', external_id: week, synced_at: new Date().toISOString() });
  }
  await admin.rpc('integration_record', { p_connection: s.connection, p_org: org, p_provider: 'gusto', p_user: uid, p_action: errors.length ? 'hours.partly_sent' : 'hours.sent',
    p_ok: !errors.length, p_detail: { week, time_sheets: made, already_sent: skipped, unmatched: unmatched.size, errors: errors.slice(0, 5) } });
  return json({ ok: !errors.length, made, skipped, unmatched: unmatched.size, errors: errors.slice(0, 5) });
}
