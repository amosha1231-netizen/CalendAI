import React, { useCallback, useEffect, useState } from 'react';
import { X, Plus, Check, Loader2, Copy, Share2, Trash2, Pencil, Flag, ChevronLeft, ChevronRight, Megaphone, Send, CalendarX, CalendarClock } from 'lucide-react';
import api from '../api/axios';
import safeStorage from '../utils/safeStorage';
import { isNativeApp } from '../utils/nativeApp';
import { toBody } from './TasksToday';

// ──────────────────────────────────────────────
// Recurring community meetings (backend: routes/meetingRoutes.js).
// An organizer opens a weekly meeting and shares its link (/m/<code>) in the
// community's WhatsApp group. Whoever opens it and joins gets the meeting in
// their calendar every week, answers coming / maybe / not for each date, sees
// who is coming (first names) and reads the organizer's messages.
// ──────────────────────────────────────────────

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const DAY_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const DAY_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const REMIND = [0, 15, 30, 60, 120, 1440];
const EMOJIS = ['👥', '🕍', '📖', '🎓', '🏃', '🎵', '🤝', '🍽️'];
const PENDING_KEY = 'calendai-pending-meeting';
const SITE = 'https://www.calendai.org';
const MAX_LEN = 500;

const STR = {
  he: {
    title: 'מפגשים קבועים', back: 'חזרה', close: 'סגירה', failed: 'משהו השתבש. נסו שוב.',
    intro: 'פותחים מפגש שבועי, שולחים את הקישור לקבוצת הוואטסאפ, וכל מי שמצטרף מקבל אותו ביומן אוטומטית.',
    organizing: 'המפגשים שלי כמארגן', joined: 'מפגשים שהצטרפתי אליהם', empty: 'עוד אין מפגשים.', create: 'מפגש קבוע חדש',
    newTitle: 'מפגש קבוע חדש', editTitle: 'עריכת הסדרה', name: 'שם המפגש', namePh: 'למשל: מפגש קהילה שבועי',
    day: 'יום', start: 'שעת התחלה', length: 'משך', hours: n => (n === 60 ? 'שעה' : n === 90 ? 'שעה וחצי' : n === 30 ? 'חצי שעה' : `${n / 60} שעות`),
    place: 'מיקום', placePh: 'כתובת או "בזום"', note: 'הערה לחברים', notePh: 'לא חובה',
    remind: 'תזכורת לפני', remindNone: 'בלי תזכורת', remindMin: n => (n === 60 ? 'שעה' : n === 120 ? 'שעתיים' : n === 1440 ? 'יום' : `${n} דקות`),
    holidays: 'לדלג על חגים', holidaysSub: 'שבת לא אפשרית. מפגש בערב חג יסתדר מול החגים.',
    save: 'שמירה', creating: 'יוצרים...', cancel: 'ביטול',
    nextMeeting: 'המפגש הבא', everyWeek: (d, a, b) => `כל ${d} · \u2066${a}–${b}\u2069`, members: n => `${n} משתתפים`, organizer: n => `מארגן/ת: ${n}`,
    share: 'שיתוף לקבוצה', copy: 'העתקה', copied: 'הועתק ✓', whatsapp: 'וואטסאפ', shareText: t => `📅 ${t}\nלחצו להצטרפות, והמפגש ייכנס ליומן שלכם אוטומטית:`,
    yes: '✓ מגיע/ה', maybe: 'אולי', no: 'לא', going: n => `${n} מגיעים`, maybeN: n => `${n} אולי`, noN: n => `${n} לא`, noAnswer: n => `${n} עוד לא ענו`,
    whoComing: 'מי מגיע', nobody: 'עוד אף אחד לא אישר', moved: 'הוזז', dates: 'התאריכים הבאים',
    manage: 'ניהול המפגש', editSeries: 'עריכת הסדרה', cancelDate: 'ביטול תאריך', moveDate: 'הזזת תאריך', closeMeeting: 'סגירת המפגש לכולם',
    closeConfirm: 'לסגור את המפגש? הוא יימחק מהיומן של כל המשתתפים.', yesDo: 'כן', moveTo: 'הזזה ל', moveGo: 'הזזה ועדכון כולם', cancelGo: 'ביטול ועדכון כולם',
    leave: 'עזיבת המפגש', leaveConfirm: 'לעזוב? המפגש יימחק מהיומן שלך.',
    messages: 'הודעות', msgPh: 'כתבו הודעה לקבוצה...', send: 'שליחה', announce: 'הודעה מהמארגן', pushAll: 'שלח גם כהתראה לכולם',
    pushHeld: 'ההתראה לא נשלחה כי עכשיו שבת או חג. ההודעה פורסמה.', noMessages: 'עוד אין הודעות.', more: 'עוד הודעות',
    report: 'דיווח', reported: 'דיווחת. תודה.', del: 'מחיקה', hiddenBadge: 'מוסתר עד בדיקה', restore: 'החזרה',
    rulesTitle: 'כללי הקהילה', rules: ['כותבים בכבוד, בלי קללות או הסתה.', 'בלי קישורים, פרסומות, מיילים או מספרי טלפון.', 'ההודעות גלויות לכל המשתתפים עם השם הפרטי ואות ראשונה של משפחה.', 'הודעה שמקבלת כמה דיווחים מוסתרת עד שהמארגן בודק אותה.'], agree: 'אני מסכים/ה לכללים',
    joinTitle: 'הצטרפות למפגש', joinSub: 'המפגש ייכנס ליומן שלכם כל שבוע. אפשר לעזוב בכל רגע.', joinNow: 'הצטרפות ושמירה ביומן', loginToJoin: 'התחברות כדי להצטרף',
    alreadyIn: 'כבר הצטרפת', yours: 'זה המפגש שלך', open: 'פתיחת המפגש', joinedOk: 'הצטרפת! המפגש נכנס ליומן ✓', noCalendar: 'הצטרפת, אבל לא הצלחנו לעדכן את היומן. נסו לרענן.',
    participants: 'משתתפים', addFriend: 'הוסף כחבר', requested: 'נשלחה בקשה', approve: 'אישור', decline: 'דחייה', friendsNow: 'חבר ✓', youLabel: 'אני', organizerTag: 'מארגן/ת',
    friendRequests: 'בקשות חברות', myFriends: n => `החברים שלי (${n})`, noFriends: 'עוד אין חברים. אפשר להוסיף אותם מתוך מפגש.', removeFriend: 'הסרה', friendAdded: 'הבקשה נשלחה',
    codeLabel: 'קוד', haveCode: 'יש לי קישור או קוד', codePh: 'קוד המפגש', go: 'המשך', needLogin: 'צריך להתחבר כדי ליצור ולהצטרף.', login: 'התחברות'
  },
  en: {
    title: 'Recurring meetings', back: 'Back', close: 'Close', failed: 'Something went wrong. Try again.',
    intro: 'Open a weekly meeting, send the link to your WhatsApp group, and everyone who joins gets it in their calendar automatically.',
    organizing: 'Meetings I organize', joined: 'Meetings I joined', empty: 'No meetings yet.', create: 'New recurring meeting',
    newTitle: 'New recurring meeting', editTitle: 'Edit the series', name: 'Meeting name', namePh: 'e.g. Weekly community meetup',
    day: 'Day', start: 'Start time', length: 'Length', hours: n => (n === 60 ? '1 hour' : n === 90 ? '1.5 hours' : n === 30 ? '30 min' : `${n / 60} hours`),
    place: 'Place', placePh: 'Address or "on Zoom"', note: 'Note for members', notePh: 'Optional',
    remind: 'Remind before', remindNone: 'No reminder', remindMin: n => (n === 60 ? '1 hour' : n === 120 ? '2 hours' : n === 1440 ? '1 day' : `${n} min`),
    holidays: 'Skip holidays', holidaysSub: 'Shabbat is not available. A meeting on a holiday is skipped.',
    save: 'Save', creating: 'Creating...', cancel: 'Cancel',
    nextMeeting: 'Next meeting', everyWeek: (d, a, b) => `Every ${d} · \u2066${a}–${b}\u2069`, members: n => `${n} members`, organizer: n => `Organizer: ${n}`,
    share: 'Share to the group', copy: 'Copy', copied: 'Copied ✓', whatsapp: 'WhatsApp', shareText: t => `📅 ${t}\nTap to join and it lands in your calendar automatically:`,
    yes: '✓ Coming', maybe: 'Maybe', no: 'No', going: n => `${n} coming`, maybeN: n => `${n} maybe`, noN: n => `${n} no`, noAnswer: n => `${n} not answered`,
    whoComing: 'Who is coming', nobody: 'Nobody confirmed yet', moved: 'Moved', dates: 'Upcoming dates',
    manage: 'Manage', editSeries: 'Edit the series', cancelDate: 'Cancel a date', moveDate: 'Move a date', closeMeeting: 'Close for everyone',
    closeConfirm: 'Close the meeting? It disappears from everyone\'s calendar.', yesDo: 'Yes', moveTo: 'Move to', moveGo: 'Move and tell everyone', cancelGo: 'Cancel and tell everyone',
    leave: 'Leave the meeting', leaveConfirm: 'Leave? It disappears from your calendar.',
    messages: 'Messages', msgPh: 'Write to the group...', send: 'Send', announce: 'Announcement', pushAll: 'Also send as a notification',
    pushHeld: 'The notification was held back (Shabbat or a holiday). The message is posted.', noMessages: 'No messages yet.', more: 'More messages',
    report: 'Report', reported: 'Reported. Thanks.', del: 'Delete', hiddenBadge: 'Hidden until reviewed', restore: 'Restore',
    rulesTitle: 'Community rules', rules: ['Be respectful: no insults or incitement.', 'No links, ads, emails or phone numbers.', 'Messages are visible to everyone with your first name and last initial.', 'A message with several reports is hidden until the organizer reviews it.'], agree: 'I agree to the rules',
    joinTitle: 'Join the meeting', joinSub: 'It lands in your calendar every week. You can leave any time.', joinNow: 'Join and save to calendar', loginToJoin: 'Sign in to join',
    alreadyIn: 'You already joined', yours: 'This is your meeting', open: 'Open the meeting', joinedOk: 'Joined! It is in your calendar ✓', noCalendar: 'Joined, but we could not update your calendar. Try refreshing.',
    participants: 'Participants', addFriend: 'Add as friend', requested: 'Request sent', approve: 'Accept', decline: 'Decline', friendsNow: 'Friend ✓', youLabel: 'Me', organizerTag: 'Organizer',
    friendRequests: 'Friend requests', myFriends: n => `My friends (${n})`, noFriends: 'No friends yet. Add them from a meeting.', removeFriend: 'Remove', friendAdded: 'Request sent',
    codeLabel: 'Code', haveCode: 'I have a link or code', codePh: 'Meeting code', go: 'Continue', needLogin: 'Sign in to create or join.', login: 'Sign in'
  }
};
const strings = lang => (lang === 'he' ? STR.he : STR.en);
const errText = (e, s) => e?.response?.data?.error || s.failed;

export const MEETINGS_CHANGED_EVENT = 'calendai-meetings-changed';
export function notifyMeetingsChanged() {
  try { window.dispatchEvent(new Event(MEETINGS_CHANGED_EVENT)); } catch (e) { /* ignore */ }
}

/** The join link an organizer shares. In the apps the page origin is not a web address. */
export function meetingLink(code) {
  let origin = SITE;
  try {
    if (!isNativeApp() && typeof window !== 'undefined' && /^https?:/.test(window.location.origin)) origin = window.location.origin;
  } catch (e) { /* ignore */ }
  return `${origin}/m/${code}`;
}

/**
 * Reads /m/<code> (or ?meeting=<id> from a tapped notification) once, keeps a
 * code until the person is signed in, and cleans the address bar.
 * @returns {{ code?: string, id?: string } | null}
 */
export function consumeMeetingLink() {
  try {
    if (typeof window === 'undefined') return null;
    const m = window.location.pathname.match(/^\/m\/([A-Za-z0-9-]{4,16})\/?$/);
    const params = new URLSearchParams(window.location.search);
    const id = params.get('meeting');
    const friendsTap = params.get('friends') === '1';
    if (m) { try { safeStorage.setItem(PENDING_KEY, m[1].toUpperCase()); } catch (e) { /* ignore */ } }
    if (m || id || friendsTap) {
      params.delete('meeting');
      params.delete('friends');
      const rest = params.toString();
      window.history.replaceState({}, document.title, (m ? '/' : window.location.pathname) + (rest ? `?${rest}` : ''));
    }
    if (id && /^[a-f0-9]{24}$/i.test(id)) return { id };
    if (friendsTap) return {};
    let pending = null;
    try { pending = safeStorage.getItem(PENDING_KEY); } catch (e) { /* ignore */ }
    return pending ? { code: pending } : null;
  } catch (e) {
    return null;
  }
}
export function clearPendingMeeting() {
  try { safeStorage.removeItem(PENDING_KEY); } catch (e) { /* ignore */ }
}

// Date keys are YYYY-MM-DD; built with numeric constructors (Safari-safe).
function dateLabel(key, lang) {
  const [y, m, d] = key.split('-').map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  return `${(lang === 'he' ? DAY_HE : DAY_EN)[dow]} ${d}/${m}`;
}
const dayName = (day, lang) => (lang === 'he' ? DAY_HE : DAY_EN)[DAY_EN.indexOf(day)] || day;

function Sheet({ lang, title, onClose, onBack, children }) {
  const s = strings(lang);
  const BackIcon = lang === 'he' ? ChevronRight : ChevronLeft;
  return toBody(
    <div style={{ zIndex: 10050 }} className="fixed inset-0 flex items-end sm:items-center justify-center" dir={lang === 'he' ? 'rtl' : 'ltr'}>
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="relative w-full sm:max-w-md bg-[#F6F5FB] rounded-t-[28px] sm:rounded-[28px] shadow-2xl max-h-[calc(100%-16px)] overflow-y-auto">
        <div className="sticky top-0 z-10 bg-[#F6F5FB] px-5 pt-5 pb-3 flex items-center gap-2">
          {onBack && <button onClick={onBack} aria-label={s.back} className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-slate-600 shadow-sm shrink-0"><BackIcon className="w-5 h-5" /></button>}
          <h2 className="flex-1 min-w-0 text-xl font-extrabold text-[#0E1020] truncate">{title}</h2>
          <button onClick={onClose} aria-label={s.close} className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-slate-600 shadow-sm shrink-0"><X className="w-5 h-5" /></button>
        </div>
        <div className="px-5 space-y-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 28px)' }}>{children}</div>
      </div>
    </div>
  );
}

const Err = ({ text }) => (text ? <div className="text-sm text-rose-700 bg-rose-50 rounded-xl px-3 py-2">{text}</div> : null);
const Spinner = () => <div className="py-10 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-slate-300" /></div>;

function Confirm({ lang, text, onYes, onNo }) {
  const s = strings(lang);
  return (
    <div className="bg-amber-50 rounded-xl p-3 space-y-2 text-sm text-slate-800">
      <div>{text}</div>
      <div className="flex gap-2">
        <button onClick={onYes} className="flex-1 h-9 rounded-lg bg-rose-600 text-white font-bold">{s.yesDo}</button>
        <button onClick={onNo} className="flex-1 h-9 rounded-lg bg-white border border-slate-200 text-slate-700">{s.cancel}</button>
      </div>
    </div>
  );
}

// ── create / edit form ──
function MeetingForm({ lang, initial, busy, onSubmit, onCancel }) {
  const s = strings(lang);
  const [f, setF] = useState(() => ({
    title: '', emoji: '👥', day: 'Tuesday', startTime: '18:30', durationMin: 120, place: '', note: '', remindMinutes: 60, skipHolidays: true, ...(initial || {})
  }));
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const lengths = [30, 60, 90, 120, 180, 240];
  return (
    <form onSubmit={e => { e.preventDefault(); onSubmit(f); }} className="bg-white rounded-2xl p-4 space-y-3">
      <div className="flex gap-1.5 flex-wrap">
        {EMOJIS.map(em => <button key={em} type="button" onClick={() => set('emoji', em)} className={`w-9 h-9 rounded-xl text-lg ${f.emoji === em ? 'bg-violet-100 ring-2 ring-violet-400' : 'bg-slate-50'}`}>{em}</button>)}
      </div>
      <label className="block text-sm font-bold text-slate-700">{s.name}
        <input value={f.title} onChange={e => set('title', e.target.value)} maxLength={80} placeholder={s.namePh} className="mt-1 w-full h-11 rounded-xl border border-slate-200 px-3 font-normal" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm font-bold text-slate-700">{s.day}
          <select value={f.day} onChange={e => set('day', e.target.value)} className="mt-1 w-full h-11 rounded-xl border border-slate-200 px-2 font-normal bg-white">
            {DAYS.map(d => <option key={d} value={d}>{dayName(d, lang)}</option>)}
          </select>
        </label>
        <label className="block text-sm font-bold text-slate-700">{s.start}
          <input type="time" value={f.startTime} onChange={e => set('startTime', e.target.value)} className="mt-1 w-full h-11 rounded-xl border border-slate-200 px-2 font-normal" />
        </label>
        <label className="block text-sm font-bold text-slate-700">{s.length}
          <select value={f.durationMin} onChange={e => set('durationMin', Number(e.target.value))} className="mt-1 w-full h-11 rounded-xl border border-slate-200 px-2 font-normal bg-white">
            {lengths.map(n => <option key={n} value={n}>{s.hours(n)}</option>)}
          </select>
        </label>
        <label className="block text-sm font-bold text-slate-700">{s.remind}
          <select value={f.remindMinutes} onChange={e => set('remindMinutes', Number(e.target.value))} className="mt-1 w-full h-11 rounded-xl border border-slate-200 px-2 font-normal bg-white">
            {REMIND.map(n => <option key={n} value={n}>{n === 0 ? s.remindNone : s.remindMin(n)}</option>)}
          </select>
        </label>
      </div>
      <label className="block text-sm font-bold text-slate-700">{s.place}
        <input value={f.place} onChange={e => set('place', e.target.value)} maxLength={100} placeholder={s.placePh} className="mt-1 w-full h-11 rounded-xl border border-slate-200 px-3 font-normal" />
      </label>
      <label className="block text-sm font-bold text-slate-700">{s.note}
        <input value={f.note} onChange={e => set('note', e.target.value)} maxLength={300} placeholder={s.notePh} className="mt-1 w-full h-11 rounded-xl border border-slate-200 px-3 font-normal" />
      </label>
      <label className="flex items-center gap-3 text-sm text-slate-700">
        <input type="checkbox" checked={f.skipHolidays} onChange={e => set('skipHolidays', e.target.checked)} className="w-5 h-5 accent-violet-600" />
        <span><b>{s.holidays}</b><br /><span className="text-xs text-slate-500">{s.holidaysSub}</span></span>
      </label>
      <div className="flex gap-2 pt-1">
        <button type="submit" disabled={busy || !f.title.trim()} className="flex-1 h-11 rounded-xl bg-violet-600 text-white font-bold disabled:opacity-50 flex items-center justify-center gap-2">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}{s.save}
        </button>
        <button type="button" onClick={onCancel} className="h-11 px-4 rounded-xl bg-white border border-slate-200 text-slate-700">{s.cancel}</button>
      </div>
    </form>
  );
}

function ShareBox({ lang, meeting }) {
  const s = strings(lang);
  const [copied, setCopied] = useState(false);
  const link = meetingLink(meeting.code);
  const text = `${s.shareText(`${meeting.emoji} ${meeting.title} · ${s.everyWeek(dayName(meeting.day, lang), meeting.startTime, meeting.endTime)}`)} ${link}`;
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch (e) { /* ignore */ } };
  const share = async () => {
    try { if (navigator.share) { await navigator.share({ title: meeting.title, text, url: link }); return; } } catch (e) { return; }
    copy();
  };
  return (
    <div className="bg-white rounded-2xl p-3.5 space-y-2.5">
      <div className="text-sm font-bold text-slate-800">{s.share}</div>
      <div className="bg-slate-50 rounded-xl px-3 h-11 flex items-center"><span className="truncate text-sm text-slate-700" dir="ltr">{link}</span></div>
      <div className="grid grid-cols-3 gap-2">
        <button onClick={copy} className="h-10 rounded-xl bg-violet-50 text-violet-700 text-xs font-bold flex items-center justify-center gap-1"><Copy className="w-4 h-4" />{copied ? s.copied : s.copy}</button>
        <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" className="h-10 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-bold flex items-center justify-center gap-1">💬 {s.whatsapp}</a>
        <button onClick={share} className="h-10 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold flex items-center justify-center gap-1"><Share2 className="w-4 h-4" />{s.share.split(' ')[0]}</button>
      </div>
    </div>
  );
}

function RsvpBox({ lang, occ, onAnswer }) {
  const s = strings(lang);
  const r = occ.rsvp;
  const btn = (status, label, on) => (
    <button key={status} onClick={() => onAnswer(occ.date, r.mine === status ? 'clear' : status)}
      className={`flex-1 h-10 rounded-xl text-sm font-bold ${r.mine === status ? on : 'bg-white border border-slate-200 text-slate-700'}`}>{label}</button>
  );
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        {btn('yes', s.yes, 'bg-emerald-600 text-white')}
        {btn('maybe', s.maybe, 'bg-amber-500 text-white')}
        {btn('no', s.no, 'bg-rose-500 text-white')}
      </div>
      <div className="flex flex-wrap gap-1.5 text-xs font-bold">
        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">{s.going(r.yes)}</span>
        <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">{s.maybeN(r.maybe)}</span>
        <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700">{s.noN(r.no)}</span>
        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">{s.noAnswer(r.noAnswer)}</span>
      </div>
      {r.yesNames.length > 0 && <div className="text-xs text-slate-500"><b>{s.whoComing}:</b> {r.yesNames.join(', ')}{r.yes > r.yesNames.length ? ` (+${r.yes - r.yesNames.length})` : ''}</div>}
    </div>
  );
}

function Participants({ lang, meetingId }) {
  const s = strings(lang);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try { const r = await api.get(`/api/meetings/${meetingId}/members`); setList(r.data.members); setErr(''); } catch (e) { setErr(errText(e, s)); }
  }, [meetingId, s]);
  useEffect(() => { if (open && !list) load(); }, [open, list, load]);
  const act = async (fn) => { try { await fn(); await load(); } catch (e) { setErr(errText(e, s)); } };
  return (
    <div className="bg-white rounded-2xl p-3.5 space-y-2">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between text-sm font-extrabold text-slate-800">
        <span>{s.participants}</span><span className="text-slate-400 text-xs">{open ? '▲' : '▼'}</span>
      </button>
      {open && !list && !err && <Spinner />}
      <Err text={err} />
      {open && list && list.map(p => (
        <div key={p.userId} className="flex items-center gap-2 text-sm">
          <span className="w-8 h-8 rounded-full bg-violet-100 text-violet-700 font-bold flex items-center justify-center shrink-0">{Array.from(p.name)[0]}</span>
          <span className="flex-1 min-w-0 truncate text-slate-800">{p.name}{p.organizer ? <span className="text-xs text-violet-600"> · {s.organizerTag}</span> : null}</span>
          {p.friend === 'me' && <span className="text-xs text-slate-400">{s.youLabel}</span>}
          {p.friend === 'friends' && <span className="text-xs font-bold text-emerald-600">{s.friendsNow}</span>}
          {p.friend === 'requested' && <span className="text-xs text-slate-400">{s.requested}</span>}
          {p.friend === 'incoming' && <button onClick={() => act(() => api.post(`/api/friends/${p.requestId}/accept`))} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold">{s.approve}</button>}
          {p.friend === 'none' && <button onClick={() => act(() => api.post('/api/friends/request', { userId: p.userId, meetingId }))} className="h-8 px-3 rounded-lg bg-violet-50 text-violet-700 text-xs font-bold">{s.addFriend}</button>}
        </div>
      ))}
    </div>
  );
}

function FriendsBox({ lang }) {
  const s = strings(lang);
  const [data, setData] = useState(null);
  const load = useCallback(async () => { try { const r = await api.get('/api/friends'); setData(r.data); } catch (e) { setData({ friends: [], incoming: [], outgoing: [] }); } }, []);
  useEffect(() => { load(); }, [load]);
  const act = async fn => { try { await fn(); } catch (e) { /* ignore, reload shows the truth */ } load(); };
  if (!data || (!data.friends.length && !data.incoming.length)) return null;
  return (
    <div className="space-y-2">
      {data.incoming.length > 0 && (
        <div className="bg-amber-50 rounded-2xl p-3.5 space-y-2">
          <div className="text-sm font-extrabold text-slate-800">{s.friendRequests}</div>
          {data.incoming.map(f => (
            <div key={f.id} className="flex items-center gap-2 text-sm">
              <span className="flex-1 truncate font-bold text-slate-800">{f.name}</span>
              <button onClick={() => act(() => api.post(`/api/friends/${f.id}/accept`))} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold">{s.approve}</button>
              <button onClick={() => act(() => api.delete(`/api/friends/${f.id}`))} className="h-8 px-3 rounded-lg bg-white border border-slate-200 text-slate-600 text-xs font-bold">{s.decline}</button>
            </div>
          ))}
        </div>
      )}
      {data.friends.length > 0 && (
        <div className="bg-white rounded-2xl p-3.5 space-y-2">
          <div className="text-sm font-extrabold text-slate-800">{s.myFriends(data.friends.length)}</div>
          {data.friends.map(f => (
            <div key={f.id} className="flex items-center gap-2 text-sm">
              <span className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 font-bold flex items-center justify-center shrink-0">{Array.from(f.name)[0]}</span>
              <span className="flex-1 truncate text-slate-800">{f.name}</span>
              <button onClick={() => act(() => api.delete(`/api/friends/${f.id}`))} className="text-xs text-slate-400">{s.removeFriend}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Messages({ lang, meeting }) {
  const s = strings(lang);
  const [items, setItems] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [rulesOk, setRulesOk] = useState(true);
  const [text, setText] = useState('');
  const [announce, setAnnounce] = useState(false);
  const [push, setPush] = useState(false);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const mine = meeting.mine;

  const load = useCallback(async (before) => {
    try {
      const r = await api.get(`/api/meetings/${meeting.id}/messages`, { params: before ? { before } : {} });
      setItems(prev => (before && prev ? [...prev, ...r.data.messages] : r.data.messages));
      setHasMore(!!r.data.hasMore); setRulesOk(!!r.data.rulesAccepted);
    } catch (e) { setItems(prev => prev || []); }
  }, [meeting.id]);
  useEffect(() => { load(); }, [load]);

  const send = async () => {
    if (!text.trim() || busy) return;
    if (!rulesOk && !agree) { setNote(s.rulesTitle); return; }
    setBusy(true); setNote('');
    try {
      const r = await api.post(`/api/meetings/${meeting.id}/messages`, { text, announce: mine && announce, push: mine && announce && push, acceptRules: !rulesOk ? true : undefined });
      setItems(prev => [r.data.message, ...(prev || [])]); setText(''); setRulesOk(true);
      if (r.data.pushHeldBack) setNote(s.pushHeld);
    } catch (e) { setNote(errText(e, s)); } finally { setBusy(false); }
  };
  const act = async (fn, after) => { try { await fn(); after(); } catch (e) { setNote(errText(e, s)); } };

  return (
    <div className="space-y-3">
      <div className="text-sm font-extrabold text-slate-800">{s.messages}</div>
      <div className="bg-white rounded-2xl p-3 space-y-2">
        <textarea value={text} onChange={e => setText(e.target.value.slice(0, MAX_LEN))} rows={2} placeholder={s.msgPh} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
        {mine && (
          <div className="space-y-1 text-sm text-slate-700">
            <label className="flex items-center gap-2"><input type="checkbox" checked={announce} onChange={e => setAnnounce(e.target.checked)} className="accent-violet-600" /><Megaphone className="w-4 h-4 text-violet-600" />{s.announce}</label>
            {announce && <label className="flex items-center gap-2 ms-6"><input type="checkbox" checked={push} onChange={e => setPush(e.target.checked)} className="accent-violet-600" />{s.pushAll}</label>}
          </div>
        )}
        {!rulesOk && (
          <div className="bg-slate-50 rounded-xl p-2.5 text-xs text-slate-600 space-y-1">
            <div className="font-bold text-slate-800">{s.rulesTitle}</div>
            <ul className="list-disc ps-4 space-y-0.5">{s.rules.map(r => <li key={r}>{r}</li>)}</ul>
            <label className="flex items-center gap-2 pt-1 font-bold"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="accent-violet-600" />{s.agree}</label>
          </div>
        )}
        {note && <div className="text-xs text-rose-700">{note}</div>}
        <button onClick={send} disabled={busy || !text.trim() || (!rulesOk && !agree)} className="h-10 px-4 rounded-xl bg-violet-600 text-white text-sm font-bold disabled:opacity-50 flex items-center gap-2">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}{s.send}
        </button>
      </div>
      {items === null && <Spinner />}
      {items && items.length === 0 && <div className="text-center text-sm text-slate-400 py-3">{s.noMessages}</div>}
      {(items || []).map(m => (
        <div key={m.id} className={`rounded-2xl p-3 text-sm ${m.announce ? 'bg-violet-50 border border-violet-200' : 'bg-white'} ${m.hidden ? 'opacity-60' : ''}`}>
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
            <b className="text-slate-800">{m.author}</b>
            {m.byOrganizer && <span className="px-1.5 rounded-full bg-violet-100 text-violet-700 font-bold">{s.organizer('').replace(': ', '')}</span>}
            {m.announce && <Megaphone className="w-3.5 h-3.5 text-violet-600" />}
            {m.hidden && <span className="text-amber-700 font-bold">{s.hiddenBadge}</span>}
          </div>
          <div className="whitespace-pre-wrap text-slate-800">{m.text}</div>
          <div className="flex gap-3 mt-2 text-xs text-slate-400">
            {!m.mine && !m.reported && <button onClick={() => act(() => api.post(`/api/meetings/messages/${m.id}/report`), () => setItems(p => p.map(x => (x.id === m.id ? { ...x, reported: true } : x))))} className="flex items-center gap-1"><Flag className="w-3 h-3" />{s.report}</button>}
            {m.reported && <span>{s.reported}</span>}
            {(m.mine || mine) && <button onClick={() => act(() => api.delete(`/api/meetings/messages/${m.id}`), () => setItems(p => p.filter(x => x.id !== m.id)))} className="flex items-center gap-1"><Trash2 className="w-3 h-3" />{s.del}</button>}
            {mine && m.hidden && <button onClick={() => act(() => api.post(`/api/meetings/messages/${m.id}/restore`), () => setItems(p => p.map(x => (x.id === m.id ? { ...x, hidden: false } : x))))} className="text-violet-600 font-bold">{s.restore}</button>}
          </div>
        </div>
      ))}
      {hasMore && items && items.length > 0 && <button onClick={() => load(items[items.length - 1].at)} className="w-full h-10 rounded-xl bg-white text-slate-600 text-sm font-bold">{s.more}</button>}
    </div>
  );
}

function MeetingPage({ lang, id, onBack, onClose, onChanged }) {
  const s = strings(lang);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tool, setTool] = useState(null); // 'cancel' | 'move'
  const [pick, setPick] = useState('');
  const [moveTo, setMoveTo] = useState('');
  const [moveTime, setMoveTime] = useState('');
  const [confirm, setConfirm] = useState(null); // 'close' | 'leave'

  const load = useCallback(async () => {
    try { const r = await api.get(`/api/meetings/${id}`); setData(r.data); setError(''); } catch (e) { setError(errText(e, s)); }
  }, [id, s]);
  useEffect(() => { load(); }, [load]);

  const answer = async (date, status) => {
    try {
      const r = await api.put(`/api/meetings/${id}/rsvp`, { date, status });
      setData(d => ({ ...d, upcoming: d.upcoming.map(o => (o.date === date ? { ...o, rsvp: r.data.rsvp } : o)) }));
    } catch (e) { setError(errText(e, s)); }
  };
  const run = async (fn, done) => { setBusy(true); setError(''); try { await fn(); await load(); if (done) done(); onChanged && onChanged(); } catch (e) { setError(errText(e, s)); } finally { setBusy(false); } };

  const m = data?.meeting;
  const title = m ? `${m.emoji} ${m.title}` : s.title;
  const first = data?.upcoming?.[0];

  if (editing && m) {
    return (
      <Sheet lang={lang} title={s.editTitle} onBack={() => setEditing(false)} onClose={onClose}>
        <Err text={error} />
        <MeetingForm lang={lang} initial={m} busy={busy} onCancel={() => setEditing(false)}
          onSubmit={f => run(() => api.patch(`/api/meetings/${id}`, f), () => setEditing(false))} />
      </Sheet>
    );
  }
  return (
    <Sheet lang={lang} title={title} onBack={onBack} onClose={onClose}>
      <Err text={error} />
      {!data && !error && <Spinner />}
      {m && (
        <>
          <div className="bg-gradient-to-br from-[#5B4BFF] via-[#9B5CFF] to-[#FF6FA8] text-white rounded-2xl p-4 space-y-1">
            <div className="font-extrabold text-lg">{s.everyWeek(dayName(m.day, lang), m.startTime, m.endTime)}</div>
            {m.place && <div className="text-sm opacity-95">📍 {m.place}</div>}
            {m.note && <div className="text-sm opacity-95">{m.note}</div>}
            <div className="text-xs opacity-90 pt-1">{s.members(m.memberCount)}{m.organizer ? ` · ${s.organizer(m.organizer)}` : ''}</div>
          </div>
          {first && (
            <div className="bg-white rounded-2xl p-3.5 space-y-2.5">
              <div className="text-sm font-extrabold text-slate-800">{s.nextMeeting} · {dateLabel(first.date, lang)} {first.startTime}{first.moved ? ` (${s.moved})` : ''}</div>
              <RsvpBox lang={lang} occ={first} onAnswer={answer} />
            </div>
          )}
          {data.upcoming.length > 1 && (
            <div className="bg-white rounded-2xl p-3.5 space-y-3">
              <div className="text-sm font-extrabold text-slate-800">{s.dates}</div>
              {data.upcoming.slice(1, 4).map(o => (
                <div key={o.date} className="space-y-1.5">
                  <div className="text-sm text-slate-700">{dateLabel(o.date, lang)} · {o.startTime}{o.moved ? ` (${s.moved})` : ''}</div>
                  <RsvpBox lang={lang} occ={o} onAnswer={answer} />
                </div>
              ))}
            </div>
          )}
          {m.mine && m.code && <ShareBox lang={lang} meeting={m} />}
          <Participants lang={lang} meetingId={m.id} />
          <Messages lang={lang} meeting={m} />
          {m.mine ? (
            <div className="bg-white rounded-2xl p-3.5 space-y-2">
              <div className="text-sm font-extrabold text-slate-800">{s.manage}</div>
              <div className="grid grid-cols-3 gap-2">
                <button onClick={() => setEditing(true)} className="h-10 rounded-xl bg-violet-50 text-violet-700 text-xs font-bold flex items-center justify-center gap-1"><Pencil className="w-3.5 h-3.5" />{s.editSeries}</button>
                <button onClick={() => { setTool(tool === 'cancel' ? null : 'cancel'); setPick(data.upcoming[0]?.date || ''); }} className="h-10 rounded-xl bg-amber-50 text-amber-700 text-xs font-bold flex items-center justify-center gap-1"><CalendarX className="w-3.5 h-3.5" />{s.cancelDate}</button>
                <button onClick={() => { setTool(tool === 'move' ? null : 'move'); setPick(data.upcoming.find(o => !o.moved)?.date || ''); setMoveTo(''); setMoveTime(m.startTime); }} className="h-10 rounded-xl bg-sky-50 text-sky-700 text-xs font-bold flex items-center justify-center gap-1"><CalendarClock className="w-3.5 h-3.5" />{s.moveDate}</button>
              </div>
              {tool && (
                <div className="bg-slate-50 rounded-xl p-3 space-y-2 text-sm">
                  <select value={pick} onChange={e => setPick(e.target.value)} className="w-full h-10 rounded-lg border border-slate-200 px-2 bg-white">
                    {data.upcoming.filter(o => tool === 'cancel' || !o.moved).map(o => <option key={o.date} value={o.date}>{dateLabel(o.date, lang)} {o.startTime}</option>)}
                  </select>
                  {tool === 'move' && (
                    <div className="flex gap-2 items-center">
                      <span className="font-bold">{s.moveTo}</span>
                      <input type="date" value={moveTo} onChange={e => setMoveTo(e.target.value)} className="flex-1 h-10 rounded-lg border border-slate-200 px-2" />
                      <input type="time" value={moveTime} onChange={e => setMoveTime(e.target.value)} className="w-28 h-10 rounded-lg border border-slate-200 px-2" />
                    </div>
                  )}
                  <button disabled={busy || !pick || (tool === 'move' && !moveTo)}
                    onClick={() => run(() => (tool === 'cancel' ? api.post(`/api/meetings/${id}/cancel-date`, { date: pick }) : api.post(`/api/meetings/${id}/move-date`, { from: pick, to: moveTo, startTime: moveTime })), () => setTool(null))}
                    className="w-full h-10 rounded-lg bg-violet-600 text-white font-bold disabled:opacity-50">{tool === 'cancel' ? s.cancelGo : s.moveGo}</button>
                </div>
              )}
              <button onClick={() => setConfirm('close')} className="w-full h-9 rounded-xl text-rose-600 text-xs font-bold">{s.closeMeeting}</button>
              {confirm === 'close' && <Confirm lang={lang} text={s.closeConfirm} onNo={() => setConfirm(null)} onYes={() => run(() => api.delete(`/api/meetings/${id}`), () => { onChanged && onChanged(); onBack ? onBack() : onClose(); })} />}
            </div>
          ) : (
            <div>
              <button onClick={() => setConfirm('leave')} className="w-full h-10 rounded-xl text-slate-500 text-sm font-bold">{s.leave}</button>
              {confirm === 'leave' && <Confirm lang={lang} text={s.leaveConfirm} onNo={() => setConfirm(null)} onYes={() => run(() => api.post(`/api/meetings/${id}/leave`), () => { onChanged && onChanged(); onBack ? onBack() : onClose(); })} />}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

function JoinScreen({ lang, user, code, onBack, onClose, onOpen, onRequireLogin, onChanged }) {
  const s = strings(lang);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  useEffect(() => {
    let cancelled = false;
    api.get(`/api/meetings/join/${encodeURIComponent(code)}`).then(r => { if (!cancelled) setData(r.data); }).catch(e => { if (!cancelled) setError(errText(e, s)); });
    return () => { cancelled = true; };
  }, [code, s]);
  const join = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post(`/api/meetings/join/${encodeURIComponent(code)}`);
      clearPendingMeeting(); onChanged && onChanged();
      if (r.data.inCalendar === false) setDone(s.noCalendar); else setDone(s.joinedOk);
      setTimeout(() => onOpen(r.data.id), 900);
    } catch (e) { setError(errText(e, s)); } finally { setBusy(false); }
  };
  const m = data?.meeting;
  return (
    <Sheet lang={lang} title={s.joinTitle} onBack={onBack} onClose={onClose}>
      <Err text={error} />
      {!data && !error && <Spinner />}
      {m && (
        <div className="bg-white rounded-2xl p-5 text-center space-y-2">
          <div className="text-5xl">{m.emoji}</div>
          <div className="text-xl font-extrabold text-slate-900">{m.title}</div>
          <div className="text-sm font-bold text-violet-700">{s.everyWeek(dayName(m.day, lang), m.startTime, m.endTime)}</div>
          {m.place && <div className="text-sm text-slate-600">📍 {m.place}</div>}
          <div className="text-xs text-slate-500">{m.organizer ? `${s.organizer(m.organizer)} · ` : ''}{s.members(m.memberCount)}</div>
          <p className="text-sm text-slate-600 pt-1">{s.joinSub}</p>
          {done ? <div className="text-emerald-700 font-bold py-2">{done}</div>
            : data.mine ? <button onClick={() => onOpen(m.id)} className="w-full h-12 rounded-2xl bg-violet-50 text-violet-700 font-bold mt-2">{s.yours}</button>
            : data.joined ? <button onClick={() => { clearPendingMeeting(); onOpen(m.id); }} className="w-full h-12 rounded-2xl bg-emerald-50 text-emerald-700 font-bold mt-2">✓ {s.alreadyIn} · {s.open}</button>
            : user ? <button onClick={join} disabled={busy} className="w-full h-12 rounded-2xl bg-violet-600 text-white font-bold mt-2 flex items-center justify-center gap-2">{busy && <Loader2 className="w-4 h-4 animate-spin" />}{s.joinNow}</button>
            : <button onClick={onRequireLogin} className="w-full h-12 rounded-2xl bg-violet-600 text-white font-bold mt-2">{s.loginToJoin}</button>}
        </div>
      )}
    </Sheet>
  );
}

/** The meetings screen: my meetings, a new one, join by code, and each meeting's page. */
export function MeetingsSheet({ lang = 'he', user, initialCode = null, initialId = null, onClose, onRequireLogin }) {
  const s = strings(lang);
  const [view, setView] = useState(() => (initialId ? { name: 'meeting', id: initialId } : initialCode ? { name: 'join', code: initialCode } : { name: 'list' }));
  const [mine, setMine] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadMine = useCallback(async () => {
    if (!user) { setMine({ organizing: [], joined: [] }); return; }
    try { const r = await api.get('/api/meetings/mine'); setMine(r.data); } catch (e) { setMine({ organizing: [], joined: [] }); }
  }, [user]);
  useEffect(() => { if (view.name === 'list') loadMine(); }, [view.name, loadMine]);
  const changed = useCallback(() => notifyMeetingsChanged(), []);
  const toList = () => setView({ name: 'list' });

  if (view.name === 'join') return <JoinScreen lang={lang} user={user} code={view.code} onBack={toList} onClose={onClose} onOpen={id => setView({ name: 'meeting', id })} onRequireLogin={onRequireLogin} onChanged={changed} />;
  if (view.name === 'meeting') return <MeetingPage key={view.id} lang={lang} id={view.id} onBack={toList} onClose={onClose} onChanged={changed} />;
  if (view.name === 'new') {
    return (
      <Sheet lang={lang} title={s.newTitle} onBack={toList} onClose={onClose}>
        <Err text={error} />
        <MeetingForm lang={lang} busy={busy} onCancel={toList} onSubmit={async f => {
          setBusy(true); setError('');
          try { const r = await api.post('/api/meetings', f); changed(); setView({ name: 'meeting', id: r.data.meeting.id }); } catch (e) { setError(errText(e, s)); } finally { setBusy(false); }
        }} />
      </Sheet>
    );
  }
  const row = m => (
    <button key={m.id} onClick={() => setView({ name: 'meeting', id: m.id })} className="w-full bg-white rounded-2xl p-3.5 flex items-center gap-3 text-start">
      <span className="text-2xl">{m.emoji}</span>
      <span className="flex-1 min-w-0">
        <span className="block font-bold text-slate-900 truncate">{m.title}</span>
        <span className="block text-xs text-slate-500">{s.everyWeek(dayName(m.day, lang), m.startTime, m.endTime)} · {s.members(m.memberCount)}</span>
        {m.next && <span className="block text-xs text-violet-700 font-bold">{dateLabel(m.next.date, lang)}{m.nextRsvp?.mine === 'yes' ? ' ✓' : ''}</span>}
      </span>
    </button>
  );
  return (
    <Sheet lang={lang} title={s.title} onClose={onClose}>
      <p className="text-sm text-slate-600">{s.intro}</p>
      {!user ? (
        <button onClick={onRequireLogin} className="w-full h-12 rounded-2xl bg-violet-600 text-white font-bold">{s.login}</button>
      ) : (
        <button onClick={() => setView({ name: 'new' })} className="w-full h-12 rounded-2xl bg-violet-600 text-white font-bold flex items-center justify-center gap-2"><Plus className="w-5 h-5" />{s.create}</button>
      )}
      {user && <FriendsBox lang={lang} />}
      {mine === null && <Spinner />}
      {mine && mine.organizing.length > 0 && <div className="space-y-2"><div className="text-sm font-extrabold text-slate-800">{s.organizing}</div>{mine.organizing.map(row)}</div>}
      {mine && mine.joined.length > 0 && <div className="space-y-2"><div className="text-sm font-extrabold text-slate-800">{s.joined}</div>{mine.joined.map(row)}</div>}
      {mine && !mine.organizing.length && !mine.joined.length && user && <div className="text-center text-sm text-slate-400 py-2">{s.empty}</div>}
      <form onSubmit={e => { e.preventDefault(); const c = code.trim().split('/').pop(); if (c) setView({ name: 'join', code: c.toUpperCase() }); }} className="bg-white rounded-2xl p-3 flex gap-2">
        <input value={code} onChange={e => setCode(e.target.value)} placeholder={s.haveCode} className="flex-1 min-w-0 h-10 rounded-xl border border-slate-200 px-3 text-sm" dir="ltr" />
        <button type="submit" disabled={!code.trim()} className="h-10 px-4 rounded-xl bg-slate-100 text-slate-700 font-bold text-sm disabled:opacity-50"><Check className="w-4 h-4" /></button>
      </form>
    </Sheet>
  );
}
