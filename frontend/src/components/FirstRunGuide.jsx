import React, { useEffect, useRef, useState } from 'react';
import { X, Sparkles, Mic, CalendarPlus, CalendarDays, Users, Link2, Bell, BellRing, ChevronLeft, ChevronRight, MessageCircle, Check } from 'lucide-react';
import safeStorage from '../utils/safeStorage';
import api from '../api/axios';
import { isPushSupported, needsHomeScreenInstall, enablePush, getNotificationPermission } from '../utils/pushNotifications';
import { isNativeReminderPlatform, getNativeReminderPermission, requestNativeReminderPermission } from '../utils/nativeReminders';

/**
 * First-run guide: a short, skippable walkthrough shown once to a new user
 * after their first sign-in, and again on demand from the account menu.
 *
 * It is a self-contained card deck (no spotlight on home-screen elements),
 * so it keeps working whatever order the home screen is in.
 */

const GUIDE_KEY_PREFIX = 'calendai-guide-done-';
// Accounts created before this guide existed (or more than two weeks ago) don't get it automatically.
const NEW_USER_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

function guideKey(user) {
  return GUIDE_KEY_PREFIX + String(user?._id || user?.id || user?.email || 'me');
}

/** Should the guide open by itself for this signed-in user? */
export function shouldAutoShowGuide(user) {
  if (!user) return false;
  try {
    if (safeStorage.getItem(guideKey(user)) === '1') return false;
  } catch (e) {
    return false;
  }
  try {
    if (!user.createdAt) return false;
    const created = new Date(user.createdAt).getTime();
    if (!Number.isFinite(created)) return false;
    return Date.now() - created < NEW_USER_WINDOW_MS;
  } catch (e) {
    return false;
  }
}

export function markGuideDone(user) {
  try { safeStorage.setItem(guideKey(user), '1'); } catch (e) {}
}

const TEXT = {
  he: {
    skip: 'דלג',
    next: 'הבא',
    back: 'הקודם',
    start: 'יאללה, מתחילים',
    stepOf: (i, n) => `${i} מתוך ${n}`,
    steps: [
      {
        title: 'ברוכים הבאים ל-CalendAI 👋',
        body: 'היומן שמבין עברית. בדקה אחת נראה לך את הדברים החשובים. אפשר לדלג בכל רגע ולחזור למדריך מהתפריט.',
      },
      {
        title: 'פשוט כותבים מה צריך',
        body: 'בתיבה בעמוד הבית כותבים במילים שלך, ולוחצים "הוסף ללוח שנה". ה-AI מבין תאריך, שעה וחזרות, ומכניס ליומן.',
        sample: 'פגישה עם דנה מחר ב-10',
        result: 'פגישה עם דנה',
        resultSub: 'מחר · 10:00',
      },
      {
        title: 'או אומרים בקול',
        body: 'לוחצים על המיקרופון הסגול באמצע הסרגל התחתון ומדברים. אפשר גם כמה דברים ביחד: "חדר כושר ב-7 ואחר כך קניות".',
      },
      {
        title: 'אירוע ידני ותצוגת שבוע',
        body: 'רוצים לבחור הכל לבד? "אירוע ידני" פותח טופס רגיל. בלשונית "לו״ז" בסרגל התחתון רואים את כל השבוע במבט אחד.',
      },
      {
        title: 'משימות ואתגרים',
        body: 'אומרים "משימה" או "תזכיר לי" ומקבלים עיגול עם התראה בזמן. כשסיימתם, מחליקים על העיגול. אתגרים יומיים מחכים בלשונית "כלים".',
      },
      {
        title: 'תזכורת או התראה',
        body: 'תזכורת ("תזכיר לי") חוזרת כל 5 דקות, עד 3 פעמים, עד שלוחצים "בוצע". התראה ("שלח לי התראה") היא פינג אחד בלבד. כדי לבטל, כותבים בצ\'אט "בטל את התזכורת על…" וכל הסדרה מתבטלת בלחיצה. "דלג השבוע על…" מדלג רק על הפעם הקרובה.',
        reminderLabel: 'תזכורת',
        reminderTitle: 'לכבות אור במקרר',
        reminderSub: 'שוב בעוד 5 דק׳ · עד "בוצע"',
        done: 'בוצע',
        notifLabel: 'התראה',
        notifTitle: 'פינג אחד וזהו',
        cancelSample: 'בטל את התזכורת על המקרר',
      },
      {
        title: 'קביעת פגישות בלי הלוך ושוב',
        body: 'בלשונית "תיאום" יוצרים קישור אישי ושולחים בוואטסאפ. הצד השני בוחר שעה פנויה, והפגישה נכנסת ליומן של שניכם.',
      },
      {
        title: 'שלא תפספסו שום דבר',
        body: 'כדי שתזכורות ומשימות יקפצו על המסך גם כשהאפליקציה סגורה, צריך לאשר התראות.',
      },
    ],
    notifAllow: 'אפשר התראות',
    notifOn: 'התראות פעילות. נזכיר לך בזמן.',
    notifDenied: 'ההתראות חסומות. אפשר להפעיל אותן בהגדרות הטלפון, תחת CalendAI.',
    notifIos: 'באייפון, התראות מהדפדפן עובדות רק אחרי "הוספה למסך הבית" (כפתור השיתוף ⬆️). או מורידים את האפליקציה מה-App Store.',
    notifUnsupported: 'המכשיר הזה לא תומך בהתראות. נזכיר לך כשהאפליקציה פתוחה.',
    notifError: 'לא הצלחנו להפעיל עכשיו. אפשר לנסות שוב ממסך "תזכורות".',
  },
  en: {
    skip: 'Skip',
    next: 'Next',
    back: 'Back',
    start: "Let's go",
    stepOf: (i, n) => `${i} of ${n}`,
    steps: [
      {
        title: 'Welcome to CalendAI 👋',
        body: "The calendar that understands you. In one minute we'll show you the essentials. Skip any time, and replay this guide from the menu.",
      },
      {
        title: 'Just type what you need',
        body: 'Type it in your own words in the box on the home screen and tap "Add to Calendar". The AI gets the date, time and repeats, and puts it in your calendar.',
        sample: 'Meeting with Dana tomorrow at 10',
        result: 'Meeting with Dana',
        resultSub: 'Tomorrow · 10:00',
      },
      {
        title: 'Or just say it',
        body: 'Tap the purple mic in the middle of the bottom bar and speak. You can say several things at once: "gym at 7 and then groceries".',
      },
      {
        title: 'Manual event and week view',
        body: 'Want to pick everything yourself? "Manual event" opens a regular form. The "Schedule" tab in the bottom bar shows your whole week at a glance.',
      },
      {
        title: 'Tasks and challenges',
        body: 'Say "task" or "remind me" and you get a circle with a ping on time. Done? Swipe the circle. Daily challenges are waiting under "Tools".',
      },
      {
        title: 'Reminder or notification',
        body: 'A reminder ("remind me") pings again every 5 minutes, up to 3 times, until you tap "Done". A notification ("notify me") is a single ping. To cancel, type "cancel the … reminder" and the whole series goes in one tap. "Skip … this week" skips just the next time.',
        reminderLabel: 'Reminder',
        reminderTitle: 'Turn off the fridge light',
        reminderSub: 'Again in 5 min · until "Done"',
        done: 'Done',
        notifLabel: 'Notification',
        notifTitle: 'One ping, that\'s it',
        cancelSample: 'Cancel the fridge reminder',
      },
      {
        title: 'Meetings without the back-and-forth',
        body: 'Under "Meet" you create a personal link and send it on WhatsApp. They pick a free slot, and the meeting lands in both your calendars.',
      },
      {
        title: "Don't miss a thing",
        body: 'To get reminders and tasks on your screen even when the app is closed, allow notifications.',
      },
    ],
    notifAllow: 'Allow notifications',
    notifOn: "Notifications are on. We'll remind you on time.",
    notifDenied: 'Notifications are blocked. You can turn them on in your phone settings, under CalendAI.',
    notifIos: 'On iPhone, browser notifications only work after "Add to Home Screen" (the Share button ⬆️), or get the app from the App Store.',
    notifUnsupported: "This device doesn't support notifications. We'll remind you while the app is open.",
    notifError: "Couldn't turn them on right now. You can try again from Reminders.",
  },
};

// ── Small illustrations, one per step ──

function Phone({ children }) {
  return (
    <div className="mx-auto w-[220px] max-w-full rounded-[22px] bg-white shadow-soft border border-[#ECEAF3] p-3">
      {children}
    </div>
  );
}

function IllustrationWelcome() {
  return (
    <div className="flex flex-col items-center justify-center">
      <div className="w-24 h-24 rounded-[28px] bg-aurora shadow-glow flex items-center justify-center">
        <CalendarDays className="w-12 h-12 text-white" />
      </div>
      <div className="flex gap-2 mt-4">
        {[Sparkles, Mic, Users, Bell].map((Icon, i) => (
          <span key={i} className="w-9 h-9 rounded-xl bg-white shadow-soft flex items-center justify-center text-[#6D5DF6]">
            <Icon className="w-4 h-4" />
          </span>
        ))}
      </div>
    </div>
  );
}

function IllustrationType({ s }) {
  return (
    <Phone>
      <div className="rounded-xl border-2 border-[#C9C1FF] px-3 py-2 text-[13px] text-[#0E1020] text-start">
        {s.sample}<span className="inline-block w-[2px] h-3.5 bg-[#6D5DF6] align-middle ms-0.5 animate-pulse" />
      </div>
      <div className="mt-2 h-8 rounded-xl bg-aurora text-white text-xs font-bold flex items-center justify-center gap-1">
        <Sparkles className="w-3.5 h-3.5" />
      </div>
      <div className="mt-3 rounded-xl bg-[#F4F1FF] border-s-4 border-[#6D5DF6] px-3 py-2 text-start">
        <p className="text-[13px] font-bold text-[#0E1020]">{s.result}</p>
        <p className="text-[11px] text-[#6B6E85]">{s.resultSub}</p>
      </div>
    </Phone>
  );
}

function IllustrationVoice() {
  return (
    <div className="flex flex-col items-center">
      <div className="relative w-28 h-28 flex items-center justify-center">
        <span className="absolute inset-0 rounded-full bg-[#8B5CF6]/15 animate-ping" />
        <span className="absolute inset-3 rounded-full bg-[#8B5CF6]/20" />
        <span className="relative w-16 h-16 rounded-full bg-aurora shadow-glow flex items-center justify-center">
          <Mic className="w-8 h-8 text-white" />
        </span>
      </div>
      <div className="mt-3 flex items-end gap-1 h-6" aria-hidden="true">
        {[10, 18, 12, 22, 14, 20, 9].map((h, i) => (
          <span key={i} className="w-1.5 rounded-full bg-[#A78BFA]" style={{ height: h }} />
        ))}
      </div>
    </div>
  );
}

function IllustrationWeek({ isRTL }) {
  const days = isRTL ? ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const blocks = [[1, 2], [0], [2, 1], [], [1], [0, 2], []];
  const tones = ['bg-[#C4B5FD]', 'bg-[#A7F3D0]', 'bg-[#FBCFE8]'];
  return (
    <Phone>
      <div className="grid grid-cols-7 gap-1">
        {days.map((d, i) => (
          <div key={i} className="flex flex-col items-center gap-1">
            <span className={`text-[10px] font-bold ${i === 2 ? 'text-white bg-[#6D5DF6] rounded-full w-5 h-5 flex items-center justify-center' : 'text-[#6B6E85]'}`}>{d}</span>
            <div className="w-full h-20 rounded-md bg-[#F6F5FB] p-0.5 flex flex-col gap-0.5">
              {blocks[i].map((b, j) => <span key={j} className={`block h-4 rounded ${tones[b]}`} />)}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 h-8 rounded-xl border border-[#ECEAF3] flex items-center justify-center gap-1.5 text-[#0E1020]">
        <CalendarPlus className="w-4 h-4" />
        <span className="w-12 h-2 rounded bg-[#ECEAF3]" />
      </div>
    </Phone>
  );
}

function IllustrationTasks() {
  const items = [
    { e: '💧', done: true },
    { e: '📖', done: false },
    { e: '🚶', done: false },
    { e: '🏆', done: false },
  ];
  return (
    <div className="flex justify-center gap-3">
      {items.map((it, i) => (
        <div key={i} className={`relative w-14 h-14 rounded-full border-[3px] flex items-center justify-center text-2xl bg-white ${it.done ? 'border-emerald-400' : 'border-[#C4B5FD]'}`}>
          {it.e}
          {it.done && (
            <span className="absolute -bottom-1 -end-1 w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center">
              <Check className="w-3 h-3" />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function IllustrationReminder({ s }) {
  return (
    <div className="mx-auto w-[250px] max-w-full flex flex-col gap-2 text-start">
      <div className="rounded-2xl bg-white shadow-soft border border-amber-200 px-3 py-2 flex items-center gap-2">
        <span className="relative shrink-0">
          <BellRing className="w-6 h-6 text-amber-500" />
          <span className="absolute -top-1 -end-1.5 text-[9px] font-bold text-white bg-amber-500 rounded-full px-1">×3</span>
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[10px] font-semibold text-amber-600">{s.reminderLabel} · <span dir="ltr">09:30</span></span>
          <span className="block text-[13px] font-bold text-[#0E1020] truncate">{s.reminderTitle}</span>
          <span className="block text-[10px] text-[#6B6E85] truncate">{s.reminderSub}</span>
        </span>
        <span className="shrink-0 text-[11px] font-bold text-white bg-amber-500 rounded-lg px-2 py-1">{s.done}</span>
      </div>
      <div className="rounded-2xl bg-white/90 border border-[#ECEAF3] px-3 py-2 flex items-center gap-2">
        <Bell className="w-5 h-5 text-[#6D5DF6] shrink-0" />
        <span className="min-w-0">
          <span className="block text-[10px] font-semibold text-[#6D5DF6]">{s.notifLabel}</span>
          <span className="block text-[12px] font-semibold text-[#0E1020] truncate">{s.notifTitle}</span>
        </span>
      </div>
      <div className="self-end max-w-[90%] rounded-2xl rounded-ee-md bg-[#6D5DF6] text-white text-[12px] px-3 py-1.5">
        {s.cancelSample}
      </div>
    </div>
  );
}

function IllustrationMeet() {
  return (
    <Phone>
      <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2">
        <MessageCircle className="w-4 h-4 text-emerald-600 shrink-0" />
        <span className="flex items-center gap-1 text-[11px] text-emerald-700 font-medium truncate" dir="ltr">
          <Link2 className="w-3 h-3" /> calendai.org/meet/…
        </span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {['09:00', '10:30', '12:00', '14:00', '16:30', '18:00'].map((tm, i) => (
          <span key={tm} className={`text-[11px] rounded-lg py-1.5 text-center font-semibold ${i === 1 ? 'bg-[#6D5DF6] text-white' : 'bg-[#F6F5FB] text-[#0E1020]'}`} dir="ltr">{tm}</span>
        ))}
      </div>
    </Phone>
  );
}

function IllustrationBell() {
  return (
    <div className="flex flex-col items-center">
      <div className="w-[240px] max-w-full rounded-2xl bg-white/90 shadow-soft border border-[#ECEAF3] px-3 py-2.5 flex items-start gap-2.5 text-start">
        <span className="w-8 h-8 rounded-lg bg-aurora shrink-0 flex items-center justify-center">
          <CalendarDays className="w-4 h-4 text-white" />
        </span>
        <span className="min-w-0">
          <span className="block w-20 h-2 rounded bg-[#0E1020]/70" />
          <span className="block w-36 max-w-full h-2 rounded bg-[#ECEAF3] mt-1.5" />
        </span>
      </div>
      <BellRing className="w-10 h-10 text-[#6D5DF6] mt-4" />
    </div>
  );
}

// ── Notifications button on the last step ──

function NotificationsStep({ s }) {
  const [state, setState] = useState('idle'); // idle | busy | on | denied | ios | unsupported | error

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (isNativeReminderPlatform()) {
          const p = await getNativeReminderPermission();
          if (alive && p === 'granted') setState('on');
          return;
        }
        if (getNotificationPermission() === 'granted') { if (alive) setState('on'); }
      } catch (e) {}
    })();
    return () => { alive = false; };
  }, []);

  const allow = async () => {
    setState('busy');
    try {
      if (isNativeReminderPlatform()) {
        const p = await requestNativeReminderPermission();
        setState(p === 'granted' ? 'on' : 'denied');
        return;
      }
      if (needsHomeScreenInstall()) { setState('ios'); return; }
      if (!isPushSupported()) { setState('unsupported'); return; }
      let publicKey = null;
      try {
        const res = await api.get('/api/reminders');
        publicKey = res?.data?.push?.available ? res.data.push.publicKey : null;
      } catch (e) {}
      if (!publicKey) {
        // Server push is off: still ask, so in-app pings can show as system notifications.
        const perm = typeof Notification !== 'undefined' ? await Notification.requestPermission() : 'denied';
        setState(perm === 'granted' ? 'on' : 'denied');
        return;
      }
      const result = await enablePush(publicKey);
      setState(result === 'subscribed' ? 'on' : result === 'denied' ? 'denied' : 'error');
    } catch (e) {
      setState('error');
    }
  };

  if (state === 'on') {
    return (
      <p className="mt-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-medium px-3 py-2.5 flex items-center gap-2" role="status">
        <BellRing className="w-4 h-4 shrink-0" /> {s.notifOn}
      </p>
    );
  }
  const note = { denied: s.notifDenied, ios: s.notifIos, unsupported: s.notifUnsupported, error: s.notifError }[state];
  return (
    <div className="mt-4">
      {note ? (
        <p className="rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-sm px-3 py-2.5" role="status">{note}</p>
      ) : (
        <button
          onClick={allow}
          disabled={state === 'busy'}
          className="w-full min-h-[48px] rounded-2xl bg-white border-2 border-[#6D5DF6] text-[#6D5DF6] font-bold flex items-center justify-center gap-2 disabled:opacity-60"
        >
          <Bell className="w-5 h-5" /> {s.notifAllow}
        </button>
      )}
    </div>
  );
}

export default function FirstRunGuide({ lang = 'he', onClose }) {
  const isRTL = lang === 'he';
  const s = TEXT[isRTL ? 'he' : 'en'];
  const steps = s.steps;
  const [i, setI] = useState(0);
  const touch = useRef(null);
  const last = i === steps.length - 1;
  const step = steps[i];

  const next = () => (last ? onClose() : setI(v => Math.min(v + 1, steps.length - 1)));
  const back = () => setI(v => Math.max(v - 1, 0));

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') (isRTL ? back : next)();
      else if (e.key === 'ArrowLeft') (isRTL ? next : back)();
    };
    try { window.addEventListener('keydown', onKey); } catch (e) {}
    return () => { try { window.removeEventListener('keydown', onKey); } catch (e) {} };
  });

  const onTouchStart = (e) => { try { touch.current = e.touches[0].clientX; } catch (err) { touch.current = null; } };
  const onTouchEnd = (e) => {
    try {
      if (touch.current == null) return;
      const dx = e.changedTouches[0].clientX - touch.current;
      touch.current = null;
      if (Math.abs(dx) < 50) return;
      // Hebrew reads right to left, so the next card comes from the left.
      const forward = isRTL ? dx > 0 : dx < 0;
      if (forward) { if (!last) next(); } else back();
    } catch (err) {}
  };

  const illustration = [
    <IllustrationWelcome key="w" />,
    <IllustrationType key="t" s={step} />,
    <IllustrationVoice key="v" />,
    <IllustrationWeek key="k" isRTL={isRTL} />,
    <IllustrationTasks key="c" />,
    <IllustrationReminder key="r" s={step} />,
    <IllustrationMeet key="m" />,
    <IllustrationBell key="b" />,
  ][i];

  const BackIcon = isRTL ? ChevronRight : ChevronLeft;

  return (
    <div
      className="fixed inset-0 z-[300] flex items-end sm:items-center justify-center bg-[#0E1020]/55 backdrop-blur-[2px]"
      dir={isRTL ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-label={step.title}
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-[28px] sm:rounded-[28px] shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {/* Illustration */}
        <div className="relative bg-gradient-to-b from-[#F1EDFF] to-white pt-12 pb-6 px-6 min-h-[230px] flex items-center justify-center">
          <button
            onClick={onClose}
            className="absolute top-3 end-3 min-h-[40px] px-3 rounded-full text-sm font-semibold text-[#6B6E85] hover:bg-white/70 flex items-center gap-1"
          >
            {last ? <X className="w-4 h-4" /> : s.skip}
          </button>
          <span className="absolute top-4 start-4 text-xs font-semibold text-[#A3A6BB]">{s.stepOf(i + 1, steps.length)}</span>
          <div key={i} className="w-full animate-[guideIn_.28s_ease-out]">{illustration}</div>
        </div>

        {/* Text */}
        <div className="px-6 pt-2 pb-5 text-start">
          <h2 className="text-xl font-extrabold text-[#0E1020] leading-snug">{step.title}</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-[#4B4E63]">{step.body}</p>
          {last && <NotificationsStep s={s} />}

          {/* Dots */}
          <div className="mt-5 flex justify-center gap-1.5" aria-hidden="true">
            {steps.map((_, d) => (
              <span key={d} className={`h-2 rounded-full transition-all ${d === i ? 'w-6 bg-[#6D5DF6]' : 'w-2 bg-[#DCD7F5]'}`} />
            ))}
          </div>

          {/* Buttons */}
          <div className="mt-4 flex gap-2">
            {i > 0 && (
              <button
                onClick={back}
                aria-label={s.back}
                className="w-12 h-12 shrink-0 rounded-2xl border border-[#ECEAF3] text-[#0E1020] flex items-center justify-center hover:bg-[#F6F5FB]"
              >
                <BackIcon className="w-5 h-5" />
              </button>
            )}
            <button
              onClick={next}
              className="flex-1 h-12 rounded-2xl bg-aurora text-white font-bold shadow-glow hover:brightness-105"
            >
              {last ? s.start : s.next}
            </button>
          </div>
        </div>
      </div>
      <style>{'@keyframes guideIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}'}</style>
    </div>
  );
}
