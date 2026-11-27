// Testing labs submit results through a Draco link, with no Draco login.
//
//   GET  /lab-upload/info?t=<token>                     -> company, project, lab, test types, expiry
//   POST /lab-upload/submit   {t, test_type, test_date, reference, result_summary, passed, notes,
//                              name, email, files: [{name, size, type}]}
//                                                        -> submission id + one signed upload URL per file
//   POST /lab-upload/complete {t, submission}            -> checks the files arrived, sends it for review
//
// The token is the only key. Only its SHA-256 is stored; every call re-checks it
// (lab_link_for_token: unknown, revoked or expired links are refused). Files go
// straight to the private lab-uploads bucket through one-time signed URLs.
import { createClient } from 'npm:@supabase/supabase-js@2';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://dracoisg.com').replace(/\/$/, '');
const ORIGINS = new Set([APP_URL, 'https://www.dracoisg.com', 'http://localhost:5173', 'http://localhost:4173']);
const admin = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });

const TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'text/csv', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
const MAX = 25 * 1024 * 1024;
const TOKEN = /^[0-9a-f]{64}$/;

function headers(req: Request) {
  const o = req.headers.get('origin') ?? '';
  return { 'Access-Control-Allow-Origin': ORIGINS.has(o) ? o : APP_URL, 'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
}
const safe = (s: string) => s.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^[._]+/, '').slice(-100) || 'file';
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

Deno.serve(async (req) => {
  const h = headers(req);
  const out = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: h });
  if (req.method === 'OPTIONS') return new Response(null, { headers: h });
  const route = new URL(req.url).pathname.replace(/^.*\/lab-upload/, '');
  try {
    if (req.method === 'GET' && route === '/info') {
      const t = new URL(req.url).searchParams.get('t') ?? '';
      if (!TOKEN.test(t)) return out({ error: 'This upload link is not valid.' }, 404);
      const { data, error } = await admin.rpc('lab_link_info', { p_token: t });
      const row = Array.isArray(data) ? data[0] : data;
      if (error || !row) return out({ error: 'This upload link is not valid any more. Ask the company for a new one.' }, 404);
      return out(row);
    }
    if (req.method !== 'POST') return out({ error: 'not found' }, 404);
    const b = await req.json().catch(() => ({})) as Record<string, unknown>;
    const t = str(b.t, 64);
    if (!TOKEN.test(t)) return out({ error: 'This upload link is not valid.' }, 404);

    if (route === '/submit') {
      const files = Array.isArray(b.files) ? b.files as { name?: unknown; size?: unknown; type?: unknown }[] : [];
      if (files.length < 1 || files.length > 10) return out({ error: 'Attach 1 to 10 files.' }, 400);
      for (const f of files) {
        if (typeof f.name !== 'string' || typeof f.size !== 'number' || f.size <= 0 || f.size > MAX) return out({ error: 'Each file must be under 25 MB.' }, 400);
        if (typeof f.type !== 'string' || !TYPES.has(f.type)) return out({ error: `${String(f.name)}: send PDF, JPG, PNG, CSV or Excel files.` }, 400);
      }
      const { data: sub, error } = await admin.rpc('lab_submit', {
        p_token: t, p_test_type: str(b.test_type, 60), p_test_date: str(b.test_date, 10), p_reference: str(b.reference, 200),
        p_result_summary: str(b.result_summary, 500), p_passed: typeof b.passed === 'boolean' ? b.passed : null, p_notes: str(b.notes, 2000),
        p_name: str(b.name, 120), p_email: str(b.email, 254),
        p_files: files.map((f) => ({ name: String(f.name).slice(0, 200), size: f.size, type: f.type })) });
      if (error) return out({ error: error.message }, error.code === '42501' ? 403 : 400);
      const row = (Array.isArray(sub) ? sub[0] : sub) as { id: string; org_id: string };
      const listed = files.map((f, i) => ({ name: String(f.name).slice(0, 200), size: f.size, type: f.type, path: `${row.org_id}/${row.id}/${i + 1}-${safe(String(f.name))}` }));
      const upd = await admin.from('lab_submissions').update({ files: listed }).eq('id', row.id);
      if (upd.error) throw upd.error;
      const uploads = [];
      for (const f of listed) {
        const s = await admin.storage.from('lab-uploads').createSignedUploadUrl(f.path);
        if (s.error) throw s.error;
        uploads.push({ path: f.path, token: s.data.token, url: s.data.signedUrl });
      }
      return out({ submission: row.id, uploads });
    }

    if (route === '/complete') {
      const id = str(b.submission, 36);
      const { data: link } = await admin.rpc('lab_link_for_token', { p_token: t });
      const l = (Array.isArray(link) ? link[0] : link) as { id: string | null } | null;
      if (!l?.id) return out({ error: 'This upload link is not valid any more.' }, 403);
      const { data: sub } = await admin.from('lab_submissions').select('id, link_id, org_id, files, status').eq('id', id).maybeSingle();
      if (!sub || sub.link_id !== l.id) return out({ error: 'not valid' }, 403);
      const { data: there } = await admin.storage.from('lab-uploads').list(`${sub.org_id}/${sub.id}`, { limit: 20 });
      const names = new Set((there ?? []).map((o) => `${sub.org_id}/${sub.id}/${o.name}`));
      const missing = (sub.files as { path: string; name: string }[]).filter((f) => !names.has(f.path));
      if (missing.length) return out({ error: `Still uploading: ${missing.map((m) => m.name).join(', ')}` }, 409);
      const { error } = await admin.rpc('lab_submit_complete', { p_token: t, p_submission: id });
      if (error) return out({ error: error.message }, 400);
      return out({ ok: true });
    }
    return out({ error: 'not found' }, 404);
  } catch (e) {
    console.error(e);
    return out({ error: 'Something went wrong on our side. Try again in a minute.' }, 500);
  }
});
