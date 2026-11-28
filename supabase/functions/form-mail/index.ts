// Form email and signing links.
//
//   GET  /form-mail/info?t=<token>        -> the form a signing link points at (public; the token is the key)
//   POST /form-mail/sign  {t, name}       -> signs that one line (public; the token is the key)
//   POST /form-mail/send  {record, to[], message, pdf, filename, request?, token?}   (signed-in Draco user)
//        Emails the form's PDF. With request + token it is a signature request and the
//        email carries the signing link.
//
// Mail goes out through Resend. Set RESEND_API_KEY and MAIL_FROM (an address on a
// domain verified in Resend) as function secrets; until then /send answers 503.
import { createClient } from 'npm:@supabase/supabase-js@2';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const RESEND = Deno.env.get('RESEND_API_KEY') ?? '';
const FROM = Deno.env.get('MAIL_FROM') ?? '';
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://draco.build').replace(/\/$/, '');
const ORIGINS = new Set([APP_URL, 'https://draco.build', 'https://www.draco.build', 'https://dracoisg.com', 'https://www.dracoisg.com', 'https://draco-build.netlify.app', 'http://localhost:5173', 'http://localhost:4173']);
const admin = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });
const TOKEN = /^[0-9a-f]{64}$/, UUID = /^[0-9a-f-]{36}$/i, EMAIL = /^[^@\s<>"',;]+@[^@\s<>"',;]+\.[^@\s<>"',;]+$/;
const MAX_PDF = 8 * 1024 * 1024;   // base64 characters
const DAILY = 100;                 // emails one person may send in a day

function headers(req: Request) {
  const o = req.headers.get('origin') ?? '';
  return { 'Access-Control-Allow-Origin': ORIGINS.has(o) ? o : APP_URL, 'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
}
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

Deno.serve(async (req) => {
  const h = headers(req);
  const out = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: h });
  if (req.method === 'OPTIONS') return new Response(null, { headers: h });
  const url = new URL(req.url); const route = url.pathname.replace(/^.*\/form-mail/, '');
  try {
    if (req.method === 'GET' && route === '/info') {
      const t = url.searchParams.get('t') ?? '';
      if (!TOKEN.test(t)) return out({ error: 'This signing link is not valid.' }, 404);
      const { data, error } = await admin.rpc('form_sign_request_info', { p_token: t });
      if (error || !data) return out({ error: 'This signing link is not valid any more. Ask the sender for a new one.' }, 404);
      return out(data);
    }
    if (req.method !== 'POST') return out({ error: 'not found' }, 404);
    const b = await req.json().catch(() => ({})) as Record<string, unknown>;

    if (route === '/sign') {
      const t = str(b.t, 64), name = str(b.name, 120);
      if (!TOKEN.test(t)) return out({ error: 'This signing link is not valid.' }, 404);
      if (name.length < 2) return out({ error: 'Type your full name to sign.' }, 400);
      const { data, error } = await admin.rpc('form_sign_by_request', { p_token: t, p_name: name });
      if (error) return out({ error: error.message.includes('no longer valid') || error.message.includes('closed') ? 'This form can no longer be signed with this link.' : 'Could not sign. Try again.' }, 400);
      return out(data);
    }

    if (route === '/send') {
      const auth = req.headers.get('authorization') ?? '';
      const jwt = auth.replace(/^Bearer\s+/i, '');
      const { data: who } = await admin.auth.getUser(jwt);
      const user = who?.user; if (!user) return out({ error: 'Sign in again to send email.' }, 401);
      if (!RESEND || !FROM) return out({ error: 'Email is not set up for Draco yet.', code: 'not_configured' }, 503);
      // The sender must be able to read the form: ask as them, so row-level security decides.
      const asUser = createClient(SB_URL, ANON || SERVICE, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
      const record = str(b.record, 36); if (!UUID.test(record)) return out({ error: 'Unknown form.' }, 400);
      const { data: rec } = await asUser.from('form_records').select('id, org_id, project_id, template_name, number, status').eq('id', record).maybeSingle();
      if (!rec) return out({ error: 'You do not have access to that form.' }, 403);
      const { data: org } = await admin.from('organizations').select('name').eq('id', rec.org_id).single();
      const to = [...new Set((Array.isArray(b.to) ? b.to : []).map((x) => str(x, 254).toLowerCase()).filter((x) => EMAIL.test(x)))].slice(0, 10);
      if (!to.length) return out({ error: 'Enter at least one valid email address.' }, 400);
      const pdf = typeof b.pdf === 'string' ? b.pdf : '';
      if (pdf && (pdf.length > MAX_PDF || !/^[A-Za-z0-9+/=]+$/.test(pdf.slice(0, 2000)))) return out({ error: 'The PDF is too large to email (over about 6 MB).' }, 400);
      const filename = (str(b.filename, 120).replace(/[^\w.\- ]+/g, '') || 'form.pdf').replace(/(\.pdf)?$/i, '.pdf');
      const message = str(b.message, 2000);
      const request = str(b.request, 36), token = str(b.token, 64);
      const isSign = !!request;
      if (isSign) {
        if (!UUID.test(request) || !TOKEN.test(token)) return out({ error: 'Bad signature request.' }, 400);
        const { data: ok } = await admin.rpc('form_sign_request_check', { p_request: request, p_token: token });
        if (!ok) return out({ error: 'That signature request is no longer open.' }, 400);
        if (to.length !== 1) return out({ error: 'A signature request goes to one person.' }, 400);
      }
      const since = new Date(Date.now() - 86_400_000).toISOString();
      const { count } = await admin.from('form_emails').select('id', { count: 'exact', head: true }).eq('sent_by', user.id).gte('sent_at', since);
      if ((count ?? 0) >= DAILY) return out({ error: `You have reached today's limit of ${DAILY} emails.` }, 429);

      const company = org?.name ?? 'Draco'; const title = `${rec.template_name} ${rec.number}`;
      const sender = (user.user_metadata?.full_name as string | undefined) || user.email || company;
      const origin = req.headers.get('origin') ?? ''; const base = ORIGINS.has(origin) && !origin.includes('localhost') ? origin : APP_URL;
      const link = isSign ? `${base}/sign/${token}` : '';
      const subject = isSign ? `Signature requested: ${title} (${company})` : `${title} from ${company}`;
      const para = (s: string) => s.split(/\n+/).map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join('');
      const html = `<div style="font:15px/1.5 Arial,Helvetica,sans-serif;color:#111;max-width:560px">
<p style="margin:0 0 12px">${esc(sender)} at <b>${esc(company)}</b> ${isSign ? 'is asking you to sign' : 'sent you'} <b>${esc(title)}</b>.</p>
${message ? para(message) : ''}
${isSign ? `<p style="margin:18px 0"><a href="${link}" style="background:#1d3a8a;color:#fff;text-decoration:none;padding:11px 18px;border-radius:6px;display:inline-block">Review and sign</a></p>
<p style="margin:0 0 12px;font-size:13px;color:#555">Or open this link: ${link}<br>The link is for you only. Do not forward it.</p>` : ''}
${pdf ? `<p style="margin:0 0 12px">The form is attached as a PDF${isSign ? ' for your records' : ''}.</p>` : ''}
<p style="margin:18px 0 0;font-size:12px;color:#777">Sent by ${esc(company)} using Draco. Reply to this email to reach ${esc(sender)}.</p></div>`;
      const text = `${sender} at ${company} ${isSign ? 'is asking you to sign' : 'sent you'} ${title}.\n\n${message ? message + '\n\n' : ''}${isSign ? `Review and sign: ${link}\nThe link is for you only. Do not forward it.\n\n` : ''}${pdf ? 'The form is attached as a PDF.\n\n' : ''}Sent by ${company} using Draco.`;
      const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: FROM, to, subject, html, text, ...(user.email ? { reply_to: user.email } : {}), ...(pdf ? { attachments: [{ filename, content: pdf }] } : {}) }) });
      if (!r.ok) { console.error('resend', r.status, (await r.text()).slice(0, 300)); return out({ error: 'The mail service refused the message. Check the address and try again.' }, 502); }
      await admin.rpc('log_form_email', { p_org: rec.org_id, p_project: rec.project_id, p_record: rec.id, p_kind: isSign ? 'sign_request' : 'copy', p_to: to, p_subject: subject, p_by: user.id, p_request: isSign ? request : null });
      return out({ ok: true, to });
    }
    return out({ error: 'not found' }, 404);
  } catch (e) { console.error(e); return out({ error: 'Something went wrong. Try again.' }, 500); }
});
