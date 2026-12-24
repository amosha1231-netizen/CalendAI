import React, { useMemo, useState } from "react";
import { Loader2, Send, X, CalendarClock } from "lucide-react";
import { detectContact } from "../utils/contactDetect";
import { getUserTimeZone, isValidTimeZone, zonedTimeToDate } from "../utils/userLocation";

const DAYS_AHEAD = 14;
const STEP = 30;
const PERIODS = [
  { he: 'בוקר', en: 'Morning', from: 7 * 60, to: 12 * 60 },
  { he: 'צהריים', en: 'Afternoon', from: 12 * 60, to: 17 * 60 },
  { he: 'ערב', en: 'Evening', from: 17 * 60, to: 24 * 60 }
];
const MAX_PICKS = 12;

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clock = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

// Friday afternoon and Shabbat are not offered (the server checks it too);
// Saturday only late in the evening, after Shabbat is out all year round.
function dayWindow(date) {
  const dow = date.getDay();
  if (dow === 5) return { from: 7 * 60, to: 14 * 60 + 30 };
  if (dow === 6) return { from: 21 * 60, to: 24 * 60 };
  return { from: 7 * 60, to: 24 * 60 };
}

// A time the friend picked in their own zone → the host's wall clock.
function toHostClock(date, minutes, guestZone, hostZone) {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  if (!isValidTimeZone(hostZone) || hostZone === guestZone) return { date, hour, minute };
  const instant = zonedTimeToDate(date, hour, minute, guestZone);
  if (!instant) return { date, hour, minute };
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: hostZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(instant);
  const get = (t) => (parts.find(p => p.type === t) || {}).value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')), minute: Number(get('minute')) };
}

/**
 * "None of these times suit me": the friend leaves their name, a way to reach
 * them, and picks other times that do work (a day strip + time buttons, no
 * typing), plus an optional note. The sender sees those times in "open
 * meetings" and can set one with a tap. It is not an answer, so the link stays
 * open. Used on the friend's page of a meeting link.
 */
export default function DeclineBox({ isRTL, apiBase, bookingId, hostTimeZone, duration = 30, initialName = "", initialContact = "", onDone }) {
  const L = (he, en) => (isRTL ? he : en);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(initialName);
  const [contact, setContact] = useState(initialContact);
  const [note, setNote] = useState("");
  const [picks, setPicks] = useState([]); // [{ date, start }] in the friend's own zone
  const [dayIndex, setDayIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const guestZone = getUserTimeZone();
  const locale = isRTL ? 'he-IL' : 'en-US';

  const days = useMemo(() => {
    const out = [];
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    for (let i = 0; i < DAYS_AHEAD; i++) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
      out.push(d);
    }
    return out;
  }, []);

  const day = days[dayIndex];
  const dayIso = isoOf(day);
  const nowMin = (() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); })();
  const win = dayWindow(day);
  const times = [];
  for (let m = win.from; m + Math.min(duration, STEP) <= win.to && m < 24 * 60; m += STEP) {
    if (dayIndex === 0 && m <= nowMin) continue;
    if (m + duration > 24 * 60) continue;
    times.push(m);
  }

  const dayLabel = (d, i) => {
    if (i === 0) return L('היום', 'Today');
    if (i === 1) return L('מחר', 'Tomorrow');
    return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(d);
  };
  const pickLabel = (p) => {
    const [y, mo, d] = p.date.split('-').map(Number);
    const date = new Date(y, mo - 1, d);
    return `${new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'numeric' }).format(date)} · ${clock(p.start)}`;
  };
  const isPicked = (start) => picks.some(p => p.date === dayIso && p.start === start);
  const toggle = (start) => {
    setError("");
    setPicks(prev => {
      if (prev.some(p => p.date === dayIso && p.start === start)) return prev.filter(p => !(p.date === dayIso && p.start === start));
      if (prev.length >= MAX_PICKS) return prev;
      return [...prev, { date: dayIso, start }].sort((a, b) => (a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1));
    });
  };
  const countOn = (iso) => picks.filter(p => p.date === iso).length;

  const kind = detectContact(contact).type;
  const canSend = name.trim() && kind && !sending && (picks.length > 0 || note.trim());

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/api/booking/${bookingId}/decline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guestName: name.trim(),
          guestEmail: kind === 'email' ? contact.trim() : '',
          guestPhone: kind === 'phone' ? contact.trim() : '',
          note: note.trim(),
          proposedTimes: picks.map(p => toHostClock(p.date, p.start, guestZone, hostTimeZone))
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || L('לא הצלחנו לשלוח', 'Could not send'));
      if (onDone) onDone({ count: picks.length });
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => { setOpen(true); setName(n => n || initialName); setContact(c => c || initialContact); }}
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-600 hover:bg-slate-50 py-2.5"
        data-testid="decline-open">
        <CalendarClock className="w-4 h-4" />
        {L('אף זמן לא מתאים? להציע זמנים אחרים', 'None of these work? Suggest other times')}
      </button>
    );
  }

  const field = "w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent";
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3" data-testid="decline-box" dir={isRTL ? 'rtl' : 'ltr'}>
      <div>
        <p className="text-sm font-semibold text-slate-800">{L('אילו זמנים כן נוחים לך?', 'Which times do work for you?')}</p>
        <p className="text-xs text-slate-500 mt-0.5">{L('סמנו כמה שרוצים. נשלח אותם, והוא/היא יבחרו אחד בלחיצה.', "Mark as many as you like. We'll send them and they can pick one with a tap.")}</p>
      </div>

      {/* Day strip */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1" role="tablist" aria-label={L('יום', 'Day')}>
        {days.map((d, i) => {
          const active = i === dayIndex;
          const n = countOn(isoOf(d));
          return (
            <button key={i} type="button" role="tab" aria-selected={active} onClick={() => setDayIndex(i)}
              className={`relative shrink-0 w-14 rounded-xl border py-1.5 text-center transition ${active ? 'bg-blue-600 border-blue-600 text-white shadow' : 'bg-white border-slate-200 text-slate-700'}`}>
              <span className="block text-[11px] leading-tight">{dayLabel(d, i)}</span>
              <span className="block text-sm font-bold leading-tight">{d.getDate()}/{d.getMonth() + 1}</span>
              {n > 0 && (
                <span className={`absolute -top-1.5 ${isRTL ? '-left-1.5' : '-right-1.5'} min-w-[18px] h-[18px] rounded-full text-[10px] font-bold flex items-center justify-center px-1 ${active ? 'bg-white text-blue-700' : 'bg-blue-600 text-white'}`}>{n}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Times for that day */}
      <div className="space-y-2">
        {PERIODS.map(per => {
          const list = times.filter(m => m >= per.from && m < per.to);
          if (!list.length) return null;
          return (
            <div key={per.en}>
              <p className="text-[11px] font-semibold text-slate-500 mb-1">{L(per.he, per.en)}</p>
              <div className="grid grid-cols-4 gap-1.5">
                {list.map(m => {
                  const on = isPicked(m);
                  return (
                    <button key={m} type="button" onClick={() => toggle(m)} aria-pressed={on}
                      className={`rounded-lg border py-1.5 text-sm font-medium transition ${on ? 'bg-blue-600 border-blue-600 text-white shadow' : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300'}`}>
                      {clock(m)}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {!times.length && <p className="text-xs text-slate-400 text-center py-2">{L('אין עוד שעות ביום הזה. בחרו יום אחר.', 'No more times on this day. Pick another day.')}</p>}
      </div>

      {picks.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-slate-600 mb-1">{L(`בחרת ${picks.length} זמנים:`, `You picked ${picks.length}:`)}</p>
          <div className="flex flex-wrap gap-1.5">
            {picks.map(p => (
              <button key={`${p.date}-${p.start}`} type="button"
                onClick={() => setPicks(prev => prev.filter(x => !(x.date === p.date && x.start === p.start)))}
                className="inline-flex items-center gap-1 rounded-full bg-blue-50 border border-blue-200 text-blue-800 text-xs font-semibold px-2.5 py-1"
                aria-label={L(`הסר ${pickLabel(p)}`, `Remove ${pickLabel(p)}`)}>
                {pickLabel(p)} <X className="w-3 h-3" />
              </button>
            ))}
          </div>
          {picks.length >= MAX_PICKS && <p className="text-[11px] text-slate-400 mt-1">{L(`עד ${MAX_PICKS} זמנים`, `Up to ${MAX_PICKS} times`)}</p>}
        </div>
      )}

      <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder={L('השם שלך', 'Your name')}
        className={field} dir={isRTL ? 'rtl' : 'ltr'} aria-label={L('השם שלך', 'Your name')} />
      <input type="text" inputMode="email" autoComplete="email" value={contact} onChange={e => setContact(e.target.value)}
        placeholder={isRTL ? '050-1234567 או name@mail.com' : 'name@mail.com or phone'} className={field} dir="ltr"
        aria-label={L('מייל או טלפון', 'Email or phone')} />
      <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={500}
        placeholder={L('הודעה (לא חובה)', 'A note (optional)')}
        className={`${field} resize-none`} dir={isRTL ? 'rtl' : 'ltr'} aria-label={L('הודעה', 'Note')} />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={send} disabled={!canSend}
          className="flex-1 inline-flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white px-4 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-50">
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {picks.length
            ? L(picks.length === 1 ? 'לשלוח את הזמן' : `לשלוח ${picks.length} זמנים`, picks.length === 1 ? 'Send this time' : `Send ${picks.length} times`)
            : L('שליחה', 'Send')}
        </button>
        <button type="button" onClick={() => setOpen(false)} disabled={sending}
          className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 text-slate-600 bg-white">{L('ביטול', 'Cancel')}</button>
      </div>
    </div>
  );
}
