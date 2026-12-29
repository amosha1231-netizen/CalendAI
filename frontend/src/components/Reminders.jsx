import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Bell, BellOff, BellRing, Plus, Trash2, ChevronLeft, ChevronRight, Loader2, X, Check, Send } from 'lucide-react';
import api from '../api/axios';
import { isNativeApp } from '../utils/nativeApp';
import { getUserTimeZone } from '../utils/userLocation';
import {
  isPushSupported, needsHomeScreenInstall, getNotificationPermission, getCurrentSubscription,
  enablePush, disablePush, syncExistingSubscription
} from '../utils/pushNotifications';
import {
  isNativeReminderPlatform, getNativeReminderPermission, requestNativeReminderPermission,
  syncNativeReminders, sendNativeTestPing, listenForReminderTaps
} from '../utils/nativeReminders';
import { registerNativePush, isNativePushRegistered, onNativePushChange } from '../utils/nativePush';

// ── Strings (he, en; fr/es fall back to en) ──
const STRINGS = {
  he: {
    title: 'תזכורות', back: 'חזרה', add: 'תזכורת חדשה', save: 'שמור', cancel: 'ביטול', del: 'מחק', edit: 'ערוך',
    emptyTitle: 'עוד אין תזכורות', emptySub: 'כתוב לעוזר למשל: "תזכיר לי כל יום בשמונה בבוקר לקחת כדור", או הוסף כאן.',
    tryExample: 'תזכיר לי כל יום בשמונה בבוקר לקחת כדור',
    what: 'על מה להזכיר', whatPh: 'למשל: לקחת כדור', at: 'בשעה', repeat: 'חזרה',
    once: 'פעם אחת', daily: 'כל יום', weekly: 'ימים קבועים', monthly: 'כל חודש',
    onDate: 'בתאריך', whichDays: 'באילו ימים', dayOfMonth: 'ביום', ofMonth: 'בחודש',
    skipShabbat: 'אין פינגים בשבת', skipShabbatSub: 'תזכורות שנופלות בשבת ידלגו לפעם הבאה',
    nag: 'לחזור עד שאלחץ "בוצע"', nagSub: 'תזכורת חוזרת כל 5 דקות, עד 3 פעמים. כבוי = התראה אחת בלבד (פינג).',
    nagBadge: 'חוזרת עד בוצע', singleBadge: 'פינג אחד', repeatOf: 'שוב:',
    everyDayAt: 'כל יום ב-', everyMonthOn: 'כל חודש ב-', onceOn: 'פעם אחת,', at2: 'ב-',
    next: 'הפינג הבא', today: 'היום', tomorrow: 'מחר', paused: 'מושהית', done: 'הסתיימה',
    pause: 'השהה', resume: 'הפעל', confirmDelete: 'למחוק את התזכורת?',
    notifTitle: 'התראות בטלפון', notifOn: 'התראות פעילות במכשיר הזה', notifOff: 'הפעל התראות כדי לקבל פינג גם כשהאפליקציה סגורה',
    notifEnable: 'הפעל התראות', notifDisable: 'כבה', notifTest: 'שלח בדיקה', notifTestSent: 'נשלחה התראת בדיקה',
    notifDenied: 'ההתראות חסומות בדפדפן. אפשר לפתוח אותן בהגדרות האתר.',
    notifUnsupported: 'המכשיר הזה לא תומך בהתראות דחיפה. תקבל פינג כשהאפליקציה פתוחה.',
    nativeOn: 'ההתראות פועלות. תקבל פינג גם כשהאפליקציה סגורה.', nativeOff: 'הפעל התראות כדי לקבל פינג גם כשהאפליקציה סגורה',
    nativeDenied: 'ההתראות של CalendAI כבויות בטלפון. פתח הגדרות ← CalendAI ← התראות והפעל אותן (כולל צלילים).',
    nativeTestBody: 'ההתראות עובדות. כך יישמע הפינג של תזכורת.', nativeTestSoon: 'הפינג יגיע בעוד כמה שניות',
    channelName: 'תזכורות ומשימות',
    notifIos: 'באייפון: הוסף את CalendAI למסך הבית (שיתוף ← הוסף למסך הבית) ופתח משם כדי לקבל התראות.',
    notifServerOff: 'התראות דחיפה עוד לא הוגדרו בשרת. בינתיים תקבל פינג כשהאפליקציה פתוחה.',
    inAppOnly: 'פינג רק כשהאפליקציה פתוחה',
    loginNeeded: 'התחבר כדי לשמור תזכורות', login: 'התחברות', error: 'משהו השתבש, נסה שוב',
    reminder: 'תזכורת', gotIt: 'בוצע', open: 'לתזכורות', count: 'תזכורות',
    days: ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'],
    dayLetters: ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'], dayPrefix: 'ביום ', dayJoin: ', ',
    digestTitle: 'סיכום ערב: היום ומחר', digestSub: 'כל ערב תקבל התראה עם סיכום קצר של היום והאירועים של מחר (גם מגוגל קלנדר)',
    briefTitle: 'סיכום בוקר: הלו״ז של היום', briefSub: 'כל בוקר תקבל התראה עם האירועים של היום (גם מגוגל קלנדר)',
    briefPro: 'סיכום הבוקר זמין במנוי Pro. אפשר לשדרג בתפריט החשבון ← חבילות ומנוי Pro.',
    digestAt: 'שעת ההתראה', digestNext: 'הסיכום הבא', digestNeedsPush: 'כדי לקבל את הסיכום כשהאפליקציה סגורה, הפעל התראות למעלה.',
    digestShabbat: 'לא נשלח בשבת ובחגים',
    fieldErrors: { title: 'כתוב על מה להזכיר', time: 'בחר שעה', daysOfWeek: 'בחר לפחות יום אחד', date: 'בחר תאריך עתידי' }
  },
  en: {
    title: 'Reminders', back: 'Back', add: 'New reminder', save: 'Save', cancel: 'Cancel', del: 'Delete', edit: 'Edit',
    emptyTitle: 'No reminders yet', emptySub: 'Tell the assistant, e.g. "remind me every day at 8am to take a pill", or add one here.',
    tryExample: 'Remind me every day at 8am to take a pill',
    what: 'Remind me to', whatPh: 'e.g. Take a pill', at: 'At', repeat: 'Repeat',
    once: 'Once', daily: 'Every day', weekly: 'On days', monthly: 'Monthly',
    onDate: 'On', whichDays: 'Which days', dayOfMonth: 'On day', ofMonth: 'of the month',
    skipShabbat: 'No pings on Shabbat', skipShabbatSub: 'Pings that fall on Shabbat skip to the next time',
    nag: 'Repeat until I tap "Done"', nagSub: 'A reminder repeats every 5 minutes, up to 3 times. Off = one notification (a single ping).',
    nagBadge: 'repeats until done', singleBadge: 'single ping', repeatOf: 'Again:',
    everyDayAt: 'Every day at ', everyMonthOn: 'Monthly on day ', onceOn: 'Once,', at2: 'at ',
    next: 'Next ping', today: 'Today', tomorrow: 'Tomorrow', paused: 'Paused', done: 'Done',
    pause: 'Pause', resume: 'Resume', confirmDelete: 'Delete this reminder?',
    notifTitle: 'Phone notifications', notifOn: 'Notifications are on for this device', notifOff: 'Turn on notifications to get pinged even when the app is closed',
    notifEnable: 'Turn on', notifDisable: 'Turn off', notifTest: 'Send a test', notifTestSent: 'Test notification sent',
    notifDenied: 'Notifications are blocked in the browser. You can allow them in the site settings.',
    notifUnsupported: "This device doesn't support push notifications. You'll be pinged while the app is open.",
    nativeOn: "Notifications are on. You'll get a ping even when the app is closed.", nativeOff: 'Turn on notifications to get a ping even when the app is closed',
    nativeDenied: "CalendAI's notifications are off on this phone. Open Settings → CalendAI → Notifications and turn them on (with sounds).",
    nativeTestBody: 'Notifications work. This is how a reminder ping sounds.', nativeTestSoon: 'The ping arrives in a few seconds',
    channelName: 'Reminders and tasks',
    notifIos: 'On iPhone: add CalendAI to your Home Screen (Share → Add to Home Screen) and open it from there to get notifications.',
    notifServerOff: "Push notifications aren't set up on the server yet. Until then you'll be pinged while the app is open.",
    inAppOnly: 'Pings only while the app is open',
    loginNeeded: 'Sign in to save reminders', login: 'Sign in', error: 'Something went wrong, try again',
    reminder: 'Reminder', gotIt: 'Done', open: 'Reminders', count: 'reminders',
    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    dayLetters: ['S', 'M', 'T', 'W', 'T', 'F', 'S'], dayPrefix: '', dayJoin: ', ',
    digestTitle: 'Evening digest: today and tomorrow', digestSub: "Every evening, get a short recap of today and tomorrow's events (Google Calendar too)",
    briefTitle: "Morning brief: today's schedule", briefSub: "Every morning, get a notification with today's events (Google Calendar too)",
    briefPro: 'The morning brief is a Pro feature. Upgrade in the account menu → Packages and Pro.',
    digestAt: 'Send at', digestNext: 'Next digest', digestNeedsPush: 'To get it while the app is closed, turn on notifications above.',
    digestShabbat: 'Not sent on Shabbat or Jewish holidays',
    fieldErrors: { title: 'Say what to remind you about', time: 'Pick a time', daysOfWeek: 'Pick at least one day', date: 'Pick a future date' }
  }
};

function getStrings(lang) {
  return STRINGS[lang] || STRINGS.en;
}

const EMOJIS = ['🔔', '💊', '💧', '🏃', '🧘', '📞', '🛒', '📚', '🍽️', '😴', '🐶', '🌱'];
const SHORT_DAYS = {
  he: ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
};

function errorMessage(err, s) {
  const data = err && err.response && err.response.data;
  if (data && data.field && s.fieldErrors[data.field]) return s.fieldErrors[data.field];
  return (data && data.error) || s.error;
}

/** "Every day at 08:00", "Mon, Thu at 18:00", … */
export function describeSchedule(r, lang) {
  const s = getStrings(lang);
  const short = SHORT_DAYS[lang] || SHORT_DAYS.en;
  switch (r.frequency) {
    case 'daily': return `${s.everyDayAt}${r.time}`;
    case 'weekly': return `${(r.daysOfWeek || []).map(d => short[d]).join(s.dayJoin)} · ${r.time}`;
    case 'monthly': return `${s.everyMonthOn}${r.dayOfMonth} · ${r.time}`;
    case 'once': {
      let date = r.date;
      try {
        const [y, m, d] = r.date.split('-').map(Number);
        date = new Date(y, m - 1, d).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { day: 'numeric', month: 'short' });
      } catch (e) {}
      return `${s.onceOn} ${date} · ${r.time}`;
    }
    default: return r.time;
  }
}

function dayKeyInZone(date, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch (e) {
    return date.toISOString().slice(0, 10);
  }
}

/** "Today 08:00", "Tomorrow 08:00", "Thu 18:00" — in the user's zone. */
export function describeNext(nextFireAt, lang) {
  if (!nextFireAt) return '';
  const s = getStrings(lang);
  const when = new Date(nextFireAt);
  if (isNaN(when.getTime())) return '';
  const tz = getUserTimeZone();
  const locale = lang === 'he' ? 'he-IL' : 'en-US';
  let time;
  try {
    time = when.toLocaleTimeString(locale, { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  } catch (e) {
    time = when.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  }
  const now = new Date();
  const key = dayKeyInZone(when, tz);
  if (key === dayKeyInZone(now, tz)) return `${s.today} ${time}`;
  if (key === dayKeyInZone(new Date(now.getTime() + 86400000), tz)) return `${s.tomorrow} ${time}`;
  let day;
  try {
    day = when.toLocaleDateString(locale, { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' });
  } catch (e) {
    day = when.toLocaleDateString(locale);
  }
  return `${day} ${time}`;
}

function playPing() {
  try {
    if (typeof window === 'undefined') return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    // A context made outside a tap starts suspended on iPhone: wake it first.
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume().catch(() => {});
    [0, 0.25].forEach(offset => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = 988;
      osc.type = 'sine';
      gain.gain.setValueAtTime(0.25, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + offset + 0.2);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.2);
    });
  } catch (e) {}
}

/** Open the reminders sheet from a ?reminders=1 link (a tapped notification). */
export function consumeRemindersParam() {
  try {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (!params.has('reminders')) return false;
    params.delete('reminders');
    const qs = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * A tapped push notification opens the app with ?ack=<id>&at=<iso>: that
 * confirms the ping, so it stops repeating. Returns { id, at } or null.
 */
export function consumeAckParam() {
  try {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('ack');
    if (!id) return null;
    const at = params.get('at');
    params.delete('ack');
    params.delete('at');
    const qs = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    return { id, at };
  } catch (e) {
    return null;
  }
}

/** Tell the server this ping was seen ("done"), so it stops repeating. */
async function ackReminder(id, at) {
  if (!id) return;
  try {
    await api.post(`/api/reminders/${id}/ack`, at ? { fireAt: at } : {});
  } catch (e) {}
}

// A reminder pings again every NAG_MS until "done", at most NAG_REPEATS more times
// (the same rule as the server, backend/services/reminderNag.js).
const NAG_MS = 5 * 60 * 1000;
const NAG_REPEATS = 3;

// ── Data hook shared by the home card and the sheet ──
function useReminders(user, refreshKey) {
  const [reminders, setReminders] = useState(null);
  const [push, setPush] = useState({ available: false, publicKey: null, subscriptions: 0 });
  const load = useCallback(async () => {
    if (!user) return;
    try {
      const res = await api.get('/api/reminders');
      setReminders(res.data.reminders || []);
      if (res.data.push) setPush(res.data.push);
    } catch (e) {
      setReminders(prev => prev || []);
    }
  }, [user]);
  useEffect(() => { load(); }, [load, refreshKey]);
  return { reminders, setReminders, push, load };
}

// ── Notifications panel (native app: the phone's own notifications) ──
function NativeNotificationsPanel({ s }) {
  const [state, setState] = useState('checking'); // checking | granted | prompt | denied
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const refresh = useCallback(async () => {
    const p = await getNativeReminderPermission();
    setState(p === 'unsupported' ? 'denied' : p);
  }, []);
  useEffect(() => {
    refresh();
    const onVisible = () => { try { if (document.visibilityState === 'visible') refresh(); } catch (e) {} };
    try { document.addEventListener('visibilitychange', onVisible); } catch (e) {}
    return () => { try { document.removeEventListener('visibilitychange', onVisible); } catch (e) {} };
  }, [refresh]);

  const turnOn = async () => {
    setBusy(true); setNote('');
    const p = await requestNativeReminderPermission();
    setBusy(false);
    setState(p === 'granted' ? 'granted' : 'denied');
  };
  const test = async () => {
    setBusy(true); setNote('');
    const ok = await sendNativeTestPing({ body: s.nativeTestBody, channelName: s.channelName });
    setBusy(false);
    if (ok) setNote(s.nativeTestSoon);
    else { setNote(''); refresh(); }
  };

  if (state === 'checking') return null;
  const on = state === 'granted';
  return (
    <div className={`rounded-2xl border p-3 ${on ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
      <div className="flex items-start gap-3">
        {on ? <BellRing className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" /> : <BellOff className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />}
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-slate-800 text-sm">{s.notifTitle}</p>
          <p className="text-sm text-slate-600">{on ? s.nativeOn : state === 'denied' ? s.nativeDenied : s.nativeOff}</p>
          {note && <p className="text-sm text-slate-700 mt-1" role="status">{note}</p>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mt-3">
        {state === 'prompt' && (
          <button onClick={turnOn} disabled={busy} className="min-h-[44px] px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-60">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}{s.notifEnable}
          </button>
        )}
        {on && (
          <button onClick={test} disabled={busy} className="min-h-[44px] px-4 rounded-xl bg-white border border-emerald-300 text-emerald-700 text-sm font-semibold flex items-center gap-2 disabled:opacity-60">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}{s.notifTest}
          </button>
        )}
      </div>
    </div>
  );
}

// ── Notifications panel ──
function NotificationsPanel({ s, lang, push }) {
  if (isNativeReminderPlatform()) return <NativeNotificationsPanel s={s} />;
  return <WebNotificationsPanel s={s} lang={lang} push={push} />;
}

function WebNotificationsPanel({ s, lang, push }) {
  const [state, setState] = useState('checking'); // checking | on | off | denied | unsupported | ios | server-off
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    if (needsHomeScreenInstall()) return setState('ios');
    if (!isPushSupported()) return setState('unsupported');
    if (!push.available) return setState('server-off');
    if (getNotificationPermission() === 'denied') return setState('denied');
    const sub = await getCurrentSubscription();
    if (sub) syncExistingSubscription();
    setState(sub && getNotificationPermission() === 'granted' ? 'on' : 'off');
  }, [push.available]);
  useEffect(() => { refresh(); }, [refresh]);

  const turnOn = async () => {
    setBusy(true); setNote('');
    const result = await enablePush(push.publicKey);
    setBusy(false);
    if (result === 'denied') setState('denied');
    else if (result === 'subscribed') setState('on');
    else setNote(s.error);
  };
  const turnOff = async () => {
    setBusy(true);
    await disablePush();
    setBusy(false);
    setState('off');
  };
  const test = async () => {
    setBusy(true); setNote('');
    try {
      await api.post('/api/reminders/push/test', { lang });
      setNote(s.notifTestSent);
    } catch (e) {
      setNote(errorMessage(e, s));
    }
    setBusy(false);
  };

  if (state === 'checking') return null;
  const info = { denied: s.notifDenied, unsupported: s.notifUnsupported, ios: s.notifIos, 'server-off': s.notifServerOff }[state];
  return (
    <div className={`rounded-2xl border p-3 ${state === 'on' ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
      <div className="flex items-start gap-3">
        {state === 'on' ? <BellRing className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" /> : <BellOff className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />}
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-slate-800 text-sm">{s.notifTitle}</p>
          <p className="text-sm text-slate-600">{state === 'on' ? s.notifOn : state === 'off' ? s.notifOff : info}</p>
          {note && <p className="text-sm text-slate-700 mt-1" role="status">{note}</p>}
        </div>
      </div>
      {(state === 'on' || state === 'off') && (
        <div className="flex flex-wrap gap-2 mt-3">
          {state === 'off' && (
            <button onClick={turnOn} disabled={busy} className="min-h-[44px] px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-60">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}{s.notifEnable}
            </button>
          )}
          {state === 'on' && (
            <>
              <button onClick={test} disabled={busy} className="min-h-[44px] px-4 rounded-xl bg-white border border-emerald-300 text-emerald-700 text-sm font-semibold flex items-center gap-2 disabled:opacity-60">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}{s.notifTest}
              </button>
              <button onClick={turnOff} disabled={busy} className="min-h-[44px] px-4 rounded-xl text-slate-500 text-sm">{s.notifDisable}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ── Editor ──
function todayKey() {
  return dayKeyInZone(new Date(), getUserTimeZone());
}

function draftFrom(r) {
  if (!r) {
    return { title: '', emoji: '🔔', time: '08:00', frequency: 'daily', daysOfWeek: [], dayOfMonth: Number(todayKey().slice(8, 10)), date: todayKey(), skipShabbat: true, nag: true };
  }
  return {
    title: r.title, emoji: r.emoji || '🔔', time: r.time, frequency: r.frequency,
    daysOfWeek: r.daysOfWeek || [], dayOfMonth: r.dayOfMonth || Number(todayKey().slice(8, 10)),
    date: r.date || todayKey(), skipShabbat: r.skipShabbat !== false, nag: r.nag !== false
  };
}

function ReminderEditor({ s, lang, isRtl, initial, onCancel, onSaved }) {
  const [draft, setDraft] = useState(() => draftFrom(initial));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  const toggleDay = d => set('daysOfWeek', draft.daysOfWeek.includes(d) ? draft.daysOfWeek.filter(x => x !== d) : [...draft.daysOfWeek, d].sort());

  const save = async () => {
    if (!draft.title.trim()) return setError(s.fieldErrors.title);
    if (draft.frequency === 'weekly' && !draft.daysOfWeek.length) return setError(s.fieldErrors.daysOfWeek);
    setSaving(true); setError('');
    try {
      const body = { ...draft, title: draft.title.trim() };
      const res = initial ? await api.patch(`/api/reminders/${initial.id}`, body) : await api.post('/api/reminders', body);
      onSaved(res.data.reminder);
    } catch (e) {
      setError(errorMessage(e, s));
      setSaving(false);
    }
  };

  const freqs = ['once', 'daily', 'weekly', 'monthly'];
  return (
    <motion.div className="fixed inset-0 z-[80] bg-black/40 flex items-end sm:items-center justify-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onCancel}>
      <motion.div
        dir={isRtl ? 'rtl' : 'ltr'}
        className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl max-h-[92vh] overflow-y-auto overscroll-contain"
        style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
        initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }}
        onClick={e => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-label={initial ? s.edit : s.add}
      >
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h3 className="text-lg font-bold text-slate-800">{initial ? s.edit : s.add}</h3>
          <button onClick={onCancel} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-slate-100" aria-label={s.cancel}><X className="w-5 h-5 text-slate-500" /></button>
        </div>
        <div className="px-4 space-y-4">
          <label className="block">
            <span className="text-sm font-medium text-slate-700">{s.what}</span>
            <input value={draft.title} onChange={e => set('title', e.target.value)} placeholder={s.whatPh} maxLength={200} autoFocus
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-indigo-400" />
          </label>
          <div className="flex gap-1.5 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
            {EMOJIS.map(em => (
              <button key={em} onClick={() => set('emoji', em)} aria-pressed={draft.emoji === em}
                className={`w-10 h-10 shrink-0 rounded-xl text-xl flex items-center justify-center ${draft.emoji === em ? 'bg-indigo-100 ring-2 ring-indigo-400' : 'bg-slate-100'}`}>{em}</button>
            ))}
          </div>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">{s.at}</span>
            <input type="time" value={draft.time} onChange={e => set('time', e.target.value)} dir="ltr"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-indigo-400" />
          </label>
          <div>
            <span className="text-sm font-medium text-slate-700">{s.repeat}</span>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {freqs.map(f => (
                <button key={f} onClick={() => set('frequency', f)} aria-pressed={draft.frequency === f}
                  className={`min-h-[44px] rounded-xl text-sm font-semibold border ${draft.frequency === f ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300'}`}>{s[f]}</button>
              ))}
            </div>
          </div>
          {draft.frequency === 'weekly' && (
            <div>
              <span className="text-sm font-medium text-slate-700">{s.whichDays}</span>
              <div className="mt-1 flex justify-between gap-1">
                {s.dayLetters.map((letter, d) => (
                  <button key={d} onClick={() => toggleDay(d)} aria-pressed={draft.daysOfWeek.includes(d)} aria-label={s.days[d]}
                    className={`w-10 h-10 rounded-full text-sm font-semibold ${draft.daysOfWeek.includes(d) ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{letter}</button>
                ))}
              </div>
            </div>
          )}
          {draft.frequency === 'monthly' && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <span>{s.dayOfMonth}</span>
              <select value={draft.dayOfMonth} onChange={e => set('dayOfMonth', Number(e.target.value))}
                className="rounded-xl border border-slate-300 px-3 py-2 text-base bg-white">
                {Array.from({ length: 31 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              <span>{s.ofMonth}</span>
            </label>
          )}
          {draft.frequency === 'once' && (
            <label className="block">
              <span className="text-sm font-medium text-slate-700">{s.onDate}</span>
              <input type="date" value={draft.date} min={todayKey()} onChange={e => set('date', e.target.value)} dir="ltr"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base bg-white" />
            </label>
          )}
          {draft.frequency !== 'once' && (
            <div className="flex items-center gap-3">
              <span className="text-xl" aria-hidden="true">🕯️</span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-slate-700">{s.skipShabbat}</span>
                <span className="block text-xs text-slate-500">{s.skipShabbatSub}</span>
              </span>
            </div>
          )}
          <label className="flex items-center gap-3 cursor-pointer">
            <span className="text-xl" aria-hidden="true">🔁</span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-medium text-slate-700">{s.nag}</span>
              <span className="block text-xs text-slate-500">{s.nagSub}</span>
            </span>
            <input type="checkbox" checked={draft.nag !== false} onChange={e => set('nag', e.target.checked)} className="w-5 h-5 accent-indigo-600 shrink-0" />
          </label>
          {error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
          <div className="flex gap-2 pt-1">
            <button onClick={save} disabled={saving} className="flex-1 min-h-[48px] rounded-xl bg-indigo-600 text-white font-semibold flex items-center justify-center gap-2 disabled:opacity-60">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}{s.save}
            </button>
            <button onClick={onCancel} className="min-h-[48px] px-5 rounded-xl bg-slate-100 text-slate-700 font-semibold">{s.cancel}</button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

// ── Full-screen sheet ──
// ── Evening digest (recap of today + tomorrow) and morning brief (today, Pro) ──
const DIGEST_KINDS = {
  evening: { url: '/api/reminders/evening-digest', key: 'digest', time: '21:00', icon: '🌙', title: 'digestTitle', sub: 'digestSub' },
  morning: { url: '/api/reminders/morning-brief', key: 'brief', time: '07:00', icon: '☀️', title: 'briefTitle', sub: 'briefSub' }
};

function EveningDigestPanel({ s, lang, push, kind = 'evening' }) {
  const cfg = DIGEST_KINDS[kind] || DIGEST_KINDS.evening;
  const [digest, setDigest] = useState(null); // { enabled, time, nextFireAt, pro? }
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    let alive = true;
    api.get(cfg.url)
      .then(res => { if (alive) setDigest(res.data[cfg.key]); })
      .catch(() => { if (alive) setDigest({ enabled: false, time: cfg.time, nextFireAt: null }); });
    return () => { alive = false; };
  }, [cfg.url, cfg.key, cfg.time]);

  const save = async patch => {
    const prev = digest;
    const next = { ...digest, ...patch };
    if (kind === 'morning' && next.enabled && digest.pro === false) {
      setNote(briefProNote(s, lang));
      return;
    }
    setDigest(next);
    setBusy(true); setNote('');
    try {
      const res = await api.put(cfg.url, {
        enabled: next.enabled, time: next.time, lang: lang === 'he' ? 'he' : 'en', timezone: getUserTimeZone()
      });
      setDigest(res.data[cfg.key]);
    } catch (e) {
      if (e && e.response && e.response.status === 402) {
        setDigest({ ...prev, enabled: false, pro: false });
        setNote(briefProNote(s, lang));
      } else {
        setNote(errorMessage(e, s));
      }
    }
    setBusy(false);
  };

  if (!digest) return null;
  return (
    <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3">
      <div className="flex items-start gap-3">
        <span className="text-2xl w-10 h-10 shrink-0 rounded-xl bg-white flex items-center justify-center">{cfg.icon}</span>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-slate-800 text-sm">
            {s[cfg.title]}
            {kind === 'morning' && <span className="ms-2 align-middle rounded-full bg-amber-100 text-amber-700 text-[10px] font-bold px-1.5 py-0.5">PRO</span>}
          </p>
          <p className="text-sm text-slate-600">{s[cfg.sub]}</p>
        </div>
        <button onClick={() => save({ enabled: !digest.enabled })} disabled={busy} role="switch" aria-checked={digest.enabled} aria-label={s[cfg.title]}
          className={`relative w-12 h-7 shrink-0 rounded-full transition disabled:opacity-60 ${digest.enabled ? 'bg-indigo-600' : 'bg-slate-300'}`}>
          <span className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${digest.enabled ? 'start-6' : 'start-1'}`} />
        </button>
      </div>
      {digest.enabled && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-2 text-slate-700">
            {s.digestAt}
            <input type="time" value={digest.time} disabled={busy}
              onChange={e => { if (e.target.value) save({ time: e.target.value }); }}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-slate-800" />
          </label>
          {digest.nextFireAt && <span className="text-xs text-indigo-600">{s.digestNext}: {describeNext(digest.nextFireAt, lang)}</span>}
          <span className="text-xs text-slate-500 w-full">{s.digestShabbat}{push && !push.subscriptions ? ` · ${s.digestNeedsPush}` : ''}</span>
        </div>
      )}
      {note && <p className="text-sm text-rose-600 mt-1" role="alert">{note}</p>}
    </div>
  );
}

// The store apps never mention Pro or upgrading (App Store 3.1.1): a neutral line instead.
function briefProNote(s, lang) {
  if (isNativeApp()) return lang === 'he' ? 'סיכום הבוקר אינו זמין בחשבון הזה כרגע.' : 'The morning brief is not available for this account right now.';
  return s.briefPro;
}

export default function Reminders({ lang = 'he', user, onClose, onChanged, onRequireLogin }) {
  const s = getStrings(lang);
  const isRtl = lang === 'he';
  const { reminders, setReminders, push, load } = useReminders(user, 0);
  const [editing, setEditing] = useState(null); // null | 'new' | reminder
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && !editing) onClose(); };
    try { document.addEventListener('keydown', onKey); } catch (e) {}
    return () => { try { document.removeEventListener('keydown', onKey); } catch (e) {} };
  }, [onClose, editing]);

  const changed = () => { load(); if (onChanged) onChanged(); };

  const toggleActive = async r => {
    setError('');
    setReminders(list => list.map(x => (x.id === r.id ? { ...x, active: !r.active } : x)));
    try {
      await api.patch(`/api/reminders/${r.id}`, { active: !r.active });
      changed();
    } catch (e) {
      setError(errorMessage(e, s));
      load();
    }
  };
  const remove = async r => {
    try { if (!window.confirm(s.confirmDelete)) return; } catch (e) {}
    setReminders(list => list.filter(x => x.id !== r.id));
    try {
      await api.delete(`/api/reminders/${r.id}`);
      changed();
    } catch (e) {
      setError(errorMessage(e, s));
      load();
    }
  };

  return (
    <motion.div
      className="fixed inset-0 z-[70] bg-slate-50 flex flex-col"
      dir={isRtl ? 'rtl' : 'ltr'}
      initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }}
      transition={{ duration: 0.2 }}
      role="dialog" aria-modal="true" aria-label={s.title}
    >
      <div className="flex items-center gap-2 px-3 bg-white border-b border-slate-200" style={{ paddingTop: '0.5rem', paddingBottom: '0.5rem' }}>
        <button onClick={onClose} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-slate-100" aria-label={s.back}>
          {isRtl ? <ChevronRight className="w-6 h-6 text-slate-600" /> : <ChevronLeft className="w-6 h-6 text-slate-600" />}
        </button>
        <h2 className="flex-1 min-w-0 truncate text-lg font-bold text-slate-800">{s.title}</h2>
        {user && (
          <button onClick={() => setEditing('new')} className="min-h-[44px] px-3 rounded-xl bg-indigo-600 text-white text-sm font-semibold flex items-center gap-1.5">
            <Plus className="w-4 h-4" />{s.add}
          </button>
        )}
      </div>
      <div className="flex-1 overflow-y-auto overscroll-contain" style={{ paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom))' }}>
        <div className="max-w-lg mx-auto p-4 space-y-4">
          {!user ? (
            <div className="text-center py-12">
              <div className="text-5xl mb-3">🔔</div>
              <p className="font-semibold text-slate-800 mb-4">{s.loginNeeded}</p>
              <button onClick={onRequireLogin} className="min-h-[44px] px-6 rounded-xl bg-indigo-600 text-white font-semibold">{s.login}</button>
            </div>
          ) : (
            <>
              <NotificationsPanel s={s} lang={lang} push={push} />
              {!isNativeApp() && <EveningDigestPanel s={s} lang={lang} push={push} kind="morning" />}
              <EveningDigestPanel s={s} lang={lang} push={push} />
              {error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
              {reminders === null ? (
                <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-indigo-500" /></div>
              ) : reminders.length === 0 ? (
                <div className="text-center py-10 px-4">
                  <div className="text-5xl mb-3">⏰</div>
                  <p className="font-semibold text-slate-800">{s.emptyTitle}</p>
                  <p className="text-sm text-slate-500 mt-1">{s.emptySub}</p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {reminders.map(r => (
                    <li key={r.id} className={`bg-white rounded-2xl border border-slate-200 p-3 flex items-center gap-3 ${r.active ? '' : 'opacity-60'}`}>
                      <span className="text-2xl w-10 h-10 shrink-0 rounded-xl bg-indigo-50 flex items-center justify-center">{r.emoji}</span>
                      <button onClick={() => setEditing(r)} className="flex-1 min-w-0 text-start">
                        <span className="block font-semibold text-slate-800 truncate">{r.title}</span>
                        <span className="block text-sm text-slate-500 truncate">{describeSchedule(r, lang)} · {r.nag !== false ? s.nagBadge : s.singleBadge}</span>
                        <span className="block text-xs text-indigo-600 truncate">
                          {r.active && r.nextFireAt ? `${s.next}: ${describeNext(r.nextFireAt, lang)}` : (r.frequency === 'once' && r.lastFiredAt ? s.done : s.paused)}
                        </span>
                      </button>
                      <button onClick={() => toggleActive(r)} role="switch" aria-checked={r.active} aria-label={r.active ? s.pause : s.resume}
                        className={`relative w-12 h-7 shrink-0 rounded-full transition ${r.active ? 'bg-indigo-600' : 'bg-slate-300'}`}>
                        <span className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${r.active ? 'start-6' : 'start-1'}`} />
                      </button>
                      <button onClick={() => remove(r)} className="w-11 h-11 shrink-0 flex items-center justify-center rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50" aria-label={s.del}>
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
      <AnimatePresence>
        {editing && (
          <ReminderEditor
            s={s} lang={lang} isRtl={isRtl}
            initial={editing === 'new' ? null : editing}
            onCancel={() => setEditing(null)}
            onSaved={() => { setEditing(null); changed(); }}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
}

// ── Home card + in-app pings ──
/**
 * Shows the next reminders on the home screen and pings in the app when one
 * is due (sound + banner, and a system notification when this browser has no
 * push subscription). Push, when on, is sent by the server even if the app is
 * closed; this covers the app being open, and devices without Web Push.
 */
/**
 * Keeps the reminders list fresh, hands it to the calendar (onReminders) and
 * shows the in-app ping when one is due. Renders nothing else: reminders live
 * in the calendar, not in a card at the top of the home screen.
 */
export function RemindersPinger({ lang = 'he', user, refreshKey, onReminders, onOpenReminders }) {
  const s = getStrings(lang);
  const isRtl = lang === 'he';
  const { reminders, push, load } = useReminders(user, refreshKey);
  const [pings, setPings] = useState([]);
  const pingsRef = useRef([]);
  pingsRef.current = pings;
  const firedRef = useRef(new Set());
  const hasPushRef = useRef(false);
  // Native app: the phone itself plays the ping (local notifications).
  const nativePingsRef = useRef(false);

  // iPhone app: the server pings the phone itself (push). While that works the
  // phone does not also schedule local copies, or every ping would ring twice.
  const [pushReady, setPushReady] = useState(isNativePushRegistered());
  useEffect(() => onNativePushChange(setPushReady), []);
  useEffect(() => {
    if (user) registerNativePush();
  }, [user]);

  // Native app: hand the coming pings to the phone so they sound with the app closed.
  useEffect(() => {
    if (!isNativeReminderPlatform() || !reminders) return;
    syncNativeReminders(user && !pushReady ? reminders : [], { channelName: s.channelName })
      .then(() => getNativeReminderPermission())
      .then(p => { nativePingsRef.current = pushReady || p === 'granted'; })
      .catch(() => {});
  }, [user, reminders, s.channelName, pushReady]);

  // Tapping a reminder ping opens the reminders screen (a task's opens today).
  const openRef = useRef(onOpenReminders);
  openRef.current = onOpenReminders;
  // Tapping it also confirms it, so its repeats stop.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => listenForReminderTaps(({ kind, reminderId, at }) => {
    ackReminder(reminderId, at ? new Date(at).toISOString() : null).then(() => { try { loadRef.current(); } catch (e) {} });
    if (kind !== 'task' && openRef.current) openRef.current();
  }), []);

  // Opened from a tapped push notification: confirm that ping.
  useEffect(() => {
    if (!user) return;
    const ack = consumeAckParam();
    if (ack) ackReminder(ack.id, ack.at).then(() => load());
  }, [user, load]);

  useEffect(() => {
    if (onReminders) onReminders(user ? (reminders || []) : []);
  }, [user, reminders, onReminders]);

  useEffect(() => {
    let alive = true;
    getCurrentSubscription().then(sub => { if (alive) hasPushRef.current = !!sub && push.available; });
    return () => { alive = false; };
  }, [push.available, refreshKey]);

  // Refresh periodically and when the app comes back to the foreground.
  useEffect(() => {
    if (!user) return undefined;
    const id = setInterval(load, 5 * 60 * 1000);
    const onVisible = () => { try { if (document.visibilityState === 'visible') load(); } catch (e) {} };
    try { document.addEventListener('visibilitychange', onVisible); } catch (e) {}
    return () => {
      clearInterval(id);
      try { document.removeEventListener('visibilitychange', onVisible); } catch (e) {}
    };
  }, [user, load]);

  // In-app ping when a reminder's time arrives.
  useEffect(() => {
    if (!user || !reminders || !reminders.length) return undefined;
    const check = () => {
      const now = Date.now();
      let fired = false;
      for (const r of reminders) {
        if (!r.active || !r.nextFireAt) continue;
        const at = new Date(r.nextFireAt).getTime();
        const key = `${r.id}|${r.nextFireAt}`;
        if (at <= now && now - at < 5 * 60 * 1000 && !firedRef.current.has(key)) {
          firedRef.current.add(key);
          fired = true;
          if (!nativePingsRef.current) playPing();
          setPings(list => [...list.filter(p => p.key !== key), { key, id: r.id, at: r.nextFireAt, nag: r.nag !== false, count: 0, lastAt: now, emoji: r.emoji, title: r.title, time: r.time }]);
          let hidden = false;
          try { hidden = document.visibilityState !== 'visible'; } catch (e) {}
          if (hidden && !hasPushRef.current && getNotificationPermission() === 'granted') {
            try { new Notification(`${r.emoji} ${r.title}`, { body: r.time, icon: '/icon.svg', tag: `reminder-${r.id}-${at}` }); } catch (e) {}
          }
        }
      }
      // A reminder still on screen pings again every 5 minutes (up to 3 times) until "done".
      let renag = false;
      const nextPings = pingsRef.current.map(p => {
        if (!p.nag || p.count >= NAG_REPEATS || now - p.lastAt < NAG_MS) return p;
        renag = true;
        return { ...p, count: p.count + 1, lastAt: now };
      });
      if (renag) {
        if (!nativePingsRef.current) playPing();
        setPings(nextPings);
      }
      if (fired) setTimeout(load, 5000);
    };
    check();
    const id = setInterval(check, 15000);
    return () => clearInterval(id);
  }, [user, reminders, load]);

  if (!user || !reminders) return null;

  return (
    <>
      {/* In-app ping banner */}
      <div className="fixed inset-x-0 z-[95] flex flex-col items-center gap-2 px-4 pointer-events-none" style={{ top: 'max(0.75rem, env(safe-area-inset-top))' }}>
        <AnimatePresence>
          {pings.map(p => (
            <motion.div key={p.key} dir={isRtl ? 'rtl' : 'ltr'} role="alert"
              initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}
              className="pointer-events-auto w-full max-w-md bg-white rounded-2xl shadow-2xl border border-amber-200 p-3 flex items-center gap-3">
              <span className="text-3xl shrink-0">{p.emoji}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-xs font-semibold text-amber-600">{s.reminder} · <span dir="ltr">{p.time}</span></span>
                <span className="block font-bold text-slate-800 truncate">{p.title}</span>
              </span>
              <button onClick={() => { setPings(list => list.filter(x => x.key !== p.key)); ackReminder(p.id, p.at).then(() => load()); }}
                className="min-h-[44px] px-4 rounded-xl bg-amber-500 text-white font-semibold shrink-0">{s.gotIt}</button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </>
  );
}

function localDayKey(date) {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

/**
 * Active reminders that ping on the given local date, sorted by time.
 * A task's ping is left out: the task itself is already in the calendar.
 */
export function remindersOnDate(reminders, date) {
  if (!reminders || !reminders.length || !date || isNaN(date.getTime())) return [];
  const weekday = date.getDay();
  // The server never pings on Shabbat.
  if (weekday === 6) return [];
  const key = localDayKey(date);
  return reminders.filter(r => {
    if (!r.active || r.kind === 'task') return false;
    switch (r.frequency) {
      case 'daily': return true;
      case 'weekly': return (r.daysOfWeek || []).includes(weekday);
      case 'monthly': return Number(r.dayOfMonth) === date.getDate();
      case 'once': return r.date === key;
      default: return false;
    }
  }).sort((a, b) => String(a.time).localeCompare(String(b.time)));
}

/** A reminder as a small amber line inside a calendar day. */
export function ReminderChip({ reminder, lang = 'he', onClick }) {
  const s = getStrings(lang);
  return (
    <button type="button" onClick={e => { e.stopPropagation(); if (onClick) onClick(reminder); }}
      title={`${s.reminder}: ${reminder.title}`}
      className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 hover:bg-amber-100 transition text-start min-w-0">
      <span className="shrink-0">{reminder.emoji || '🔔'}</span>
      <span className="shrink-0 font-semibold" dir="ltr">{reminder.time}</span>
      <span className="flex-1 min-w-0 truncate">{reminder.title}</span>
      <Bell className="w-3 h-3 text-amber-500 shrink-0" />
    </button>
  );
}
