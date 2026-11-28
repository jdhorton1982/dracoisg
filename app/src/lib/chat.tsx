import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { functionsUrl, supabase } from './supabase';
import { useAuth } from './auth';
import { useOrg } from './org';

/** Team chat: who you are to others (status), what you have not read, and messages arriving live. */
export type ChatStatus = 'available' | 'meeting' | 'dnd' | 'away';
export const STATUS_LABEL: Record<ChatStatus, string> = { available: 'Available', meeting: 'In a meeting', dnd: 'Do not disturb', away: 'Away' };
export const STATUS_HINT: Record<ChatStatus, string> = {
  available: 'You get alerts as normal.',
  meeting: 'Others see you are in a meeting. Alerts still reach you.',
  dnd: 'Alerts and emails are silenced. Messages wait for you.',
  away: 'Others see you have stepped away.',
};

export interface ChatMessage {
  id: string; org_id: string; thread_id: string; sender_id: string | null; sender_name: string; body: string;
  file_path: string | null; file_name: string | null; via: 'app' | 'text_out' | 'text_in' | 'system'; created_at: string;
}
export interface ChatPerson { user_id: string; name: string; role: string; status: ChatStatus; note: string | null; until: string | null; online: boolean; last_seen: string | null }
export interface ChatThread {
  id: string; kind: 'direct' | 'group' | 'text'; title: string | null; project_id: string | null; last_message_at: string; muted: boolean;
  sms_name: string | null; sms_phone: string | null; unread: number; people: { user_id: string; name: string }[];
  last: { body: string; file_name: string | null; sender_id: string | null; sender_name: string; via: string } | null;
}

interface ChatState {
  unread: number; status: ChatStatus; note: string | null; until: string | null;
  /** The newest message to arrive while the app is open, and a counter that goes up with each one. */
  last: ChatMessage | null; tick: number;
  /** Which outside services the server has: email alerts and text messages. */
  ready: { email: boolean; text: boolean };
  setStatus: (s: ChatStatus, minutes?: number | null, note?: string | null) => Promise<void>;
  refresh: () => void;
}
const Ctx = createContext<ChatState | null>(null);

/** Dot colour class for a person: offline wins, then their status. */
export function dotClass(p: { online: boolean; status: ChatStatus }) {
  return 'chat-dot ' + (!p.online ? 'chat-dot--off' : `chat-dot--${p.status}`);
}
export function presenceText(p: { online: boolean; status: ChatStatus; note?: string | null; last_seen?: string | null }) {
  if (!p.online) return p.status === 'dnd' ? 'Offline · Do not disturb' : p.last_seen ? `Offline · last seen ${ago(p.last_seen)}` : 'Offline';
  return STATUS_LABEL[p.status] + (p.note ? ` · ${p.note}` : '');
}
export function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24); return d === 1 ? 'yesterday' : d < 7 ? `${d} days ago` : new Date(iso).toLocaleDateString();
}

async function authedPost(route: string, body: unknown) {
  const { data } = await supabase.auth.getSession();
  const r = await fetch(functionsUrl('chat') + route, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})) as { error?: string; id?: string };
  if (!r.ok) throw new Error(j.error || 'Could not send. Try again.');
  return j;
}
/** Emails the people who are not online. Never blocks or fails the send. */
export const notifyOffline = (message: string) => { authedPost('/notify', { message }).catch(() => { /* alerts are best effort */ }); };
export const sendText = (thread: string, body: string) => authedPost('/text', { thread, body });

export function ChatProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const { current } = useOrg();
  const orgId = current?.org_id ?? null;
  const me = session?.user.id ?? null;
  const [unread, setUnread] = useState(0);
  const [mine, setMine] = useState<{ status: ChatStatus; note: string | null; until: string | null }>({ status: 'available', note: null, until: null });
  const [last, setLast] = useState<ChatMessage | null>(null);
  const [tick, setTick] = useState(0);
  const [ready, setReady] = useState({ email: false, text: false });
  const statusRef = useRef<ChatStatus>('available');
  statusRef.current = mine.status;

  const beat = useCallback(async () => {
    if (!orgId) return;
    const { data } = await supabase.rpc('chat_heartbeat', { p_org: orgId });
    const d = data as { unread: number; status: ChatStatus; note: string | null; until: string | null } | null;
    if (!d) return;
    // If the count moved without a live message, the live connection missed one: nudge lists to reload.
    setUnread((was) => { if ((d.unread ?? 0) !== was) setTick((n) => n + 1); return d.unread ?? 0; });
    setMine({ status: d.status ?? 'available', note: d.note ?? null, until: d.until ?? null });
  }, [orgId]);

  // Online means the app is open: tell the server about once a minute, and when the tab comes back.
  useEffect(() => {
    if (!orgId) return;
    beat();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') beat(); }, 60_000);
    const vis = () => { if (document.visibilityState === 'visible') beat(); };
    document.addEventListener('visibilitychange', vis);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [orgId, beat]);

  // Texting needs two things: Draco's text service set up, and this company allowed to use it.
  useEffect(() => {
    let live = true;
    Promise.all([
      fetch(functionsUrl('chat') + '/ready').then((r) => r.json()).catch(() => ({})),
      orgId ? supabase.rpc('chat_text_allowed', { p_org: orgId }).then((r) => r.data === true, () => false) : Promise.resolve(false),
    ]).then(([j, allowed]) => { if (live) setReady({ email: !!j.email, text: !!j.text && allowed }); });
    return () => { live = false; };
  }, [orgId]);

  // New messages arrive live. The database only sends the ones this person is allowed to read.
  useEffect(() => {
    if (!orgId || !me) return;
    const ch = supabase.channel(`chat-${orgId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `org_id=eq.${orgId}` }, (payload) => {
        const m = payload.new as ChatMessage;
        setLast(m); setTick((n) => n + 1);
        if (m.sender_id === me) return;
        beat();
        if (m.via !== 'system' && document.visibilityState !== 'visible' && statusRef.current !== 'dnd' && 'Notification' in window && Notification.permission === 'granted') {
          try { new Notification(m.sender_name, { body: m.body || (m.file_name ? `Sent a file: ${m.file_name}` : 'New message'), tag: m.thread_id }); } catch { /* not allowed here */ }
        }
      }).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [orgId, me, beat]);

  const setStatus = useCallback(async (s: ChatStatus, minutes?: number | null, note?: string | null) => {
    const { error } = await supabase.rpc('chat_set_status', { p_status: s, p_note: note ?? null, p_minutes: minutes ?? null });
    if (error) throw error;
    await beat();
  }, [beat]);

  return <Ctx.Provider value={{ unread, ...mine, last, tick, ready, setStatus, refresh: beat }}>{children}</Ctx.Provider>;
}

export function useChat(): ChatState {
  const c = useContext(Ctx);
  if (!c) throw new Error('useChat outside ChatProvider');
  return c;
}
