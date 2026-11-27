// Draco MCP connector — one remote MCP server for the whole platform.
//
// Claude, ChatGPT and other MCP clients connect to
//   https://<project>.supabase.co/functions/v1/mcp   (later mcp.dracoisg.com)
// and sign in with the user's own Draco account through Supabase Auth's OAuth
// 2.1 server (discovery, dynamic client registration, PKCE). Every query runs
// with that user's token, so row-level security decides what the AI can see:
// only that user's companies, only what their role allows (no billing for
// field staff), and nothing from modules the company doesn't have. Write tools
// are marked so the client asks before running them, and every call is
// written to the company's audit log.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const RESOURCE = Deno.env.get('MCP_RESOURCE_URL') ?? `${SB_URL}/functions/v1/mcp`;
const META = `${RESOURCE}/.well-known/oauth-protected-resource`;
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const PM_MODULES = ['project_management', 'submittals', 'document_control', 'job_cost', 'field_ops', 'quality_program', 'estimating'];

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id' };
const out = (b: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(b === null ? null : JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
const unauthorized = () => out({ error: 'unauthorized', error_description: 'Sign in with your Draco account.' }, 401,
  { 'WWW-Authenticate': `Bearer realm="draco", resource_metadata="${META}"` });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const path = new URL(req.url).pathname.replace(/^.*\/mcp/, '');
  if (req.method === 'GET' && path.startsWith('/.well-known/oauth-protected-resource')) {
    return out({ resource: RESOURCE, authorization_servers: [`${SB_URL}/auth/v1`], bearer_methods_supported: ['header'],
      resource_name: 'Draco Industrial Software', resource_documentation: 'https://dracoisg.com' });
  }
  if (req.method === 'GET' || req.method === 'DELETE') return out({ error: 'Use POST (stateless Streamable HTTP).' }, 405, { Allow: 'POST' });
  if (req.method !== 'POST') return out({ error: 'method not allowed' }, 405);

  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return unauthorized();
  const sb = createClient(SB_URL, ANON, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  const { data: u, error: uerr } = await sb.auth.getUser(token);
  if (uerr || !u.user) return unauthorized();

  let msg: Rpc | Rpc[];
  try { msg = await req.json(); } catch { return out(rpcError(null, -32700, 'Parse error')); }
  const batch = Array.isArray(msg) ? msg : [msg];
  const replies = (await Promise.all(batch.map((m) => handle(sb, m)))).filter((r) => r !== null);
  if (!replies.length) return new Response(null, { status: 202, headers: cors });
  return out(Array.isArray(msg) ? replies : replies[0]);
});

interface Rpc { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> }
const rpcError = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const ok = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });

async function handle(sb: SupabaseClient, m: Rpc) {
  if (m.id === undefined || m.id === null) return null; // notifications (e.g. notifications/initialized)
  switch (m.method) {
    case 'initialize': {
      const want = String(m.params?.protocolVersion ?? '');
      return ok(m.id, { protocolVersion: VERSIONS.includes(want) ? want : VERSIONS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'draco', title: 'Draco Industrial Software', version: '0.1.0' },
        instructions: 'Draco holds construction project records: projects, submittals, RFIs, change orders, transmittals, daily reports, deficiencies / punch, closeout, schedule of values and pay applications, crew timesheets and estimates. Start with list_companies, then list_projects. Money (pay apps, estimates, labor cost) is only visible to managers and up.' });
    }
    case 'ping': return ok(m.id, {});
    case 'tools/list': return ok(m.id, { tools: await visibleTools(sb) });
    case 'tools/call': {
      const name = String(m.params?.name ?? ''); const args = (m.params?.arguments ?? {}) as Record<string, unknown>;
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return rpcError(m.id, -32602, `Unknown tool: ${name}`);
      try {
        const res = await tool.run(sb, args);
        await sb.rpc('log_mcp_call', { p_org: res.org ?? null, p_tool: name, p_write: !tool.annotations?.readOnlyHint });
        return ok(m.id, { content: [{ type: 'text', text: JSON.stringify(res.data, null, 1) }], structuredContent: wrap(res.data) });
      } catch (e) {
        return ok(m.id, { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    }
    default: return rpcError(m.id, -32601, `Method not found: ${m.method}`);
  }
}
const wrap = (d: unknown) => (d && typeof d === 'object' && !Array.isArray(d) ? d : { result: d });

// ------------------------------------------------------------------ tools
interface Tool {
  name: string; title: string; description: string; inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  pm?: boolean;
  run: (sb: SupabaseClient, a: Record<string, unknown>) => Promise<{ data: unknown; org?: string }>;
}
const RO = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const str = (v: unknown, max = 500) => (v == null ? '' : String(v).slice(0, max));
const uuid = (v: unknown, label: string) => {
  const s = String(v ?? ''); if (!/^[0-9a-f-]{36}$/i.test(s)) throw new Error(`${label} must be a Draco ID (uuid).`); return s;
};
const KINDS = ['submittal', 'rfi', 'change', 'transmittal', 'daily', 'deficiency', 'closeout'];
const OPEN: Record<string, string[]> = { submittal: ['Not Submitted', 'Submitted', 'In Review', 'Resubmit'], rfi: ['Open'],
  change: ['Pending', 'Submitted'], daily: ['Draft'], deficiency: ['Open', 'Corrected'], closeout: ['Not Started', 'In Progress', 'Submitted'], transmittal: [] };
const today = () => new Date().toISOString().slice(0, 10);
const rec = (r: Record<string, unknown>) => ({ id: r.id, kind: r.kind, number: r.number, rev: r.rev, title: r.title, status: r.status,
  date: r.record_date, due: r.due_on, amount: r.amount, days: r.days, ball_in_court: r.ball_in_court, project_id: r.project_id,
  late: !!(r.due_on && OPEN[String(r.kind)]?.includes(String(r.status)) && String(r.due_on) < today()) });

async function projectOrg(sb: SupabaseClient, pid: string) {
  const { data } = await sb.from('projects').select('id,org_id,name,number').eq('id', pid).maybeSingle();
  if (!data) throw new Error('Project not found, or you do not have access to it.');
  const { data: has } = await sb.rpc('org_has_module', { p_org: data.org_id, p_module: 'project_management' });
  if (has === false) throw new Error('Project Management is not part of this company’s Draco plan.');
  return data as { id: string; org_id: string; name: string; number: string | null };
}

const TOOLS: Tool[] = [
  { name: 'list_companies', title: 'List my companies', annotations: RO,
    description: 'Companies (Draco organizations) the signed-in user belongs to, with their role and whether MFA is required.',
    inputSchema: { type: 'object', properties: {} },
    run: async (sb) => {
      const { data } = await sb.rpc('my_org_access');
      return { data: { companies: (data ?? []).map((o: Record<string, unknown>) => ({ id: o.org_id, name: o.org_name, role: o.role,
        plan: o.plan_type, accessible: o.accessible, note: o.accessible ? undefined : 'Verify MFA in Draco to open this company.' })) } };
    } },
  { name: 'list_projects', title: 'List projects', annotations: RO, pm: true,
    description: 'Projects for a company (or all the user’s companies). Filter by phase: Lead, Bidding, Awarded, Active, Closeout, Complete.',
    inputSchema: { type: 'object', properties: { company_id: { type: 'string', description: 'Company ID from list_companies (optional)' },
      phase: { type: 'string', enum: ['Lead', 'Bidding', 'Awarded', 'Active', 'Closeout', 'Complete', 'Lost', 'No Bid'] },
      search: { type: 'string', description: 'Part of the project name, number or client' } } },
    run: async (sb, a) => {
      let qy = sb.from('projects').select('id,org_id,number,name,client,location,phase,project_type,contract_amount,ntp_on').order('number', { ascending: false }).limit(200);
      if (a.company_id) qy = qy.eq('org_id', uuid(a.company_id, 'company_id'));
      if (a.phase) qy = qy.eq('phase', str(a.phase, 20));
      if (a.search) { const s = str(a.search, 80).replace(/[%,()]/g, ' '); qy = qy.or(`name.ilike.%${s}%,number.ilike.%${s}%,client.ilike.%${s}%`); }
      const { data, error } = await qy; if (error) throw error;
      return { data: { projects: data }, org: a.company_id ? String(a.company_id) : undefined };
    } },
  { name: 'get_project', title: 'Project status', annotations: RO, pm: true,
    description: 'One project: details, contract value with executed change orders, pending changes, completion date, and open / late counts for every log.',
    inputSchema: { type: 'object', required: ['project_id'], properties: { project_id: { type: 'string' } } },
    run: async (sb, a) => {
      const p0 = await projectOrg(sb, uuid(a.project_id, 'project_id'));
      const { data: p } = await sb.from('projects').select('*').eq('id', p0.id).single();
      const { data: rs } = await sb.from('pm_records').select('kind,status,due_on,amount,days,data').eq('project_id', p0.id);
      const logs: Record<string, { total: number; open: number; late: number }> = {};
      for (const k of KINDS) logs[k] = { total: 0, open: 0, late: 0 };
      let executed = 0, execDays = 0, pending = 0;
      for (const r of rs ?? []) {
        const l = logs[r.kind]; l.total++;
        if (OPEN[r.kind].includes(r.status)) { l.open++; if (r.due_on && r.due_on < today()) l.late++; }
        if (r.kind === 'change') {
          const t = (r.data as Record<string, string>)?.type;
          if (r.status === 'Executed' && (t === 'CO' || t === 'Mod')) { executed += Number(r.amount) || 0; execDays += r.days || 0; }
          if (['Pending', 'Submitted'].includes(r.status)) pending += Number(r.amount) || 0;
        }
      }
      const days = (p.duration_days || 0) + execDays;
      let completion: string | null = null;
      if (p.ntp_on && days) { const d = new Date(p.ntp_on + 'T00:00:00'); d.setDate(d.getDate() + days); completion = d.toISOString().slice(0, 10); }
      return { org: p.org_id, data: { project: { id: p.id, number: p.number, name: p.name, client: p.client, location: p.location, phase: p.phase,
        type: p.project_type, ntp: p.ntp_on, contract_days: days, completion, people: p.details && {
          pm: p.details.pm, superintendent: p.details.superintendent, qc: p.details.qc, owner_pm: p.details.ownerPM } },
        money: { original_contract: p.contract_amount, executed_changes: executed, contract_value: (Number(p.contract_amount) || 0) + executed, pending_changes: pending },
        logs } };
    } },
  { name: 'search_records', title: 'Search project records', annotations: RO, pm: true,
    description: 'Search submittals, RFIs, change orders, transmittals, daily reports, deficiencies / punch items and closeout items. Use late_only for overdue items.',
    inputSchema: { type: 'object', properties: {
      project_id: { type: 'string', description: 'Limit to one project (optional)' }, company_id: { type: 'string' },
      kind: { type: 'string', enum: KINDS }, status: { type: 'string' }, text: { type: 'string', description: 'Words in the number, title or record' },
      open_only: { type: 'boolean' }, late_only: { type: 'boolean' }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 } } },
    run: async (sb, a) => {
      let qy = sb.from('pm_records').select('*').order('updated_at', { ascending: false }).limit(Math.min(Number(a.limit) || 50, 200) * (a.late_only || a.text ? 4 : 1));
      let org: string | undefined;
      if (a.project_id) { const p = await projectOrg(sb, uuid(a.project_id, 'project_id')); qy = qy.eq('project_id', p.id); org = p.org_id; }
      if (a.company_id) { qy = qy.eq('org_id', uuid(a.company_id, 'company_id')); org = String(a.company_id); }
      if (a.kind) qy = qy.eq('kind', str(a.kind, 20));
      if (a.status) qy = qy.eq('status', str(a.status, 40));
      const { data, error } = await qy; if (error) throw error;
      const t = str(a.text, 100).toLowerCase();
      let rows = (data ?? []).filter((r) => !t || JSON.stringify([r.number, r.title, r.data]).toLowerCase().includes(t)).map(rec);
      if (a.open_only || a.late_only) rows = rows.filter((r) => OPEN[String(r.kind)]?.includes(String(r.status)));
      if (a.late_only) rows = rows.filter((r) => r.late);
      return { org, data: { count: rows.length, records: rows.slice(0, Math.min(Number(a.limit) || 50, 200)) } };
    } },
  { name: 'get_record', title: 'Open a record', annotations: RO, pm: true,
    description: 'Full detail of one submittal, RFI, change order, transmittal, daily report, deficiency or closeout item (question and response, descriptions, dates, notes).',
    inputSchema: { type: 'object', required: ['record_id'], properties: { record_id: { type: 'string' } } },
    run: async (sb, a) => {
      const { data } = await sb.from('pm_records').select('*').eq('id', uuid(a.record_id, 'record_id')).maybeSingle();
      if (!data) throw new Error('Record not found, or you do not have access to it.');
      return { org: data.org_id, data: { ...rec(data), detail: data.data, created_at: data.created_at, updated_at: data.updated_at } };
    } },
  { name: 'create_rfi', title: 'Create an RFI', annotations: WRITE, pm: true,
    description: 'Create a new RFI on a project. Needs QC inspector, manager, admin or owner role in that company.',
    inputSchema: { type: 'object', required: ['project_id', 'subject'], properties: { project_id: { type: 'string' },
      subject: { type: 'string', maxLength: 300 }, question: { type: 'string' }, spec: { type: 'string' }, drawing: { type: 'string' },
      to: { type: 'string' }, due: { type: 'string', description: 'Response needed by, YYYY-MM-DD (default 10 days)' } } },
    run: async (sb, a) => {
      const p = await projectOrg(sb, uuid(a.project_id, 'project_id'));
      const number = await nextNumber(sb, p.id, 'rfi');
      const due = /^\d{4}-\d{2}-\d{2}$/.test(str(a.due)) ? str(a.due) : addDays(today(), 10);
      const { data, error } = await sb.from('pm_records').insert({ org_id: p.org_id, project_id: p.id, kind: 'rfi', number,
        title: str(a.subject, 300), status: 'Open', record_date: today(), due_on: due, ball_in_court: 'Owner',
        data: Object.fromEntries(Object.entries({ question: str(a.question, 8000), spec: str(a.spec, 40), drawing: str(a.drawing, 80),
          to: str(a.to, 120), dateSent: today(), due, costImpact: 'Unknown', schedImpact: 'Unknown', source: 'Draco MCP' }).filter(([, v]) => v)) })
        .select('*').single();
      if (error) throw new Error(error.message.includes('row-level security') ? 'Your role in this company cannot create RFIs.' : error.message);
      return { org: p.org_id, data: { created: rec(data), project: `${p.number ?? ''} ${p.name}` } };
    } },
  { name: 'create_deficiency', title: 'Log a deficiency / punch item', annotations: WRITE, pm: true,
    description: 'Log a deficiency or punch item on a project. Needs QC inspector role or above.',
    inputSchema: { type: 'object', required: ['project_id', 'description'], properties: { project_id: { type: 'string' },
      description: { type: 'string', maxLength: 300 }, location: { type: 'string' }, responsible: { type: 'string' },
      phase: { type: 'string', enum: ['Construction', 'Pre-final punch', 'Final punch', 'Warranty'] },
      correct_by: { type: 'string', description: 'YYYY-MM-DD (default 7 days)' }, spec: { type: 'string' } } },
    run: async (sb, a) => {
      const p = await projectOrg(sb, uuid(a.project_id, 'project_id'));
      const number = await nextNumber(sb, p.id, 'deficiency');
      const by = /^\d{4}-\d{2}-\d{2}$/.test(str(a.correct_by)) ? str(a.correct_by) : addDays(today(), 7);
      const { data, error } = await sb.from('pm_records').insert({ org_id: p.org_id, project_id: p.id, kind: 'deficiency', number,
        title: str(a.description, 300), status: 'Open', record_date: today(), due_on: by, ball_in_court: str(a.responsible, 80) || null,
        data: Object.fromEntries(Object.entries({ phase: str(a.phase, 30) || 'Construction', found: 'QC inspection', location: str(a.location, 120),
          spec: str(a.spec, 80), dateFound: today(), correctBy: by, source: 'Draco MCP' }).filter(([, v]) => v)) }).select('*').single();
      if (error) throw new Error(error.message.includes('row-level security') ? 'Your role in this company cannot log deficiencies.' : error.message);
      return { org: p.org_id, data: { created: rec(data), project: `${p.number ?? ''} ${p.name}` } };
    } },
  { name: 'update_record_status', title: 'Change a record’s status', annotations: { ...WRITE, idempotentHint: true }, pm: true,
    description: 'Set the status of a record, e.g. close an RFI with its response, mark a deficiency Corrected or Verified. Approving or executing a change order needs a manager.',
    inputSchema: { type: 'object', required: ['record_id', 'status'], properties: { record_id: { type: 'string' }, status: { type: 'string' },
      response: { type: 'string', description: 'RFI response or corrective-action note (optional)' } } },
    run: async (sb, a) => {
      const id = uuid(a.record_id, 'record_id');
      const { data: r } = await sb.from('pm_records').select('*').eq('id', id).maybeSingle();
      if (!r) throw new Error('Record not found, or you do not have access to it.');
      const status = str(a.status, 40); const d: Record<string, string> = { ...(r.data ?? {}) };
      if (a.response) { if (r.kind === 'rfi') { d.response = str(a.response, 8000); d.dateResp = today(); } else d.notes = [d.notes, str(a.response, 4000)].filter(Boolean).join('\n'); }
      if (r.kind === 'deficiency' && status === 'Corrected') d.dateCorrected = today();
      if (r.kind === 'deficiency' && status === 'Verified') d.dateVerified = today();
      const { data, error } = await sb.from('pm_records').update({ status, data: d }).eq('id', id).select('*').maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error('Your role in this company cannot change this record.');
      return { org: r.org_id, data: { updated: rec(data) } };
    } },
  { name: 'get_billing', title: 'Billing status (managers)', annotations: RO, pm: true,
    description: 'Schedule of values total and every pay application for a project: completed to date, retainage, amount due, status. Managers and up only.',
    inputSchema: { type: 'object', required: ['project_id'], properties: { project_id: { type: 'string' } } },
    run: async (sb, a) => {
      const p = await projectOrg(sb, uuid(a.project_id, 'project_id'));
      const [{ data: sov }, { data: apps }] = await Promise.all([
        sb.from('sov_lines').select('id,item,description,scheduled,retainage').eq('project_id', p.id).order('sort'),
        sb.from('pay_apps').select('*').eq('project_id', p.id).order('number')]);
      if (!sov?.length && !apps?.length) return { org: p.org_id, data: { note: 'No billing visible. Billing is only shown to managers and up, or none has been set up.' } };
      const scheduled = (sov ?? []).reduce((s, l) => s + (Number(l.scheduled) || 0), 0);
      const pays = (apps ?? []).map((ap) => {
        let total = 0, ret = 0;
        for (const l of sov ?? []) {
          const pl = (ap.lines ?? []).find((x: { sov_id: string }) => x.sov_id === l.id); if (!pl) continue;
          const t = (Number(pl.prev_billed) || 0) + (Number(pl.this_period) || 0) + (Number(pl.stored) || 0);
          total += t; if (l.retainage) ret += t * (Number(ap.retainage_pct) || 0);
        }
        return { number: ap.number, period: [ap.period_from, ap.period_to], status: ap.status, completed_to_date: Math.round(total),
          retainage: Math.round(ret), due: Math.round(total - ret - (Number(ap.prev_payments) || 0)) };
      });
      return { org: p.org_id, data: { scheduled_value: scheduled, sov_lines: sov?.length ?? 0, pay_apps: pays } };
    } },
  { name: 'get_labor', title: 'Crew hours', annotations: RO, pm: true,
    description: 'Crew timesheet hours for a project by week and cost code (straight time and overtime). Labor cost only for managers.',
    inputSchema: { type: 'object', required: ['project_id'], properties: { project_id: { type: 'string' } } },
    run: async (sb, a) => {
      const p = await projectOrg(sb, uuid(a.project_id, 'project_id'));
      const { data: ts } = await sb.from('timesheets').select('week_ending,status,foreman,rows').eq('project_id', p.id).order('week_ending');
      const weeks = (ts ?? []).map((t) => {
        const byCode: Record<string, number> = {}; let st = 0, ot = 0;
        for (const r of t.rows ?? []) {
          const s = (r.st ?? []).reduce((x: number, y: number) => x + (Number(y) || 0), 0), o = (r.ot ?? []).reduce((x: number, y: number) => x + (Number(y) || 0), 0);
          st += s; ot += o; byCode[r.code || '—'] = (byCode[r.code || '—'] ?? 0) + s + o;
        }
        return { week_ending: t.week_ending, status: t.status, foreman: t.foreman, crew: (t.rows ?? []).length, st_hours: st, ot_hours: ot, by_cost_code: byCode };
      });
      return { org: p.org_id, data: { weeks, total_hours: weeks.reduce((s, w) => s + w.st_hours + w.ot_hours, 0) } };
    } },
  { name: 'list_documents', title: 'Project documents', annotations: RO, pm: true,
    description: 'Documents in a project’s register (drawings, specs, procedures, reports) with number, revision and status.',
    inputSchema: { type: 'object', required: ['project_id'], properties: { project_id: { type: 'string' }, text: { type: 'string' } } },
    run: async (sb, a) => {
      const p = await projectOrg(sb, uuid(a.project_id, 'project_id'));
      const { data, error } = await sb.from('documents').select('*').eq('project_id', p.id).limit(300); if (error) throw error;
      const t = str(a.text, 100).toLowerCase();
      return { org: p.org_id, data: { documents: (data ?? []).filter((d) => !t || JSON.stringify(d).toLowerCase().includes(t)) } };
    } },
];

async function visibleTools(sb: SupabaseClient) {
  // Project tools only for users in at least one company that has a project module.
  const { data: orgs } = await sb.rpc('my_org_access');
  let pm = false;
  for (const o of (orgs ?? []) as { org_id: string; accessible: boolean }[]) {
    if (!o.accessible) continue;
    const { data } = await sb.from('org_modules').select('module_key').eq('org_id', o.org_id).eq('active', true).in('module_key', PM_MODULES).limit(1);
    if (data?.length) { pm = true; break; }
  }
  return TOOLS.filter((t) => !t.pm || pm).map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations }));
}

async function nextNumber(sb: SupabaseClient, pid: string, kind: string) {
  const { data } = await sb.from('pm_records').select('number').eq('project_id', pid).eq('kind', kind);
  const n = (data ?? []).reduce((m, r) => Math.max(m, parseInt((String(r.number).match(/(\d+)\s*$/) ?? ['', '0'])[1], 10) || 0), 0);
  return String(n + 1).padStart(3, '0');
}
function addDays(s: string, n: number) { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
