import React, { useState, useCallback, useEffect } from "react";
import { Loader2, Check, Copy, X, Users, AlertCircle, ChevronDown } from "lucide-react";
import MeetLinkCard from "./MeetLinkCard";

/**
 * "Open meetings": links the host sent that are still waiting. The host sees
 * who answered and how many marked each time, and can set the meeting now
 * (even if not everyone answered, or on a time that is busy in their
 * calendar, after a second confirm), or close the link.
 */
export default function OpenMeetings({ lang, apiBase, authHeaders, formatPicked, onBooked, onSuggestNew }) {
  const L = (he, en) => (lang === 'he' ? he : en);
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(true);
  const [busyKey, setBusyKey] = useState(null);      // `${bookingId}:${index}` or `${bookingId}:cancel` while working
  const [ask, setAsk] = useState(null);              // { item, time, kind: 'set' | 'cancel', busy?: bool }
  const [error, setError] = useState(null);          // { bookingId, text }
  const [booked, setBooked] = useState(null);        // { text, meetLink }
  const [copied, setCopied] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/booking-links/pending`, { headers: authHeaders(), credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      // not signed in / offline: nothing to show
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
  };

  const book = async (item, time, allowBusy) => {
    setBusyKey(`${item.bookingId}:${time.index}`);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/api/booking-links/${item.bookingId}/choose`, {
        method: "POST",
        headers: authHeaders(),
        credentials: "include",
        body: JSON.stringify({ slotIndex: time.index, allowBusy: !!allowBusy })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === 'busy') {
        // Became busy since the list loaded: ask the busy question.
        setAsk({ item, time, kind: 'set', busy: true });
        return;
      }
      if (!res.ok) throw new Error(data.error || L('לא הצלחנו לקבוע את הזמן', 'Could not book this time'));
      const who = item.names && item.names.length ? item.names.join(', ') : '';
      setBooked({
        text: L(`נקבע: ${item.subject}${who ? ` עם ${who}` : ''}, ${label(time)}`, `Booked: ${item.subject}${who ? ` with ${who}` : ''}, ${label(time)}`),
        meetLink: data.googleCalendar && data.googleCalendar.meetLink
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

  if (!items.length && !booked) return null;

  const statusLine = (item) => {
    if (oneOnOne(item) && !item.responded && item.declines && item.declines.length) {
      return L(`${item.declines[0].name}: אף זמן לא מתאים.`, `${item.declines[0].name}: none of the times suit.`);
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
    const missing = !oneOnOne(item) && item.responded < item.groupSize;
    const notAll = !oneOnOne(item) && item.responded > 0 && time.votes < item.responded;
    const notes = [];
    if (ask.busy) notes.push(L('הזמן הזה תפוס ביומן שלך. הפגישה תיכנס ליומן בכל זאת, על מה שכבר יש שם.', 'This time is busy in your calendar. The meeting will be added anyway, on top of what is there.'));
    if (missing) notes.push(L(`רק ${item.responded} מתוך ${item.groupSize} ענו. מי שלא ענה לא יקבל הזמנה, שלח/י לו את הפרטים בעצמך.`, `Only ${item.responded} of ${item.groupSize} answered. Those who didn't answer won't get an invite: send them the details yourself.`));
    if (notAll) notes.push(L(`לא כל מי שענה סימן את הזמן הזה (${time.votes} מתוך ${item.responded}).`, `Not everyone who answered marked this time (${time.votes} of ${item.responded}).`));
    const warn = notes.length > 0;
    return (
      <div className={`mt-2 rounded-lg border p-2.5 text-xs ${warn ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-blue-200 bg-white text-blue-900'}`}>
        <p className="font-semibold mb-1">{L(`לקבוע את "${item.subject}" ל${label(time)}?`, `Set "${item.subject}" for ${label(time)}?`)}</p>
        {notes.map((n, i) => <p key={i} className="flex gap-1 mb-1"><AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" /><span>{n}</span></p>)}
        <div className="flex gap-2 mt-2">
          <button type="button" disabled={working} onClick={() => book(item, time, ask.busy)}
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
                    {times.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {times.map(time => {
                          const isBusy = time.busy && !time.offeredBusy;
                          const tone = isBusy
                            ? 'border-amber-300 bg-amber-50 text-amber-900'
                            : time.everyone && !oneOnOne(item)
                              ? 'border-green-300 bg-green-50 text-green-800'
                              : 'border-blue-300 bg-white text-blue-800';
                          return (
                            <button key={time.index} type="button" onClick={() => onTime(item, time)} disabled={!!busyKey}
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-semibold disabled:opacity-60 ${tone}`}>
                              {label(time)}
                              {!oneOnOne(item) && <span className="opacity-70">· {time.votes}/{item.responded}</span>}
                              {isBusy && <span className="opacity-80">· {L('תפוס', 'busy')}</span>}
                            </button>
                          );
                        })}
                      </div>
                    ) : item.responded === 0 ? (
                      <p className="text-[11px] text-slate-400 mt-1">{L(`הוצעו ${item.times.length} זמנים. אפשר לקבוע כשמישהו יענה.`, `${item.times.length} times offered. You can set it once someone answers.`)}</p>
                    ) : null}
                    {!oneOnOne(item) && item.responded > 0 && item.responded < item.groupSize && (
                      <p className="text-[11px] text-slate-500 mt-1.5">{L('לא צריך לחכות לכולם: אפשר לבחור זמן עכשיו ולסגור את הפגישה.', "No need to wait for everyone: pick a time now to close the meeting.")}</p>
                    )}
                    {item.declines && item.declines.length > 0 && (
                      <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700" data-testid="declines">
                        {item.declines.map((d, i) => (
                          <p key={i} className="mb-1 last:mb-0">
                            <span className="font-semibold">{d.name}</span> {L('אמר/ה שאף זמן לא מתאים', 'said none of the times suit')}
                            {d.note ? <span>: "{d.note}"</span> : null}
                          </p>
                        ))}
                        {onSuggestNew && (
                          <button type="button" onClick={() => onSuggestNew(item)}
                            className="mt-1.5 inline-flex items-center rounded-full bg-blue-600 text-white px-3 py-1.5 font-semibold">
                            {L('להציע זמנים חדשים', 'Suggest new times')}
                          </button>
                        )}
                      </div>
                    )}
                    {askBox(item)}
                    {error && error.bookingId === item.bookingId && <p className="text-xs text-red-600 mt-1.5">{error.text}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
