import React, { useState, useCallback, useEffect } from "react";
import { Loader2, Check, Copy, X, Users, AlertCircle, ChevronDown, CalendarCheck, Mail } from "lucide-react";
import MeetLinkCard from "./MeetLinkCard";
import { calendarEvent } from "./AddToCalendar";
import { googleCalendarUrl } from "../utils/businessTime";

/**
 * "Open meetings": links the host sent that are still waiting. The host sees
 * who answered and how many marked each time, and can set the meeting now
 * (even if not everyone answered, or on a time that is busy in their
 * calendar, after a second confirm), or close the link.
 */
export default function OpenMeetings({ lang, apiBase, authHeaders, formatPicked, onBooked, onSuggestNew }) {
  const L = (he, en) => (lang === 'he' ? he : en);
  const [items, setItems] = useState([]);
  const [upcoming, setUpcoming] = useState([]);    // meetings already set, still ahead
  const [upcomingOpen, setUpcomingOpen] = useState(true);
  const [open, setOpen] = useState(true);
  const [busyKey, setBusyKey] = useState(null);      // `${bookingId}:${index}` or `${bookingId}:cancel` while working
  const [ask, setAsk] = useState(null);              // { item, time, kind: 'set' | 'cancel', busy?: bool }
  const [error, setError] = useState(null);          // { bookingId, text }
  const [booked, setBooked] = useState(null);        // { text, meetLink }
  const [copied, setCopied] = useState(null);
  const [moreOpen, setMoreOpen] = useState({});      // bookingId -> 'other times' expanded
  const [dayPick, setDayPick] = useState({});        // bookingId -> chosen ISO date in the grid

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/booking-links/pending`, { headers: authHeaders(), credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      // not signed in / offline: nothing to show
    }
    try {
      const res = await fetch(`${apiBase}/api/booking-links/upcoming`, { headers: authHeaders(), credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      setUpcoming(Array.isArray(data.items) ? data.items : []);
    } catch {
      // older server / offline: just no "set meetings" list
    }
  }, [apiBase, authHeaders]);
  useEffect(() => { load(); }, [load]);

  const label = (time) => formatPicked({ date: time.date, start: time.hour * 60 + time.minute });
  const oneOnOne = (item) => (item.groupSize || 1) <= 1;

  // Which times the host can tap. One-on-one: the times the friend marked.
  // Group: every time still ahead, once at least one person answered.
  const choosable = (item) => {
    if (!item.responded) return [];
    return oneOnOne(item) ? item.times.filter(t => t.votes > 0) : item.times;
  };

  // A tap on a time: ask again when something is off (busy, not everyone answered).
  const onTime = (item, time) => {
    setError(null);
    setBooked(null);
    setAsk({ item, time, kind: 'set', busy: time.busy && !time.offeredBusy });
    // (a time held by another link is shown as a warning in the ask box)
  };

  // A time a friend suggested instead ("none of these, but these work").
  const proposalKey = (d, p) => `p:${d.key}:${p.date}:${p.hour}:${p.minute}`;
  const onProposal = (item, decline, p) => {
    setError(null);
    setBooked(null);
    setAsk({ item, kind: 'set', decline, time: { ...p, index: proposalKey(decline, p) }, busy: !!(p.busy || p.heldBy) });
  };

  const book = async (item, time, allowBusy, decline) => {
    setBusyKey(`${item.bookingId}:${time.index}`);
    setError(null);
    try {
      const res = await fetch(decline
        ? `${apiBase}/api/booking-links/${item.bookingId}/accept-proposal`
        : `${apiBase}/api/booking-links/${item.bookingId}/choose`, {
        method: "POST",
        headers: authHeaders(),
        credentials: "include",
        body: JSON.stringify(decline
          ? { declineKey: decline.key, date: time.date, hour: time.hour, minute: time.minute, allowBusy: !!allowBusy }
          : { slotIndex: time.index, allowBusy: !!allowBusy })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === 'busy') {
        // Became busy since the list loaded: ask the busy question.
        setAsk({ item, time, kind: 'set', busy: true, decline });
        return;
      }
      if (!res.ok) throw new Error(data.error || L('לא הצלחנו לקבוע את הזמן', 'Could not book this time'));
      const who = decline ? [decline.name, ...(item.groupSize > 1 ? item.names || [] : [])].join(', ') : item.names && item.names.length ? item.names.join(', ') : '';
      const meetLink = data.googleCalendar && data.googleCalendar.meetLink;
      // Who never got an invite (didn't answer): the host forwards them the details.
      const missing = !decline && !oneOnOne(item) && item.responded < item.groupSize;
      // A plain "add to Google Calendar" link, so they can save it in one tap.
      let calUrl = '';
      try {
        const zone = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
        const ev = calendarEvent({ title: item.subject, date: time.date, startMin: time.hour * 60 + time.minute, durationMin: item.duration, timeZone: zone, meetLink });
        calUrl = ev ? googleCalendarUrl(ev) : '';
      } catch { calUrl = ''; }
      const detailsMsg = L(
        `היי! 👋 נקבעה הפגישה "${item.subject}" (${item.duration} דק׳)\n📅 ${label(time)}${meetLink ? `\n🎥 קישור Google Meet: ${meetLink}` : ''}${calUrl ? `\n➕ להוספה ליומן: ${calUrl}` : ''}\nנתראה! (נקבע ב-CalendAI)`,
        `Hi! 👋 "${item.subject}" is set (${item.duration} min)\n📅 ${label(time)}${meetLink ? `\n🎥 Google Meet: ${meetLink}` : ''}${calUrl ? `\n➕ Add to calendar: ${calUrl}` : ''}\nSee you there! (set with CalendAI)`
      );
      setBooked({
        text: L(`נקבע: ${item.subject}${who ? ` עם ${who}` : ''}, ${label(time)}`, `Booked: ${item.subject}${who ? ` with ${who}` : ''}, ${label(time)}`),
        meetLink,
        shareText: missing ? detailsMsg : null
      });
      setAsk(null);
      if (onBooked) onBooked();
    } catch (err) {
      setError({ bookingId: item.bookingId, text: err.message });
    } finally {
      setBusyKey(null);
      load();
    }
  };

  const cancel = async (item) => {
    setBusyKey(`${item.bookingId}:cancel`);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/api/booking-links/${item.bookingId}/cancel`, {
        method: "POST", headers: authHeaders(), credentials: "include"
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || L('לא הצלחנו לסגור את הקישור', 'Could not close the link'));
      setAsk(null);
    } catch (err) {
      setError({ bookingId: item.bookingId, text: err.message });
    } finally {
      setBusyKey(null);
      load();
    }
  };

  const copyLink = async (item) => {
    try {
      await navigator.clipboard.writeText(item.link);
      setCopied(item.bookingId);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  };

  if (!items.length && !booked && !upcoming.length) return null;

  const statusLine = (item) => {
    if (oneOnOne(item) && !item.responded && item.declines && item.declines.length) {
      const d = item.declines[0];
      if (d.proposals && d.proposals.length) return L(`${d.name}: אף זמן לא התאים, והציע/ה זמנים אחרים.`, `${d.name}: none of the times suit, and suggested others.`);
      return L(`${d.name}: אף זמן לא מתאים.`, `${d.name}: none of the times suit.`);
    }
    if (oneOnOne(item)) {
      if (!item.responded) return L('עוד לא ענו', 'No answer yet');
      const n = item.times.filter(t => t.votes > 0).length;
      return n
        ? L(`${item.names[0]} סימן/ה ${n} זמנים. בחר/י אחד:`, `${item.names[0]} marked ${n} times. Choose one:`)
        : L(`${item.names[0]} ענה/תה, אבל כל הזמנים שסימן/ה כבר עברו.`, `${item.names[0]} answered, but all the times they marked have passed.`);
    }
    if (!item.responded) return L(`עוד אף אחד לא ענה (0 מתוך ${item.groupSize})`, `Nobody answered yet (0 of ${item.groupSize})`);
    return L(`ענו ${item.responded} מתוך ${item.groupSize}: ${item.names.join(', ')}`, `${item.responded} of ${item.groupSize} answered: ${item.names.join(', ')}`);
  };

  const askBox = (item) => {
    if (!ask || ask.item.bookingId !== item.bookingId) return null;
    const working = !!busyKey;
    if (ask.kind === 'cancel') {
      return (
        <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
          <p className="font-semibold mb-2">{L('לסגור את הקישור? מי שיפתח אותו יראה שהוא נסגר.', 'Close this link? Anyone who opens it will see it was closed.')}</p>
          <div className="flex gap-2">
            <button type="button" disabled={working} onClick={() => cancel(item)}
              className="inline-flex items-center gap-1 rounded-full bg-red-600 text-white px-3 py-1.5 font-semibold disabled:opacity-60">
              {busyKey === `${item.bookingId}:cancel` && <Loader2 className="w-3 h-3 animate-spin" />}{L('כן, לסגור', 'Yes, close it')}
            </button>
            <button type="button" disabled={working} onClick={() => setAsk(null)} className="rounded-full bg-white border border-red-200 px-3 py-1.5 font-semibold">{L('לא', 'No')}</button>
          </div>
        </div>
      );
    }
    const { time } = ask;
    const missing = !ask.decline && !oneOnOne(item) && item.responded < item.groupSize;
    const notAll = !ask.decline && !oneOnOne(item) && item.responded > 0 && time.votes < item.responded;
    const notes = [];
    if (time.heldBy && !ask.decline) {
      const h = time.heldBy;
      notes.push(L(`${(h.names || []).join(', ')} סימן/ה את הזמן הזה ב"${h.subject}". אם תקבע/י כאן, הוא לא יהיה פנוי שם.`, `${(h.names || []).join(', ')} marked this time for "${h.subject}". Set it here and it won't be free there.`));
    } else if (ask.decline && time.heldBy) {
      notes.push(L('מישהו אחר כבר סימן את הזמן הזה בתיאום אחר שלך.', 'Someone already marked this time in another of your meetings.'));
    }
    if (ask.decline && !oneOnOne(item) && item.responded > 0) {
      notes.push(L(`${item.names.join(', ')} לא סימנו את הזמן הזה, אבל יקבלו הזמנה.`, `${item.names.join(', ')} didn't mark this time but will be invited.`));
    }
    if (ask.busy && !time.heldBy) notes.push(L('הזמן הזה תפוס ביומן שלך. הפגישה תיכנס ליומן בכל זאת, על מה שכבר יש שם.', 'This time is busy in your calendar. The meeting will be added anyway, on top of what is there.'));
    if (missing) notes.push(L(`רק ${item.responded} מתוך ${item.groupSize} ענו. מי שלא ענה לא יקבל הזמנה, שלח/י לו את הפרטים בעצמך.`, `Only ${item.responded} of ${item.groupSize} answered. Those who didn't answer won't get an invite: send them the details yourself.`));
    if (notAll) notes.push(L(`לא כל מי שענה סימן את הזמן הזה (${time.votes} מתוך ${item.responded}).`, `Not everyone who answered marked this time (${time.votes} of ${item.responded}).`));
    const warn = notes.length > 0 || (!!time.heldBy && !ask.decline);
    return (
      <div className={`mt-2 rounded-lg border p-2.5 text-xs ${warn ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-blue-200 bg-white text-blue-900'}`}>
        <p className="font-semibold mb-1">{L(`לקבוע את "${item.subject}" ל${label(time)}?`, `Set "${item.subject}" for ${label(time)}?`)}</p>
        {notes.map((n, i) => <p key={i} className="flex gap-1 mb-1"><AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" /><span>{n}</span></p>)}
        <div className="flex gap-2 mt-2">
          <button type="button" disabled={working} onClick={() => book(item, time, ask.busy, ask.decline)}
            className={`inline-flex items-center gap-1 rounded-full text-white px-3 py-1.5 font-semibold disabled:opacity-60 ${warn ? 'bg-amber-600' : 'bg-blue-600'}`}>
            {busyKey === `${item.bookingId}:${time.index}` && <Loader2 className="w-3 h-3 animate-spin" />}
            {warn ? L('כן, לקבוע בכל זאת ולשלוח', 'Yes, set it anyway and send') : L('כן, לקבוע ולשלוח', 'Yes, set it and send')}
          </button>
          <button type="button" disabled={working} onClick={() => setAsk(null)} className="rounded-full bg-white border border-slate-200 px-3 py-1.5 font-semibold text-slate-700">{L('ביטול', 'Cancel')}</button>
        </div>
      </div>
    );
  };

  return (
    <div className="mx-4 mb-2" data-testid="open-meetings">
      {booked && (
        <div className="mb-2 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">
          <p className="flex items-center gap-1.5"><Check className="w-4 h-4 shrink-0" /><span>{booked.text}</span></p>
          {booked.meetLink && <MeetLinkCard link={booked.meetLink} lang={lang} className="mt-2" />}
          {booked.shareText && (
            <div className="mt-2" data-testid="send-details">
              <p className="text-xs text-green-900 mb-1.5">{L('מי שלא ענה לא קיבל הזמנה. שלח/י לו את הפרטים:', "Those who didn't answer got no invite. Send them the details:")}</p>
              <a href={`https://wa.me/?text=${encodeURIComponent(booked.shareText)}`} target="_blank" rel="noopener noreferrer"
                className="flex items-center justify-center rounded-full bg-green-600 text-white px-4 py-2.5 text-sm font-bold">
                {L('שלח את הפרטים בוואטסאפ', 'Send the details on WhatsApp')}
              </a>
            </div>
          )}
        </div>
      )}
      {items.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/60">
          <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
            className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-bold text-blue-900">
            <span className="flex items-center gap-1.5"><Users className="w-4 h-4" />{L(`פגישות פתוחות (${items.length})`, `Open meetings (${items.length})`)}</span>
            <ChevronDown className={`w-4 h-4 transition ${open ? 'rotate-180' : ''}`} />
          </button>
          {open && (
            <div className="px-2 pb-2 space-y-2">
              {items.map(item => {
                const times = choosable(item);
                return (
                  <div key={item.bookingId} className="rounded-lg bg-white border border-blue-100 p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-800 truncate">{item.subject} · {item.duration} {L('דק׳', 'min')}</p>
                        <p className="text-xs text-slate-600 mt-0.5">{statusLine(item)}</p>
                      </div>
                      <div className="flex gap-1 shrink-0">
                        <button type="button" onClick={() => copyLink(item)} title={L('העתק קישור', 'Copy link')} aria-label={L('העתק קישור', 'Copy link')}
                          className="w-7 h-7 rounded-full border border-slate-200 flex items-center justify-center text-slate-500">
                          {copied === item.bookingId ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                        <button type="button" onClick={() => { setError(null); setAsk({ item, kind: 'cancel' }); }} title={L('סגור קישור', 'Close link')} aria-label={L('סגור קישור', 'Close link')}
                          className="w-7 h-7 rounded-full border border-slate-200 flex items-center justify-center text-slate-500">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {times.length > 0 ? (() => {
                      const group = !oneOnOne(item);
                      const best = group ? times.filter(t => t.everyone) : times;
                      const rest = group ? times.filter(t => !t.everyone) : [];
                      const days = [...new Set(rest.map(t => t.date))].sort();
                      const day = days.includes(dayPick[item.bookingId]) ? dayPick[item.bookingId] : days[0];
                      const dayLabel = (iso) => label({ date: iso, hour: 0, minute: 0 }).split(' · ')[0];
                      const timeOnly = (t) => `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;
                      const selected = ask && ask.item.bookingId === item.bookingId && ask.kind === 'set' && !ask.decline ? ask.time.index : null;
                      return (
                        <div className="mt-2">
                          {best.length > 0 && (
                            <div className="rounded-xl border border-green-200 bg-green-50 p-2" data-testid="best-times">
                              <p className="text-[11px] font-bold text-green-800 mb-1.5 flex items-center gap-1">
                                <Check className="w-3.5 h-3.5" />{group ? L('אישרו כולם שענו', 'Everyone who answered marked these') : L('הזמנים ש' + (item.names[0] || 'החבר/ה') + ' סימנ/ה', 'Times marked by ' + (item.names[0] || 'your friend'))}
                              </p>
                              <div className="space-y-1.5">
                                {best.map(time => {
                                  const isBusy = time.busy && !time.offeredBusy;
                                  const isHeld = !!time.heldBy && !time.offeredBusy;
                                  return (
                                    <button key={time.index} type="button" onClick={() => onTime(item, time)} disabled={!!busyKey}
                                      className={`w-full flex items-center justify-between rounded-lg border bg-white px-3 py-2.5 text-sm font-bold disabled:opacity-60 ${selected === time.index ? 'ring-2 ring-blue-500 border-blue-500' : isBusy || isHeld ? 'border-amber-300 text-amber-900' : 'border-green-300 text-slate-800'}`}>
                                      <span>{label(time)}{isBusy && <span className="text-xs font-semibold text-amber-700"> · {L('תפוס', 'busy')}</span>}{!isBusy && isHeld && <span className="text-xs font-semibold text-amber-700"> · {L(`סומן ע״י ${(time.heldBy.names || [])[0] || ''}`, `held by ${(time.heldBy.names || [])[0] || ''}`)}</span>}</span>
                                      {group && <span className="text-xs font-semibold text-green-700">{time.votes}/{item.responded}</span>}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                          {rest.length > 0 && (
                            <div className="mt-2">
                              <button type="button" onClick={() => setMoreOpen(m => ({ ...m, [item.bookingId]: !m[item.bookingId] }))}
                                className="w-full flex items-center justify-between text-xs font-bold text-blue-700 py-1" aria-expanded={!!moreOpen[item.bookingId]}>
                                <span>{L(`עוד ${rest.length} זמנים שסימנו חלק`, `${rest.length} more times some marked`)}</span>
                                <ChevronDown className={`w-4 h-4 transition ${moreOpen[item.bookingId] ? 'rotate-180' : ''}`} />
                              </button>
                              {moreOpen[item.bookingId] && (
                                <div data-testid="other-times">
                                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                                    {days.map(d => {
                                      const inDay = rest.filter(t => t.date === d);
                                      const top = Math.max(...inDay.map(t => t.votes));
                                      return (
                                        <button key={d} type="button" onClick={() => setDayPick(m => ({ ...m, [item.bookingId]: d }))}
                                          className={`shrink-0 rounded-xl border px-2.5 py-1.5 text-center text-[11px] ${d === day ? 'border-blue-500 bg-blue-50 text-blue-700 font-bold' : 'border-slate-200 bg-white text-slate-600'}`}>
                                          {dayLabel(d)}<span className="block text-[10px] opacity-70">{top}/{item.responded}</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                  <div className="grid grid-cols-3 gap-1.5 mt-1.5">
                                    {rest.filter(t => t.date === day).map(time => {
                                      const isBusy = time.busy && !time.offeredBusy;
                                      const isHeld = !!time.heldBy && !time.offeredBusy;
                                      return (
                                        <button key={time.index} type="button" onClick={() => onTime(item, time)} disabled={!!busyKey}
                                          className={`rounded-lg border py-1.5 text-center text-xs font-semibold disabled:opacity-60 ${selected === time.index ? 'ring-2 ring-blue-500 border-blue-500' : isBusy || isHeld ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-800'}`}>
                                          {timeOnly(time)}
                                          <span className="block text-[10px] font-medium opacity-70">{isBusy ? L('תפוס', 'busy') : isHeld ? L('מסומן', 'held') : `${time.votes}/${item.responded}`}</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                          {!(ask && ask.decline) && askBox(item)}
                        </div>
                      );
                    })() : item.responded === 0 ? (
                      <p className="text-[11px] text-slate-400 mt-1">{L(`הוצעו ${item.times.length} זמנים. אפשר לקבוע כשמישהו יענה.`, `${item.times.length} times offered. You can set it once someone answers.`)}</p>
                    ) : null}
                    {!oneOnOne(item) && item.responded > 0 && item.responded < item.groupSize && (
                      <p className="text-[11px] text-slate-500 mt-1.5">{L('לא צריך לחכות לכולם: אפשר לבחור זמן עכשיו ולסגור את הפגישה.', "No need to wait for everyone: pick a time now to close the meeting.")}</p>
                    )}
                    {item.declines && item.declines.length > 0 && (
                      <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700" data-testid="declines">
                        {item.declines.map((d, i) => (
                          <div key={i} className="mb-2 last:mb-0">
                            <p>
                              <span className="font-semibold">{d.name}</span>{' '}
                              {d.proposals && d.proposals.length
                                ? L(`הציע/ה ${d.proposals.length === 1 ? 'זמן אחר' : `${d.proposals.length} זמנים אחרים`}. לחיצה קובעת:`, `suggested ${d.proposals.length === 1 ? 'another time' : `${d.proposals.length} other times`}. Tap to set:`)
                                : L('אמר/ה שאף זמן לא מתאים', 'said none of the times suit')}
                              {d.note ? <span> "{d.note}"</span> : null}
                            </p>
                            {d.proposals && d.proposals.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mt-1.5" data-testid="proposals">
                                {d.proposals.map(p => {
                                  const off = p.busy || p.heldBy;
                                  return (
                                    <button key={proposalKey(d, p)} type="button" onClick={() => onProposal(item, d, p)} disabled={!!busyKey}
                                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-semibold disabled:opacity-60 ${off ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-green-300 bg-white text-green-800'}`}>
                                      {busyKey === `${item.bookingId}:${proposalKey(d, p)}` && <Loader2 className="w-3 h-3 animate-spin" />}
                                      {label(p)}
                                      {off && <span className="opacity-80">· {L('תפוס', 'busy')}</span>}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        ))}
                        {onSuggestNew && (
                          <button type="button" onClick={() => onSuggestNew(item)}
                            className="mt-1.5 inline-flex items-center rounded-full bg-blue-600 text-white px-3 py-1.5 font-semibold">
                            {L('להציע זמנים חדשים', 'Suggest new times')}
                          </button>
                        )}
                      </div>
                    )}
                    {!(times.length > 0) || (ask && ask.decline) ? askBox(item) : null}
                    {error && error.bookingId === item.bookingId && <p className="text-xs text-red-600 mt-1.5">{error.text}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {upcoming.length > 0 && (
        <div className="mt-2 rounded-xl border border-green-200 bg-green-50/60" data-testid="set-meetings">
          <button type="button" onClick={() => setUpcomingOpen(o => !o)} aria-expanded={upcomingOpen}
            className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-bold text-green-900">
            <span className="flex items-center gap-1.5"><CalendarCheck className="w-4 h-4" />{L(`פגישות שנקבעו (${upcoming.length})`, `Set meetings (${upcoming.length})`)}</span>
            <ChevronDown className={`w-4 h-4 transition ${upcomingOpen ? 'rotate-180' : ''}`} />
          </button>
          {upcomingOpen && (
            <div className="px-2 pb-2 space-y-2">
              {upcoming.map(m => (
                <div key={m.bookingId} className="rounded-lg bg-white border border-green-100 p-2.5">
                  <p className="text-sm font-semibold text-slate-800">{m.title}</p>
                  <p className="text-xs text-slate-600 mt-0.5">{formatPicked({ date: m.date, start: m.start })}</p>
                  <p className="text-xs text-slate-500 mt-0.5 flex items-start gap-1">
                    <Mail className="w-3.5 h-3.5 shrink-0 mt-px" />
                    <span>{m.invitedByEmail && m.invitedByEmail.length
                      ? L(`הזמנה נשלחה במייל אל: ${m.invitedByEmail.join(', ')}`, `Email invite sent to: ${m.invitedByEmail.join(', ')}`)
                      : L('לא נשלחה הזמנה במייל (לא השאירו מייל). אפשר לשלוח להם את הפרטים בעצמך.', 'No email invite (no email was left). You can send them the details yourself.')}</span>
                  </p>
                  {m.meetLink && <MeetLinkCard link={m.meetLink} lang={lang} className="mt-2" />}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
