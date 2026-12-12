import React, { useState, useEffect, useCallback } from "react";
import { Loader2, ChevronDown, Users, Mail, Check, Link2, X } from "lucide-react";
import MeetLinkCard from "./MeetLinkCard";

const pad = (n) => String(n).padStart(2, '0');

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// state -> [Hebrew, English, chip classes]
const STATES = {
  answered: ['ענו לך. צריך לבחור זמן', 'Answered, pick a time', 'bg-amber-100 text-amber-800'],
  waiting: ['מחכה לתשובה', 'Waiting for an answer', 'bg-blue-100 text-blue-800'],
  declined: ['אף זמן לא התאים', 'No time suited', 'bg-rose-100 text-rose-800'],
  set: ['נקבעה', 'Set', 'bg-green-100 text-green-800'],
  closed: ['נסגרה', 'Closed', 'bg-slate-100 text-slate-600']
};

const RESPONSES = {
  yes: ['מגיע/ה', 'Coming', 'text-green-700'],
  no: ['לא מגיע/ה', 'Not coming', 'text-rose-700'],
  maybe: ['אולי', 'Maybe', 'text-amber-700'],
  pending: ['עוד לא ענה/תה', 'No answer yet', 'text-slate-500']
};

/**
 * "My meetings": everything the user started, grouped by what needs doing,
 * each row opening into its details and, for known-time invites, who
 * confirmed on the invite page.
 */
export default function MyMeetings({ lang, apiBase, authHeaders, formatPicked, onManage }) {
  const L = (he, en) => (lang === 'he' ? he : en);
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);
  const [openKey, setOpenKey] = useState(null);
  const [showPast, setShowPast] = useState(false);
  const [copied, setCopied] = useState(null);
  const [closing, setClosing] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/invites/mine`, { headers: authHeaders(), credentials: "include" });
      if (!res.ok) throw new Error('load');
      const data = await res.json();
      setItems(Array.isArray(data.items) ? data.items : []);
      setFailed(false);
    } catch {
      setFailed(true);
      setItems(prev => prev || []);
    }
  }, [apiBase, authHeaders]);
  useEffect(() => { load(); }, [load]);

  const today = localToday();
  const when = (m) => (m.date && m.startMin !== null && m.startMin !== undefined ? formatPicked({ date: m.date, start: m.startMin }) : null);
  const isPastSet = (m) => m.state === 'set' && m.date && m.date < today;

  const list = items || [];
  const byTime = (a, b) => (a.date || '9').localeCompare(b.date || '9') || (a.startMin || 0) - (b.startMin || 0);
  const attention = list.filter(m => m.state === 'answered');
  const waiting = list.filter(m => m.state === 'waiting');
  const upcoming = list.filter(m => m.state === 'set' && !isPastSet(m)).sort(byTime);
  const past = list.filter(m => isPastSet(m) || m.state === 'closed' || m.state === 'declined')
    .sort((a, b) => byTime(b, a));

  const toggle = (m) => setOpenKey(openKey === m.key ? null : m.key);

  const copy = async (m) => {
    try {
      const base = typeof window !== 'undefined' ? window.location.origin : '';
      await navigator.clipboard.writeText(`${base}/book/${m.id}`);
      setCopied(m.key);
      setTimeout(() => setCopied(null), 1500);
    } catch { /* clipboard blocked */ }
  };

  const closeLink = async (m) => {
    setClosing(m.key);
    try {
      const res = await fetch(`${apiBase}/api/booking-links/${m.id}/cancel`, { method: "POST", headers: authHeaders(), credentials: "include" });
      if (res.ok) await load();
    } finally {
      setClosing(null);
    }
  };

  const detail = (m) => {
    const lines = [];
    if (m.kind === 'link' && m.groupSize > 1 && m.state !== 'set' && m.state !== 'closed') {
      lines.push(L(`${m.responded} מתוך ${m.groupSize} ענו`, `${m.responded} of ${m.groupSize} answered`));
    }
    if (m.who && m.who.length) lines.push(m.state === 'set' && m.kind === 'link'
      ? L(`אישר/ו באפליקציה: ${m.who.join(', ')}`, `Confirmed in the app: ${m.who.join(', ')}`)
      : `${m.state === 'set' ? L('עם', 'With') : L('ענו', 'Answered')}: ${m.who.join(', ')}`);
    if (m.declinedBy && m.declinedBy.length) lines.push(L(`אף זמן לא התאים ל${m.declinedBy.join(', ')}`, `No time suited ${m.declinedBy.join(', ')}`));
    if (m.kind === 'mutual' && m.state === 'waiting') lines.push(m.isHost ? L('מחכה שהחבר יאשר לבדוק את היומן שלו', 'Waiting for your friend to allow the calendar check') : L('ביקשו ממך לאשר', 'Waiting for your OK'));
    if (m.kind === 'mutual' && m.state === 'declined') lines.push(L('החבר לא אישר', 'Your friend did not allow it'));
    return (
      <div className="mt-2 border-t border-slate-100 pt-2 space-y-2 text-xs text-slate-600">
        {lines.map((l, i) => <p key={i}>{l}</p>)}
        {m.durationMin ? <p>{L(`משך: ${m.durationMin} דק׳`, `Length: ${m.durationMin} min`)}</p> : null}
        {m.emails && m.emails.length > 0 && (
          <p className="flex items-start gap-1"><Mail className="w-3.5 h-3.5 shrink-0 mt-px" /><span dir="ltr" className="break-all">{L('הזמנה נשלחה אל: ', 'Invite sent to: ')}{m.emails.join(', ')}</span></p>
        )}
        {m.kind === 'invite' && (
          <div data-testid="guest-answers">
            {m.answers && m.answers.length > 0
              ? <ul className="space-y-0.5">{m.answers.map(a => {
                  const r = RESPONSES[a.response] || RESPONSES.pending;
                  return <li key={a.name} className="flex justify-between gap-2"><span className="truncate">{a.name}</span><span className={`font-semibold shrink-0 ${r[2]}`}>{L(r[0], r[1])}</span></li>;
                })}</ul>
              : <p>{L('עוד אף אחד לא אישר הגעה.', 'Nobody has confirmed yet.')}</p>}
          </div>
        )}
        {m.meetLink && <MeetLinkCard link={m.meetLink} lang={lang} />}
        {m.kind === 'link' && (m.state === 'waiting' || m.state === 'answered' || m.state === 'declined') && (
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" onClick={onManage} className="rounded-full bg-blue-600 text-white px-3 py-1.5 font-semibold">
              {m.state === 'answered' ? L('לבחור זמן', 'Pick a time') : L('לפגישות הפתוחות', 'Open meetings')}
            </button>
            <button type="button" onClick={() => copy(m)} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700">
              {copied === m.key ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Link2 className="w-3.5 h-3.5" />}{L('העתק קישור', 'Copy link')}
            </button>
            <button type="button" disabled={closing === m.key} onClick={() => closeLink(m)} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-60">
              {closing === m.key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}{L('סגור קישור', 'Close link')}
            </button>
          </div>
        )}
      </div>
    );
  };

  const row = (m) => {
    const st = STATES[m.state] || STATES.waiting;
    const isOpen = openKey === m.key;
    const t = when(m);
    return (
      <div key={m.key} className="rounded-xl bg-white border border-slate-200 p-3" data-testid="meeting-row">
        <button type="button" onClick={() => toggle(m)} aria-expanded={isOpen} className="w-full flex items-start justify-between gap-2 text-start">
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-slate-800 truncate">{m.title}</span>
            <span className="block text-xs text-slate-500 mt-0.5">{t || (m.who && m.who.length ? m.who.join(', ') : L('עוד אין זמן', 'No time yet'))}</span>
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${st[2]}`}>{L(st[0], st[1])}</span>
            <ChevronDown className={`w-4 h-4 text-slate-400 transition ${isOpen ? 'rotate-180' : ''}`} />
          </span>
        </button>
        {isOpen && detail(m)}
      </div>
    );
  };

  const section = (title, arr, tone) => arr.length > 0 && (
    <div className="mb-4" key={title}>
      <p className={`text-xs font-bold mb-1.5 ${tone}`}>{title} ({arr.length})</p>
      <div className="space-y-2">{arr.map(row)}</div>
    </div>
  );

  return (
    <div className="px-4 pb-6" data-testid="my-meetings">
      {items === null && <p className="text-sm text-slate-500 flex items-center gap-2 py-6"><Loader2 className="w-4 h-4 animate-spin" />{L('טוען...', 'Loading...')}</p>}
      {failed && <p className="text-sm text-red-600 py-2">{L('לא הצלחנו לטעון את הפגישות. נסו שוב.', 'Could not load your meetings. Try again.')}</p>}
      {items && list.length === 0 && !failed && (
        <div className="text-center text-sm text-slate-500 py-10"><Users className="w-8 h-8 mx-auto mb-2 text-slate-300" />{L('עוד לא תיאמת פגישות. הן יופיעו כאן.', 'No meetings yet. They will show up here.')}</div>
      )}
      {section(L('צריך את תשומת לבך', 'Needs you'), attention, 'text-amber-700')}
      {section(L('מחכות לתשובה', 'Waiting for an answer'), waiting, 'text-blue-700')}
      {section(L('הפגישות שנקבעו', 'Set meetings'), upcoming, 'text-green-700')}
      {past.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowPast(v => !v)} aria-expanded={showPast} className="w-full flex items-center justify-between text-xs font-bold text-slate-500 mb-1.5">
            <span>{L(`עברו וסגורות (${past.length})`, `Past and closed (${past.length})`)}</span>
            <ChevronDown className={`w-4 h-4 transition ${showPast ? 'rotate-180' : ''}`} />
          </button>
          {showPast && <div className="space-y-2">{past.map(row)}</div>}
        </div>
      )}
    </div>
  );
}
