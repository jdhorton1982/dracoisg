// Team chat: the parts that must not run in a browser.
//
//   GET  /chat/ready                 -> { email, text }: which outside services are set up
//   POST /chat/notify {message}      -> emails the people in the conversation who are not online (signed-in sender)
//   POST /chat/text   {thread, body} -> sends a text message to the employee in a text conversation (manager or above)
//   POST /chat/sms-in                -> the text provider's webhook: a reply from someone's phone
//
// Email goes out through Resend (RESEND_API_KEY, MAIL_FROM). Text messages go out
// through Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM: a phone
// number in +1... form or a Messaging Service id starting MG). Point the number's
// "a message comes in" webhook at  <project url>/functions/v1/chat/sms-in  (HTTP POST).
// Until the secrets are set, /notify does nothing and /text answers 503.
import { createClient } from 'npm:@supabase/supabase-js@2';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const RESEND = Deno.env.get('RESEND_API_KEY') ?? '';
const MAIL_FROM = Deno.env.get('MAIL_FROM') ?? '';
const TW_SID = Deno.env.get('TWILIO_ACCOUNT_SID') ?? '';
const TW_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN') ?? '';
const TW_FROM = Deno.env.get('TWILIO_FROM') ?? '';
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://draco.build').replace(/\/$/, '');
const ORIGINS = new Set([APP_URL, 'https://draco.build', 'https://www.draco.build', 'https://dracoisg.com', 'https://www.dracoisg.com', 'https://draco-build.netlify.app', 'http://localhost:5173', 'http://localhost:4173']);
const admin = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEXT_MAX = 600;          // characters in one text message
const TEXTS_PER_DAY = 300;     // per company

const mailReady = () => !!(RESEND && MAIL_FROM);
const textReady = () => !!(TW_SID && TW_TOKEN && TW_FROM);

function headers(req: Request) {
  const o = req.headers.get('origin') ?? '';
  return { 'Access-Control-Allow-Origin': ORIGINS.has(o) ? o : APP_URL, 'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
}
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

async function userOf(req: Request) {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return null;
  const { data } = await admin.auth.getUser(jwt);
  return data?.user ?? null;
}

/** Emails whoever should hear about a message. The database picks them and makes sure each gets one email per unread conversation. */
async function notify(message: string, sender: string | null) {
  if (!mailReady()) return { sent: 0, ready: false };
  const { data: n } = await admin.rpc('chat_notify_targets', { p_message: message, p_sender: sender });
  const to = ((n?.to ?? []) as string[]).filter(Boolean);
  if (!n || !to.length) return { sent: 0, ready: true };
  const where = n.kind === 'group' ? `in ${n.title}` : n.kind === 'text' ? 'by text message' : 'to you';
  const link = `${APP_URL}/org/${n.org_id}/chat/${n.thread}`;
  const preview = n.body || (n.file_name ? `Sent a file: ${n.file_name}` : '');
  const subject = `${n.sender} sent a message ${n.kind === 'group' ? `in ${n.title}` : `(${n.org_name})`}`;
  const html = `<div style="font:15px/1.5 Arial,Helvetica,sans-serif;color:#111;max-width:560px">
<p style="margin:0 0 12px"><b>${esc(n.sender)}</b> sent a message ${esc(where)} at <b>${esc(n.org_name)}</b>:</p>
<p style="margin:0 0 12px;padding:10px 14px;background:#f3f5f9;border-left:3px solid #1d3a8a;white-space:pre-wrap">${esc(preview)}</p>
<p style="margin:18px 0"><a href="${link}" style="background:#1d3a8a;color:#fff;text-decoration:none;padding:11px 18px;border-radius:6px;display:inline-block">Open the conversation</a></p>
<p style="margin:18px 0 0;font-size:12px;color:#777">You get one email per conversation until you read it. To stop these, mute the conversation or set your status to Do not disturb in Draco.</p></div>`;
  const text = `${n.sender} sent a message ${where} at ${n.org_name}:\n\n${preview}\n\nOpen the conversation: ${link}\n\nYou get one email per conversation until you read it.`;
  let sent = 0;
  for (const one of to.slice(0, 200)) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: MAIL_FROM, to: [one], subject, html, text }) });
    if (r.ok) sent++; else console.error('resend', r.status, (await r.text()).slice(0, 200));
  }
  return { sent, ready: true };
}

/** Twilio signs each webhook: HMAC-SHA1 of the URL plus every posted field (sorted by name), base64. */
async function twilioSigned(req: Request, params: URLSearchParams) {
  const given = req.headers.get('x-twilio-signature') ?? '';
  if (!given || !TW_TOKEN) return false;
  let data = `${SB_URL.replace(/\/$/, '')}/functions/v1/chat/sms-in`;
  for (const k of [...new Set(params.keys())].sort()) data += k + (params.get(k) ?? '');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(TW_TOKEN), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
  const want = btoa(String.fromCharCode(...mac));
  if (want.length !== given.length) return false;
  let diff = 0; for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const h = headers(req);
  const out = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: h });
  if (req.method === 'OPTIONS') return new Response(null, { headers: h });
  const route = new URL(req.url).pathname.replace(/^.*\/chat(?=\/|$)/, '');
  try {
    if (req.method === 'GET' && route === '/ready') return out({ email: mailReady(), text: textReady() });
    if (req.method !== 'POST') return out({ error: 'not found' }, 404);

    // A reply from someone's phone. Answer with empty TwiML so nothing is texted back.
    if (route === '/sms-in') {
      const params = new URLSearchParams(await req.text());
      const xml = (status = 200) => new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', { status, headers: { 'Content-Type': 'text/xml' } });
      if (!(await twilioSigned(req, params))) return xml(403);
      const { data } = await admin.rpc('chat_text_inbound', { p_from: params.get('From') ?? '', p_body: (params.get('Body') ?? '').slice(0, 4000) });
      if (data?.message) await notify(data.message as string, null).catch((e) => console.error(e));
      return xml();
    }

    const user = await userOf(req);
    if (!user) return out({ error: 'Sign in again.' }, 401);
    const b = await req.json().catch(() => ({})) as Record<string, unknown>;

    if (route === '/notify') {
      const message = str(b.message, 36); if (!UUID.test(message)) return out({ error: 'Unknown message.' }, 400);
      return out(await notify(message, user.id));
    }

    if (route === '/text') {
      const thread = str(b.thread, 36), body = str(b.body, 4000);
      if (!UUID.test(thread)) return out({ error: 'Unknown conversation.' }, 400);
      if (!body) return out({ error: 'Type a message.' }, 400);
      if (body.length > TEXT_MAX) return out({ error: `Keep a text message under ${TEXT_MAX} characters.` }, 400);
      if (!textReady()) return out({ error: 'Text messaging is not set up for Draco yet.', code: 'not_configured' }, 503);
      const { data: c } = await admin.rpc('chat_text_check', { p_thread: thread, p_user: user.id });
      if (!c) return out({ error: 'Only managers and admins in this conversation can send text messages.' }, 403);
      if (c.opted_out) return out({ error: 'This person replied STOP, so no more texts can be sent to them. They can reply START to turn texts back on.' }, 409);
      if ((c.today as number) >= TEXTS_PER_DAY) return out({ error: `Your company has reached today's limit of ${TEXTS_PER_DAY} text messages.` }, 429);
      // The first text says who it is from and how to stop them, as carriers require.
      const sms = c.first ? `${c.org_name} (${c.sender}): ${body}\nReply STOP to opt out.` : body;
      const form = new URLSearchParams({ To: c.phone as string, Body: sms });
      form.set(TW_FROM.startsWith('MG') ? 'MessagingServiceSid' : 'From', TW_FROM);
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW_SID}/Messages.json`, { method: 'POST',
        headers: { Authorization: `Basic ${btoa(`${TW_SID}:${TW_TOKEN}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
      if (!r.ok) {
        const j = await r.json().catch(() => ({})) as { code?: number; message?: string };
        console.error('twilio', r.status, j.code, j.message);
        if (j.code === 21610) return out({ error: 'This person has opted out of text messages.' }, 409);
        if (j.code === 21211 || j.code === 21614) return out({ error: 'That number cannot receive text messages. Check the mobile number on the employee record.' }, 400);
        return out({ error: 'The text service refused the message. Try again.' }, 502);
      }
      const { data: id, error } = await admin.rpc('chat_text_log', { p_thread: thread, p_user: user.id, p_body: body });
      if (error) { console.error(error); return out({ error: 'The text was sent but could not be saved to the conversation.' }, 500); }
      return out({ ok: true, id });
    }
    return out({ error: 'not found' }, 404);
  } catch (e) { console.error(e); return out({ error: 'Something went wrong. Try again.' }, 500); }
});
