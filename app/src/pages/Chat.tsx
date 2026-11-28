import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { Modal } from '../components/PmParts';
import { download, toCsv } from '../lib/exports';
import { ago, dotClass, notifyOffline, presenceText, sendText, STATUS_LABEL, useChat, type ChatMessage, type ChatPerson, type ChatThread } from '../lib/chat';

/** Messages: one-to-one, groups, and text messages to people in the field. */
interface TextPerson { employee_id: string; name: string; craft: string | null; phone_tail: string; opted_out: boolean }
interface ProjectRow { id: string; number: string | null; name: string }

const initials = (n: string) => n.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join('') || '?';
const dayLabel = (iso: string) => {
  const d = new Date(iso), t = new Date(); const y = new Date(t.getTime() - 86_400_000);
  return d.toDateString() === t.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday'
    : d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const isImage = (n: string | null) => !!n && /\.(png|jpe?g|gif|webp)$/i.test(n);

/** Message text with web addresses made clickable. */
function Body({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"]+)/g);
  return <>{parts.map((p, i) => /^https?:\/\//.test(p)
    ? <a key={i} href={p} target={p.startsWith(window.location.origin) ? undefined : '_blank'} rel="noreferrer noopener">{p}</a> : <span key={i}>{p}</span>)}</>;
}

/** An attachment: pictures show inline, anything else is a link. Links are short-lived and made on demand. */
function Attachment({ path, name }: { path: string; name: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const img = isImage(name);
  useEffect(() => {
    if (!img) return;
    let live = true;
    supabase.storage.from('chat-files').createSignedUrl(path, 3600).then(({ data }) => { if (live) setUrl(data?.signedUrl ?? null); });
    return () => { live = false; };
  }, [path, img]);
  async function open() {
    const { data } = await supabase.storage.from('chat-files').createSignedUrl(path, 300);
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener');
  }
  if (img && url) return <button type="button" className="chat-img" onClick={open} title={name ?? 'Picture'}><img src={url} alt={name ?? 'Picture'} loading="lazy" /></button>;
  return <button type="button" className="chat-file" onClick={open}><span aria-hidden="true">📎</span> {name ?? 'File'}</button>;
}

export function ChatPage({ orgId, orgName, myRole }: { orgId: string; orgName: string; myRole: OrgRole | null }) {
  const { threadId } = useParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  const me = session!.user.id;
  const chat = useChat();
  const [threads, setThreads] = useState<ChatThread[] | null>(null);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [find, setFind] = useState('');
  const [modal, setModal] = useState<null | 'new' | 'add'>(null);
  const [alerts, setAlerts] = useState<string>(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const endRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;
  const fileRef = useRef<HTMLInputElement>(null);
  const canText = myRole === 'owner' || myRole === 'admin' || myRole === 'manager';
  const isAdmin = myRole === 'owner' || myRole === 'admin';

  const loadThreads = useCallback(async () => {
    const { data } = await supabase.rpc('chat_threads_list', { p_org: orgId });
    setThreads((data as ChatThread[] | null) ?? []);
  }, [orgId]);
  const loadPeople = useCallback(async () => {
    const { data } = await supabase.rpc('chat_directory', { p_org: orgId });
    setPeople(((data as ChatPerson[] | null) ?? []).sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)));
  }, [orgId]);

  useEffect(() => { loadThreads(); }, [loadThreads, chat.tick]);
  useEffect(() => { loadPeople(); const t = window.setInterval(loadPeople, 60_000); return () => window.clearInterval(t); }, [loadPeople, chat.status]);

  const active = threads?.find((t) => t.id === threadId) ?? null;
  const byId = useMemo(() => new Map(people.map((p) => [p.user_id, p])), [people]);
  const other = active?.kind === 'direct' ? byId.get(active.people.find((p) => p.user_id !== me)?.user_id ?? '') ?? null : null;

  const titleOf = useCallback((t: ChatThread) => t.kind === 'group' ? (t.title ?? 'Group')
    : t.kind === 'text' ? (t.sms_name ?? t.sms_phone ?? 'Text message')
    : (t.people.find((p) => p.user_id !== me)?.name ?? 'Conversation'), [me]);

  const markRead = useCallback(async (id: string) => {
    await supabase.rpc('chat_mark_read', { p_thread: id });
    setThreads((ts) => ts?.map((t) => (t.id === id ? { ...t, unread: 0 } : t)) ?? ts);
    chat.refresh();
  }, [chat]);

  // Open a conversation: load its recent messages and mark it read.
  useEffect(() => {
    setMessages([]); setErr(''); setDraft('');
    if (!threadId) return;
    let live = true; setLoadingThread(true);
    supabase.from('chat_messages').select('id, org_id, thread_id, sender_id, sender_name, body, file_path, file_name, via, created_at')
      .eq('thread_id', threadId).order('created_at', { ascending: false }).limit(300)
      .then(({ data }) => { if (!live) return; setMessages(((data as ChatMessage[] | null) ?? []).reverse()); setLoadingThread(false); markRead(threadId); });
    return () => { live = false; };
  }, [threadId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A message arrived live: show it if it belongs to the open conversation.
  useEffect(() => {
    const m = chat.last;
    if (!m || m.thread_id !== threadId) return;
    setMessages((ms) => (ms.some((x) => x.id === m.id) ? ms : [...ms, m]));
    if (m.sender_id !== me && document.visibilityState === 'visible') markRead(m.thread_id);
  }, [chat.tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Safety net for a dropped live connection: while a conversation is open, check for anything newer every 20 seconds.
  useEffect(() => {
    if (!threadId) return;
    const t = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const newest = messagesRef.current[messagesRef.current.length - 1]?.created_at ?? '1970-01-01';
      const { data } = await supabase.from('chat_messages').select('id, org_id, thread_id, sender_id, sender_name, body, file_path, file_name, via, created_at')
        .eq('thread_id', threadId).gt('created_at', newest).order('created_at', { ascending: true }).limit(100);
      const fresh = (data as ChatMessage[] | null) ?? [];
      if (!fresh.length) return;
      setMessages((ms) => [...ms, ...fresh.filter((f) => !ms.some((x) => x.id === f.id))]);
      if (fresh.some((f) => f.sender_id !== me)) { markRead(threadId); loadThreads(); }
    }, 20_000);
    return () => window.clearInterval(t);
  }, [threadId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages.length, threadId]);

  // The sender sees their own message straight away; the live feed skips it when it arrives again.
  function addMine(id: string, t: ChatThread, body: string, via: ChatMessage['via'], file?: { path: string; name: string }) {
    const m: ChatMessage = { id, org_id: orgId, thread_id: t.id, sender_id: me, sender_name: session!.user.user_metadata?.full_name as string || session!.user.email || 'You',
      body, file_path: file?.path ?? null, file_name: file?.name ?? null, via, created_at: new Date().toISOString() };
    setMessages((ms) => (ms.some((x) => x.id === id) ? ms : [...ms, m]));
    loadThreads();
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const body = draft.trim();
    if (!active || !body || busy) return;
    setBusy(true); setErr('');
    try {
      if (active.kind === 'text') {
        const r = await sendText(active.id, body);
        if (r.id) addMine(r.id, active, body, 'text_out');
      } else {
        const { data, error } = await supabase.rpc('chat_send', { p_thread: active.id, p_body: body });
        if (error) throw error;
        addMine(data as string, active, body, 'app');
        notifyOffline(data as string);
      }
      setDraft('');
    } catch (x) { setErr(errorText(x)); }
    setBusy(false);
  }

  async function attach(file: File | undefined) {
    if (!file || !active || active.kind === 'text') return;
    if (file.size > 25 * 1024 * 1024) { setErr('That file is over 25 MB.'); return; }
    setBusy(true); setErr('');
    try {
      const safe = file.name.replace(/[^\w.\- ]+/g, '_').slice(-120) || 'file';
      const path = `${orgId}/${active.id}/${crypto.randomUUID()}-${safe}`;
      const up = await supabase.storage.from('chat-files').upload(path, file, { contentType: file.type || undefined });
      if (up.error) throw up.error;
      const body = draft.trim();
      const { data, error } = await supabase.rpc('chat_send', { p_thread: active.id, p_body: body, p_file_path: path, p_file_name: file.name.slice(0, 200) });
      if (error) throw error;
      addMine(data as string, active, body, 'app', { path, name: file.name.slice(0, 200) });
      notifyOffline(data as string); setDraft('');
    } catch (x) { setErr(errorText(x)); }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function mute(t: ChatThread) { await supabase.rpc('chat_mute', { p_thread: t.id, p_muted: !t.muted }); loadThreads(); chat.refresh(); }
  async function leave(t: ChatThread) {
    if (!window.confirm(`Leave ${titleOf(t)}? You will stop getting its messages.`)) return;
    const { error } = await supabase.rpc('chat_leave', { p_thread: t.id });
    if (error) { setErr(errorText(error)); return; }
    navigate(`/org/${orgId}/chat`); loadThreads();
  }
  function transcript(t: ChatThread) {
    download(`chat-${titleOf(t).replace(/\W+/g, '-')}-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv([['Sent', 'From', 'Message', 'Attachment', 'How'], ...messages.map((m) => [new Date(m.created_at).toLocaleString(), m.sender_name, m.body, m.file_name ?? '',
        m.via === 'text_out' ? 'Text message sent' : m.via === 'text_in' ? 'Text message reply' : m.via === 'system' ? 'Note' : 'Draco'])]));
  }
  async function projectExport(t: ChatThread) {
    const { data, error } = await supabase.rpc('chat_project_export', { p_project: t.project_id });
    if (error) { setErr(errorText(error)); return; }
    const rows = (data ?? []) as { conversation: string; sent_at: string; sender: string; message: string; attachment: string | null }[];
    download(`project-chat-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv([['Group', 'Sent', 'From', 'Message', 'Attachment'], ...rows.map((r) => [r.conversation, new Date(r.sent_at).toLocaleString(), r.sender, r.message, r.attachment ?? ''])]));
  }
  async function askAlerts() { if ('Notification' in window) setAlerts(await Notification.requestPermission()); }

  const shown = (threads ?? []).filter((t) => !find.trim() || titleOf(t).toLowerCase().includes(find.trim().toLowerCase()));
  const unsent = active?.kind === 'text' && !chat.ready.text;

  // Messages grouped under day headings.
  const rows: ReactNode[] = []; let lastDay = '';
  for (const m of messages) {
    const d = new Date(m.created_at).toDateString();
    if (d !== lastDay) { rows.push(<div key={'d' + d} className="chat-day"><span>{dayLabel(m.created_at)}</span></div>); lastDay = d; }
    if (m.via === 'system') { rows.push(<div key={m.id} className="chat-note">{m.body} <span>{clock(m.created_at)}</span></div>); continue; }
    const mineMsg = m.sender_id === me;
    rows.push(
      <div key={m.id} className={'chat-msg' + (mineMsg ? ' chat-msg--me' : '')}>
        {!mineMsg && <span className="dr-avatar chat-av" aria-hidden="true">{initials(m.sender_name)}</span>}
        <div className="chat-bubble">
          <div className="chat-meta"><b>{mineMsg ? 'You' : m.sender_name}</b><span>{clock(m.created_at)}</span>
            {m.via === 'text_out' && <span className="chat-tag">sent as a text</span>}{m.via === 'text_in' && <span className="chat-tag">text reply</span>}</div>
          {m.body && <div className="chat-text"><Body text={m.body} /></div>}
          {m.file_path && <Attachment path={m.file_path} name={m.file_name} />}
        </div>
      </div>);
  }

  return (
    <div className={'chat' + (threadId ? ' chat--open' : '')}>
      <aside className="chat-side card" aria-label="Conversations">
        <div className="chat-side__head">
          <div><span className="pm-crumb">{orgName}</span><h1>Messages</h1></div>
          <button className="btn primary sm" onClick={() => setModal('new')}>New message</button>
        </div>
        <input className="chat-find" type="search" placeholder="Find a conversation" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a conversation" />
        {alerts === 'default' && <button type="button" className="chat-alerts" onClick={askAlerts}>Turn on desktop alerts for new messages</button>}
        <div className="chat-list">
          {threads === null && <p className="muted small chat-pad">Loading…</p>}
          {threads?.length === 0 && <p className="muted small chat-pad">No conversations yet. Pick <b>New message</b> to start one with someone in your company.</p>}
          {shown.map((t) => {
            const o = t.kind === 'direct' ? byId.get(t.people.find((p) => p.user_id !== me)?.user_id ?? '') : undefined;
            return (
              <button key={t.id} type="button" className={'chat-row' + (t.id === threadId ? ' on' : '') + (t.unread ? ' unread' : '')} onClick={() => navigate(`/org/${orgId}/chat/${t.id}`)}>
                <span className="chat-row__av">
                  <span className="dr-avatar" aria-hidden="true">{t.kind === 'group' ? '#' : t.kind === 'text' ? '✆' : initials(titleOf(t))}</span>
                  {o && <span className={dotClass(o)} title={presenceText(o)} />}
                </span>
                <span className="chat-row__main">
                  <span className="chat-row__top"><b>{titleOf(t)}</b><small>{t.last ? ago(t.last_message_at) : ''}</small></span>
                  <span className="chat-row__last">{t.kind === 'text' && <em>Text · </em>}{t.last ? ((t.last.sender_id === me ? 'You: ' : t.kind === 'group' && t.last.via !== 'system' ? t.last.sender_name.split(' ')[0] + ': ' : '') + (t.last.body || t.last.file_name || '')) : 'No messages yet'}</span>
                </span>
                {t.unread > 0 && <span className="chat-count" aria-label={`${t.unread} unread`}>{t.unread > 99 ? '99+' : t.unread}</span>}
                {t.muted && <span className="chat-muted" title="Muted" aria-label="Muted">🔕</span>}
              </button>);
          })}
        </div>
      </aside>

      <section className="chat-main card" aria-label="Conversation">
        {!active && (
          <div className="chat-empty">
            {threadId && threads !== null ? <p>This conversation is not available.</p> : (
              <>
                <h2>Message your team</h2>
                <p className="muted">Send a message to one person, start a group for a crew or a project{canText ? ', or send a text message to someone in the field' : ''}.</p>
                <button className="btn primary" onClick={() => setModal('new')}>New message</button>
              </>)}
          </div>)}
        {active && (
          <>
            <header className="chat-head">
              <button type="button" className="btn sm chat-back" onClick={() => navigate(`/org/${orgId}/chat`)} aria-label="Back to conversations">←</button>
              <div className="chat-head__who">
                <h2>{titleOf(active)}</h2>
                <span className="small muted">
                  {active.kind === 'direct' && other && <><span className={dotClass(other)} /> {presenceText(other)}</>}
                  {active.kind === 'group' && <>{active.people.length} people: {active.people.map((p) => p.user_id === me ? 'you' : p.name).join(', ')}</>}
                  {active.kind === 'text' && <>Text messages to the number ending {active.sms_phone?.slice(-4)}. Replies come back here.</>}
                </span>
              </div>
              <details className="user-menu chat-menu">
                <summary className="btn sm" aria-label="Conversation options">Options</summary>
                <div className="user-menu__pop card" onClick={(e) => { if ((e.target as HTMLElement).closest('button')) (e.currentTarget.parentElement as HTMLDetailsElement).open = false; }}>
                  {active.kind !== 'direct' && <button type="button" onClick={() => setModal('add')}>Add people</button>}
                  <button type="button" onClick={() => mute(active)}>{active.muted ? 'Turn alerts back on' : 'Mute this conversation'}</button>
                  <button type="button" onClick={() => transcript(active)}>Download this conversation</button>
                  {isAdmin && active.kind === 'group' && active.project_id && <button type="button" onClick={() => projectExport(active)}>Download all chat for this project</button>}
                  {active.kind !== 'direct' && <button type="button" onClick={() => leave(active)}>Leave</button>}
                </div>
              </details>
            </header>
            <div className="chat-scroll" aria-live="polite">
              {loadingThread && <p className="muted small chat-pad">Loading…</p>}
              {!loadingThread && messages.length === 0 && <p className="muted small chat-pad">No messages yet. Say hello.</p>}
              {rows}
              <div ref={endRef} />
            </div>
            {active.kind === 'direct' && other && other.status === 'dnd' && <p className="chat-hint">{other.name} has notifications silenced. They will see this when they are back.</p>}
            {active.kind === 'direct' && other && !other.online && other.status !== 'dnd' && <p className="chat-hint">{other.name} is offline.{chat.ready.email ? ' They will get an email about your message.' : ' They will see your message when they next open Draco.'}</p>}
            {unsent && <p className="chat-hint chat-hint--warn">Text messaging is not switched on for Draco yet, so texts cannot be sent from here.</p>}
            {err && <p className="error small chat-pad" role="alert">{err}</p>}
            <form className="chat-compose" onSubmit={send}>
              {active.kind !== 'text' && (
                <>
                  <input ref={fileRef} type="file" hidden onChange={(e) => attach(e.target.files?.[0])} />
                  <button type="button" className="btn chat-attach" disabled={busy} onClick={() => fileRef.current?.click()} title="Attach a photo or file" aria-label="Attach a photo or file">📎</button>
                </>)}
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={1} maxLength={active.kind === 'text' ? 600 : 4000} disabled={unsent}
                placeholder={active.kind === 'text' ? `Text ${titleOf(active)}` : `Message ${titleOf(active)}`} aria-label="Message"
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
              <button className="btn primary" disabled={busy || !draft.trim() || unsent}>{active.kind === 'text' ? 'Send text' : 'Send'}</button>
            </form>
            {active.kind === 'text' && <p className="small muted chat-pad">{draft.length}/600 characters. The first text says it is from {orgName} and how to opt out.</p>}
          </>)}
      </section>

      {modal === 'new' && <NewChat orgId={orgId} me={me} people={people} canText={canText} textReady={chat.ready.text} onClose={() => setModal(null)}
        onOpen={(id) => { setModal(null); loadThreads(); navigate(`/org/${orgId}/chat/${id}`); }} />}
      {modal === 'add' && active && <AddPeople thread={active} people={people} onClose={() => setModal(null)} onDone={() => { setModal(null); loadThreads(); }} />}
    </div>
  );
}

function PersonLine({ p }: { p: ChatPerson }) {
  return (<><span className="chat-row__av"><span className="dr-avatar" aria-hidden="true">{initials(p.name)}</span><span className={dotClass(p)} /></span>
    <span className="chat-row__main"><span className="chat-row__top"><b>{p.name}</b></span><span className="chat-row__last">{presenceText(p)}</span></span></>);
}

function NewChat({ orgId, me, people, canText, textReady, onClose, onOpen }: {
  orgId: string; me: string; people: ChatPerson[]; canText: boolean; textReady: boolean; onClose: () => void; onOpen: (id: string) => void;
}) {
  const [tab, setTab] = useState<'person' | 'group' | 'text'>('person');
  const [q, setQ] = useState('');
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [project, setProject] = useState('');
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [texts, setTexts] = useState<TextPerson[] | null>(null);
  const [err, setErr] = useState('');
  const others = people.filter((p) => p.user_id !== me && (!q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())));

  useEffect(() => {
    if (tab === 'group' && !projects.length) supabase.from('projects').select('id, number, name').eq('org_id', orgId).order('number', { ascending: false }).then(({ data }) => setProjects((data as ProjectRow[] | null) ?? []));
    if (tab === 'text' && texts === null) supabase.rpc('chat_text_people', { p_org: orgId }).then(({ data }) => setTexts(((data as TextPerson[] | null) ?? []).sort((a, b) => a.name.localeCompare(b.name))));
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  async function direct(user: string) {
    const { data, error } = await supabase.rpc('chat_open_direct', { p_org: orgId, p_user: user });
    if (error) setErr(errorText(error)); else onOpen(data as string);
  }
  async function group(e: FormEvent) {
    e.preventDefault(); setErr('');
    const { data, error } = await supabase.rpc('chat_create_group', { p_org: orgId, p_title: title, p_users: [...picked], p_project: project || null });
    if (error) setErr(errorText(error)); else onOpen(data as string);
  }
  async function text(emp: string) {
    const { data, error } = await supabase.rpc('chat_open_text', { p_org: orgId, p_employee: emp });
    if (error) setErr(errorText(error)); else onOpen(data as string);
  }
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <Modal title="New message" onClose={onClose}>
      <div className="chat-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'person'} className={tab === 'person' ? 'on' : ''} onClick={() => setTab('person')}>One person</button>
        <button role="tab" aria-selected={tab === 'group'} className={tab === 'group' ? 'on' : ''} onClick={() => setTab('group')}>Group</button>
        {canText && <button role="tab" aria-selected={tab === 'text'} className={tab === 'text' ? 'on' : ''} onClick={() => setTab('text')}>Text message</button>}
      </div>
      {err && <p className="error small" role="alert">{err}</p>}
      {tab !== 'text' && <input className="chat-find" type="search" placeholder="Find someone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find someone" autoFocus />}

      {tab === 'person' && (
        <div className="chat-pick">
          {others.length === 0 && <p className="muted small">{people.length <= 1 ? 'You are the only person in this company so far. Invite people from Members.' : 'Nobody matches.'}</p>}
          {others.map((p) => <button key={p.user_id} type="button" className="chat-row" onClick={() => direct(p.user_id)}><PersonLine p={p} /></button>)}
        </div>)}

      {tab === 'group' && (
        <form className="pm-form" onSubmit={group}>
          <label className="w6">Group name<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required placeholder="e.g. Unit 2 piping crew" /></label>
          <label className="w6">Project (optional)
            <select value={project} onChange={(e) => setProject(e.target.value)}><option value="">Not tied to a project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{[p.number, p.name].filter(Boolean).join(' ')}</option>)}</select></label>
          <div className="w12 chat-pick">
            {others.map((p) => (
              <label key={p.user_id} className={'chat-row chat-row--check' + (picked.has(p.user_id) ? ' on' : '')}>
                <input type="checkbox" checked={picked.has(p.user_id)} onChange={() => toggle(p.user_id)} /><PersonLine p={p} /></label>))}
          </div>
          <p className="w12 small muted">A group tied to a project is part of that project's record. Messages cannot be edited or deleted.</p>
          <div className="w12 row"><button className="btn primary" disabled={picked.size === 0}>Start group{picked.size ? ` with ${picked.size}` : ''}</button><button type="button" className="btn" onClick={onClose}>Close</button></div>
        </form>)}

      {tab === 'text' && (
        <div>
          <p className="small muted">Sends a normal text message to the mobile number on the person's employee record. They do not need a Draco login, and their replies come back here.</p>
          {!textReady && <p className="chat-hint chat-hint--warn">Text messaging is not switched on for Draco yet. You can set up the conversation now; sending starts when it is switched on.</p>}
          <div className="chat-pick">
            {texts === null && <p className="muted small">Loading…</p>}
            {texts?.length === 0 && <p className="muted small">No active employees have a mobile number on file. Add one to the employee record first.</p>}
            {texts?.map((t) => (
              <button key={t.employee_id} type="button" className="chat-row" disabled={t.opted_out} onClick={() => text(t.employee_id)}>
                <span className="chat-row__av"><span className="dr-avatar" aria-hidden="true">{initials(t.name)}</span></span>
                <span className="chat-row__main"><span className="chat-row__top"><b>{t.name}</b></span>
                  <span className="chat-row__last">{[t.craft, `number ending ${t.phone_tail}`].filter(Boolean).join(' · ')}{t.opted_out ? ' · opted out of texts' : ''}</span></span>
              </button>))}
          </div>
        </div>)}
    </Modal>
  );
}

function AddPeople({ thread, people, onClose, onDone }: { thread: ChatThread; people: ChatPerson[]; onClose: () => void; onDone: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const inIt = new Set(thread.people.map((p) => p.user_id));
  const rest = people.filter((p) => !inIt.has(p.user_id) && (thread.kind !== 'text' || ['owner', 'admin', 'manager'].includes(p.role)));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function save(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.rpc('chat_add_people', { p_thread: thread.id, p_users: [...picked] });
    if (error) setErr(errorText(error)); else onDone();
  }
  return (
    <Modal title="Add people" onClose={onClose}>
      <form className="pm-form" onSubmit={save}>
        {err && <p className="error small w12" role="alert">{err}</p>}
        <p className="w12 small muted">People you add can read the earlier messages in this conversation.{thread.kind === 'text' ? ' Only managers and admins can be added to a text conversation.' : ''}</p>
        <div className="w12 chat-pick">
          {rest.length === 0 && <p className="muted small">Everyone is already in this conversation.</p>}
          {rest.map((p) => (
            <label key={p.user_id} className={'chat-row chat-row--check' + (picked.has(p.user_id) ? ' on' : '')}>
              <input type="checkbox" checked={picked.has(p.user_id)} onChange={() => toggle(p.user_id)} /><PersonLine p={p} /></label>))}
        </div>
        <div className="w12 row"><button className="btn primary" disabled={picked.size === 0}>Add</button><button type="button" className="btn" onClick={onClose}>Close</button></div>
      </form>
    </Modal>
  );
}

/** The status picker in the top bar. */
export function StatusMenu() {
  const chat = useChat();
  const [minutes, setMinutes] = useState('60');
  const set = (s: 'available' | 'meeting' | 'dnd' | 'away') => chat.setStatus(s, s === 'available' || minutes === '' ? null : Number(minutes)).catch(() => { /* stays as it was */ });
  return (
    <details className="user-menu chat-status">
      <summary aria-label={`Your status: ${STATUS_LABEL[chat.status]}`} title="Set your status">
        <span className={`chat-dot chat-dot--${chat.status}`} /><span className="hide-sm small">{STATUS_LABEL[chat.status]}</span>
      </summary>
      <div className="user-menu__pop card" onClick={(e) => { if ((e.target as HTMLElement).closest('button')) (e.currentTarget.parentElement as HTMLDetailsElement).open = false; }}>
        <div className="user-menu__who"><strong>Your status</strong>
          {chat.until && chat.status !== 'available' && <span className="small muted">Until {new Date(chat.until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>}</div>
        {(['available', 'meeting', 'dnd', 'away'] as const).map((s) => (
          <button key={s} type="button" onClick={() => set(s)} className={chat.status === s ? 'on' : ''}>
            <span className={`chat-dot chat-dot--${s}`} /> {STATUS_LABEL[s]}{s === 'dnd' && <small className="muted"> · notifications silenced</small>}
          </button>))}
        <label className="chat-status__for small muted">For
          <select className="dr-select" value={minutes} onChange={(e) => setMinutes(e.target.value)} onClick={(e) => e.stopPropagation()}>
            <option value="30">30 minutes</option><option value="60">1 hour</option><option value="120">2 hours</option><option value="480">8 hours</option><option value="">until I change it</option>
          </select></label>
      </div>
    </details>
  );
}
