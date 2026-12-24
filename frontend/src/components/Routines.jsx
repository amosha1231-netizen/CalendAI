import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Plus, Check, Flame, Trophy, Share2, Users, Search, Loader2, Trash2, Edit3, Copy, ChevronLeft, ChevronRight, Globe, Lock, Minus, BarChart3, Compass, ListChecks } from 'lucide-react';
import api from '../api/axios';
import safeStorage from '../utils/safeStorage';
import { scheduleRestEnd, cancelRestEnd } from '../utils/restNotification';

// ── Strings (he, en; fr/es fall back to en) ──
const STRINGS = {
  he: {
    title: 'רוטינות ואתגרים', tabToday: 'היום', tabProgress: 'איך אני עומד', tabDiscover: 'גלה',
    newRoutine: 'רוטינה חדשה', create: 'צור', save: 'שמור', cancel: 'ביטול', close: 'סגור',
    emptyTitle: 'עוד אין לך רוטינות', emptySub: 'בחר תבנית או בנה רוטינה משלך. כל יום תסמן ✓ על מה שעשית.',
    startFrom: 'התחל מתבנית', suggestFrom: 'הצעות (לא חובה)', stepsOptional: 'לא חובה. בלי שלבים, הרוטינה תסומן כמשימה אחת.', notToday: 'לא מתוכנן להיום', doneToday: 'הושלם היום',
    steps: 'שלבים', of: 'מתוך', streak: 'רצף', days: 'ימים', day: 'יום', bestStreak: 'שיא',
    allDone: 'כל הכבוד! סיימת את הרוטינה', keepGoing: 'ימים ברצף, תמשיך ככה',
    tapToCheck: 'הקש על עיגול כדי לסמן ✓', markAll: 'סמן הכל כבוצע', doneBtn: 'בוצע', remaining: 'נשארו', stepsLeft: 'שלבים',
    share: 'שתף', edit: 'ערוך', del: 'מחק', leave: 'עזוב', copyToMine: 'העתק אליי', join: 'הצטרף', joined: 'אתה בפנים',
    whoIsIn: 'מי עוד בפנים', participants: 'משתתפים', you: 'אתה',
    confirmDelete: 'למחוק את הרוטינה לכולם?', confirmLeave: 'לעזוב את הרוטינה?',
    linkCopied: 'הקישור הועתק', shareText: 'בוא תעשה איתי את',
    routine: 'רוטינה', challenge: 'אתגר', name: 'שם', namePh: 'למשל: רוטינת בוקר',
    description: 'תיאור (לא חובה)', stepPh: 'שלב, למשל: צחצוח שיניים', addStep: 'הוסף שלב',
    whichDays: 'באילו ימים', everyDay: 'כל יום', timeOfDay: 'מתי',
    morning: 'בוקר', afternoon: 'צהריים', evening: 'ערב', any: 'כל היום',
    length: 'אורך האתגר', publicLabel: 'ציבורי', publicSub: 'אחרים יוכלו למצוא ולהצטרף',
    privateSub: 'רק מי שמקבל ממך קישור', icon: 'אייקון',
    today: 'היום', avg: 'ממוצע', perfectDays: 'ימים מושלמים', last: 'ב-', lastDays: 'הימים האחרונים',
    perRoutine: 'לפי רוטינה', successRate: 'עמידה', noStats: 'סמן ✓ כמה ימים ותראה כאן איך אתה עומד ביעדים.',
    searchPh: 'חפש רוטינות ואתגרים', all: 'הכל', routines: 'רוטינות', challenges: 'אתגרים',
    noPublic: 'עוד אין כאן רוטינות ציבוריות. פרסם את שלך ותהיה הראשון!', by: 'מאת',
    loginNeeded: 'התחבר כדי לשמור רוטינות ולסמן ✓', login: 'התחברות', error: 'משהו השתבש, נסה שוב',
    sharedInvite: 'הוזמנת לרוטינה', challengeDay: 'יום', finished: 'הושלם', back: 'חזרה',
    dayLetters: ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'], todayProgress: 'ההתקדמות של היום',
    routinesToday: 'הרוטינות של היום', openRoutines: 'לרוטינות',
    restTimer: 'טיימר מנוחה', restTimerSub: 'כל הקשה מפעילה ספירה לאחור, למשל מנוחה בין סטים',
    off: 'כבוי', sec: 'שנ׳', tapToRest: 'הקש להתחלת מנוחה', tapToRestart: 'הקש כדי להתחיל מחדש',
    resting: 'מנוחה', restOver: 'המנוחה נגמרה, קדימה!', stop: 'עצור',
    nowLabel: 'עכשיו', setOf: 'סט', ofSets: 'מתוך', finishSet: 'סיימתי סט', finishLastSet: 'סיימתי תרגיל', undoSet: 'בטל סט',
    addSet: 'סט', pause: 'השהה', resume: 'המשך', skip: 'דלג', setsWord: 'סטים', setsShort: 'סטים:', repsPh: 'חזרות / משקל (לא חובה)', stepRestPh: 'מנוחה (שנ׳)', restEndedTitle: 'המנוחה נגמרה', restEndedBody: 'קדימה, הסט הבא', nextUp: 'הבא',
    paused: 'מושהה', tapStart: 'הקש להתחלה', goCue: 'קדימה', startsRest: 'ומתחיל מנוחה', restKeeps: 'המנוחה ממשיכה', voiceOn: 'קול: דולק', voiceOff: 'קול: כבוי',
    resumeWorkout: 'חזור לאימון', workoutBuild: 'בנה אימון', myWorkout: 'האימון שלי', addExercise: 'הוסף תרגיל', quickAdd: 'הוסף מהר', restLabel: 'מנוחה', moveUp: 'הזז למעלה', moveDown: 'הזז למטה', dup: 'שכפל', repsLabel: 'חזרות', weightLabel: 'משקל'
  },
  en: {
    title: 'Routines & Challenges', tabToday: 'Today', tabProgress: 'My progress', tabDiscover: 'Discover',
    newRoutine: 'New routine', create: 'Create', save: 'Save', cancel: 'Cancel', close: 'Close',
    emptyTitle: 'No routines yet', emptySub: 'Pick a template or build your own. Every day, tick ✓ what you did.',
    startFrom: 'Start from a template', suggestFrom: 'Suggestions (optional)', stepsOptional: 'Optional. With no steps, the routine is ticked as a single task.', notToday: 'Not scheduled today', doneToday: 'Done today',
    steps: 'steps', of: 'of', streak: 'Streak', days: 'days', day: 'day', bestStreak: 'Best',
    allDone: 'Well done! Routine complete', keepGoing: 'days in a row, keep it up',
    tapToCheck: 'Tap a circle to tick it ✓', markAll: 'Mark all done', doneBtn: 'Done', remaining: '', stepsLeft: 'steps left',
    share: 'Share', edit: 'Edit', del: 'Delete', leave: 'Leave', copyToMine: 'Copy to mine', join: 'Join', joined: "You're in",
    whoIsIn: "Who's in", participants: 'participants', you: 'You',
    confirmDelete: 'Delete this routine for everyone?', confirmLeave: 'Leave this routine?',
    linkCopied: 'Link copied', shareText: 'Do this with me:',
    routine: 'Routine', challenge: 'Challenge', name: 'Name', namePh: 'e.g. Morning routine',
    description: 'Description (optional)', stepPh: 'Step, e.g. Brush teeth', addStep: 'Add step',
    whichDays: 'Which days', everyDay: 'Every day', timeOfDay: 'When',
    morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', any: 'Any time',
    length: 'Challenge length', publicLabel: 'Public', publicSub: 'Others can find and join it',
    privateSub: 'Only people you send the link to', icon: 'Icon',
    today: 'Today', avg: 'Average', perfectDays: 'Perfect days', last: 'Last ', lastDays: 'days',
    perRoutine: 'By routine', successRate: 'Kept', noStats: 'Tick ✓ for a few days to see how you keep up with your goals.',
    searchPh: 'Search routines and challenges', all: 'All', routines: 'Routines', challenges: 'Challenges',
    noPublic: 'No public routines yet. Publish yours and be the first!', by: 'by',
    loginNeeded: 'Sign in to save routines and tick ✓', login: 'Sign in', error: 'Something went wrong, try again',
    sharedInvite: "You're invited to", challengeDay: 'Day', finished: 'Finished', back: 'Back',
    dayLetters: ['S', 'M', 'T', 'W', 'T', 'F', 'S'], todayProgress: "Today's progress",
    routinesToday: "Today's routines", openRoutines: 'Routines',
    restTimer: 'Rest timer', restTimerSub: 'Each tap starts a countdown, e.g. rest between sets',
    off: 'Off', sec: 's', tapToRest: 'Tap to start resting', tapToRestart: 'Tap to restart',
    resting: 'Resting', restOver: 'Rest is over, go!', stop: 'Stop',
    nowLabel: 'Now', setOf: 'Set', ofSets: 'of', finishSet: 'Set done', finishLastSet: 'Exercise done', undoSet: 'Undo set',
    addSet: 'set', pause: 'Pause', resume: 'Resume', skip: 'Skip', setsWord: 'sets', setsShort: 'Sets:', repsPh: 'Reps / weight (optional)', stepRestPh: 'Rest (s)', restEndedTitle: 'Rest is over', restEndedBody: 'Go, next set', nextUp: 'Next',
    paused: 'Paused', tapStart: 'Tap to start', goCue: 'Go', startsRest: 'and starts the rest', restKeeps: 'rest keeps running', voiceOn: 'Voice: on', voiceOff: 'Voice: off',
    resumeWorkout: 'Back to workout', workoutBuild: 'Build a workout', myWorkout: 'My workout', addExercise: 'Add exercise', quickAdd: 'Quick add', restLabel: 'Rest', moveUp: 'Move up', moveDown: 'Move down', dup: 'Duplicate', repsLabel: 'Reps', weightLabel: 'Weight'
  }
};

function getStrings(lang) {
  return STRINGS[lang] || STRINGS.en;
}

// Tailwind needs literal class names.
const COLORS = {
  indigo: { ring: '#6366f1', soft: 'bg-indigo-50', text: 'text-indigo-700', solid: 'bg-indigo-600' },
  violet: { ring: '#8b5cf6', soft: 'bg-violet-50', text: 'text-violet-700', solid: 'bg-violet-600' },
  sky: { ring: '#0ea5e9', soft: 'bg-sky-50', text: 'text-sky-700', solid: 'bg-sky-600' },
  emerald: { ring: '#10b981', soft: 'bg-emerald-50', text: 'text-emerald-700', solid: 'bg-emerald-600' },
  amber: { ring: '#f59e0b', soft: 'bg-amber-50', text: 'text-amber-700', solid: 'bg-amber-500' },
  rose: { ring: '#f43f5e', soft: 'bg-rose-50', text: 'text-rose-700', solid: 'bg-rose-600' },
  slate: { ring: '#64748b', soft: 'bg-slate-100', text: 'text-slate-700', solid: 'bg-slate-600' }
};
const colorOf = name => COLORS[name] || COLORS.indigo;

const EMOJIS = ['☀️', '🌙', '💪', '🏃', '🧘', '📚', '💧', '🥗', '🙏', '🧠', '✍️', '🎯', '🦷', '🛏️', '💼', '❤️'];

const TEMPLATES = {
  he: [
    { emoji: '☀️', color: 'amber', title: 'רוטינת בוקר', timeOfDay: 'morning', steps: [['🦷', 'צחצוח שיניים'], ['💧', 'כוס מים'], ['💪', 'אימון'], ['🚿', 'מקלחת'], ['🥣', 'ארוחת בוקר']] },
    { emoji: '🌙', color: 'violet', title: 'רוטינת ערב', timeOfDay: 'evening', steps: [['📵', 'בלי מסכים שעה לפני השינה'], ['📖', 'קריאה'], ['🦷', 'צחצוח שיניים'], ['✍️', '3 דברים טובים מהיום']] },
    { emoji: '🏋️', color: 'indigo', title: 'האימון שלי', timeOfDay: 'any', restSeconds: 60, steps: [['🏋️', '', 3]] },
    { emoji: '💪', color: 'emerald', title: 'כושר', timeOfDay: 'any', days: [0, 2, 4], restSeconds: 45, steps: [['🔥', 'חימום'], ['🏋️', 'אימון כוח', 3], ['🧘', 'מתיחות']] },
    { emoji: '💧', color: 'sky', title: 'אתגר 21 יום: 8 כוסות מים', kind: 'challenge', challengeDays: 21, steps: [['💧', 'בוקר: 2 כוסות'], ['💧', 'צהריים: 3 כוסות'], ['💧', 'ערב: 3 כוסות']] }
  ],
  en: [
    { emoji: '☀️', color: 'amber', title: 'Morning routine', timeOfDay: 'morning', steps: [['🦷', 'Brush teeth'], ['💧', 'Glass of water'], ['💪', 'Workout'], ['🚿', 'Shower'], ['🥣', 'Breakfast']] },
    { emoji: '🌙', color: 'violet', title: 'Evening routine', timeOfDay: 'evening', steps: [['📵', 'No screens an hour before bed'], ['📖', 'Read'], ['🦷', 'Brush teeth'], ['✍️', '3 good things today']] },
    { emoji: '🏋️', color: 'indigo', title: 'My workout', timeOfDay: 'any', restSeconds: 60, steps: [['🏋️', '', 3]] },
    { emoji: '💪', color: 'emerald', title: 'Fitness', timeOfDay: 'any', days: [0, 2, 4], restSeconds: 45, steps: [['🔥', 'Warm up'], ['🏋️', 'Strength', 3], ['🧘', 'Stretch']] },
    { emoji: '💧', color: 'sky', title: '21-day challenge: 8 glasses of water', kind: 'challenge', challengeDays: 21, steps: [['💧', 'Morning: 2 glasses'], ['💧', 'Noon: 3 glasses'], ['💧', 'Evening: 3 glasses']] }
  ]
};

function templateToDraft(tpl) {
  return {
    title: tpl.title, emoji: tpl.emoji, color: tpl.color, description: '',
    steps: tpl.steps.map(([emoji, title, sets]) => ({ emoji, title, sets: sets || 1 })),
    days: tpl.days || [], timeOfDay: tpl.timeOfDay || 'any',
    kind: tpl.kind || 'routine', challengeDays: tpl.challengeDays || 21, restSeconds: tpl.restSeconds || 0, isPublic: false
  };
}

const EMPTY_DRAFT = {
  title: '', emoji: '✨', color: 'indigo', description: '', steps: [{ emoji: '', title: '' }],
  days: [], timeOfDay: 'any', kind: 'routine', challengeDays: 21, restSeconds: 0, isPublic: false
};

const REST_PRESETS = [30, 45, 60, 90, 120];

// Unfinished workout of today, so Home and the list can offer to jump back.
const WORKOUT_KEY = 'calendai-active-workout';
function readWorkoutMarker() {
  try {
    const m = JSON.parse(safeStorage.getItem(WORKOUT_KEY) || 'null');
    if (!m || m.date !== new Date().toLocaleDateString('en-CA')) return null;
    return m;
  } catch (e) { return null; }
}
function workoutMarkerEnd(routineId) {
  const m = readWorkoutMarker();
  return m && m.routineId === routineId && m.endAt > Date.now() ? m.endAt : null;
}

const EXERCISE_IDEAS = {
  he: ['סקוואט', 'מתח', 'שכיבות סמיכה', 'לחיצת חזה', 'משיכה', 'לחיצת כתפיים', 'דדליפט', 'בטן', 'פלאנק', 'ריצה'],
  en: ['Squat', 'Pull-up', 'Push-up', 'Bench press', 'Row', 'Shoulder press', 'Deadlift', 'Crunches', 'Plank', 'Run']
};

function errorMessage(err, s) {
  return (err && err.response && err.response.data && err.response.data.error) || s.error;
}

function shareUrl(code) {
  try {
    return `${window.location.origin}/?routine=${encodeURIComponent(code)}`;
  } catch (e) {
    return `/?routine=${encodeURIComponent(code)}`;
  }
}

/** Remember a ?routine=CODE link so it opens after sign-in. */
export function consumeSharedRoutineParam() {
  try {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('routine');
    if (code) {
      safeStorage.setItem('calendai-pending-routine', code);
      params.delete('routine');
      const qs = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    }
    return safeStorage.getItem('calendai-pending-routine') || null;
  } catch (e) {
    return null;
  }
}

export function clearSharedRoutineParam() {
  try { safeStorage.removeItem('calendai-pending-routine'); } catch (e) {}
}

// ── Small pieces ──

function ProgressRing({ value, size = 56, stroke = 6, color = '#6366f1', children }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value || 0));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e2e8f0" strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={pct >= 1 ? '#10b981' : color} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct)}
          style={{ transition: 'stroke-dashoffset 0.4s ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

function Sheet({ children, onClose, isRtl, title, s, z = 'z-[70]' }) {
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    try { document.addEventListener('keydown', onKey); } catch (e) {}
    return () => { try { document.removeEventListener('keydown', onKey); } catch (e) {} };
  }, [onClose]);
  return (
    <motion.div
      className={`fixed inset-0 ${z} bg-slate-50 flex flex-col`}
      dir={isRtl ? 'rtl' : 'ltr'}
      initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }}
      transition={{ duration: 0.2 }}
      role="dialog" aria-modal="true" aria-label={title}
    >
      <div className="flex items-center gap-2 px-3 bg-white border-b border-slate-200" style={{ paddingTop: '0.5rem', paddingBottom: '0.5rem' }}>
        <button onClick={onClose} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-slate-100" aria-label={s.back}>
          {isRtl ? <ChevronRight className="w-6 h-6 text-slate-600" /> : <ChevronLeft className="w-6 h-6 text-slate-600" />}
        </button>
        <h2 className="flex-1 min-w-0 truncate text-lg font-bold text-slate-800">{title}</h2>
      </div>
      <div className="flex-1 overflow-y-auto overscroll-contain" style={{ paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom))' }}>
        {children}
      </div>
    </motion.div>
  );
}

function Celebration({ show, text, sub }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-center justify-center pointer-events-none"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        >
          <motion.div
            className="bg-white rounded-3xl shadow-2xl px-8 py-6 text-center mx-6"
            initial={{ scale: 0.6 }} animate={{ scale: 1 }} exit={{ scale: 0.8 }}
            transition={{ type: 'spring', stiffness: 260, damping: 18 }}
            role="status"
          >
            <div className="text-5xl mb-2">🎉</div>
            <p className="font-bold text-slate-800 text-lg">{text}</p>
            {sub && <p className="text-slate-500 text-sm mt-1">{sub}</p>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function StepRow({ step, done, onToggle, busy, sub }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={busy}
      aria-pressed={done}
      className={`w-full flex items-center gap-3 rounded-2xl border p-3.5 text-start select-none active:scale-[0.99] transition ${
        done ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-white border-slate-200 text-slate-800'
      }`}
    >
      <span className={`w-9 h-9 shrink-0 rounded-full border-[3px] flex items-center justify-center ${done ? 'bg-emerald-500 border-emerald-500' : 'border-slate-300'}`}>
        {done && <Check className="w-5 h-5 text-white" strokeWidth={3} />}
      </span>
      <span className="flex-1 min-w-0 text-lg font-semibold break-words">
        {step.emoji ? `${step.emoji} ` : ''}{step.title}
        {sub ? <span className="block text-sm font-normal text-slate-500">{sub}</span> : null}
      </span>
    </button>
  );
}

function formatClock(total) {
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

// Short beeps when a rest ends. The audio context is created on the tap that
// starts the timer, since iOS only unlocks audio inside a user gesture.
function beep(ctx) {
  try {
    if (!ctx) return;
    [0, 0.25, 0.5].forEach(offset => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.25, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.2);
    });
  } catch (e) {}
}

/** Countdown that (re)starts when startSignal.n changes, or on a tap. */
function speak(text, lang) {
  try {
    if (typeof window === 'undefined' || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance === 'undefined') return;
    const u = new window.SpeechSynthesisUtterance(text);
    u.lang = lang; u.rate = 1.05;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch (e) {}
}

function tick(ctx) {
  try {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.14);
  } catch (e) {}
}

function RestTimer({ seconds, color, s, startSignal, big, voiceLang = 'he-IL', initialEndAt = null, onEndChange }) {
  const [endAt, setEndAt] = useState(() => (initialEndAt && initialEndAt > Date.now() ? initialEndAt : null));
  const endAtRef = useRef(null);
  const pausedRef = useRef(null);
  const lastCue = useRef('');
  const [voice, setVoice] = useState(() => {
    try { return safeStorage.getItem('calendai-rest-voice') !== 'off'; } catch (e) { return true; }
  });
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const toggleVoice = () => {
    const next = !voice;
    setVoice(next);
    try { safeStorage.setItem('calendai-rest-voice', next ? 'on' : 'off'); } catch (e) {}
    if (!next) { try { window.speechSynthesis.cancel(); } catch (e) {} }
  };       // running: when it ends
  const [pausedLeft, setPausedLeft] = useState(null); // paused: ms left
  pausedRef.current = pausedLeft;
  const [totalMs, setTotalMs] = useState(seconds * 1000);
  const [now, setNow] = useState(() => Date.now());
  const [over, setOver] = useState(false);
  const audioRef = useRef(null);
  endAtRef.current = endAt;

  const notify = useCallback((at) => {
    scheduleRestEnd(at, { title: `⏱️ ${s.restEndedTitle}`, body: s.restEndedBody, channelName: s.restTimer });
  }, [s]);

  const start = useCallback((secs) => {
    const sec = typeof secs === 'number' && secs > 0 ? secs : seconds;
    try {
      if (!audioRef.current && typeof window !== 'undefined') {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) audioRef.current = new Ctx();
      }
      if (audioRef.current && audioRef.current.state === 'suspended') audioRef.current.resume();
    } catch (e) {}
    const at = Date.now() + sec * 1000;
    setOver(false);
    setPausedLeft(null);
    setNow(Date.now());
    setTotalMs(sec * 1000);
    setEndAt(at);
    notify(at);
  }, [seconds, notify]);

  const stop = useCallback(() => {
    setEndAt(null); setPausedLeft(null); cancelRestEnd();
  }, []);

  const pause = useCallback(() => {
    setEndAt(cur => {
      if (cur) setPausedLeft(Math.max(0, cur - Date.now()));
      return null;
    });
    cancelRestEnd();
  }, []);

  const resume = useCallback(() => {
    if (pausedLeft == null) return;
    const at = Date.now() + pausedLeft;
    setPausedLeft(null); setNow(Date.now()); setEndAt(at); notify(at);
  }, [pausedLeft, notify]);

  const adjust = useCallback((deltaSec) => {
    if (endAt) {
      const at = Math.max(Date.now() + 1000, endAt + deltaSec * 1000);
      setEndAt(at); setTotalMs(t => Math.max(1000, t + deltaSec * 1000)); notify(at);
    } else if (pausedLeft != null) {
      setPausedLeft(Math.max(1000, pausedLeft + deltaSec * 1000));
      setTotalMs(t => Math.max(1000, t + deltaSec * 1000));
    }
  }, [endAt, pausedLeft, notify]);

  const firstSignal = useRef(startSignal && startSignal.n);
  useEffect(() => {
    if (!startSignal || startSignal.n === firstSignal.current) return;
    // "Set done" while a rest is already running leaves that rest alone.
    if (startSignal.keepIfRunning && (endAtRef.current || pausedRef.current != null)) return;
    start(startSignal.seconds);
  }, [startSignal, start]);

  useEffect(() => { if (onEndChange) onEndChange(endAt); }, [endAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!endAt) return undefined;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const left = Math.ceil((endAt - t) / 1000);
      if (left >= 1 && left <= 5 && lastCue.current !== `${endAt}:${left}`) {
        lastCue.current = `${endAt}:${left}`;
        tick(audioRef.current);
        if (voiceRef.current) speak(String(left), voiceLang);
      }
      if (t >= endAt) {
        setEndAt(null);
        setOver(true);
        if (voiceRef.current) speak(s.goCue, voiceLang);
        try { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]); } catch (e) {}
        beep(audioRef.current);
      }
    }, 250);
    return () => clearInterval(id);
  }, [endAt, voiceLang, s.goCue]);

  // Keep the screen on while resting, so the phone does not lock mid-workout.
  const keepAwake = !!endAt || pausedLeft != null;
  useEffect(() => {
    if (!keepAwake) return undefined;
    let lock = null;
    let cancelled = false;
    const request = async () => {
      try {
        if (typeof navigator === 'undefined' || !navigator.wakeLock) return;
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
        lock = await navigator.wakeLock.request('screen');
        if (cancelled) { try { lock.release(); } catch (e) {} }
      } catch (e) {}
    };
    request();
    const onVisible = () => { request(); };
    try { document.addEventListener('visibilitychange', onVisible); } catch (e) {}
    return () => {
      cancelled = true;
      try { document.removeEventListener('visibilitychange', onVisible); } catch (e) {}
      try { if (lock) lock.release(); } catch (e) {}
    };
  }, [keepAwake]);

  useEffect(() => () => {
    try { if (audioRef.current) audioRef.current.close(); } catch (e) {}
    try { window.speechSynthesis.cancel(); } catch (e) {}
  }, []);

  const running = !!endAt;
  const paused = pausedLeft != null;
  const leftMs = running ? Math.max(0, endAt - now) : (paused ? pausedLeft : seconds * 1000);
  const remaining = Math.ceil(leftMs / 1000);
  const elapsed = (running || paused) ? 1 - leftMs / Math.max(1000, totalMs) : 0;
  const ctrl = 'min-h-[44px] px-3.5 rounded-xl bg-slate-100 text-slate-700 font-semibold text-sm active:scale-95 transition-transform';

  return (
    <div className="mt-4 rounded-3xl bg-white border border-slate-200 p-4">
      <div className={`flex items-center gap-4 ${big ? 'flex-col' : ''}`}>
        <button type="button" onClick={() => start()} aria-label={running || paused ? s.tapToRestart : s.tapToRest}
          className="shrink-0 rounded-full active:scale-95 transition-transform">
          <ProgressRing value={(running || paused) ? elapsed : (over ? 1 : 0)} size={big ? 170 : 88} stroke={big ? 12 : 8} color={color}>
            <span className="flex flex-col items-center leading-tight">
              <span className={`${big ? 'text-5xl' : 'text-xl'} font-bold text-slate-800 tabular-nums`} aria-live="polite">{formatClock(remaining)}</span>
              <span className={`${big ? 'text-base mt-1' : 'text-[11px]'} font-semibold text-slate-500`}>
                {running ? `⏱️ ${s.resting}` : paused ? `⏸ ${s.paused}` : over ? s.restOver : s.tapStart}
              </span>
            </span>
          </ProgressRing>
        </button>
        <div className={`flex-1 min-w-0 ${big ? 'text-center' : 'text-start'}`}>
          {!big && <span className="block font-semibold text-slate-800">⏱️ {s.restTimer}</span>}
          {!(running || paused) && !big && <span className="block text-sm text-slate-500">{s.tapToRest}</span>}
          {(running || paused) && (
            <div className={`mt-2 flex flex-wrap gap-2 ${big ? 'justify-center' : ''}`}>
              <button type="button" className={ctrl} onClick={() => adjust(-15)}>−15</button>
              <button type="button" className={ctrl} onClick={running ? pause : resume}>{running ? `⏸ ${s.pause}` : `▶ ${s.resume}`}</button>
              <button type="button" className={ctrl} onClick={() => adjust(15)}>+15</button>
              <button type="button" className={ctrl} onClick={stop}>{s.skip} ⏭</button>
              <button type="button" className={ctrl} onClick={toggleVoice} aria-pressed={voice}>{voice ? '🔊' : '🔇'}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DayChips({ days, s }) {
  if (!days || days.length === 0) return <span>{s.everyDay}</span>;
  return <span>{days.map(d => s.dayLetters[d]).join(' · ')}</span>;
}

// ── Routine detail: circles to tick ──

function RoutineDetail({ routine, s, isRtl, onClose, onToggle, onEdit, onDelete, onCopy, onShowLeaderboard, onShare }) {
  const c = colorOf(routine.color);
  const done = new Set(routine.doneStepIds || []);
  const total = routine.steps.length;
  const count = routine.steps.filter(st => done.has(st._id)).length;
  const [celebrate, setCelebrate] = useState(false);
  const prevCount = useRef(count);
  const progress = routine.progress || {};

  useEffect(() => {
    let timer;
    if (count === total && total > 0 && prevCount.current < total) {
      setCelebrate(true);
      try { if (navigator.vibrate) navigator.vibrate([30, 50, 30]); } catch (e) {}
      timer = setTimeout(() => setCelebrate(false), 1800);
    }
    prevCount.current = count;
    return () => clearTimeout(timer);
  }, [count, total]);

  const streakAfter = (progress.currentStreak || 0);
  const restSeconds = routine.restSeconds || 0;
  // Ticking a step done starts the rest, same as tapping the timer.
  const [restSignal, setRestSignal] = useState({ n: 0, seconds: 0 });
  const startRest = (secs, keepIfRunning = false) => setRestSignal(r => ({ n: r.n + 1, seconds: secs, keepIfRunning }));
  const restEndRef = useRef(null);

  // Workout mode: sets per exercise, tracked for today on this device.
  const isWorkout = restSeconds > 0 || routine.steps.some(st => (st.sets || 1) > 1);
  const setsKey = `calendai-sets-${routine._id}-${new Date().toLocaleDateString('en-CA')}`;
  const [setsState, setSetsState] = useState(() => {
    try { return JSON.parse(safeStorage.getItem(setsKey) || '') || { done: {}, delta: {} }; } catch (e) { return { done: {}, delta: {} }; }
  });
  const updateSets = fn => setSetsState(prev => {
    const next = fn(prev);
    try { safeStorage.setItem(setsKey, JSON.stringify(next)); } catch (e) {}
    return next;
  });
  const totalSetsOf = st => Math.max(1, (st.sets || 1) + ((setsState.delta || {})[st._id] || 0));
  const setsDoneOf = st => (setsState.done || {})[st._id] || 0;
  const currentStep = isWorkout ? routine.steps.find(st => !done.has(st._id)) : null;
  const finishSet = () => {
    if (!currentStep) return;
    const total = totalSetsOf(currentStep);
    const n = Math.min(total, setsDoneOf(currentStep) + 1);
    updateSets(p => ({ ...p, done: { ...p.done, [currentStep._id]: n } }));
    const stepFinished = n >= total;
    if (stepFinished) onToggle(routine, currentStep._id, true);
    const lastOfAll = stepFinished && count + 1 >= routine.steps.length;
    const rest = currentStep.restSeconds || restSeconds;
    if (!lastOfAll && rest > 0) startRest(rest, true);
  };
  const undoSet = () => {
    if (!currentStep || setsDoneOf(currentStep) < 1) return;
    updateSets(p => ({ ...p, done: { ...p.done, [currentStep._id]: setsDoneOf(currentStep) - 1 } }));
  };
  const changeSets = d => {
    if (!currentStep) return;
    const total = totalSetsOf(currentStep);
    if (total + d < Math.max(1, setsDoneOf(currentStep)) || total + d > 20) return;
    updateSets(p => ({ ...p, delta: { ...p.delta, [currentStep._id]: ((p.delta || {})[currentStep._id] || 0) + d } }));
  };

  // Remember an unfinished workout so Home / the list can offer to jump back.
  const saveMarker = useCallback(() => {
    if (!isWorkout) return;
    try {
      const cur = routine.steps.find(st => !done.has(st._id));
      const started = Object.values(setsState.done || {}).some(n => n > 0) || count > 0 || restSignal.n > 0;
      if (!cur || !started) { safeStorage.removeItem(WORKOUT_KEY); return; }
      safeStorage.setItem(WORKOUT_KEY, JSON.stringify({
        routineId: routine._id, title: routine.title, emoji: routine.emoji,
        date: new Date().toLocaleDateString('en-CA'),
        label: `${cur.title}${totalSetsOf(cur) > 1 ? ` · ${s.setOf} ${Math.min(totalSetsOf(cur), setsDoneOf(cur) + 1)}/${totalSetsOf(cur)}` : ''}`,
        endAt: restEndRef.current || 0
      }));
    } catch (e) {}
  }, [isWorkout, routine, done, setsState, count, restSignal.n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { saveMarker(); }, [saveMarker]);

  return (
    <Sheet onClose={onClose} isRtl={isRtl} title={`${routine.emoji} ${routine.title}`} s={s}>
      <div className="max-w-lg mx-auto px-4 pt-5">
        <div className={`rounded-3xl ${c.soft} p-5 flex items-center gap-4`}>
          <ProgressRing value={total ? count / total : 0} size={84} stroke={8} color={c.ring}>
            <span className="text-lg font-bold text-slate-800">{count}/{total}</span>
          </ProgressRing>
          <div className="min-w-0 flex-1">
            {routine.kind === 'challenge' && progress.challenge && (
              <p className={`text-sm font-semibold ${c.text}`}>
                {progress.challenge.finished ? `🏁 ${s.finished}` : `${s.challengeDay} ${progress.challenge.day} ${s.of} ${progress.challenge.totalDays}`}
              </p>
            )}
            <p className="text-slate-800 font-semibold">{count === total && total > 0 ? s.allDone : `${s.remaining} ${total - count} ${s.stepsLeft}`.trim()}</p>
            <p className="text-sm text-slate-500 mt-1 flex items-center gap-3 flex-wrap">
              <span className="inline-flex items-center gap-1"><Flame className="w-4 h-4 text-orange-500" />{s.streak}: {streakAfter}</span>
              <span>{s.bestStreak}: {progress.bestStreak || 0}</span>
              {progress.rate != null && <span>{s.successRate}: {progress.rate}%</span>}
            </p>
            {total > 0 && count < total && (
              <button
                type="button"
                onClick={async () => {
                  // One at a time so each save sees the previous one.
                  for (const st of routine.steps) {
                    if (!done.has(st._id)) await onToggle(routine, st._id, true);
                  }
                }}
                className="mt-3 min-h-[44px] px-4 rounded-xl bg-emerald-500 text-white font-semibold inline-flex items-center gap-2 active:scale-95 transition-transform"
              >
                <Check className="w-5 h-5" strokeWidth={3} />{s.markAll}
              </button>
            )}
          </div>
        </div>

        {routine.description && <p className="text-slate-600 text-sm mt-4">{routine.description}</p>}

        {isWorkout && currentStep && (
          <div className={`mt-5 rounded-3xl ${c.soft} p-5 text-center`}>
            <p className="text-sm text-slate-500">{s.nowLabel}</p>
            <p className="text-2xl font-extrabold text-slate-800 break-words">{currentStep.emoji ? `${currentStep.emoji} ` : ''}{currentStep.title}</p>
            {totalSetsOf(currentStep) > 1 && (
              <>
                <p className={`mt-1 font-semibold ${c.text}`}>
                  {s.setOf} {Math.min(totalSetsOf(currentStep), setsDoneOf(currentStep) + 1)} {s.ofSets} {totalSetsOf(currentStep)}
                </p>
                <div className="mt-2 flex justify-center gap-1.5" aria-hidden="true">
                  {Array.from({ length: totalSetsOf(currentStep) }).map((_, i) => (
                    <span key={i} className={`w-3 h-3 rounded-full ${i < setsDoneOf(currentStep) ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                  ))}
                </div>
              </>
            )}
            {currentStep.reps ? <p className="mt-1 text-slate-600">{currentStep.reps}</p> : null}
            <button type="button" onClick={finishSet}
              className="mt-4 w-full min-h-[56px] rounded-2xl bg-emerald-500 text-white text-lg font-bold inline-flex items-center justify-center gap-2 active:scale-95 transition-transform">
              <Check className="w-6 h-6" strokeWidth={3} />
              <span className="flex flex-col leading-tight">
                <span>{setsDoneOf(currentStep) + 1 >= totalSetsOf(currentStep) ? s.finishLastSet : s.finishSet}</span>
                {(currentStep.restSeconds || restSeconds) > 0 && !(routine.steps.filter(st => !done.has(st._id)).length === 1 && setsDoneOf(currentStep) + 1 >= totalSetsOf(currentStep)) && (
                  <span className="text-xs font-medium opacity-90">⏱️ {s.startsRest} · {formatClock(currentStep.restSeconds || restSeconds)}</span>
                )}
              </span>
            </button>
            <div className="mt-2 flex justify-center gap-2">
              <button type="button" onClick={() => changeSets(-1)} aria-label={`− ${s.addSet}`} className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-200 text-slate-600 font-semibold">− {s.addSet}</button>
              <button type="button" onClick={() => changeSets(1)} aria-label={`+ ${s.addSet}`} className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-200 text-slate-600 font-semibold">+ {s.addSet}</button>
              {setsDoneOf(currentStep) > 0 && (
                <button type="button" onClick={undoSet} className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-200 text-slate-600 font-semibold">↩ {s.undoSet}</button>
              )}
            </div>
          </div>
        )}

        {restSeconds > 0 && <RestTimer seconds={restSeconds} color={c.ring} s={s} startSignal={restSignal} big={isWorkout} voiceLang={isRtl ? 'he-IL' : 'en-US'}
          initialEndAt={workoutMarkerEnd(routine._id)} onEndChange={e => { restEndRef.current = e; saveMarker(); }} />}

        <div className="space-y-2.5 mt-6">
          {routine.steps.map(step => (
            <StepRow
              key={step._id}
              step={step}
              sub={(step.sets || 1) > 1 || step.reps ? [(step.sets || 1) > 1 ? `${step.sets} ${s.setsWord}` : '', step.reps].filter(Boolean).join(' · ') : ''}
              done={done.has(step._id)}
              onToggle={() => {
                const willBeDone = !done.has(step._id);
                onToggle(routine, step._id, willBeDone);
                if (willBeDone && restSeconds > 0 && count + 1 < total) startRest(restSeconds, true);
              }}
            />
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 mt-8">
          <button onClick={() => onShare(routine)} className="min-h-[44px] rounded-xl bg-white border border-slate-200 text-slate-700 font-medium flex items-center justify-center gap-2">
            <Share2 className="w-4 h-4" />{s.share}
          </button>
          <button onClick={() => onShowLeaderboard(routine)} className="min-h-[44px] rounded-xl bg-white border border-slate-200 text-slate-700 font-medium flex items-center justify-center gap-2">
            <Users className="w-4 h-4" />{s.whoIsIn}{routine.participantCount > 1 ? ` (${routine.participantCount})` : ''}
          </button>
          {routine.isOwner ? (
            <button onClick={() => onEdit(routine)} className="min-h-[44px] rounded-xl bg-white border border-slate-200 text-slate-700 font-medium flex items-center justify-center gap-2">
              <Edit3 className="w-4 h-4" />{s.edit}
            </button>
          ) : (
            <button onClick={() => onCopy(routine)} className="min-h-[44px] rounded-xl bg-white border border-slate-200 text-slate-700 font-medium flex items-center justify-center gap-2">
              <Copy className="w-4 h-4" />{s.copyToMine}
            </button>
          )}
          <button onClick={() => onDelete(routine)} className="min-h-[44px] rounded-xl bg-white border border-red-200 text-red-600 font-medium flex items-center justify-center gap-2">
            <Trash2 className="w-4 h-4" />{routine.isOwner ? s.del : s.leave}
          </button>
        </div>
      </div>
      <Celebration show={celebrate} text={s.allDone} sub={streakAfter > 1 ? `🔥 ${streakAfter} ${s.keepGoing}` : null} />
    </Sheet>
  );
}


// ── Workout wizard: muscle group → exercise → sets → next, finish any time ──

const MUSCLE_GROUPS = {
  he: [
    { id: 'chest', emoji: '🏋️', label: 'חזה', items: ['לחיצת חזה', 'לחיצת חזה בשיפוע', 'פרפר', 'שכיבות סמיכה', 'מקבילים'] },
    { id: 'back', emoji: '🧗', label: 'גב', items: ['מתח', 'משיכה לחזה', 'חתירה', 'חתירה בכבל', 'דדליפט'] },
    { id: 'shoulders', emoji: '🙆', label: 'כתפיים', items: ['לחיצת כתפיים', 'הרמות צד', 'הרמות קדמיות', 'כתף אחורית', 'שרוגס'] },
    { id: 'biceps', emoji: '💪', label: 'יד קדמית', items: ['כפיפת מרפקים', 'כפיפת פטישים', 'כפיפת סקוט', 'כפיפה בכבל'] },
    { id: 'triceps', emoji: '🦾', label: 'יד אחורית', items: ['פשיטת מרפק בכבל', 'מקבילים צרים', 'פשיטה מעל הראש', 'צרפתית'] },
    { id: 'legs', emoji: '🦵', label: 'רגליים', items: ['סקוואט', 'לחיצת רגליים', 'מכרעים', 'דדליפט רומני', 'הרמות תאומים'] },
    { id: 'abs', emoji: '🧘', label: 'בטן', items: ['כפיפות בטן', 'פלאנק', 'הרמות רגליים', 'ברכיים לחזה'] },
    { id: 'cardio', emoji: '🏃', label: 'קרדיו', items: ['ריצה', 'אופניים', 'חבל קפיצה', 'הליכה בשיפוע'] },
    { id: 'stretch', emoji: '🤸', label: 'מתיחות', items: ['מתיחת חזה', 'מתיחת גב', 'מתיחת רגליים', 'מתיחת כתפיים'] }
  ],
  en: [
    { id: 'chest', emoji: '🏋️', label: 'Chest', items: ['Bench press', 'Incline press', 'Chest fly', 'Push-ups', 'Dips'] },
    { id: 'back', emoji: '🧗', label: 'Back', items: ['Pull-up', 'Lat pulldown', 'Row', 'Cable row', 'Deadlift'] },
    { id: 'shoulders', emoji: '🙆', label: 'Shoulders', items: ['Shoulder press', 'Lateral raise', 'Front raise', 'Rear delt', 'Shrugs'] },
    { id: 'biceps', emoji: '💪', label: 'Biceps', items: ['Biceps curl', 'Hammer curl', 'Preacher curl', 'Cable curl'] },
    { id: 'triceps', emoji: '🦾', label: 'Triceps', items: ['Cable pushdown', 'Close-grip dips', 'Overhead extension', 'Skull crusher'] },
    { id: 'legs', emoji: '🦵', label: 'Legs', items: ['Squat', 'Leg press', 'Lunges', 'Romanian deadlift', 'Calf raise'] },
    { id: 'abs', emoji: '🧘', label: 'Abs', items: ['Crunches', 'Plank', 'Leg raises', 'Knee tucks'] },
    { id: 'cardio', emoji: '🏃', label: 'Cardio', items: ['Run', 'Bike', 'Jump rope', 'Incline walk'] },
    { id: 'stretch', emoji: '🤸', label: 'Stretch', items: ['Chest stretch', 'Back stretch', 'Leg stretch', 'Shoulder stretch'] }
  ]
};

const WIZ = {
  he: {
    title: 'בנה אימון', exerciseN: 'תרגיל', pickGroup: 'איזה אזור בגוף?', pickExercise: 'איזה תרגיל?', pickSets: 'כמה סטים?', pickReps: 'כמה חזרות? (אפשר לשנות אחר כך)',
    other: 'אחר...', otherPh: 'שם התרגיל', addNext: 'הוסף ולהמשך לתרגיל הבא', finish: 'סיים הגדרת אימון', exercises: 'תרגילים', back: 'חזרה',
    general: 'הגדרות כלליות', nameLabel: 'שם האימון', defaultName: 'האימון שלי', restBetween: 'מנוחה בין סטים', save: 'שמור אימון', daysLabel: 'באילו ימים (לא חובה)',
    sets: 'סטים', reps: 'חזרות', noneYet: 'עוד לא הוספת תרגילים', addMore: 'הוסף עוד תרגיל', btn: 'בנה אימון צעד אחר צעד', btnSub: 'בחר אזור, תרגיל וסטים, וזהו'
  },
  en: {
    title: 'Build a workout', exerciseN: 'Exercise', pickGroup: 'Which muscle group?', pickExercise: 'Which exercise?', pickSets: 'How many sets?', pickReps: 'How many reps? (you can change it later)',
    other: 'Other...', otherPh: 'Exercise name', addNext: 'Add and go to the next exercise', finish: 'Finish workout setup', exercises: 'exercises', back: 'Back',
    general: 'General settings', nameLabel: 'Workout name', defaultName: 'My workout', restBetween: 'Rest between sets', save: 'Save workout', daysLabel: 'Which days (optional)',
    sets: 'sets', reps: 'reps', noneYet: 'No exercises yet', addMore: 'Add another exercise', btn: 'Build a workout step by step', btnSub: 'Pick a muscle group, exercise and sets, done'
  }
};

function WorkoutWizard({ lang, s, isRtl, onClose, onFinish, saving, error }) {
  const w = WIZ[lang] || WIZ.en;
  const groups = MUSCLE_GROUPS[lang] || MUSCLE_GROUPS.en;
  const [stage, setStage] = useState('group'); // group | exercise | sets | general
  const [group, setGroup] = useState(null);
  const [name, setName] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [sets, setSets] = useState(3);
  const [reps, setReps] = useState('10');
  const [list, setList] = useState([]);
  const [title, setTitle] = useState(w.defaultName);
  const [rest, setRest] = useState(60);
  const [days, setDays] = useState([]);

  const chip = on => `min-h-[48px] px-4 rounded-2xl font-semibold text-base ${on ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-700'}`;
  const addCurrent = () => {
    const n = name.trim();
    if (!n) return list;
    const next = [...list, { emoji: group ? group.emoji : '🏋️', title: n, sets, reps: reps.trim() }];
    setList(next);
    return next;
  };
  const resetPick = () => { setGroup(null); setName(''); setCustomOpen(false); setSets(3); setReps('10'); setStage('group'); };
  const addAndNext = () => { addCurrent(); resetPick(); };
  const finish = () => {
    if (stage === 'sets' && name.trim()) addCurrent();
    setStage('general');
  };
  const toggleDay = d => setDays(cur => (cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d].sort()));
  const save = () => onFinish({
    ...EMPTY_DRAFT, title: title.trim() || w.defaultName, emoji: '🏋️', color: 'indigo',
    steps: list.map(e => ({ emoji: e.emoji, title: e.title, sets: e.sets, reps: e.reps })),
    restSeconds: rest, days: days.length === 7 ? [] : days
  });
  const canFinish = list.length > 0 || (stage === 'sets' && name.trim());
  const onBack = () => {
    if (stage === 'general') setStage(list.length ? 'group' : 'group');
    else if (stage === 'sets') setStage('exercise');
    else if (stage === 'exercise') { setGroup(null); setStage('group'); }
    else onClose();
  };

  return (
    <Sheet onClose={onBack} isRtl={isRtl} title={w.title} s={s} z="z-[80]">
      <div className="max-w-lg mx-auto px-4 pt-4 flex flex-col" style={{ minHeight: 'calc(100dvh - 4.5rem)' }}>
        <div className="flex-1">
          {list.length > 0 && stage !== 'general' && (
            <div className="mb-4">
              <p className="text-sm font-semibold text-slate-500 mb-1">{list.length} {w.exercises}</p>
              <div className="flex flex-wrap gap-2">
                {list.map((e, i) => (
                  <span key={i} className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 rounded-full ps-3 pe-1 py-1 text-sm font-semibold">
                    {e.emoji} {e.title} · {e.sets}×{e.reps ? ` ${e.reps}` : ''}
                    <button type="button" aria-label={s.del} onClick={() => setList(l => l.filter((_, j) => j !== i))} className="w-7 h-7 rounded-full text-emerald-700/70"><X className="w-4 h-4 mx-auto" /></button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {stage === 'group' && (
            <>
              <h3 className="text-xl font-extrabold text-slate-800">{w.exerciseN} {list.length + 1}: {w.pickGroup}</h3>
              <div className="mt-4 grid grid-cols-3 gap-2.5">
                {groups.map(g => (
                  <button type="button" key={g.id} onClick={() => { setGroup(g); setStage('exercise'); }}
                    className="min-h-[88px] rounded-2xl bg-white border border-slate-200 flex flex-col items-center justify-center gap-1 font-semibold text-slate-800 active:scale-95 transition-transform">
                    <span className="text-3xl">{g.emoji}</span><span className="text-sm">{g.label}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {stage === 'exercise' && group && (
            <>
              <h3 className="text-xl font-extrabold text-slate-800">{group.emoji} {group.label}: {w.pickExercise}</h3>
              <div className="mt-4 space-y-2">
                {group.items.map(it => (
                  <button type="button" key={it} onClick={() => { setName(it); setStage('sets'); }}
                    className="w-full min-h-[56px] rounded-2xl bg-white border border-slate-200 px-4 text-start text-lg font-semibold text-slate-800 active:scale-[0.99]">{it}</button>
                ))}
                {customOpen ? (
                  <div className="flex gap-2">
                    <input autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder={w.otherPh}
                      className="flex-1 min-w-0 min-h-[56px] rounded-2xl border border-slate-300 px-4 text-lg bg-white" />
                    <button type="button" disabled={!name.trim()} onClick={() => setStage('sets')}
                      className="min-h-[56px] px-5 rounded-2xl bg-indigo-600 text-white font-bold disabled:opacity-40">OK</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => { setName(''); setCustomOpen(true); }}
                    className="w-full min-h-[56px] rounded-2xl border-2 border-dashed border-indigo-300 text-indigo-600 font-semibold">{w.other}</button>
                )}
              </div>
            </>
          )}

          {stage === 'sets' && (
            <>
              <h3 className="text-xl font-extrabold text-slate-800">{group ? group.emoji : '🏋️'} {name}</h3>
              <p className="mt-4 font-semibold text-slate-600">{w.pickSets}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[1, 2, 3, 4, 5, 6].map(n => (
                  <button type="button" key={n} onClick={() => setSets(n)} aria-pressed={sets === n} className={`${chip(sets === n)} w-14 px-0 text-xl`}>{n}</button>
                ))}
              </div>
              <p className="mt-5 font-semibold text-slate-600">{w.pickReps}</p>
              <div className="mt-2 flex flex-wrap gap-2 items-center">
                {['6', '8', '10', '12', '15'].map(n => (
                  <button type="button" key={n} onClick={() => setReps(n)} aria-pressed={reps === n} className={`${chip(reps === n)} w-14 px-0`}>{n}</button>
                ))}
                <input value={reps} onChange={e => setReps(e.target.value.slice(0, 20))} aria-label={w.reps}
                  className="w-28 min-h-[48px] rounded-2xl border border-slate-300 px-3 text-base bg-white" />
              </div>
              <button type="button" onClick={addAndNext}
                className="mt-7 w-full min-h-[56px] rounded-2xl bg-emerald-500 text-white text-lg font-bold active:scale-95 transition-transform">
                {w.addNext} {isRtl ? '←' : '→'}
              </button>
            </>
          )}

          {stage === 'general' && (
            <>
              <h3 className="text-xl font-extrabold text-slate-800">{w.general}</h3>
              <div className="mt-4 space-y-5">
                <div>
                  <span className="text-sm font-semibold text-slate-600">{w.nameLabel}</span>
                  <input value={title} onChange={e => setTitle(e.target.value)} maxLength={80}
                    className="mt-1 w-full min-h-[48px] rounded-2xl border border-slate-300 px-4 text-base bg-white" />
                </div>
                <div>
                  <span className="text-sm font-semibold text-slate-600">⏱️ {w.restBetween}</span>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {REST_PRESETS.map(n => (
                      <button type="button" key={n} onClick={() => setRest(n)} aria-pressed={rest === n} className={chip(rest === n)}>{n} {s.sec}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="text-sm font-semibold text-slate-600">{w.daysLabel}</span>
                  <div className="mt-1 flex gap-1.5">
                    {[0, 1, 2, 3, 4, 5, 6].map(d => (
                      <button type="button" key={d} onClick={() => toggleDay(d)} aria-pressed={days.includes(d)}
                        className={`flex-1 min-h-[44px] rounded-xl font-bold ${days.includes(d) ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}>{s.dayLetters[d]}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="text-sm font-semibold text-slate-600">{list.length} {w.exercises}</span>
                  <ul className="mt-1 space-y-1">
                    {list.map((e, i) => <li key={i} className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-800">{e.emoji} {e.title} · {e.sets} {w.sets}{e.reps ? ` · ${e.reps}` : ''}</li>)}
                  </ul>
                  <button type="button" onClick={resetPick} className="mt-2 min-h-[44px] px-3 text-indigo-600 font-semibold">+ {w.addMore}</button>
                </div>
                {error && <p className="text-red-600 text-sm" role="alert">{error}</p>}
              </div>
            </>
          )}
        </div>

        <div className="sticky bottom-0 -mx-4 px-4 pt-3 pb-3 bg-slate-50/95 backdrop-blur border-t border-slate-200 mt-6">
          {stage === 'general' ? (
            <button type="button" onClick={save} disabled={saving || list.length === 0}
              className="w-full min-h-[56px] rounded-2xl bg-indigo-600 text-white text-lg font-bold disabled:opacity-40 flex items-center justify-center gap-2">
              {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" strokeWidth={3} />}{w.save}
            </button>
          ) : (
            <button type="button" onClick={finish} disabled={!canFinish}
              className="w-full min-h-[56px] rounded-2xl bg-indigo-600 text-white text-lg font-bold disabled:opacity-40 flex items-center justify-center gap-2">
              <Check className="w-5 h-5" strokeWidth={3} />{w.finish}
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}

// ── Create / edit ──

function RoutineEditor({ initial, s, isRtl, onClose, onSave, saving, error, lang }) {
  const [draft, setDraft] = useState(() => ({
    ...EMPTY_DRAFT,
    ...initial,
    steps: initial && initial.steps && initial.steps.length ? initial.steps.map(st => ({ ...st })) : [{ emoji: '', title: '' }]
  }));
  const isEdit = !!(initial && initial._id);
  const set = patch => setDraft(d => ({ ...d, ...patch }));
  const setStep = (i, patch) => setDraft(d => ({ ...d, steps: d.steps.map((st, j) => (j === i ? { ...st, ...patch } : st)) }));
  const toggleDay = day => setDraft(d => {
    const current = d.days.length ? d.days : [0, 1, 2, 3, 4, 5, 6];
    const next = current.includes(day) ? current.filter(x => x !== day) : [...current, day].sort();
    return { ...d, days: next.length === 7 || next.length === 0 ? [] : next };
  });
  const canSave = !!draft.title.trim();
  const templates = TEMPLATES[lang] || TEMPLATES.en;

  return (
    <Sheet onClose={onClose} isRtl={isRtl} title={isEdit ? s.edit : s.newRoutine} s={s} z="z-[80]">
      <form
        className="max-w-lg mx-auto px-4 pt-4 space-y-5"
        onSubmit={e => { e.preventDefault(); if (canSave && !saving) onSave(draft); }}
      >
        {!isEdit && (
          <div>
            <p className="text-sm font-semibold text-slate-600 mb-2">{s.suggestFrom}</p>
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
              {templates.map(tpl => (
                <button type="button" key={tpl.title} onClick={() => setDraft({ ...templateToDraft(tpl), isPublic: draft.isPublic })}
                  className="shrink-0 min-h-[44px] px-3 rounded-full bg-white border border-slate-200 text-sm text-slate-700">
                  {tpl.emoji} {tpl.title}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 bg-slate-200/60 rounded-xl p-1" role="radiogroup">
          {['routine', 'challenge'].map(k => (
            <button type="button" key={k} role="radio" aria-checked={draft.kind === k} onClick={() => set({ kind: k })}
              className={`min-h-[40px] rounded-lg text-sm font-semibold ${draft.kind === k ? 'bg-white shadow text-slate-800' : 'text-slate-500'}`}>
              {k === 'routine' ? `🔁 ${s.routine}` : `🏆 ${s.challenge}`}
            </button>
          ))}
        </div>

        <label className="block">
          <span className="text-sm font-semibold text-slate-600">{s.name}</span>
          <input value={draft.title} onChange={e => set({ title: e.target.value })} maxLength={80} placeholder={s.namePh}
            className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-base bg-white" />
        </label>

        <div>
          <span className="text-sm font-semibold text-slate-600">{s.icon}</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {EMOJIS.map(e => (
              <button type="button" key={e} onClick={() => set({ emoji: e })} aria-pressed={draft.emoji === e}
                className={`w-11 h-11 rounded-xl text-xl ${draft.emoji === e ? 'bg-indigo-100 ring-2 ring-indigo-500' : 'bg-white border border-slate-200'}`}>
                {e}
              </button>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            {Object.keys(COLORS).map(name => (
              <button type="button" key={name} onClick={() => set({ color: name })} aria-label={name} aria-pressed={draft.color === name}
                className={`w-9 h-9 rounded-full ${COLORS[name].solid} ${draft.color === name ? 'ring-2 ring-offset-2 ring-slate-500' : ''}`} />
            ))}
          </div>
        </div>

        <div>
          <span className="text-sm font-semibold text-slate-600">{s.steps}</span>
          <p className="text-xs text-slate-500">{s.stepsOptional}</p>
          <div className="mt-1 space-y-2">
            {draft.steps.map((st, i) => (
              <div key={st._id || `new-${i}`}>
              <div className="flex items-center gap-2">
                <input value={st.emoji} onChange={e => setStep(i, { emoji: e.target.value.slice(0, 4) })} placeholder="🙂" aria-label={s.icon}
                  className="w-12 min-h-[44px] rounded-xl border border-slate-300 text-center text-base bg-white" />
                <input value={st.title} onChange={e => setStep(i, { title: e.target.value })} maxLength={80} placeholder={s.stepPh}
                  className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-slate-300 px-3 text-base bg-white" />
                <button type="button" onClick={() => setDraft(d => ({ ...d, steps: d.steps.length > 1 ? d.steps.filter((_, j) => j !== i) : [{ emoji: '', title: '' }] }))}
                  className="w-11 h-11 shrink-0 rounded-xl text-slate-400 hover:text-red-500 flex items-center justify-center" aria-label={s.del}>
                  <Minus className="w-5 h-5" />
                </button>
              </div>
              {(draft.restSeconds || 0) > 0 && (
                <div className="mt-1.5 flex items-center gap-2 ps-14 flex-wrap">
                  <span className="text-sm text-slate-500">{s.setsShort}</span>
                  <button type="button" aria-label={`− ${s.setsWord}`} onClick={() => setStep(i, { sets: Math.max(1, (st.sets || 1) - 1) })}
                    className="w-11 h-11 rounded-xl bg-white border border-slate-200 text-lg font-bold text-slate-600">−</button>
                  <span className="w-6 text-center font-bold tabular-nums">{st.sets || 1}</span>
                  <button type="button" aria-label={`+ ${s.setsWord}`} onClick={() => setStep(i, { sets: Math.min(20, (st.sets || 1) + 1) })}
                    className="w-11 h-11 rounded-xl bg-white border border-slate-200 text-lg font-bold text-slate-600">+</button>
                  <input value={st.reps || ''} onChange={e => setStep(i, { reps: e.target.value.slice(0, 20) })} placeholder={s.repsPh} maxLength={20}
                    className="flex-1 min-w-[8rem] min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white" />
                  <input type="number" inputMode="numeric" min={0} max={600} value={st.restSeconds || ''} onChange={e => setStep(i, { restSeconds: Math.min(600, Math.max(0, parseInt(e.target.value, 10) || 0)) })}
                    placeholder={s.stepRestPh} aria-label={s.stepRestPh} className="w-24 min-h-[44px] rounded-xl border border-slate-300 px-2 text-sm bg-white" />
                  <button type="button" aria-label={s.moveUp} disabled={i === 0} onClick={() => setDraft(d => { const a = [...d.steps]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; return { ...d, steps: a }; })}
                    className="w-11 h-11 rounded-xl bg-white border border-slate-200 text-slate-600 disabled:opacity-30">↑</button>
                  <button type="button" aria-label={s.moveDown} disabled={i === draft.steps.length - 1} onClick={() => setDraft(d => { const a = [...d.steps]; [a[i + 1], a[i]] = [a[i], a[i + 1]]; return { ...d, steps: a }; })}
                    className="w-11 h-11 rounded-xl bg-white border border-slate-200 text-slate-600 disabled:opacity-30">↓</button>
                  <button type="button" aria-label={s.dup} onClick={() => setDraft(d => { const a = [...d.steps]; const { _id, ...copy } = st; a.splice(i + 1, 0, copy); return { ...d, steps: a.slice(0, 20) }; })}
                    className="w-11 h-11 rounded-xl bg-white border border-slate-200 text-slate-600">⧉</button>
                </div>
              )}
              </div>
            ))}
          </div>
          {draft.steps.length < 20 && (
            <button type="button" onClick={() => setDraft(d => ({ ...d, steps: [...d.steps, { emoji: '', title: '' }] }))}
              className="mt-2 min-h-[44px] px-3 rounded-xl text-indigo-600 font-medium flex items-center gap-1">
              <Plus className="w-4 h-4" />{s.addStep}
            </button>
          )}
          {(draft.restSeconds || 0) > 0 && draft.steps.length < 20 && (
            <div className="mt-2">
              <span className="text-xs text-slate-500">{s.quickAdd}</span>
              <div className="mt-1 flex flex-wrap gap-2">
                {(EXERCISE_IDEAS[lang] || EXERCISE_IDEAS.en).map(name => (
                  <button type="button" key={name}
                    onClick={() => setDraft(d => {
                      const blank = d.steps.length === 1 && !d.steps[0].title.trim();
                      const next = { emoji: '🏋️', title: name, sets: 3, reps: '10' };
                      return { ...d, steps: blank ? [{ ...d.steps[0], ...next }] : [...d.steps, next].slice(0, 20) };
                    })}
                    className="min-h-[40px] px-3 rounded-full bg-indigo-50 text-indigo-700 text-sm font-semibold">+ {name}</button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div>
          <span className="text-sm font-semibold text-slate-600">⏱️ {s.restTimer}</span>
          <p className="text-xs text-slate-500">{s.restTimerSub}</p>
          <div className="mt-1 flex gap-2 items-center flex-wrap">
            {[0, ...REST_PRESETS].map(n => (
              <button type="button" key={n} onClick={() => set({ restSeconds: n })} aria-pressed={(draft.restSeconds || 0) === n}
                className={`min-h-[44px] px-3 rounded-xl text-sm font-semibold ${(draft.restSeconds || 0) === n ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}>
                {n === 0 ? s.off : `${n} ${s.sec}`}
              </button>
            ))}
            <input type="number" min={0} max={600} value={draft.restSeconds || 0}
              onChange={e => set({ restSeconds: Math.min(600, Math.max(0, parseInt(e.target.value, 10) || 0)) })}
              aria-label={`${s.restTimer} (${s.sec})`} className="w-20 min-h-[44px] rounded-xl border border-slate-300 px-2 text-base bg-white" />
          </div>
        </div>

        <div>
          <span className="text-sm font-semibold text-slate-600">{s.whichDays}</span>
          <div className="mt-1 flex gap-1.5">
            {s.dayLetters.map((letter, day) => {
              const on = draft.days.length === 0 || draft.days.includes(day);
              return (
                <button type="button" key={day} onClick={() => toggleDay(day)} aria-pressed={on}
                  className={`flex-1 h-11 rounded-xl text-sm font-semibold ${on ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-500'}`}>
                  {letter}
                </button>
              );
            })}
          </div>
        </div>

        <label className="block">
          <span className="text-sm font-semibold text-slate-600">{s.timeOfDay}</span>
          <select value={draft.timeOfDay} onChange={e => set({ timeOfDay: e.target.value })}
            className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-base bg-white">
            {['morning', 'afternoon', 'evening', 'any'].map(v => <option key={v} value={v}>{s[v]}</option>)}
          </select>
        </label>

        {draft.kind === 'challenge' && (
          <div>
            <span className="text-sm font-semibold text-slate-600">{s.length}</span>
            <div className="mt-1 flex gap-2 items-center flex-wrap">
              {[7, 21, 30, 60].map(n => (
                <button type="button" key={n} onClick={() => set({ challengeDays: n })} aria-pressed={draft.challengeDays === n}
                  className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold ${draft.challengeDays === n ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}>
                  {n} {s.days}
                </button>
              ))}
              <input type="number" min={1} max={365} value={draft.challengeDays}
                onChange={e => set({ challengeDays: Math.min(365, Math.max(1, parseInt(e.target.value, 10) || 1)) })}
                aria-label={s.length} className="w-20 min-h-[44px] rounded-xl border border-slate-300 px-2 text-base bg-white" />
            </div>
          </div>
        )}

        <label className="block">
          <span className="text-sm font-semibold text-slate-600">{s.description}</span>
          <textarea value={draft.description} onChange={e => set({ description: e.target.value })} maxLength={300} rows={2}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-base bg-white" />
        </label>

        <button type="button" onClick={() => set({ isPublic: !draft.isPublic })} aria-pressed={draft.isPublic}
          className="w-full flex items-center gap-3 rounded-xl bg-white border border-slate-200 p-3 text-start">
          {draft.isPublic ? <Globe className="w-5 h-5 text-indigo-600 shrink-0" /> : <Lock className="w-5 h-5 text-slate-400 shrink-0" />}
          <span className="flex-1 min-w-0">
            <span className="block font-semibold text-slate-800">{s.publicLabel}</span>
            <span className="block text-sm text-slate-500">{draft.isPublic ? s.publicSub : s.privateSub}</span>
          </span>
          <span className={`w-11 h-6 rounded-full relative transition-colors shrink-0 ${draft.isPublic ? 'bg-indigo-600' : 'bg-slate-300'}`}>
            <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${draft.isPublic ? 'start-[22px]' : 'start-0.5'}`} />
          </span>
        </button>

        {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl p-3" role="alert">{error}</p>}

        <button type="submit" disabled={!canSave || saving}
          className="w-full min-h-[48px] rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold disabled:opacity-50 flex items-center justify-center gap-2">
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}{isEdit ? s.save : s.create}
        </button>
      </form>
    </Sheet>
  );
}

// ── Leaderboard ──

function Leaderboard({ routine, s, isRtl, onClose }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api.get(`/api/routines/${routine._id}/leaderboard`)
      .then(res => { if (alive) setRows(res.data.participants || []); })
      .catch(err => { if (alive) setError(errorMessage(err, s)); });
    return () => { alive = false; };
  }, [routine._id, s]);

  return (
    <Sheet onClose={onClose} isRtl={isRtl} title={`${s.whoIsIn}: ${routine.title}`} s={s} z="z-[80]">
      <div className="max-w-lg mx-auto px-4 pt-4">
        {error && <p className="text-red-600 text-sm" role="alert">{error}</p>}
        {!rows && !error && <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-indigo-600" /></div>}
        {rows && (
          <ol className="space-y-2">
            {rows.map((row, i) => (
              <li key={i} className={`flex items-center gap-3 rounded-2xl p-3 ${row.isMe ? 'bg-indigo-50 border border-indigo-200' : 'bg-white border border-slate-200'}`}>
                <span className="w-6 text-center font-bold text-slate-400">{i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>
                {row.photo
                  ? <img src={row.photo} alt="" className="w-9 h-9 rounded-full object-cover" referrerPolicy="no-referrer" />
                  : <span className="w-9 h-9 rounded-full bg-slate-200 flex items-center justify-center font-bold text-slate-600">{row.name.slice(0, 1)}</span>}
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-slate-800 truncate">{row.isMe ? s.you : row.name}{row.isOwner ? ' 👑' : ''}</span>
                  <span className="block text-xs text-slate-500">
                    {row.challenge ? `${s.challengeDay} ${row.challenge.day}/${row.challenge.totalDays} · ` : ''}
                    ✓ {row.completedDays} {s.days}{row.rate != null ? ` · ${row.rate}%` : ''}
                  </span>
                </span>
                <span className="text-sm font-semibold text-orange-600 inline-flex items-center gap-0.5"><Flame className="w-4 h-4" />{row.currentStreak}</span>
                <ProgressRing value={row.todayTotal ? row.todayDone / row.todayTotal : 0} size={32} stroke={4}>
                  {row.todayTotal > 0 && row.todayDone === row.todayTotal ? <Check className="w-4 h-4 text-emerald-600" /> : null}
                </ProgressRing>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Sheet>
  );
}

// ── Tabs ──

function RoutineCard({ routine, s, onOpen, onToggle, inline }) {
  const c = colorOf(routine.color);
  const done = new Set(routine.doneStepIds || []);
  const total = routine.steps.length;
  const count = routine.steps.filter(st => done.has(st._id)).length;
  const p = routine.progress || {};
  return (
    <div className="w-full bg-white rounded-2xl border border-slate-200 p-3 shadow-sm">
      <button onClick={() => onOpen(routine)} className="w-full flex items-center gap-3 text-start active:scale-[0.99] transition">
        <ProgressRing value={total ? count / total : 0} size={52} stroke={5} color={c.ring}>
          <span className="text-xl">{count === total && total > 0 ? '✅' : routine.emoji}</span>
        </ProgressRing>
        <span className="flex-1 min-w-0">
          <span className="block font-semibold text-slate-800 truncate">{routine.title}</span>
          <span className="block text-sm text-slate-500">
            {count}/{total} {s.steps}
            {routine.kind === 'challenge' && p.challenge ? ` · ${s.challengeDay} ${p.challenge.day}/${p.challenge.totalDays}` : ''}
          </span>
        </span>
        {(p.currentStreak || 0) > 0 && (
          <span className="text-sm font-semibold text-orange-600 inline-flex items-center gap-0.5"><Flame className="w-4 h-4" />{p.currentStreak}</span>
        )}
        {routine.participantCount > 1 && (
          <span className="text-xs text-slate-500 inline-flex items-center gap-0.5"><Users className="w-3.5 h-3.5" />{routine.participantCount}</span>
        )}
      </button>
      {inline && total > 0 && (
        <div className="grid grid-cols-1 gap-1.5 mt-3">
          {routine.steps.map(step => (
            <StepRow key={step._id} step={step} done={done.has(step._id)} onToggle={() => onToggle(routine, step._id, !done.has(step._id))} />
          ))}
        </div>
      )}
    </div>
  );
}

function WorkoutBuildButton({ lang, onClick }) {
  const w = WIZ[lang] || WIZ.en;
  return (
    <button type="button" onClick={onClick} className="w-full flex items-center gap-3 rounded-2xl bg-indigo-50 border border-indigo-200 p-3.5 text-start active:scale-[0.99] transition">
      <span className="text-3xl">🏋️</span>
      <span className="flex-1 min-w-0">
        <span className="block font-bold text-indigo-800">{w.btn}</span>
        <span className="block text-sm text-indigo-700/80">{w.btnSub}</span>
      </span>
    </button>
  );
}

function TodayTab({ routines, s, lang, onOpen, onCreate, onBuildWorkout, onTemplate, onToggle }) {
  const todays = routines.filter(r => r.progress?.scheduledToday);
  const others = routines.filter(r => !r.progress?.scheduledToday);
  const totals = todays.reduce((acc, r) => {
    const done = new Set(r.doneStepIds || []);
    acc.total += r.steps.length;
    acc.done += r.steps.filter(st => done.has(st._id)).length;
    return acc;
  }, { done: 0, total: 0 });
  const templates = TEMPLATES[lang] || TEMPLATES.en;

  if (routines.length === 0) {
    return (
      <div className="px-4 pt-8 text-center">
        <div className="text-5xl mb-3">🌱</div>
        <h3 className="text-lg font-bold text-slate-800">{s.emptyTitle}</h3>
        <p className="text-slate-500 mt-1">{s.emptySub}</p>
        <div className="mt-6 space-y-2 text-start">
          <WorkoutBuildButton lang={lang} onClick={onBuildWorkout} />
          {templates.map(tpl => (
            <button key={tpl.title} onClick={() => onTemplate(tpl)} className="w-full flex items-center gap-3 bg-white rounded-2xl border border-slate-200 p-3 shadow-sm">
              <span className="text-2xl">{tpl.emoji}</span>
              <span className="flex-1 min-w-0">
                <span className="block font-semibold text-slate-800">{tpl.title}</span>
                <span className="block text-sm text-slate-500 truncate">{tpl.steps.map(st => st[1]).join(' · ')}</span>
              </span>
              <Plus className="w-5 h-5 text-indigo-600" />
            </button>
          ))}
        </div>
        <button onClick={onCreate} className="mt-4 w-full min-h-[48px] rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold flex items-center justify-center gap-2">
          <Plus className="w-5 h-5" />{s.newRoutine}
        </button>
      </div>
    );
  }

  return (
    <div className="px-4 pt-4 space-y-3">
      {todays.length > 0 && (
        <div className="flex items-center gap-4 bg-gradient-to-r from-blue-600 to-indigo-600 rounded-3xl p-4 text-white">
          <ProgressRing value={totals.total ? totals.done / totals.total : 0} size={64} stroke={7} color="#ffffff">
            <span className="font-bold">{totals.total ? Math.round((totals.done / totals.total) * 100) : 0}%</span>
          </ProgressRing>
          <div className="min-w-0">
            <p className="font-bold text-lg">{s.todayProgress}</p>
            <p className="text-white/80 text-sm">{totals.done}/{totals.total} {s.steps}</p>
          </div>
        </div>
      )}
      {todays.map(r => <RoutineCard key={r._id} routine={r} s={s} onOpen={onOpen} onToggle={onToggle} inline />)}
      {others.length > 0 && (
        <>
          <p className="text-sm font-semibold text-slate-500 pt-2">{s.notToday}</p>
          {others.map(r => <RoutineCard key={r._id} routine={r} s={s} onOpen={onOpen} />)}
        </>
      )}
      <WorkoutBuildButton lang={lang} onClick={onBuildWorkout} />
      <button onClick={onCreate} className="w-full min-h-[48px] rounded-2xl border-2 border-dashed border-indigo-300 text-indigo-600 font-semibold flex items-center justify-center gap-2">
        <Plus className="w-5 h-5" />{s.newRoutine}
      </button>
    </div>
  );
}

function ProgressTab({ s, lang, refreshKey }) {
  const [days, setDays] = useState(14);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setError('');
    api.get('/api/routines/stats', { params: { days } })
      .then(res => { if (alive) setData(res.data); })
      .catch(err => { if (alive) setError(errorMessage(err, s)); });
    return () => { alive = false; };
  }, [days, s, refreshKey]);

  if (error) return <p className="px-4 pt-6 text-red-600 text-sm" role="alert">{error}</p>;
  if (!data) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-indigo-600" /></div>;

  const hasData = data.routines.length > 0;
  const locale = lang === 'he' ? 'he-IL' : lang;
  const weekday = key => {
    try { return new Date(`${key}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'narrow', timeZone: 'UTC' }); } catch (e) { return ''; }
  };
  const cards = [
    { label: s.today, value: data.todayPercent != null ? `${data.todayPercent}%` : '—' },
    { label: s.streak, value: `🔥 ${data.currentStreak}` },
    { label: s.bestStreak, value: `🏆 ${data.bestStreak}` },
    { label: `${s.avg} ${days} ${s.days}`, value: data.averagePercent != null ? `${data.averagePercent}%` : '—' }
  ];

  return (
    <div className="px-4 pt-4 space-y-4">
      <div className="grid grid-cols-2 gap-2">
        {cards.map(card => (
          <div key={card.label} className="bg-white rounded-2xl border border-slate-200 p-3">
            <p className="text-xs text-slate-500">{card.label}</p>
            <p className="text-2xl font-bold text-slate-800 mt-0.5">{card.value}</p>
          </div>
        ))}
      </div>

      {!hasData && <p className="text-slate-500 text-sm text-center">{s.noStats}</p>}

      {hasData && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3">
          <div className="flex items-center justify-between mb-3">
            <p className="font-semibold text-slate-800">{s.last}{days} {s.lastDays}</p>
            <div className="flex gap-1">
              {[14, 30].map(n => (
                <button key={n} onClick={() => setDays(n)} aria-pressed={days === n}
                  className={`min-h-[32px] px-3 rounded-lg text-sm ${days === n ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{n}</button>
              ))}
            </div>
          </div>
          <div className="flex items-end gap-[3px] h-28" dir="ltr" role="img" aria-label={`${s.avg}: ${data.averagePercent ?? 0}%`}>
            {data.daily.map(d => (
              <div key={d.date} className="flex-1 min-w-0 flex flex-col items-center justify-end h-full">
                <div
                  className={`w-full rounded-t ${d.percent == null ? 'bg-slate-100' : d.percent === 100 ? 'bg-emerald-500' : d.percent > 0 ? 'bg-indigo-400' : 'bg-rose-200'}`}
                  style={{ height: d.percent == null ? '4px' : `${Math.max(6, d.percent)}%` }}
                  title={`${d.date}: ${d.percent == null ? '—' : d.percent + '%'}`}
                />
                {days <= 14 && <span className="text-[10px] text-slate-400 mt-1">{weekday(d.date)}</span>}
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500 mt-2">{s.perfectDays}: {data.perfectDays}</p>
        </div>
      )}

      {hasData && (
        <div className="space-y-2">
          <p className="font-semibold text-slate-800">{s.perRoutine}</p>
          {data.routines.map(r => (
            <div key={r.routineId} className="bg-white rounded-2xl border border-slate-200 p-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">{r.emoji}</span>
                <span className="flex-1 min-w-0 font-semibold text-slate-800 truncate">{r.title}</span>
                <span className="text-sm text-orange-600 inline-flex items-center gap-0.5"><Flame className="w-4 h-4" />{r.currentStreak}</span>
              </div>
              <div className="mt-2 h-2 bg-slate-100 rounded-full overflow-hidden">
                <div className={`h-full rounded-full ${r.rate >= 80 ? 'bg-emerald-500' : r.rate >= 50 ? 'bg-amber-400' : 'bg-rose-400'}`} style={{ width: `${r.rate || 0}%` }} />
              </div>
              <p className="text-xs text-slate-500 mt-1">
                {s.successRate}: {r.rate != null ? `${r.rate}%` : '—'} · ✓ {r.completedDays}/{r.scheduledDays} {s.days} · {s.bestStreak}: {r.bestStreak}
                {r.challenge ? ` · ${r.challenge.finished ? s.finished : `${s.challengeDay} ${r.challenge.day}/${r.challenge.totalDays}`}` : ''}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DiscoverTab({ s, onJoin, onCopy, onPreview, busyId }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('all');
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      api.get('/api/routines/public', { params: { q: q || undefined, kind: kind === 'all' ? undefined : kind } })
        .then(res => { if (alive) { setItems(res.data.routines || []); setError(''); } })
        .catch(err => { if (alive) setError(errorMessage(err, s)); });
    }, q ? 300 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [q, kind, s, busyId]);

  return (
    <div className="px-4 pt-4 space-y-3">
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={s.searchPh} aria-label={s.searchPh}
          className="w-full min-h-[44px] rounded-xl border border-slate-300 ps-9 pe-3 text-base bg-white" />
      </div>
      <div className="flex gap-2">
        {[['all', s.all], ['routine', s.routines], ['challenge', s.challenges]].map(([k, label]) => (
          <button key={k} onClick={() => setKind(k)} aria-pressed={kind === k}
            className={`min-h-[36px] px-3 rounded-full text-sm font-medium ${kind === k ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}>{label}</button>
        ))}
      </div>
      {error && <p className="text-red-600 text-sm" role="alert">{error}</p>}
      {!items && !error && <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-indigo-600" /></div>}
      {items && items.length === 0 && <p className="text-slate-500 text-sm text-center py-6">{s.noPublic}</p>}
      {items && items.map(r => (
        <div key={r._id} className="bg-white rounded-2xl border border-slate-200 p-3 shadow-sm">
          <button onClick={() => onPreview(r)} className="w-full flex items-start gap-3 text-start">
            <span className={`w-12 h-12 rounded-2xl ${colorOf(r.color).soft} flex items-center justify-center text-2xl shrink-0`}>{r.emoji}</span>
            <span className="flex-1 min-w-0">
              <span className="block font-semibold text-slate-800">{r.title}</span>
              <span className="block text-xs text-slate-500 mt-0.5">
                {r.kind === 'challenge' ? `🏆 ${s.challenge} · ${r.challengeDays} ${s.days}` : `🔁 ${s.routine}`} · <DayChips days={r.days} s={s} /> · {s.by} {r.ownerName}
              </span>
              <span className="block text-sm text-slate-600 mt-1 line-clamp-2">{r.steps.map(st => `${st.emoji || '•'} ${st.title}`).join('  ')}</span>
            </span>
          </button>
          <div className="flex items-center gap-2 mt-3">
            <span className="text-xs text-slate-500 inline-flex items-center gap-1 flex-1"><Users className="w-3.5 h-3.5" />{r.participantCount} {s.participants}</span>
            <button onClick={() => onCopy(r)} disabled={busyId === r._id} className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-sm text-slate-600 inline-flex items-center gap-1">
              <Copy className="w-4 h-4" />{s.copyToMine}
            </button>
            {r.isMember ? (
              <span className="min-h-[40px] px-3 rounded-xl bg-emerald-50 text-emerald-700 text-sm font-semibold inline-flex items-center gap-1"><Check className="w-4 h-4" />{s.joined}</span>
            ) : (
              <button onClick={() => onJoin(r)} disabled={busyId === r._id} className="min-h-[40px] px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold inline-flex items-center gap-1">
                {busyId === r._id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}{s.join}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function SharedPreview({ routine, s, isRtl, onClose, onJoin, onCopy, busy }) {
  return (
    <Sheet onClose={onClose} isRtl={isRtl} title={s.sharedInvite} s={s} z="z-[80]">
      <div className="max-w-lg mx-auto px-4 pt-6 text-center">
        <div className={`w-20 h-20 mx-auto rounded-3xl ${colorOf(routine.color).soft} flex items-center justify-center text-4xl`}>{routine.emoji}</div>
        <h3 className="text-xl font-bold text-slate-800 mt-3">{routine.title}</h3>
        <p className="text-sm text-slate-500 mt-1">
          {routine.kind === 'challenge' ? `🏆 ${s.challenge} · ${routine.challengeDays} ${s.days}` : `🔁 ${s.routine}`} · <DayChips days={routine.days} s={s} />
          {routine.ownerName ? ` · ${s.by} ${routine.ownerName}` : ''}
        </p>
        {routine.description && <p className="text-slate-600 mt-3">{routine.description}</p>}
        <ul className="mt-5 space-y-2 text-start">
          {routine.steps.map(st => (
            <li key={st._id} className="flex items-center gap-3 bg-white rounded-xl border border-slate-200 p-3">
              <span className="w-9 h-9 rounded-full border-2 border-slate-200 flex items-center justify-center">{st.emoji || '○'}</span>
              <span className="text-slate-700">{st.title}</span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-slate-500 mt-4 inline-flex items-center gap-1"><Users className="w-4 h-4" />{routine.participantCount} {s.participants}</p>
        <div className="grid grid-cols-2 gap-2 mt-4">
          <button onClick={() => onCopy(routine)} disabled={busy} className="min-h-[48px] rounded-xl border border-slate-200 bg-white text-slate-700 font-medium inline-flex items-center justify-center gap-2">
            <Copy className="w-4 h-4" />{s.copyToMine}
          </button>
          {routine.isMember ? (
            <span className="min-h-[48px] rounded-xl bg-emerald-50 text-emerald-700 font-semibold inline-flex items-center justify-center gap-2"><Check className="w-4 h-4" />{s.joined}</span>
          ) : (
            <button onClick={() => onJoin(routine)} disabled={busy} className="min-h-[48px] rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold inline-flex items-center justify-center gap-2">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}{s.join}
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}

// ── Main screen ──

export default function Routines({ lang = 'he', user, onClose, initialTab = 'today', initialOpenId = null, sharedCode = null, onSharedHandled, onRequireLogin, onChanged }) {
  const s = getStrings(lang);
  const isRtl = lang === 'he';
  const [tab, setTab] = useState(initialTab);
  const [routines, setRoutines] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [openId, setOpenId] = useState(initialOpenId);
  const [editor, setEditor] = useState(null); // { initial }
  const [wizard, setWizard] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [leaderboardFor, setLeaderboardFor] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [toast, setToast] = useState('');
  const [statsKey, setStatsKey] = useState(0);

  const showToast = useCallback(msg => {
    setToast(msg);
    setTimeout(() => setToast(''), 2500);
  }, []);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const res = await api.get('/api/routines');
      setRoutines(res.data.routines || []);
      setLoadError('');
    } catch (err) {
      setLoadError(errorMessage(err, s));
      setRoutines(r => r || []);
    }
  }, [user, s]);

  useEffect(() => { load(); }, [load]);

  // A shared link (?routine=CODE) opens its preview.
  useEffect(() => {
    if (!sharedCode) return;
    let alive = true;
    api.get(`/api/routines/share/${encodeURIComponent(sharedCode)}`)
      .then(res => { if (alive) setPreview(res.data.routine); })
      .catch(err => { if (alive) showToast(errorMessage(err, s)); })
      .finally(() => { if (onSharedHandled) onSharedHandled(); });
    return () => { alive = false; };
  }, [sharedCode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = prev; };
    } catch (e) { return undefined; }
  }, []);

  const notifyChanged = useCallback(() => {
    setStatsKey(k => k + 1);
    if (onChanged) onChanged();
  }, [onChanged]);

  const openRoutine = useMemo(() => (routines || []).find(r => r._id === openId) || null, [routines, openId]);

  const patchRoutine = (id, patch) => setRoutines(list => (list || []).map(r => (r._id === id ? { ...r, ...(typeof patch === 'function' ? patch(r) : patch) } : r)));

  const toggleStep = async (routine, stepId, done) => {
    const before = routine.doneStepIds || [];
    const optimistic = done ? [...new Set([...before, stepId])] : before.filter(id => id !== stepId);
    patchRoutine(routine._id, { doneStepIds: optimistic });
    try {
      const res = await api.post(`/api/routines/${routine._id}/check`, { stepId, done });
      patchRoutine(routine._id, r => {
        const progress = { ...(r.progress || {}), todayDone: res.data.done };
        // A newly completed day extends the streak right away.
        const wasComplete = before.length > 0 && r.steps.every(st => before.includes(st._id));
        if (res.data.completed && !wasComplete) {
          progress.currentStreak = (progress.currentStreak || 0) + 1;
          progress.bestStreak = Math.max(progress.bestStreak || 0, progress.currentStreak);
        } else if (!res.data.completed && wasComplete) {
          progress.currentStreak = Math.max(0, (progress.currentStreak || 0) - 1);
        }
        return { doneStepIds: res.data.doneStepIds, progress };
      });
      notifyChanged();
    } catch (err) {
      patchRoutine(routine._id, { doneStepIds: before });
      showToast(errorMessage(err, s));
    }
  };

  const saveRoutine = async draft => {
    setSaving(true);
    setEditorError('');
    const steps = draft.steps.filter(st => st.title.trim()).map(st => ({
      _id: st._id, title: st.title.trim(), emoji: (st.emoji || '').trim(),
      sets: st.sets || 1, reps: (st.reps || '').trim(), restSeconds: st.restSeconds || 0
    }));
    // Steps are optional: a routine without steps is ticked as one task named after it.
    const body = {
      ...draft,
      steps: steps.length ? steps : [{ title: draft.title.trim(), emoji: (draft.emoji || '').trim() }]
    };
    try {
      if (draft._id) {
        await api.put(`/api/routines/${draft._id}`, body);
      } else {
        const res = await api.post('/api/routines', body);
        setOpenId(res.data.routine._id);
      }
      setEditor(null);
      setWizard(false);
      await load();
      notifyChanged();
    } catch (err) {
      setEditorError(errorMessage(err, s));
    } finally {
      setSaving(false);
    }
  };

  const deleteRoutine = async routine => {
    const ok = typeof window !== 'undefined' && window.confirm(routine.isOwner ? s.confirmDelete : s.confirmLeave);
    if (!ok) return;
    try {
      await api.delete(`/api/routines/${routine._id}`);
      setOpenId(null);
      setRoutines(list => (list || []).filter(r => r._id !== routine._id));
      notifyChanged();
    } catch (err) {
      showToast(errorMessage(err, s));
    }
  };

  const joinRoutine = async routine => {
    if (!user) { if (onRequireLogin) onRequireLogin(); return; }
    setBusyId(routine._id);
    try {
      const res = await api.post(`/api/routines/${routine._id}/join`, { code: routine.shareCode });
      await load();
      setPreview(null);
      setTab('today');
      setOpenId(res.data.routine._id);
      notifyChanged();
    } catch (err) {
      showToast(errorMessage(err, s));
    } finally {
      setBusyId(null);
    }
  };

  const copyRoutine = async routine => {
    if (!user) { if (onRequireLogin) onRequireLogin(); return; }
    setBusyId(routine._id);
    try {
      const res = await api.post(`/api/routines/${routine._id}/copy`, { code: routine.shareCode });
      await load();
      setPreview(null);
      setTab('today');
      setOpenId(res.data.routine._id);
      notifyChanged();
    } catch (err) {
      showToast(errorMessage(err, s));
    } finally {
      setBusyId(null);
    }
  };

  const shareRoutine = async routine => {
    const url = shareUrl(routine.shareCode);
    const text = `${s.shareText} ${routine.emoji} ${routine.title}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: routine.title, text, url });
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      showToast(s.linkCopied);
    } catch (e) {
      try { window.prompt(s.share, url); } catch (e2) {}
    }
  };

  const tabs = [
    { id: 'today', label: s.tabToday, Icon: ListChecks },
    { id: 'progress', label: s.tabProgress, Icon: BarChart3 },
    { id: 'discover', label: s.tabDiscover, Icon: Compass }
  ];

  return (
    <div className="fixed inset-0 z-[60] bg-slate-50 flex flex-col" dir={isRtl ? 'rtl' : 'ltr'} role="dialog" aria-modal="true" aria-label={s.title}>
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-lg mx-auto flex items-center gap-2 px-3 py-2">
          <h2 className="flex-1 min-w-0 truncate text-lg font-bold text-slate-800">{s.title}</h2>
          <button onClick={onClose} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-slate-100" aria-label={s.close}>
            <X className="w-6 h-6 text-slate-600" />
          </button>
        </div>
        <div className="max-w-lg mx-auto grid grid-cols-3 px-3" role="tablist">
          {tabs.map(({ id, label, Icon }) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`min-h-[44px] flex items-center justify-center gap-1.5 text-sm font-semibold border-b-2 transition ${
                tab === id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500'
              }`}>
              <Icon className="w-4 h-4" />{label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain" style={{ paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom))' }}>
        <div className="max-w-lg mx-auto">
          {!user && tab !== 'discover' ? (
            <div className="px-4 pt-10 text-center">
              <div className="text-5xl mb-3">🔐</div>
              <p className="text-slate-700">{s.loginNeeded}</p>
              <button onClick={onRequireLogin} className="mt-4 min-h-[48px] px-6 rounded-xl bg-indigo-600 text-white font-bold">{s.login}</button>
            </div>
          ) : tab === 'today' ? (
            routines === null
              ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-indigo-600" /></div>
              : (
                <>
                  {loadError && <p className="px-4 pt-4 text-red-600 text-sm" role="alert">{loadError}</p>}
                  <div className="px-4 pt-4 empty:hidden"><ResumeWorkoutBanner lang={lang} user={user} refreshKey={openId} onOpen={id => setOpenId(id)} /></div>
                  <TodayTab
                    routines={routines} s={s} lang={lang}
                    onOpen={r => setOpenId(r._id)}
                    onToggle={toggleStep}
                    onCreate={() => { setEditorError(''); setEditor({ initial: null }); }}
                    onBuildWorkout={() => { setEditorError(''); setWizard(true); }}
                    onTemplate={tpl => { setEditorError(''); setEditor({ initial: templateToDraft(tpl) }); }}
                  />
                </>
              )
          ) : tab === 'progress' ? (
            <ProgressTab s={s} lang={lang} refreshKey={statsKey} />
          ) : (
            <DiscoverTab s={s} busyId={busyId} onJoin={joinRoutine} onCopy={copyRoutine} onPreview={r => setPreview(r)} />
          )}
        </div>
      </div>

      <AnimatePresence>
        {openRoutine && (
          <RoutineDetail
            key="detail"
            routine={openRoutine} s={s} isRtl={isRtl}
            onClose={() => setOpenId(null)}
            onToggle={toggleStep}
            onEdit={r => { setEditorError(''); setEditor({ initial: r }); }}
            onDelete={deleteRoutine}
            onCopy={copyRoutine}
            onShare={shareRoutine}
            onShowLeaderboard={r => setLeaderboardFor(r)}
          />
        )}
        {wizard && (
          <WorkoutWizard key="wizard" lang={lang} s={s} isRtl={isRtl} onClose={() => setWizard(false)} onFinish={saveRoutine} saving={saving} error={editorError} />
        )}
        {editor && (
          <RoutineEditor
            key="editor"
            initial={editor.initial} s={s} isRtl={isRtl} lang={lang}
            onClose={() => setEditor(null)} onSave={saveRoutine} saving={saving} error={editorError}
          />
        )}
        {leaderboardFor && (
          <Leaderboard key="board" routine={leaderboardFor} s={s} isRtl={isRtl} onClose={() => setLeaderboardFor(null)} />
        )}
        {preview && !leaderboardFor && (
          <SharedPreview
            key="preview"
            routine={preview} s={s} isRtl={isRtl} busy={busyId === preview._id}
            onClose={() => setPreview(null)} onJoin={joinRoutine} onCopy={copyRoutine}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div
            className="fixed left-4 right-4 z-[95] mx-auto max-w-sm bg-slate-800 text-white text-sm rounded-xl px-4 py-3 text-center shadow-lg"
            style={{ bottom: 'calc(1.5rem + env(safe-area-inset-bottom))' }}
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
            role="status"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Compact card for the home screen: today's routines at a glance. */
export function RoutinesTodayCard({ lang = 'he', user, onOpen, refreshKey }) {
  const s = getStrings(lang);
  const [routines, setRoutines] = useState(null);
  useEffect(() => {
    if (!user) return undefined;
    let alive = true;
    api.get('/api/routines')
      .then(res => { if (alive) setRoutines(res.data.routines || []); })
      .catch(() => { if (alive) setRoutines([]); });
    return () => { alive = false; };
  }, [user, refreshKey]);

  if (!user || !routines) return null;
  const todays = routines.filter(r => r.progress?.scheduledToday);
  if (todays.length === 0) {
    return (
      <button onClick={() => onOpen('today')} className="w-full flex items-center gap-3 bg-white rounded-2xl border border-dashed border-indigo-300 p-3 text-start">
        <span className="text-2xl">🌱</span>
        <span className="flex-1 min-w-0">
          <span className="block font-semibold text-slate-800">{s.newRoutine}</span>
          <span className="block text-sm text-slate-500 truncate">{s.emptySub}</span>
        </span>
        <Plus className="w-5 h-5 text-indigo-600 shrink-0" />
      </button>
    );
  }
  return (
    <button onClick={() => onOpen('today')} className="w-full bg-white rounded-2xl border border-slate-200 p-3 text-start shadow-sm">
      <span className="flex items-center justify-between mb-2">
        <span className="font-semibold text-slate-800 flex items-center gap-1.5"><ListChecks className="w-4 h-4 text-indigo-600" />{s.routinesToday}</span>
        <span className="text-sm text-indigo-600">{s.openRoutines}</span>
      </span>
      <span className="flex gap-3 overflow-x-auto">
        {todays.map(r => {
          const done = new Set(r.doneStepIds || []);
          const count = r.steps.filter(st => done.has(st._id)).length;
          return (
            <span key={r._id} className="flex flex-col items-center gap-1 shrink-0 w-16">
              <ProgressRing value={r.steps.length ? count / r.steps.length : 0} size={48} stroke={5} color={colorOf(r.color).ring}>
                <span className="text-lg">{count === r.steps.length && count > 0 ? '✅' : r.emoji}</span>
              </ProgressRing>
              <span className="text-[11px] text-slate-600 text-center leading-tight line-clamp-2">{r.title}</span>
            </span>
          );
        })}
      </span>
    </button>
  );
}


/** "Back to workout" strip: shown on Home and in the routines list while today's workout is unfinished. */
export function ResumeWorkoutBanner({ lang = 'he', user, refreshKey, onOpen }) {
  const s = getStrings(lang);
  const [marker, setMarker] = useState(() => readWorkoutMarker());
  useEffect(() => {
    setMarker(readWorkoutMarker());
    const onFocus = () => setMarker(readWorkoutMarker());
    try { window.addEventListener('focus', onFocus); document.addEventListener('visibilitychange', onFocus); } catch (e) {}
    return () => {
      try { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); } catch (e) {}
    };
  }, [refreshKey]);
  if (!user || !marker) return null;
  const resting = marker.endAt > Date.now();
  return (
    <button type="button" onClick={() => onOpen(marker.routineId)}
      className="w-full flex items-center gap-3 rounded-2xl bg-emerald-500 text-white p-3.5 text-start shadow-sm active:scale-[0.99] transition">
      <span className="text-2xl">{marker.emoji || '💪'}</span>
      <span className="flex-1 min-w-0">
        <span className="block font-bold">{s.resumeWorkout}: {marker.title}</span>
        <span className="block text-sm opacity-90 truncate">{marker.label}{resting ? ` · ⏱️ ${s.resting}` : ''}</span>
      </span>
      {lang === 'he' ? <ChevronLeft className="w-5 h-5 shrink-0" /> : <ChevronRight className="w-5 h-5 shrink-0" />}
    </button>
  );
}
