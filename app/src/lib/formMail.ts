// Emailing forms and asking for signatures by link. Mail is sent by the form-mail
// server function; a signing link is checked there on every step.
import type { FormRecord } from './forms';
import { functionsUrl, supabase } from './supabase';
import type { DocColors } from './docColors';

export interface SignRequest { id: string; record_id: string; field: string; field_label: string; signer_name: string; signer_email: string; status: 'pending' | 'signed' | 'cancelled';
  expires_at: string; emailed_at: string | null; signed_at: string | null; signed_name: string | null; created_at: string }
export interface SignInfo { status: 'pending' | 'signed' | 'closed'; field: string; field_label: string; signer_name: string; signed_at: string | null; signed_name: string | null; expires_at: string;
  org_name: string; doc_colors: DocColors | null; project: string | null; record: FormRecord }

/** Thrown when Draco's mail service has not been set up, so the caller can fall back. */
export class MailNotSetUp extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(functionsUrl('form-mail') + path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const j = await r.json().catch(() => ({})) as { error?: string; code?: string };
  if (!r.ok) { if (j.code === 'not_configured') throw new MailNotSetUp(j.error ?? 'Email is not set up yet.'); throw new Error(j.error ?? 'Something went wrong'); }
  return j as T;
}
export const signInfo = (t: string) => call<SignInfo>(`/info?t=${t}`);
export const signByLink = (t: string, name: string) => call<{ ok: boolean; signed_at: string }>('/sign', { method: 'POST', body: JSON.stringify({ t, name }) });

const b64 = (bytes: Uint8Array) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

export async function sendFormEmail(o: { record: string; to: string[]; message: string; pdf?: Uint8Array; filename: string; request?: string; token?: string }) {
  const { data } = await supabase.auth.getSession(); const jwt = data.session?.access_token; if (!jwt) throw new Error('Sign in again to send email.');
  return call<{ ok: boolean; to: string[] }>('/send', { method: 'POST', headers: { Authorization: `Bearer ${jwt}` },
    body: JSON.stringify({ record: o.record, to: o.to, message: o.message, filename: o.filename, pdf: o.pdf ? b64(o.pdf) : undefined, request: o.request, token: o.token }) });
}
export async function loadSignRequests(record: string): Promise<SignRequest[]> {
  const { data, error } = await supabase.from('form_sign_requests').select('id, record_id, field, field_label, signer_name, signer_email, status, expires_at, emailed_at, signed_at, signed_name, created_at')
    .eq('record_id', record).order('created_at', { ascending: false });
  if (error) throw error; return (data ?? []) as SignRequest[];
}
export async function createSignRequest(record: string, field: string, name: string, email: string, message: string) {
  const { data, error } = await supabase.rpc('create_form_sign_request', { p_record: record, p_field: field, p_name: name, p_email: email, p_message: message || null });
  if (error) throw error; const row = (Array.isArray(data) ? data[0] : data) as { request_id: string; token: string };
  return { id: row.request_id, token: row.token, link: `${window.location.origin}/sign/${row.token}` };
}
export const cancelSignRequest = async (id: string) => { const { error } = await supabase.rpc('cancel_form_sign_request', { p_id: id }); if (error) throw error; };
export const parseEmails = (s: string) => [...new Set(s.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
export const EMAIL_RE = /^[^@\s<>"',;]+@[^@\s<>"',;]+\.[^@\s<>"',;]+$/;
