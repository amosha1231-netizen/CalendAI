import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Plus, Check, Loader2, Link2, Copy, Share2, Trash2, Pencil, Flag, ChevronLeft, ChevronRight, LogOut, Users, GraduationCap } from 'lucide-react';
import api from '../api/axios';
import safeStorage from '../utils/safeStorage';
import { isNativeApp } from '../utils/nativeApp';

// ──────────────────────────────────────────────
// Lecturer courses + homework (backend: routes/courseRoutes.js).
// A lecturer opens a course and shares its link (/c/<code>). Everyone who
// joins sees the course's homework live: on the home screen card, in the
// calendar on the due date, with a "submitted ✓" mark of their own.
// ──────────────────────────────────────────────

const STR = {
  he: {
    homework: 'שיעורי בית',
    courses: 'קורסים',
    coursesTitle: 'קורסים ושיעורי בית',
    open: '{n} פתוחות',
    noneOpen: 'אין שיעורי בית פתוחים 🎉',
    more: 'ועוד {n}…',
    teachingRow: 'את/ה מרצה ב-{n} קורסים',
    manage: 'ניהול',
    today: 'היום', tomorrow: 'מחר', inDays: 'בעוד {n} ימים', overdue: 'עבר המועד', daysAgo: 'לפני {n} ימים',
    until: 'עד {t}',
    submitted: 'הגשתי', markSubmitted: 'סמנו "הגשתי"', undo: 'ביטול הסימון',
    openLink: 'פתיחת הקישור',
    report: 'דיווח על תוכן לא ראוי', reported: 'הדיווח נשלח. תודה.',
    close: 'סגירה', back: 'חזרה',
    joinTitle: 'הצטרפות לקורס', codePlaceholder: 'קוד מהמרצה', join: 'הצטרפות', joinThis: 'הצטרפות לקורס',
    joinSub: 'אחרי ההצטרפות, כל שיעורי הבית של הקורס יופיעו לך אוטומטית במשימות וביומן.',
    lecturerBy: 'מרצה: {name}', members: '{n} סטודנטים',
    alreadyIn: 'כבר הצטרפת לקורס הזה', yourCourse: 'זה הקורס שלך',
    loginToJoin: 'התחברות כדי להצטרף',
    teaching: 'הקורסים שאני מלמד/ת', learning: 'הקורסים שלי',
    newCourse: 'פתיחת קורס חדש', courseName: 'שם הקורס, למשל מבני נתונים', create: 'פתיחה',
    lecturerHint: 'מרצה? פתחו קורס, שלחו את הקישור לסטודנטים, וכל שיעורי בית שתוסיפו יופיעו להם ביומן.',
    shareTitle: 'קישור הצטרפות לסטודנטים', copy: 'העתקה', copied: 'הועתק ✓', whatsapp: 'וואטסאפ', share: 'שיתוף',
    codeLabel: 'קוד:', newCode: 'קוד חדש', newCodeConfirm: 'הקישור הישן יפסיק לעבוד (מי שכבר בקורס נשאר). ליצור קוד חדש?',
    shareText: 'הצטרפו לקורס "{title}" בקלנדאיי, ושיעורי הבית יופיעו לכם אוטומטית ביומן:',
    addHw: 'שיעורי בית חדשים', editHw: 'עריכת מטלה',
    hwTitle: 'מה צריך לעשות? למשל תרגיל 3, שאלות 1-5', dueDate: 'תאריך הגשה', dueTime: 'שעה (לא חובה)',
    link: 'קישור (Moodle, Drive…) (לא חובה)', notes: 'הסבר (לא חובה)',
    publish: 'פרסום לכל הקורס', save: 'שמירה', cancel: 'ביטול',
    published: 'פורסם ונשלח ל-{n} סטודנטים', saved: 'נשמר',
    doneOf: '{done} מתוך {total} הגישו',
    remove: 'מחיקה', removeConfirm: 'למחוק את המטלה אצל כולם?',
    noHw: 'עוד אין שיעורי בית בקורס.',
    leave: 'יציאה מהקורס', leaveConfirm: 'לצאת מהקורס? שיעורי הבית שלו לא יופיעו לך יותר.',
    closeCourse: 'סגירת הקורס', closeConfirm: 'לסגור את הקורס? שיעורי הבית ייעלמו אצל כל הסטודנטים.',
    yes: 'כן', no: 'לא',
    failed: 'משהו השתבש. נסו שוב.',
    hidden: 'מוסתר אחרי דיווחים',
    calendarChip: 'הגשה'
  },
  en: {
    homework: 'Homework',
    courses: 'Courses',
    coursesTitle: 'Courses and homework',
    open: '{n} open',
    noneOpen: 'No open homework 🎉',
    more: 'and {n} more…',
    teachingRow: 'You teach {n} courses',
    manage: 'Manage',
    today: 'Today', tomorrow: 'Tomorrow', inDays: 'In {n} days', overdue: 'Past due', daysAgo: '{n} days ago',
    until: 'by {t}',
    submitted: 'Submitted', markSubmitted: 'Mark as submitted', undo: 'Undo',
    openLink: 'Open the link',
    report: 'Report inappropriate content', reported: 'Report sent. Thank you.',
    close: 'Close', back: 'Back',
    joinTitle: 'Join a course', codePlaceholder: 'Code from the lecturer', join: 'Join', joinThis: 'Join the course',
    joinSub: "Once you join, all of the course's homework shows up in your tasks and calendar automatically.",
    lecturerBy: 'Lecturer: {name}', members: '{n} students',
    alreadyIn: "You're already in this course", yourCourse: 'This is your course',
    loginToJoin: 'Sign in to join',
    teaching: 'Courses I teach', learning: 'My courses',
    newCourse: 'Open a new course', courseName: 'Course name, e.g. Data Structures', create: 'Open',
    lecturerHint: 'Lecturer? Open a course, send the link to your students, and every homework you add shows up in their calendar.',
    shareTitle: 'Join link for students', copy: 'Copy', copied: 'Copied ✓', whatsapp: 'WhatsApp', share: 'Share',
    codeLabel: 'Code:', newCode: 'New code', newCodeConfirm: 'The old link will stop working (members stay). Make a new code?',
    shareText: 'Join "{title}" on CalendAI and the homework shows up in your calendar automatically:',
    addHw: 'New homework', editHw: 'Edit homework',
    hwTitle: 'What to do? e.g. Exercise 3, questions 1-5', dueDate: 'Due date', dueTime: 'Time (optional)',
    link: 'Link (Moodle, Drive…) (optional)', notes: 'Notes (optional)',
    publish: 'Publish to the course', save: 'Save', cancel: 'Cancel',
    published: 'Published and sent to {n} students', saved: 'Saved',
    doneOf: '{done} of {total} submitted',
    remove: 'Delete', removeConfirm: 'Delete this homework for everyone?',
    noHw: 'No homework in this course yet.',
    leave: 'Leave the course', leaveConfirm: "Leave the course? Its homework won't show for you anymore.",
    closeCourse: 'Close the course', closeConfirm: 'Close the course? Its homework disappears for every student.',
    yes: 'Yes', no: 'No',
    failed: 'Something went wrong. Try again.',
    hidden: 'Hidden after reports',
    calendarChip: 'Due'
  }
};
const strings = lang => STR[lang] || STR.en;
const fill = (s, vars) => Object.keys(vars).reduce((acc, k) => acc.split(`{${k}}`).join(String(vars[k])), s);
const errorText = (e, s) => e?.response?.data?.error || s.failed;

export const HOMEWORK_CHANGED_EVENT = 'calendai-homework-changed';
export function notifyHomeworkChanged() {
  try { window.dispatchEvent(new Event(HOMEWORK_CHANGED_EVENT)); } catch (e) {}
}

const PENDING_KEY = 'calendai-pending-course';
const SITE = 'https://www.calendai.org';

/** The join link a lecturer shares. In the apps the page origin is not a web address. */
export function courseLink(code) {
  let origin = SITE;
  try {
    if (!isNativeApp() && typeof window !== 'undefined' && /^https?:/.test(window.location.origin)) origin = window.location.origin;
  } catch (e) {}
  return `${origin}/c/${code}`;
}

/**
 * Reads /c/<code> or ?course=<code> once, keeps it until the person is signed
 * in, and cleans the address bar. Returns the code or null.
 */
export function consumeCourseLink() {
  try {
    if (typeof window === 'undefined') return null;
    const m = window.location.pathname.match(/^\/c\/([A-Za-z0-9-]{4,16})\/?$/);
    const params = new URLSearchParams(window.location.search);
    const code = (m && m[1]) || params.get('course');
    if (code) {
      try { safeStorage.setItem(PENDING_KEY, code.toUpperCase()); } catch (e) {}
      params.delete('course');
      const rest = params.toString();
      window.history.replaceState({}, document.title, (m ? '/' : window.location.pathname) + (rest ? `?${rest}` : ''));
    }
    let pending = null;
    try { pending = safeStorage.getItem(PENDING_KEY); } catch (e) {}
    return pending || null;
  } catch (e) {
    return null;
  }
}
export function clearPendingCourse() {
  try { safeStorage.removeItem(PENDING_KEY); } catch (e) {}
}

// ── Dates (due dates are Israel calendar days, shown against the local day) ──
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function daysBetween(fromKey, toKey) {
  const [y1, m1, d1] = fromKey.split('-').map(Number);
  const [y2, m2, d2] = toKey.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
function shortDate(key) {
  const [, m, d] = key.split('-').map(Number);
  return `${d}.${m}`;
}
function dueLabel(item, s) {
  const n = daysBetween(todayKey(), item.dueDate);
  const time = item.dueTime && item.dueTime !== '23:59' ? ` ${fill(s.until, { t: item.dueTime })}` : '';
  if (item.overdue) return { text: n < 0 ? fill(s.daysAgo, { n: -n }) : s.overdue, tone: 'late' };
  if (n <= 0) return { text: `${s.today}${time}`, tone: 'soon' };
  if (n === 1) return { text: `${s.tomorrow}${time}`, tone: 'soon' };
  return { text: `${fill(s.inDays, { n })} · ${shortDate(item.dueDate)}${time}`, tone: 'calm' };
}
const TONE = { late: 'text-rose-600', soon: 'text-orange-600', calm: 'text-slate-500' };

/** Homework due on a local calendar day (for the calendar views). */
export function homeworkOnDate(items, date) {
  if (!items || !items.length || !date || isNaN(date.getTime())) return [];
  const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return items.filter(i => i.dueDate === key);
}

/** The signed-in person's homework, kept fresh when it changes anywhere in the app. */
export function useHomework(user) {
  const [data, setData] = useState({ items: [], courseCount: 0, teachingCount: 0, loaded: false });
  const reload = useCallback(async () => {
    if (!user) { setData({ items: [], courseCount: 0, teachingCount: 0, loaded: true }); return; }
    try {
      const res = await api.get('/api/courses/homework');
      setData({ items: res.data?.items || [], courseCount: res.data?.courseCount || 0, teachingCount: res.data?.teachingCount || 0, loaded: true });
    } catch (e) {
      setData(prev => ({ ...prev, loaded: true }));
    }
  }, [user]);
  useEffect(() => {
    reload();
    const onChange = () => reload();
    const onVisible = () => { try { if (document.visibilityState === 'visible') reload(); } catch (e) {} };
    try {
      window.addEventListener(HOMEWORK_CHANGED_EVENT, onChange);
      document.addEventListener('visibilitychange', onVisible);
    } catch (e) {}
    return () => {
      try {
        window.removeEventListener(HOMEWORK_CHANGED_EVENT, onChange);
        document.removeEventListener('visibilitychange', onVisible);
      } catch (e) {}
    };
  }, [reload]);
  const setDone = useCallback(async (item, done) => {
    setData(prev => ({ ...prev, items: prev.items.map(i => (i.id === item.id ? { ...i, done } : i)) }));
    try {
      await api.put(`/api/courses/assignments/${item.id}/done`, { done });
    } catch (e) {
      setData(prev => ({ ...prev, items: prev.items.map(i => (i.id === item.id ? { ...i, done: !done } : i)) }));
    }
  }, []);
  return { ...data, reload, setDone };
}

function toBody(node) {
  try {
    return typeof document !== 'undefined' && document.body ? createPortal(node, document.body) : node;
  } catch (e) {
    return node;
  }
}

function Sheet({ lang, title, onClose, onBack, children, z = 10050 }) {
  const s = strings(lang);
  const BackIcon = lang === 'he' ? ChevronRight : ChevronLeft;
  return toBody(
    <div style={{ zIndex: z }} className="fixed inset-0 flex items-end sm:items-center justify-center" dir={lang === 'he' ? 'rtl' : 'ltr'}>
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="relative w-full sm:max-w-md bg-[#F6F5FB] rounded-t-[28px] sm:rounded-[28px] shadow-2xl max-h-[calc(100%-16px)] overflow-y-auto">
        <div className="sticky top-0 z-10 bg-[#F6F5FB] px-5 pt-5 pb-3 flex items-center gap-2">
          {onBack && (
            <button onClick={onBack} aria-label={s.back} className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-slate-600 shadow-sm shrink-0"><BackIcon className="w-5 h-5" /></button>
          )}
          <h2 className="flex-1 min-w-0 text-xl font-extrabold text-[#0E1020] truncate">{title}</h2>
          <button onClick={onClose} aria-label={s.close} className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-slate-600 shadow-sm shrink-0"><X className="w-5 h-5" /></button>
        </div>
        <div className="px-5 space-y-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 28px)' }}>
          {children}
        </div>
      </div>
    </div>
  );
}

function DoneCircle({ done, onClick, label }) {
  return (
    <button
      type="button"
      onClick={e => { e.stopPropagation(); onClick(); }}
      aria-label={label}
      aria-pressed={done}
      className={`w-9 h-9 rounded-full border-[3px] flex items-center justify-center shrink-0 transition ${done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-violet-300 text-transparent hover:border-violet-500'}`}
    >
      <Check className="w-4 h-4" strokeWidth={3} />
    </button>
  );
}

function HomeworkRow({ item, lang, onToggle, onOpen }) {
  const s = strings(lang);
  const due = dueLabel(item, s);
  return (
    <div onClick={() => onOpen(item)} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter') onOpen(item); }}
      className={`flex items-center gap-3 p-2.5 rounded-2xl bg-white cursor-pointer ${item.done ? 'opacity-60' : ''}`}>
      <DoneCircle done={item.done} label={item.done ? s.undo : s.markSubmitted} onClick={() => onToggle(item, !item.done)} />
      <span className="flex-1 min-w-0">
        <span className={`block text-sm font-semibold text-slate-800 truncate ${item.done ? 'line-through' : ''}`}>{item.title}</span>
        <span className="block text-[11px] truncate">
          <span className="text-slate-500">{item.courseEmoji} {item.courseTitle}</span>
          <span className="text-slate-300"> · </span>
          <span className={item.done ? 'text-emerald-600 font-semibold' : `${TONE[due.tone]} font-semibold`}>{item.done ? `✓ ${s.submitted}` : due.text}</span>
        </span>
      </span>
    </div>
  );
}

/** Home screen card: open homework first, nearest due date first. */
export function HomeworkCard({ lang = 'he', homework, onOpenCourses, onOpenItem }) {
  const s = strings(lang);
  const { items, courseCount, teachingCount, loaded, setDone } = homework;
  const sorted = useMemo(() => {
    const open = items.filter(i => !i.done && !i.overdue);
    const late = items.filter(i => !i.done && i.overdue);
    const done = items.filter(i => i.done && daysBetween(i.dueDate, todayKey()) <= 1);
    return { list: [...late, ...open, ...done], openCount: open.length + late.length };
  }, [items]);
  if (!loaded || (!courseCount && !teachingCount)) return null;
  const shown = sorted.list.slice(0, 5);
  return (
    <div className="bg-white rounded-[22px] shadow-soft p-3.5">
      <div className="flex items-center justify-between mb-2">
        <span className="font-bold text-slate-800 flex items-center gap-1.5"><GraduationCap className="w-5 h-5 text-violet-600" />{s.homework}</span>
        <span className="flex items-center gap-2">
          {courseCount > 0 && <span className="text-xs font-semibold text-slate-400">{fill(s.open, { n: sorted.openCount })}</span>}
          <button onClick={() => onOpenCourses()} className="h-8 px-3 rounded-full bg-violet-50 text-violet-700 text-xs font-bold">{s.courses}</button>
        </span>
      </div>
      {courseCount > 0 && (
        <div className="space-y-1.5 bg-[#F6F5FB] rounded-2xl p-1.5">
          {shown.length === 0 && <div className="text-sm text-slate-500 text-center py-3">{s.noneOpen}</div>}
          {shown.map(item => <HomeworkRow key={item.id} item={item} lang={lang} onToggle={setDone} onOpen={onOpenItem} />)}
          {sorted.list.length > shown.length && (
            <button onClick={() => onOpenCourses()} className="w-full text-xs font-semibold text-violet-700 py-1.5">{fill(s.more, { n: sorted.list.length - shown.length })}</button>
          )}
        </div>
      )}
      {teachingCount > 0 && (
        <button onClick={() => onOpenCourses()} className={`w-full flex items-center justify-between text-sm text-slate-600 ${courseCount > 0 ? 'mt-2.5' : ''}`}>
          <span>👩‍🏫 {fill(s.teachingRow, { n: teachingCount })}</span>
          <span className="text-violet-700 font-bold text-xs">{s.manage}</span>
        </button>
      )}
    </div>
  );
}

/** A homework due on this day, as a small line in the calendar. */
export function HomeworkChip({ item, lang = 'he', onClick }) {
  const s = strings(lang);
  return (
    <button type="button" onClick={e => { e.stopPropagation(); if (onClick) onClick(item); }}
      className={`w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition text-start min-w-0 ${item.done ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-violet-50 border-violet-200 text-violet-800 hover:bg-violet-100'}`}>
      <span className="shrink-0">{item.done ? '✅' : '📚'}</span>
      <span className="shrink-0 font-semibold">{s.calendarChip}{item.dueTime && item.dueTime !== '23:59' ? ` ${item.dueTime}` : ''}</span>
      <span className="flex-1 min-w-0 truncate">{item.title} · {item.courseTitle}</span>
    </button>
  );
}

/** One homework, from a student's side: notes, link, mark, report. */
export function HomeworkDetail({ lang = 'he', item, onClose, onToggle }) {
  const s = strings(lang);
  const [done, setDoneLocal] = useState(!!item.done);
  const [reported, setReported] = useState(false);
  const due = dueLabel(item, s);
  const toggle = () => { const next = !done; setDoneLocal(next); onToggle(item, next); };
  const report = async () => {
    try { await api.post(`/api/courses/assignments/${item.id}/report`, { reason: 'inappropriate' }); } catch (e) {}
    setReported(true);
    notifyHomeworkChanged();
  };
  return (
    <Sheet lang={lang} title={item.title} onClose={onClose} z={10060}>
      <div className="bg-white rounded-2xl p-4 space-y-2">
        <div className="text-sm text-slate-500">{item.courseEmoji} {item.courseTitle}</div>
        <div className={`text-sm font-bold ${TONE[due.tone]}`}>📅 {due.text}</div>
        {item.notes && <p className="text-sm text-slate-700 whitespace-pre-wrap">{item.notes}</p>}
        {item.link && (
          <a href={item.link} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 text-sm font-semibold text-violet-700 break-all">
            <Link2 className="w-4 h-4 shrink-0" />{s.openLink}
          </a>
        )}
      </div>
      <button onClick={toggle} className={`w-full h-12 rounded-2xl font-bold flex items-center justify-center gap-2 ${done ? 'bg-emerald-50 text-emerald-700' : 'bg-violet-600 text-white'}`}>
        <Check className="w-5 h-5" />{done ? `${s.submitted} ✓ · ${s.undo}` : s.markSubmitted}
      </button>
      <button onClick={report} disabled={reported} className="w-full text-xs text-slate-400 flex items-center justify-center gap-1.5 py-1">
        <Flag className="w-3.5 h-3.5" />{reported ? s.reported : s.report}
      </button>
    </Sheet>
  );
}

function Confirm({ lang, text, onYes, onNo }) {
  const s = strings(lang);
  return (
    <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 text-sm text-rose-800 space-y-2">
      <div>{text}</div>
      <div className="flex gap-2">
        <button onClick={onYes} className="h-9 px-4 rounded-full bg-rose-600 text-white font-bold">{s.yes}</button>
        <button onClick={onNo} className="h-9 px-4 rounded-full bg-white border border-slate-200 text-slate-700">{s.no}</button>
      </div>
    </div>
  );
}

const inputCls = 'w-full h-11 rounded-xl bg-white border border-slate-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-violet-300';

function AssignmentForm({ lang, initial, busy, onSubmit, onCancel, submitLabel }) {
  const s = strings(lang);
  const [f, setF] = useState(() => ({
    title: initial?.title || '', dueDate: initial?.dueDate || '', dueTime: initial?.dueTime && initial.dueTime !== '23:59' ? initial.dueTime : '',
    link: initial?.link || '', notes: initial?.notes || ''
  }));
  const set = k => e => setF(prev => ({ ...prev, [k]: e.target.value }));
  return (
    <form onSubmit={e => { e.preventDefault(); onSubmit({ ...f, dueTime: f.dueTime || '23:59' }); }} className="bg-white rounded-2xl p-3 space-y-2">
      <input value={f.title} onChange={set('title')} placeholder={s.hwTitle} maxLength={120} className={inputCls} required />
      <div className="flex gap-2">
        <label className="flex-1 min-w-0">
          <span className="block text-[11px] text-slate-500 mb-0.5">{s.dueDate}</span>
          <input type="date" value={f.dueDate} min={todayKey()} onChange={set('dueDate')} className={inputCls} required />
        </label>
        <label className="w-[38%]">
          <span className="block text-[11px] text-slate-500 mb-0.5">{s.dueTime}</span>
          <input type="time" value={f.dueTime} onChange={set('dueTime')} className={inputCls} />
        </label>
      </div>
      <input value={f.link} onChange={set('link')} placeholder={s.link} inputMode="url" dir="ltr" className={inputCls} />
      <textarea value={f.notes} onChange={set('notes')} placeholder={s.notes} maxLength={1000} rows={2} className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-300" />
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !f.title.trim() || !f.dueDate} className="flex-1 h-11 rounded-xl bg-violet-600 text-white font-bold disabled:opacity-50 flex items-center justify-center gap-2">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}{submitLabel}
        </button>
        {onCancel && <button type="button" onClick={onCancel} className="h-11 px-4 rounded-xl bg-white border border-slate-200 text-slate-700">{s.cancel}</button>}
      </div>
    </form>
  );
}

function ShareBox({ lang, course, onNewCode }) {
  const s = strings(lang);
  const [copied, setCopied] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const link = courseLink(course.code);
  const text = `${fill(s.shareText, { title: course.title })} ${link}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch (e) {}
  };
  const share = async () => {
    try { if (navigator.share) { await navigator.share({ title: course.title, text, url: link }); return; } } catch (e) { return; }
    copy();
  };
  return (
    <div className="bg-white rounded-2xl p-3.5 space-y-2.5">
      <div className="text-sm font-bold text-slate-800">{s.shareTitle}</div>
      <div className="flex items-center gap-2 bg-slate-50 rounded-xl px-3 h-11">
        <span className="flex-1 min-w-0 truncate text-sm text-slate-700" dir="ltr">{link}</span>
      </div>
      <div className="flex items-center gap-2 text-sm text-slate-600">
        <span>{s.codeLabel}</span><span className="font-mono font-extrabold tracking-[0.2em] text-violet-700 text-lg" dir="ltr">{course.code}</span>
        <button onClick={() => setConfirmNew(true)} className="ms-auto text-xs text-slate-400 underline">{s.newCode}</button>
      </div>
      {confirmNew && <Confirm lang={lang} text={s.newCodeConfirm} onYes={() => { setConfirmNew(false); onNewCode(); }} onNo={() => setConfirmNew(false)} />}
      <div className="grid grid-cols-3 gap-2">
        <button onClick={copy} className="h-10 rounded-xl bg-violet-50 text-violet-700 text-xs font-bold flex items-center justify-center gap-1"><Copy className="w-4 h-4" />{copied ? s.copied : s.copy}</button>
        <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" className="h-10 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-bold flex items-center justify-center gap-1">💬 {s.whatsapp}</a>
        <button onClick={share} className="h-10 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold flex items-center justify-center gap-1"><Share2 className="w-4 h-4" />{s.share}</button>
      </div>
    </div>
  );
}

function LecturerCourse({ lang, data, reload, onClosed }) {
  const s = strings(lang);
  const { course, assignments } = data;
  const [adding, setAdding] = useState(assignments.length === 0);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const run = async (fn, okMsg) => {
    setBusy(true); setError(''); setMsg('');
    try { const r = await fn(); if (okMsg) setMsg(typeof okMsg === 'function' ? okMsg(r) : okMsg); await reload(); notifyHomeworkChanged(); return true; } catch (e) { setError(errorText(e, s)); return false; } finally { setBusy(false); }
  };
  const today = todayKey();
  return (
    <>
      <div className="flex items-center gap-2 text-sm text-slate-500"><Users className="w-4 h-4" />{fill(s.members, { n: course.memberCount })}</div>
      <ShareBox lang={lang} course={course} onNewCode={() => run(() => api.post(`/api/courses/${course.id}/new-code`))} />
      {msg && <div className="text-sm text-emerald-700 bg-emerald-50 rounded-xl px-3 py-2">{msg}</div>}
      {error && <div className="text-sm text-rose-700 bg-rose-50 rounded-xl px-3 py-2">{error}</div>}
      {adding ? (
        <div>
          <div className="text-sm font-bold text-slate-800 mb-1.5">{s.addHw}</div>
          <AssignmentForm lang={lang} busy={busy} submitLabel={s.publish}
            onCancel={assignments.length ? () => setAdding(false) : null}
            onSubmit={async f => { if (await run(() => api.post(`/api/courses/${course.id}/assignments`, f), r => fill(s.published, { n: r.data?.notified ?? course.memberCount }))) setAdding(false); }} />
        </div>
      ) : (
        <button onClick={() => { setAdding(true); setEditing(null); }} className="w-full h-12 rounded-2xl bg-violet-600 text-white font-bold flex items-center justify-center gap-2"><Plus className="w-5 h-5" />{s.addHw}</button>
      )}
      <div className="space-y-2">
        {assignments.length === 0 && !adding && <div className="text-sm text-slate-500 text-center py-4">{s.noHw}</div>}
        {assignments.map(a => (
          editing === a.id ? (
            <div key={a.id}>
              <div className="text-sm font-bold text-slate-800 mb-1.5">{s.editHw}</div>
              <AssignmentForm lang={lang} initial={a} busy={busy} submitLabel={s.save} onCancel={() => setEditing(null)}
                onSubmit={async f => { if (await run(() => api.put(`/api/courses/assignments/${a.id}`, f), s.saved)) setEditing(null); }} />
            </div>
          ) : (
            <div key={a.id} className={`bg-white rounded-2xl p-3 ${a.dueDate < today ? 'opacity-70' : ''}`}>
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-slate-800">{a.title}</div>
                  <div className={`text-[11px] font-semibold ${TONE[dueLabel({ ...a, overdue: new Date(a.dueAt) < new Date() }, s).tone]}`}>📅 {dueLabel({ ...a, overdue: new Date(a.dueAt) < new Date() }, s).text}</div>
                  {a.hidden && <div className="text-[11px] text-rose-600">⚠️ {s.hidden}</div>}
                </div>
                <button onClick={() => { setEditing(a.id); setAdding(false); }} aria-label={s.editHw} className="w-8 h-8 rounded-full text-slate-400 hover:text-violet-700 hover:bg-violet-50 flex items-center justify-center"><Pencil className="w-4 h-4" /></button>
                <button onClick={() => setRemoving(a.id)} aria-label={s.remove} className="w-8 h-8 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center"><Trash2 className="w-4 h-4" /></button>
              </div>
              <div className="mt-2">
                <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full bg-emerald-500" style={{ width: `${course.memberCount ? (a.doneCount / course.memberCount) * 100 : 0}%` }} />
                </div>
                <div className="text-[11px] text-slate-500 mt-1">{fill(s.doneOf, { done: a.doneCount, total: course.memberCount })}</div>
              </div>
              {removing === a.id && <div className="mt-2"><Confirm lang={lang} text={s.removeConfirm} onYes={() => { setRemoving(null); run(() => api.delete(`/api/courses/assignments/${a.id}`)); }} onNo={() => setRemoving(null)} /></div>}
            </div>
          )
        ))}
      </div>
      {closing
        ? <Confirm lang={lang} text={s.closeConfirm} onYes={() => run(() => api.delete(`/api/courses/${course.id}`)).then(ok => ok && onClosed())} onNo={() => setClosing(false)} />
        : <button onClick={() => setClosing(true)} className="w-full text-xs text-slate-400 py-2">{s.closeCourse}</button>}
    </>
  );
}

function MemberCourse({ lang, data, reload, onLeft, onOpenItem }) {
  const s = strings(lang);
  const [items, setItems] = useState(data.assignments);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => { setItems(data.assignments); }, [data.assignments]);
  const toggle = async (item, done) => {
    setItems(prev => prev.map(i => (i.id === item.id ? { ...i, done } : i)));
    try { await api.put(`/api/courses/assignments/${item.id}/done`, { done }); notifyHomeworkChanged(); } catch (e) { reload(); }
  };
  return (
    <>
      <div className="text-sm text-slate-500">{data.course.lecturer ? fill(s.lecturerBy, { name: data.course.lecturer }) : ''}</div>
      <div className="space-y-1.5">
        {items.length === 0 && <div className="text-sm text-slate-500 text-center py-4">{s.noHw}</div>}
        {items.map(item => <HomeworkRow key={item.id} item={item} lang={lang} onToggle={toggle} onOpen={i => onOpenItem({ ...i, onChanged: reload })} />)}
      </div>
      {leaving
        ? <Confirm lang={lang} text={s.leaveConfirm} onYes={async () => { try { await api.post(`/api/courses/${data.course.id}/leave`); } catch (e) {} notifyHomeworkChanged(); onLeft(); }} onNo={() => setLeaving(false)} />
        : <button onClick={() => setLeaving(true)} className="w-full text-xs text-slate-400 py-2 flex items-center justify-center gap-1"><LogOut className="w-3.5 h-3.5" />{s.leave}</button>}
    </>
  );
}

function CoursePage({ lang, courseId, onBack, onClose, onOpenItem }) {
  const s = strings(lang);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { const r = await api.get(`/api/courses/${courseId}`); setData(r.data); } catch (e) { setError(errorText(e, s)); }
  }, [courseId]);
  useEffect(() => { reload(); }, [reload]);
  return (
    <Sheet lang={lang} title={data ? `${data.course.emoji} ${data.course.title}` : s.courses} onBack={onBack} onClose={onClose}>
      {error && <div className="text-sm text-rose-700 bg-rose-50 rounded-xl px-3 py-2">{error}</div>}
      {!data && !error && <div className="py-10 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-slate-300" /></div>}
      {data && data.course.role === 'lecturer' && <LecturerCourse lang={lang} data={data} reload={reload} onClosed={onBack} />}
      {data && data.course.role !== 'lecturer' && <MemberCourse lang={lang} data={data} reload={reload} onLeft={onBack} onOpenItem={onOpenItem} />}
    </Sheet>
  );
}

function JoinPage({ lang, user, code, onBack, onClose, onJoined, onRequireLogin, onOpenCourse }) {
  const s = strings(lang);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api.get(`/api/courses/join/${encodeURIComponent(code)}`)
      .then(r => { if (alive) setData(r.data); })
      .catch(e => { if (alive) { setError(errorText(e, s)); clearPendingCourse(); } });
    return () => { alive = false; };
  }, [code, user]);
  const join = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post(`/api/courses/join/${encodeURIComponent(code)}`);
      clearPendingCourse();
      notifyHomeworkChanged();
      onJoined(r.data?.course);
    } catch (e) { setError(errorText(e, s)); } finally { setBusy(false); }
  };
  const c = data?.course;
  return (
    <Sheet lang={lang} title={s.joinTitle} onBack={onBack} onClose={onClose}>
      {error && <div className="text-sm text-rose-700 bg-rose-50 rounded-xl px-3 py-2">{error}</div>}
      {!data && !error && <div className="py-10 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-slate-300" /></div>}
      {c && (
        <div className="bg-white rounded-2xl p-5 text-center space-y-2">
          <div className="text-5xl">{c.emoji}</div>
          <div className="text-xl font-extrabold text-slate-900">{c.title}</div>
          <div className="text-sm text-slate-500">{c.lecturer ? fill(s.lecturerBy, { name: c.lecturer }) : ''}{c.lecturer ? ' · ' : ''}{fill(s.members, { n: c.memberCount })}</div>
          <p className="text-sm text-slate-600 pt-1">{s.joinSub}</p>
          {data.mine ? (
            <button onClick={() => onOpenCourse(c.id)} className="w-full h-12 rounded-2xl bg-violet-50 text-violet-700 font-bold mt-2">{s.yourCourse}</button>
          ) : data.joined ? (
            <button onClick={() => { clearPendingCourse(); onOpenCourse(c.id); }} className="w-full h-12 rounded-2xl bg-emerald-50 text-emerald-700 font-bold mt-2">✓ {s.alreadyIn}</button>
          ) : user ? (
            <button onClick={join} disabled={busy} className="w-full h-12 rounded-2xl bg-violet-600 text-white font-bold mt-2 flex items-center justify-center gap-2">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}{s.joinThis}
            </button>
          ) : (
            <button onClick={onRequireLogin} className="w-full h-12 rounded-2xl bg-violet-600 text-white font-bold mt-2">{s.loginToJoin}</button>
          )}
        </div>
      )}
    </Sheet>
  );
}

const EMOJIS = ['📚', '💻', '🧮', '🧪', '📐', '📊', '🌍', '✍️', '⚖️', '🩺'];

/** Courses: join with a code, open a course (lecturer), and each course's page. */
export function CoursesSheet({ lang = 'he', user, initialCode = null, onClose, onRequireLogin }) {
  const s = strings(lang);
  const [view, setView] = useState(() => (initialCode ? { name: 'join', code: initialCode } : { name: 'list' }));
  const [mine, setMine] = useState(null);
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [emoji, setEmoji] = useState('📚');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const homework = useHomework(user);

  const loadMine = useCallback(async () => {
    if (!user) { setMine({ teaching: [], enrolled: [] }); return; }
    try { const r = await api.get('/api/courses/mine'); setMine(r.data); } catch (e) { setMine({ teaching: [], enrolled: [] }); }
  }, [user]);
  useEffect(() => { if (view.name === 'list') loadMine(); }, [view.name, loadMine]);

  const create = async e => {
    e.preventDefault();
    if (!user) { onRequireLogin && onRequireLogin(); return; }
    setBusy(true); setError('');
    try {
      const r = await api.post('/api/courses', { title, emoji });
      setTitle(''); setCreating(false);
      notifyHomeworkChanged();
      setView({ name: 'course', id: r.data.course.id });
    } catch (err) { setError(errorText(err, s)); } finally { setBusy(false); }
  };

  const openItem = item => setDetail(item);
  const detailSheet = detail && (
    <HomeworkDetail lang={lang} item={detail} onClose={() => { setDetail(null); if (detail.onChanged) detail.onChanged(); }}
      onToggle={(item, done) => { homework.setDone(item, done); setTimeout(notifyHomeworkChanged, 300); }} />
  );

  if (view.name === 'join') {
    return (
      <>
        <JoinPage lang={lang} user={user} code={view.code} onClose={onClose} onBack={() => setView({ name: 'list' })}
          onRequireLogin={onRequireLogin}
          onJoined={c => setView(c?.id ? { name: 'course', id: c.id } : { name: 'list' })}
          onOpenCourse={id => setView({ name: 'course', id })} />
      </>
    );
  }
  if (view.name === 'course') {
    return (
      <>
        <CoursePage lang={lang} courseId={view.id} onClose={onClose} onBack={() => setView({ name: 'list' })} onOpenItem={openItem} />
        {detailSheet}
      </>
    );
  }

  const CourseItem = ({ c, sub }) => (
    <button onClick={() => setView({ name: 'course', id: c.id })} className="w-full bg-white rounded-2xl p-3 flex items-center gap-3 text-start">
      <span className="w-11 h-11 rounded-full bg-violet-50 flex items-center justify-center text-2xl shrink-0">{c.emoji}</span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-bold text-slate-800 truncate">{c.title}</span>
        <span className="block text-[11px] text-slate-500 truncate">{sub}</span>
      </span>
      {lang === 'he' ? <ChevronLeft className="w-4 h-4 text-slate-300" /> : <ChevronRight className="w-4 h-4 text-slate-300" />}
    </button>
  );

  return (
    <>
      <Sheet lang={lang} title={s.coursesTitle} onClose={onClose}>
        {homework.courseCount > 0 && (
          <div>
            <div className="text-sm font-bold text-slate-800 mb-1.5">{s.homework}</div>
            <div className="space-y-1.5">
              {homework.items.length === 0 && <div className="text-sm text-slate-500 bg-white rounded-2xl text-center py-3">{s.noneOpen}</div>}
              {homework.items.map(item => <HomeworkRow key={item.id} item={item} lang={lang} onToggle={homework.setDone} onOpen={openItem} />)}
            </div>
          </div>
        )}

        <form onSubmit={e => { e.preventDefault(); if (code.trim()) setView({ name: 'join', code: code.trim() }); }}>
          <div className="text-sm font-bold text-slate-800 mb-1.5">{s.joinTitle}</div>
          <div className="flex gap-2">
            <input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder={s.codePlaceholder} maxLength={12} dir={code ? 'ltr' : undefined} autoCapitalize="characters" className={`${inputCls} ${code ? 'font-mono tracking-widest' : ''}`} />
            <button type="submit" disabled={!code.trim()} className="h-11 px-4 rounded-xl bg-violet-600 text-white font-bold disabled:opacity-50 shrink-0">{s.join}</button>
          </div>
        </form>

        {!mine ? (
          <div className="py-6 text-center"><Loader2 className="w-5 h-5 animate-spin mx-auto text-slate-300" /></div>
        ) : (
          <>
            {mine.enrolled.length > 0 && (
              <div>
                <div className="text-sm font-bold text-slate-800 mb-1.5">{s.learning}</div>
                <div className="space-y-1.5">{mine.enrolled.map(c => <CourseItem key={c.id} c={c} sub={c.lecturer ? fill(s.lecturerBy, { name: c.lecturer }) : ''} />)}</div>
              </div>
            )}
            <div>
              <div className="text-sm font-bold text-slate-800 mb-1.5">{s.teaching}</div>
              <div className="space-y-1.5">
                {mine.teaching.map(c => <CourseItem key={c.id} c={c} sub={fill(s.members, { n: c.memberCount })} />)}
                {mine.teaching.length === 0 && !creating && <p className="text-xs text-slate-500">{s.lecturerHint}</p>}
                {creating ? (
                  <form onSubmit={create} className="bg-white rounded-2xl p-3 space-y-2">
                    <input value={title} onChange={e => setTitle(e.target.value)} placeholder={s.courseName} maxLength={80} className={inputCls} autoFocus required />
                    <div className="flex flex-wrap gap-1.5">
                      {EMOJIS.map(em => (
                        <button type="button" key={em} onClick={() => setEmoji(em)} className={`w-9 h-9 rounded-full text-lg ${emoji === em ? 'bg-violet-100 ring-2 ring-violet-400' : 'bg-slate-50'}`}>{em}</button>
                      ))}
                    </div>
                    {error && <div className="text-sm text-rose-700">{error}</div>}
                    <div className="flex gap-2">
                      <button type="submit" disabled={busy || !title.trim()} className="flex-1 h-11 rounded-xl bg-violet-600 text-white font-bold disabled:opacity-50 flex items-center justify-center gap-2">{busy && <Loader2 className="w-4 h-4 animate-spin" />}{s.create}</button>
                      <button type="button" onClick={() => setCreating(false)} className="h-11 px-4 rounded-xl bg-white border border-slate-200 text-slate-700">{s.cancel}</button>
                    </div>
                  </form>
                ) : (
                  <button onClick={() => (user ? setCreating(true) : onRequireLogin && onRequireLogin())} className="w-full h-11 rounded-2xl border-2 border-dashed border-violet-300 text-violet-700 text-sm font-bold flex items-center justify-center gap-1.5"><Plus className="w-4 h-4" />{s.newCourse}</button>
                )}
              </div>
            </div>
          </>
        )}
      </Sheet>
      {detailSheet}
    </>
  );
}
