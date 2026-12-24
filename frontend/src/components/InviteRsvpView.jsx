import React, { useState, useEffect } from "react";
import { Loader2, Check, X, HelpCircle, Calendar, Clock, AlertCircle } from "lucide-react";
import MeetLinkCard from "./MeetLinkCard";
import AddToCalendar from "./AddToCalendar";
import AfterBookingCta from "./AfterBookingCta";
import safeStorage from "../utils/safeStorage";

const API_BASE = import.meta.env.VITE_API_URL || "";
const NAME_KEY = 'calendai-rsvp-name';

const toMin = (hhmm) => {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
};

/**
 * Public page a guest opens from a known-time invite: the details, and three
 * answers (coming / not coming / maybe) that the host sees in "my meetings".
 * No account needed.
 */
export default function InviteRsvpView({ token, lang, onClose, isLoggedIn, onSignIn }) {
  const he = lang !== 'en';
  const L = (h, e) => (he ? h : e);
  const [invite, setInvite] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState(() => { try { return safeStorage.getItem(NAME_KEY) || ''; } catch { return ''; } });
  const [sending, setSending] = useState('');
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/invites/public/${encodeURIComponent(token)}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || 'not found');
        setInvite(data.invite);
      } catch {
        if (!cancelled) setLoadError(L('ההזמנה לא נמצאה. אולי הקישור לא שלם.', 'Invite not found. The link may be incomplete.'));
      }
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const send = async (response) => {
    if (!name.trim()) { setError(L('כתבו את שמכם', 'Please write your name')); return; }
    setSending(response);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/api/invites/public/${encodeURIComponent(token)}/respond`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), response })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'failed');
      try { safeStorage.setItem(NAME_KEY, name.trim()); } catch { /* storage blocked */ }
      setAnswer(response);
    } catch (err) {
      setError(L('לא הצלחנו לשמור את התשובה. נסו שוב.', 'Could not save your answer. Try again.'));
    } finally {
      setSending('');
    }
  };

  const dateLabel = (() => {
    if (!invite) return '';
    const [y, m, d] = invite.date.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    try { return new Intl.DateTimeFormat(he ? 'he-IL' : 'en-US', { weekday: 'long', day: 'numeric', month: 'long' }).format(dt); } catch { return invite.date; }
  })();

  const shell = (children) => (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={he ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-xl p-6 max-w-md w-full">{children}</div>
    </div>
  );

  if (loadError) {
    return shell(<div className="text-center"><AlertCircle className="w-10 h-10 text-amber-500 mx-auto mb-3" /><p className="text-sm text-slate-600">{loadError}</p></div>);
  }
  if (!invite) {
    return shell(<p className="text-sm text-slate-500 flex items-center justify-center gap-2 py-8"><Loader2 className="w-4 h-4 animate-spin" />{L('טוען...', 'Loading...')}</p>);
  }

  const startMin = toMin(invite.startTime);
  const endMin = toMin(invite.endTime);
  const who = invite.hostName || L('המזמין', 'the host');
  const doneText = { yes: L(`מעולה! עדכנו את ${who} שאת/ה מגיע/ה 🎉`, `Great! ${who} knows you are coming 🎉`), no: L(`תודה, עדכנו את ${who} שלא תוכל/י להגיע.`, `Thanks, ${who} knows you cannot make it.`), maybe: L(`תודה, עדכנו את ${who} שאולי. אפשר לשנות בכל רגע.`, `Thanks, ${who} knows it is a maybe. You can change it any time.`) };

  return shell(
    <>
      <h2 className="text-xl font-bold text-slate-800 mb-1">{invite.title}</h2>
      <p className="text-sm text-slate-500 mb-4">{invite.hostName ? L(`${invite.hostName} מזמין/ה אותך`, `${invite.hostName} invited you`) : L('הוזמנת לפגישה', 'You are invited')}</p>
      <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 mb-4 space-y-1.5 text-sm text-slate-700">
        <p className="flex items-center gap-2"><Calendar className="w-4 h-4 text-blue-500" />{dateLabel}</p>
        <p className="flex items-center gap-2"><Clock className="w-4 h-4 text-blue-500" /><span dir="ltr">{invite.startTime} – {invite.endTime}</span></p>
        {invite.note && <p className="text-xs text-slate-500 pt-1">{invite.note}</p>}
      </div>
      <MeetLinkCard link={invite.meetLink} lang={lang} className="mb-4" />

      {answer ? (
        <div data-testid="rsvp-done">
          <div className="rounded-xl bg-green-50 border border-green-200 p-3 text-sm text-green-800 mb-4 flex items-start gap-2"><Check className="w-4 h-4 mt-0.5 shrink-0" />{doneText[answer]}</div>
          {answer !== 'no' && startMin !== null && endMin !== null && (
            <AddToCalendar lang={lang} className="mb-4" title={invite.title} date={invite.date} startMin={startMin}
              durationMin={Math.max(endMin - startMin, 15)} timeZone={invite.timeZone} meetLink={invite.meetLink} uid={token} />
          )}
          {answer !== 'no' && startMin !== null && endMin !== null && (
            <AfterBookingCta lang={lang} isLoggedIn={!!isLoggedIn} onClose={onClose} onSignIn={onSignIn}
              meeting={{ title: invite.title, date: invite.date, startMin, durationMin: Math.max(endMin - startMin, 15), timeZone: invite.timeZone, meetLink: invite.meetLink }} />
          )}
          <button type="button" onClick={() => setAnswer(null)} className="text-xs text-blue-600 font-semibold">{L('לשנות תשובה', 'Change my answer')}</button>
        </div>
      ) : (
        <>
          <label className="block text-sm font-medium text-slate-700 mb-1">{L('השם שלך', 'Your name')}</label>
          <input type="text" value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder={L('איך נקרא לך?', 'What should we call you?')}
            className="w-full px-3 py-2.5 border rounded-lg text-sm text-slate-800 mb-3 focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
          {error && <p className="text-xs text-red-600 mb-2">{error}</p>}
          <div className="grid grid-cols-3 gap-2">
            <button type="button" disabled={!!sending} onClick={() => send('yes')} className="flex flex-col items-center gap-1 rounded-xl bg-green-600 text-white py-3 text-sm font-bold disabled:opacity-60">
              {sending === 'yes' ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}{L('מגיע/ה', 'Coming')}
            </button>
            <button type="button" disabled={!!sending} onClick={() => send('maybe')} className="flex flex-col items-center gap-1 rounded-xl bg-amber-500 text-white py-3 text-sm font-bold disabled:opacity-60">
              {sending === 'maybe' ? <Loader2 className="w-5 h-5 animate-spin" /> : <HelpCircle className="w-5 h-5" />}{L('אולי', 'Maybe')}
            </button>
            <button type="button" disabled={!!sending} onClick={() => send('no')} className="flex flex-col items-center gap-1 rounded-xl bg-rose-600 text-white py-3 text-sm font-bold disabled:opacity-60">
              {sending === 'no' ? <Loader2 className="w-5 h-5 animate-spin" /> : <X className="w-5 h-5" />}{L('לא מגיע/ה', 'Not coming')}
            </button>
          </div>
        </>
      )}
      {onClose && !answer && <button type="button" onClick={onClose} className="mt-5 text-xs text-slate-400">{L('סגור', 'Close')}</button>}
    </>
  );
}
