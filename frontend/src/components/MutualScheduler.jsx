import React, { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { Calendar, Clock, Loader2, X, Check, Mail, AlertCircle, Users, Sparkles, Phone, Send, Copy, MessageCircle, ShieldCheck, ArrowRight, ArrowLeft, UserCheck, CalendarCheck, CalendarClock } from "lucide-react";
import safeStorage from "../utils/safeStorage";
import { detectContact } from "../utils/contactDetect";
import { motzashStartMinutes, motzashStartClock } from "../utils/shabbatHelper";
import { offeredTimesText } from "../utils/shareTimes";
import MeetLinkCard, { MeetToggle } from "./MeetLinkCard";
import OpenMeetings from "./OpenMeetings";
import MyMeetings from "./MyMeetings";
import EmailShareChooser from "./EmailShareChooser";
import { prefersMailApp, openMailApp } from "../utils/emailShare";

const API_BASE = import.meta.env.VITE_API_URL || "";

const DAY_KEYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_NAMES_HE = {
  Sunday: 'ראשון', Monday: 'שני', Tuesday: 'שלישי',
  Wednesday: 'רביעי', Thursday: 'חמישי', Friday: 'שישי', Saturday: 'שבת'
};
const DAY_SHORT_HE = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'מוצ״ש'];
const DAY_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat night'];

const PICK_DAYS = 14;          // how far ahead the host can offer times
const DAY_START_MIN = 6 * 60;  // first start time shown by default (night hours open on request)
const DAY_END_MIN = 24 * 60;   // meetings must end by midnight
const MOTZASH_END_MIN = 24 * 60;

/**
 * The window of start times offered on a day. Saturday only opens at motzei
 * Shabbat (havdalah where the user is), rounded up to the next half hour.
 */
function dayWindowFor(date, night = false) {
  if (date && date.getDay() === 6) {
    const from = Math.ceil(motzashStartMinutes(date) / STEP_MIN) * STEP_MIN;
    return { start: Math.max(night ? 0 : DAY_START_MIN, from), end: MOTZASH_END_MIN };
  }
  return { start: night ? 0 : DAY_START_MIN, end: DAY_END_MIN };
}
// Anything from midnight on is allowed (a typed time, or after "show night hours");
// only Saturday still waits for motzei Shabbat.
const dayBoundsFor = (date) => dayWindowFor(date, true);
const STEP_MIN = 30;
const MAX_SLOTS = 30;          // matches the server's cap
const MAX_GROUP = 10;          // friends besides the host (server allows up to 20)
const LONG_PRESS_MS = 350;     // hold this long, then drag to pick several times
// Quick picks for a whole part of the day: [label he, label en, from, to] in minutes.
const DAY_PARTS = [
  ['בוקר', 'Morning', 6 * 60, 12 * 60],
  ['צהריים', 'Afternoon', 12 * 60, 16 * 60],
  ['ערב', 'Evening', 16 * 60, 24 * 60]
];

// The short message sent on WhatsApp / SMS / email. Always lists the times
// (grouped by day, runs as ranges) so the friend sees them before opening the link.
export function buildShareMessage({ lang, picked, link, title, duration, groupSize = 1, note = '' }) {
  if (!link) return '';
  const he = lang === 'he';
  const dayOf = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return he ? `${DAY_NAMES_HE[DAY_KEYS[date.getDay()]]} ${d}.${m}` : `${DAY_SHORT_EN[date.getDay()]} ${d}.${m}`;
  };
  const times = offeredTimesText(picked, p => dayOf(p));
  const noteLine = note && note.trim() ? `\n📝 ${note.trim()}` : '';
  if (groupSize > 1) {
    return he
      ? `היי לכולם! 👋 בואו נקבע ${title} (${duration} דק׳).\n${times}${noteLine}\nכל אחד מסמן מה מתאים לו, ונקבע את הזמן שמתאים לכולם 👇\n${link}`
      : `Hi all! 👋 Let's set up ${title} (${duration} min).\n${times}${noteLine}\nEveryone marks what works, and we'll book the time that suits all of us 👇\n${link}`;
  }
  return he
    ? `היי! 👋 בוא/י נקבע ${title} (${duration} דק׳).\n${times}${noteLine}\nבחר/י מה שנוח לך 👇\n${link}`
    : `Hi! 👋 Let's set up ${title} (${duration} min).\n${times}${noteLine}\nPick what suits you 👇\n${link}`;
}

function authHeaders() {
  let token = null;
  try {
    token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt');
  } catch {
    token = null;
  }
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
}

// Local calendar date → "YYYY-MM-DD" (numeric parts only; safe on iOS Safari).
function isoOf(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function hhmm(totalMin) {
  return `${String(Math.floor(totalMin / 60)).padStart(2, '0')}:${String(totalMin % 60).padStart(2, '0')}`;
}

// "10:00 AM" / "10:00" → minutes since midnight, or null.
function toMinutes(value) {
  const match = String(value || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!match) return null;
  let h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (match[3]) {
    const pm = match[3].toUpperCase() === 'PM';
    if (pm && h !== 12) h += 12;
    if (!pm && h === 12) h = 0;
  }
  return h * 60 + m;
}

// The host's own busy windows on a given date, from the app's schedule.
function busyWindowsFor(schedule, date) {
  const dayKey = DAY_KEYS[date.getDay()];
  const iso = isoOf(date);
  const events = (schedule && Array.isArray(schedule[dayKey])) ? schedule[dayKey] : [];
  const windows = [];
  for (const ev of events) {
    if (!ev || ev.isSleep) continue;
    if (ev.targetDate && String(ev.targetDate).slice(0, 10) !== iso) continue;
    const start = toMinutes(ev.startTime);
    const end = toMinutes(ev.endTime);
    if (start === null || end === null || end <= start) continue;
    windows.push([start, end, ev.title || '']);
  }
  return windows;
}

/**
 * "Meet a friend": by default the host picks a few times that suit them
 * (from their own calendar) and sends them — by WhatsApp/SMS when they typed
 * a phone number, by email when they typed an email, or as a plain link.
 * The friend opens the link, picks one, and the meeting lands on the host's
 * calendar (Google Calendar emails the friend an invite when they leave an
 * email) and the host gets a ping.
 *
 * Comparing both calendars is optional and only happens after the friend
 * approves it in their own CalendAI app (inviteeConsent on the session).
 */
export default function MutualScheduler({ lang, t, locationId, schedule, onClose, onMeetingConfirmed, onOpenInvite, googleConnected }) {
  const isRTL = lang === 'he';
  const L = (he, en) => (lang === 'he' ? he : en);

  // 'start' | 'pick' | 'share' | 'waiting-consent' | 'select-slot' | 'confirm' | 'success'
  const [step, setStep] = useState('start');
  const [contactInput, setContactInput] = useState("");
  // Accepted friends (from community meetings): tick some to send them the link as a push.
  const [friends, setFriends] = useState([]);
  const [pickedFriends, setPickedFriends] = useState([]);
  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/api/friends`, { headers: authHeaders(), credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive && d && Array.isArray(d.friends)) setFriends(d.friends.slice(0, 50)); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const [subject, setSubject] = useState("");
  const [duration, setDuration] = useState(30);
  const [groupSize, setGroupSize] = useState(1); // friends besides me
  const [addMeet, setAddMeet] = useState(true); // Google Meet on the confirmed meeting
  const wantsMeet = addMeet && googleConnected !== false;
  const contact = useMemo(() => detectContact(contactInput), [contactInput]);

  // ── Pick-your-times flow ──
  const days = useMemo(() => {
    const out = [];
    const base = new Date();
    for (let i = 0; i < PICK_DAYS + 2 && out.length < PICK_DAYS; i++) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
      // Saturday is offered for motzei Shabbat only (see dayWindowFor).
      out.push(d);
    }
    return out;
  }, []);
  const [activeDayIso, setActiveDayIso] = useState(() => isoOf(days[0] || new Date()));
  const [picked, setPicked] = useState([]); // [{ date: 'YYYY-MM-DD', start: minutes }]
  // Busy times can be offered too, after turning this on and confirming before sending.
  const [showBusy, setShowBusy] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [shareLink, setShareLink] = useState("");
  const [shareBookingId, setShareBookingId] = useState("");
  const [hostNote, setHostNote] = useState("");
  const [sizeError, setSizeError] = useState("");
  const [copied, setCopied] = useState(false);

  // ── Requests from friends who want to compare calendars with me ──
  const [requests, setRequests] = useState([]);
  const [answering, setAnswering] = useState(null);

  // ── Compare-calendars flow (needs the friend's approval) ──
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [inviteeDisplayName, setInviteeDisplayName] = useState("");
  const [sessionId, setSessionId] = useState(null);
  const [consent, setConsent] = useState('pending');
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState("");
  const [mutualDays, setMutualDays] = useState([]);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [confirmedSession, setConfirmedSession] = useState(null);
  const [slotTakenNotice, setSlotTakenNotice] = useState("");

  const dayLabel = (dayKey) => (lang === 'he' ? (DAY_NAMES_HE[dayKey] || dayKey) : dayKey);

  const formatPicked = useCallback((p) => {
    const [y, m, d] = p.date.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const dayName = lang === 'he' ? `יום ${DAY_NAMES_HE[DAY_KEYS[date.getDay()]]}` : DAY_KEYS[date.getDay()];
    return `${dayName} ${d}.${m} · ${hhmm(p.start)}`;
  }, [lang]);

  const cancelSession = useCallback((sid) => {
    if (!sid) return;
    fetch(`${API_BASE}/api/mutual/sessions/${sid}/cancel`, {
      method: "POST",
      headers: authHeaders(),
      credentials: "include"
    }).catch(() => {});
  }, []);

  // Cancel an abandoned compare-calendars session when this screen unmounts.
  const liveRef = useRef({ sessionId: null, step: 'start' });
  useEffect(() => {
    liveRef.current = { sessionId, step };
  }, [sessionId, step]);
  useEffect(() => {
    return () => {
      const { sessionId: sid, step: finalStep } = liveRef.current;
      if (sid && finalStep !== 'success') cancelSession(sid);
    };
  }, [cancelSession]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !confirming && !lookupLoading && !creating) onClose(); };
    try { document.addEventListener('keydown', onKey); } catch (e) {}
    return () => { try { document.removeEventListener('keydown', onKey); } catch (e) {} };
  }, [onClose, confirming, lookupLoading, creating]);

  // Pending "compare calendars" requests addressed to me.
  const loadRequests = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/mutual/requests`, { headers: authHeaders(), credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      setRequests(Array.isArray(data.requests) ? data.requests : []);
    } catch {
      // not signed in / offline: nothing to show
    }
  }, []);
  useEffect(() => { loadRequests(); }, [loadRequests]);

  const answerRequest = async (sid, approve) => {
    setAnswering(sid);
    try {
      await fetch(`${API_BASE}/api/mutual/sessions/${sid}/consent`, {
        method: "POST",
        headers: authHeaders(),
        credentials: "include",
        body: JSON.stringify({ approve })
      });
    } catch {
      // the list refresh below shows whatever the server kept
    } finally {
      setAnswering(null);
      loadRequests();
    }
  };

  // ===================== Pick-your-times =====================
  const activeDay = days.find(d => isoOf(d) === activeDayIso) || days[0];

  // Busy times from the host's Google Calendar, per date ('YYYY-MM-DD' ->
  // [[start, end, title], ...]). The app's own schedule alone misses events
  // that exist only in Google Calendar.
  const [googleBusy, setGoogleBusy] = useState({});
  useEffect(() => {
    if (!activeDayIso || googleBusy[activeDayIso]) return;
    let cancelled = false;
    const loc = locationId ? `&location=${encodeURIComponent(locationId)}` : '';
    fetch(`${API_BASE}/api/schedule/free-slots?date=${activeDayIso}&duration=15${loc}`, { headers: authHeaders(), credentials: "include" })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (cancelled || !data || !Array.isArray(data.busy)) return;
        const windows = data.busy
          // google: events only in Google Calendar; held: a friend already
          // marked this time on another open meeting link (see open meetings).
          .filter(b => b && (b.source === 'google' || b.source === 'held') && Number.isFinite(b.startMinutes) && Number.isFinite(b.endMinutes))
          .map(b => [b.startMinutes, b.endMinutes, b.source === 'held' ? `${L('ממתין לתשובה', 'Pending')}: ${b.title || ''}` : (b.title || '')]);
        setGoogleBusy(prev => ({ ...prev, [activeDayIso]: windows }));
      })
      .catch(() => { /* Google busy times are a bonus; the app's schedule still applies */ });
    return () => { cancelled = true; };
  }, [activeDayIso, locationId, googleBusy]);

  const busyFor = useCallback(
    (date) => busyWindowsFor(schedule, date).concat(googleBusy[isoOf(date)] || []),
    [schedule, googleBusy]
  );
  const busy = useMemo(() => (activeDay ? busyFor(activeDay) : []), [busyFor, activeDay]);
  const nowMin = (() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); })();
  const isToday = activeDay && isoOf(activeDay) === isoOf(new Date());

  const [showNight, setShowNight] = useState(false);
  const activeWindow = dayWindowFor(activeDay, showNight);
  const isMotzash = !!activeDay && activeDay.getDay() === 6;
  const startTimes = useMemo(() => {
    const out = [];
    for (let s = activeWindow.start; s + duration <= activeWindow.end; s += STEP_MIN) out.push(s);
    return out;
  }, [duration, activeWindow.start, activeWindow.end]);

  // A time typed by hand (any minute, any hour of the day).
  const [manualTime, setManualTime] = useState("");
  const [manualError, setManualError] = useState("");

  const slotState = (start) => {
    if (isToday && start <= nowMin) return { disabled: true, reason: 'past' };
    const end = start + duration;
    const clash = busy.find(([bs, be]) => start < be && end > bs);
    if (clash) return { disabled: !showBusy, reason: 'busy', title: clash[2] };
    return { disabled: false };
  };

  const isPicked = (date, start) => picked.some(p => p.date === date && p.start === start);
  const togglePick = (date, start) => {
    setCreateError("");
    setPicked(prev => {
      if (prev.some(p => p.date === date && p.start === start)) return prev.filter(p => !(p.date === date && p.start === start));
      if (prev.length >= MAX_SLOTS) return prev;
      return [...prev, { date, start }].sort((a, b) => (a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1));
    });
  };

  // Set one time on or off (used by drag-select and the quick day-part picks).
  const setPick = useCallback((date, start, on) => {
    setPicked(prev => {
      const has = prev.some(p => p.date === date && p.start === start);
      if (on === has) return prev;
      if (!on) return prev.filter(p => !(p.date === date && p.start === start));
      if (prev.length >= MAX_SLOTS) return prev;
      return [...prev, { date, start }].sort((a, b) => (a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1));
    });
  }, []);

  // ── Press-and-drag to pick several times in a row ──
  // Mouse: press and drag. Touch: hold for a moment, then slide (a quick swipe
  // still scrolls the page). The first time touched decides add or remove.
  const gridRef = useRef(null);
  const dragRef = useRef({ active: false, timer: null, mode: true, seen: new Set(), x: 0, y: 0, suppressClick: false });
  const slotStateRef = useRef(null);
  slotStateRef.current = { slotState: (s) => slotState(s), isPicked: (d, s) => isPicked(d, s), day: activeDayIso, setPick };

  const slotFromPoint = (x, y) => {
    try {
      const el = document.elementFromPoint(x, y);
      const btn = el && el.closest ? el.closest('[data-slot-start]') : null;
      return btn ? Number(btn.getAttribute('data-slot-start')) : null;
    } catch {
      return null;
    }
  };
  const dragVisit = (start) => {
    const drag = dragRef.current;
    const ctx = slotStateRef.current;
    if (start === null || drag.seen.has(start) || !ctx) return;
    drag.seen.add(start);
    if (ctx.slotState(start).disabled && !ctx.isPicked(ctx.day, start)) return;
    ctx.setPick(ctx.day, start, drag.mode);
  };
  const dragBegin = (start) => {
    const drag = dragRef.current;
    const ctx = slotStateRef.current;
    drag.active = true;
    drag.seen = new Set();
    drag.mode = !ctx.isPicked(ctx.day, start);
    drag.suppressClick = true;
    dragVisit(start);
    try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) {}
  };
  const dragEnd = () => {
    const drag = dragRef.current;
    if (drag.timer) { clearTimeout(drag.timer); drag.timer = null; }
    drag.active = false;
  };

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || step !== 'pick') return undefined;
    const onTouchStart = (e) => {
      const touch = e.touches && e.touches[0];
      if (!touch || e.touches.length > 1) return;
      const start = slotFromPoint(touch.clientX, touch.clientY);
      if (start === null) return;
      const drag = dragRef.current;
      drag.x = touch.clientX;
      drag.y = touch.clientY;
      drag.suppressClick = false;
      if (drag.timer) clearTimeout(drag.timer);
      drag.timer = setTimeout(() => { drag.timer = null; dragBegin(start); }, LONG_PRESS_MS);
    };
    const onTouchMove = (e) => {
      const touch = e.touches && e.touches[0];
      const drag = dragRef.current;
      if (!touch) return;
      if (drag.active) {
        e.preventDefault(); // keep the page still while painting times
        dragVisit(slotFromPoint(touch.clientX, touch.clientY));
      } else if (drag.timer && (Math.abs(touch.clientX - drag.x) > 10 || Math.abs(touch.clientY - drag.y) > 10)) {
        clearTimeout(drag.timer); // they're scrolling, not holding
        drag.timer = null;
      }
    };
    const onContextMenu = (e) => { if (dragRef.current.active || dragRef.current.timer) e.preventDefault(); };
    grid.addEventListener('touchstart', onTouchStart, { passive: true });
    grid.addEventListener('touchmove', onTouchMove, { passive: false });
    grid.addEventListener('touchend', dragEnd);
    grid.addEventListener('touchcancel', dragEnd);
    grid.addEventListener('contextmenu', onContextMenu);
    return () => {
      dragEnd();
      grid.removeEventListener('touchstart', onTouchStart);
      grid.removeEventListener('touchmove', onTouchMove);
      grid.removeEventListener('touchend', dragEnd);
      grid.removeEventListener('touchcancel', dragEnd);
      grid.removeEventListener('contextmenu', onContextMenu);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, activeDayIso]);

  // Mouse drag (desktop).
  useEffect(() => {
    const up = () => dragEnd();
    try { window.addEventListener('mouseup', up); } catch (e) {}
    return () => { try { window.removeEventListener('mouseup', up); } catch (e) {} };
  }, []);

  const onSlotClick = (date, start) => {
    if (dragRef.current.suppressClick) { dragRef.current.suppressClick = false; return; }
    togglePick(date, start);
  };

  // Quick picks: all free times in a part of the day (tap again to clear them).
  const partStarts = (from, to) => startTimes.filter(s => s >= from && s < to && !slotState(s).reason);
  const partIsOn = (from, to) => {
    const list = partStarts(from, to);
    return list.length > 0 && list.every(s => isPicked(activeDayIso, s));
  };
  const togglePart = (from, to) => {
    setCreateError("");
    const on = !partIsOn(from, to);
    partStarts(from, to).forEach(s => setPick(activeDayIso, s, on));
  };

  const addManualTime = () => {
    setManualError("");
    const m = /^(\d{1,2}):(\d{2})$/.exec(manualTime.trim());
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) { setManualError(L('כתוב/י שעה כמו 18:15', 'Type a time like 18:15')); return; }
    const start = Number(m[1]) * 60 + Number(m[2]);
    const win = dayBoundsFor(activeDay);
    if (start < win.start) { setManualError(L('בשבת אפשר להציע מצאת השבת בלבד', 'On Saturday only after Shabbat ends')); return; }
    if (start + duration > win.end) { setManualError(L('הפגישה חייבת להסתיים עד חצות', 'The meeting must end by midnight')); return; }
    if (isToday && start <= nowMin) { setManualError(L('השעה הזאת כבר עברה', 'That time has passed')); return; }
    const clash = busy.find(([bs, be]) => start < be && start + duration > bs);
    if (clash && !showBusy) { setManualError(L(`השעה תפוסה ביומן שלך${clash[2] ? ` (${clash[2]})` : ''}. סמן/י "אפשר לבחור גם זמן תפוס" כדי להוסיף אותה.`, `That time is busy in your calendar${clash[2] ? ` (${clash[2]})` : ''}. Tick "Let me pick busy times" to add it.`)); return; }
    if (isPicked(activeDayIso, start)) { setManualError(L('כבר בחרת את השעה הזאת', 'You already picked that time')); return; }
    if (picked.length >= MAX_SLOTS) { setManualError(L('אפשר להציע עד 30 זמנים', 'You can offer up to 30 times')); return; }
    setCreateError("");
    setConfirmBusy(false);
    setPick(activeDayIso, start, true);
    setManualTime("");
  };

  // Changing the duration can make picked times overlap the host's events; drop those.
  useEffect(() => {
    setPicked(prev => prev.filter(p => {
      const [y, m, d] = p.date.split('-').map(Number);
      const date = new Date(y, m - 1, d);
      const end = p.start + duration;
      const win = dayBoundsFor(date);
      if (p.start < win.start || end > win.end) return false;
      return showBusy || !busyFor(date).some(([bs, be]) => p.start < be && end > bs);
    }));
  }, [duration, busyFor, showBusy]);

  // Picked times that clash with the host's calendar: [{ ...pick, title }].
  const busyPicks = useMemo(() => picked.map(p => {
    const [y, m, d] = p.date.split('-').map(Number);
    const end = p.start + duration;
    const clash = busyFor(new Date(y, m - 1, d)).find(([bs, be]) => p.start < be && end > bs);
    return clash ? { ...p, title: clash[2] } : null;
  }).filter(Boolean), [picked, duration, busyFor]);
  const isBusyPick = (p) => busyPicks.some(b => b.date === p.date && b.start === p.start);

  const meetingTitle = subject.trim() || L('פגישה', 'Meeting');

  const shareMessage = useMemo(
    () => buildShareMessage({ lang, picked, link: shareLink, title: meetingTitle, duration, groupSize, note: hostNote }),
    [shareLink, picked, lang, meetingTitle, duration, groupSize, hostNote]
  );

  const handleCreateLink = async (busyOk = false) => {
    if (!picked.length || creating) return;
    // Busy times picked on purpose: say so once more before sending.
    if (busyPicks.length && !busyOk) { setConfirmBusy(true); return; }
    setConfirmBusy(false);
    setCreating(true);
    setCreateError("");
    try {
      const res = await fetch(`${API_BASE}/api/booking/create-link`, {
        method: "POST",
        headers: authHeaders(),
        credentials: "include",
        body: JSON.stringify({
          subject: meetingTitle,
          duration,
          slots: picked.map(p => ({ date: p.date, hour: Math.floor(p.start / 60), minute: p.start % 60, ...(isBusyPick(p) ? { busy: true } : {}) })),
          locationId,
          groupSize,
          note: hostNote.trim() || undefined,
          addMeet: wantsMeet,
          inviteeContact: contact.type ? contactInput.trim() : undefined,
          friendUserIds: pickedFriends.length ? pickedFriends : undefined
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || L('לא הצלחנו ליצור קישור.', 'Could not create the link.'));
      setShareLink(data.link);
      setShareBookingId(data.bookingId || '');
      setSizeError("");
      setStep('share');
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setCreating(false);
    }
  };

  // Change how many people the link is for, on the share screen (no starting over).
  const changeGroupSize = async (next) => {
    const size = Math.max(1, Math.min(MAX_GROUP, next));
    if (size === groupSize || !shareBookingId) return;
    setSizeError("");
    try {
      const res = await fetch(`${API_BASE}/api/booking-links/${shareBookingId}/group-size`, {
        method: "POST", headers: authHeaders(), credentials: "include", body: JSON.stringify({ groupSize: size })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || L('לא הצלחנו לשנות', 'Could not change it'));
      setGroupSize(size);
    } catch (err) {
      setSizeError(err.message);
    }
  };

  // Back to the time picker. The link already made stays open (it may already be
  // sent to a friend); the host can close it on purpose from "open meetings".
  const backToPick = () => {
    setShareLink("");
    setShareBookingId("");
    setStep('pick');
  };

  const [emailDraft, setEmailDraft] = useState(null);
  const openExternal = (url) => {
    try {
      const w = window.open(url, '_blank');
      if (!w) window.location.href = url;
    } catch {
      try { window.location.href = url; } catch (e) {}
    }
  };
  const sendWhatsApp = () => {
    const to = contact.type === 'phone' ? contact.value : '';
    openExternal(`https://wa.me/${to}?text=${encodeURIComponent(shareMessage)}`);
  };
  const sendSms = () => {
    openExternal(`sms:+${contact.value}?&body=${encodeURIComponent(shareMessage)}`);
  };
  const sendEmail = () => {
    const to = contact.type === 'email' ? contact.value : '';
    const subj = L(`תיאום ${meetingTitle}`, `Scheduling: ${meetingTitle}`);
    const draft = { to, subject: subj, body: shareMessage };
    if (prefersMailApp()) openMailApp(draft);
    else setEmailDraft(draft);
  };
  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(shareMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  // ===================== Compare calendars (with consent) =====================
  const fetchAvailability = useCallback(async (sid) => {
    setAvailabilityLoading(true);
    setAvailabilityError("");
    setMutualDays([]);
    try {
      const res = await fetch(`${API_BASE}/api/mutual/sessions/${sid}/availability`, {
        headers: authHeaders(),
        credentials: "include"
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load mutual availability.");
      setMutualDays(data.days || []);
    } catch (err) {
      setAvailabilityError(err.message);
    } finally {
      setAvailabilityLoading(false);
    }
  }, []);

  const handleAskToCompare = async () => {
    if (contact.type !== 'email') return;
    const email = contact.value;
    cancelSession(sessionId);
    setSessionId(null);
    setLookupLoading(true);
    setLookupError("");
    setNotFound(false);
    setSlotTakenNotice("");
    try {
      const lookupRes = await fetch(`${API_BASE}/api/mutual/lookup?email=${encodeURIComponent(email)}`, {
        headers: authHeaders(),
        credentials: "include"
      });
      const lookupData = await lookupRes.json();
      if (!lookupRes.ok) throw new Error(lookupData.error || "Lookup failed.");
      if (!lookupData.found || !lookupData.hasGoogle) {
        setNotFound(true);
        return;
      }
      setInviteeDisplayName(lookupData.displayName || email);

      const sessionRes = await fetch(`${API_BASE}/api/mutual/sessions`, {
        method: "POST",
        headers: authHeaders(),
        credentials: "include",
        body: JSON.stringify({ inviteeEmail: email, subject: subject || undefined, duration, locationId, addMeet: wantsMeet })
      });
      const sessionData = await sessionRes.json();
      if (!sessionRes.ok) throw new Error(sessionData.error || "Could not start a mutual scheduling session.");
      setSessionId(sessionData.sessionId);
      setConsent(sessionData.consent || 'pending');
      setStep('waiting-consent');
    } catch (err) {
      setLookupError(err.message);
    } finally {
      setLookupLoading(false);
    }
  };

  const checkConsent = useCallback(async (sid) => {
    try {
      const res = await fetch(`${API_BASE}/api/mutual/sessions/${sid}`, { headers: authHeaders(), credentials: "include" });
      const data = await res.json();
      if (!res.ok) return;
      setConsent(data.consent);
      if (data.consent === 'granted') {
        setStep('select-slot');
        fetchAvailability(sid);
      }
    } catch {
      // try again on the next tick
    }
  }, [fetchAvailability]);

  // While waiting, check every few seconds (stops once answered or after ~10 minutes).
  useEffect(() => {
    if (step !== 'waiting-consent' || !sessionId || consent !== 'pending') return undefined;
    let ticks = 0;
    const id = setInterval(() => {
      ticks += 1;
      if (ticks > 120) { clearInterval(id); return; }
      checkConsent(sessionId);
    }, 5000);
    return () => clearInterval(id);
  }, [step, sessionId, consent, checkConsent]);

  const switchToPickTimes = () => {
    cancelSession(sessionId);
    setSessionId(null);
    setNotFound(false);
    setStep('pick');
  };

  const handlePickMutualSlot = (date, day, slot) => {
    setSelectedSlot({ date, day, startTime: slot.startTime, endTime: slot.endTime });
    setConfirmError("");
    setSlotTakenNotice("");
    setStep('confirm');
  };

  const handleConfirm = async () => {
    if (!selectedSlot || !sessionId) return;
    setConfirming(true);
    setConfirmError("");
    try {
      const res = await fetch(`${API_BASE}/api/mutual/sessions/${sessionId}/confirm`, {
        method: "POST",
        headers: authHeaders(),
        credentials: "include",
        body: JSON.stringify({ date: selectedSlot.date, startTime: selectedSlot.startTime, endTime: selectedSlot.endTime })
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409) {
          setSlotTakenNotice(data.error || "Failed to confirm the mutual meeting.");
          setStep('select-slot');
          fetchAvailability(sessionId);
        } else {
          setConfirmError(data.error || "Failed to confirm the mutual meeting.");
        }
        return;
      }
      setConfirmedSession(data.session);
      setStep('success');
      if (onMeetingConfirmed) onMeetingConfirmed();
    } catch (err) {
      setConfirmError(err.message);
    } finally {
      setConfirming(false);
    }
  };

  // ===================== Render =====================
  const title = L('מציעים זמנים', 'Suggest times');
  const shell = (children, { onBack, backArrow, icon, heading, sub, backDisabled } = {}) => (
    <div className="booking-container" dir={isRTL ? 'rtl' : 'ltr'} role="dialog" aria-modal="true" aria-label={title}>
      <EmailShareChooser open={!!emailDraft} email={emailDraft} isHebrew={isRTL} onClose={() => setEmailDraft(null)} />
      <div className="booking-header">
        <button onClick={onBack || onClose} className="booking-close-btn" disabled={backDisabled} aria-label={L('סגור', 'Close')}>
          <X className="w-5 h-5" />
        </button>
        {backArrow && (
          <button onClick={backArrow} className="booking-close-btn" disabled={backDisabled} aria-label={L('חזרה', 'Back')}>
            {isRTL ? <ArrowRight className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
          </button>
        )}
        <div className="booking-header-content">
          {icon || <CalendarClock className="w-6 h-6 text-blue-600" />}
          <div>
            <h2 className="booking-title">{heading || title}</h2>
            {sub && <p className="booking-subtitle">{sub}</p>}
          </div>
        </div>
      </div>
      {children}
    </div>
  );

  // ── MY MEETINGS: every meeting started, with its status ──
  if (step === 'mine') {
    return shell(
      <MyMeetings lang={lang} apiBase={API_BASE} authHeaders={authHeaders} formatPicked={formatPicked} onManage={() => setStep('start')} />,
      { onBack: onClose, backArrow: () => setStep('start'), heading: L('הפגישות שלי', 'My meetings'), sub: L('כל מה שתיאמת, ומה המצב של כל פגישה', 'Everything you set up, and where each one stands') }
    );
  }

  // ── START ──
  if (step === 'start') {
    const hint = contact.type === 'phone'
      ? { icon: <Phone className="w-3.5 h-3.5" />, text: L('זיהינו מספר טלפון: נשלח בוואטסאפ או SMS', 'Phone number: we’ll send it by WhatsApp or SMS') }
      : contact.type === 'email'
        ? { icon: <Mail className="w-3.5 h-3.5" />, text: L('זיהינו מייל: נשלח במייל', 'Email: we’ll send it by email') }
        : contactInput.trim()
          ? { icon: <AlertCircle className="w-3.5 h-3.5" />, text: L('זה לא נראה כמו מייל או מספר טלפון', 'That doesn’t look like an email or phone number'), warn: true }
          : null;

    return shell(
      <>
        <div className="mx-4 mb-2">
          <button type="button" onClick={() => setStep('mine')} data-testid="open-my-meetings"
            className="w-full flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-800">
            <span className="flex items-center gap-2"><CalendarCheck className="w-4 h-4 text-blue-600" />{L('הפגישות שלי', 'My meetings')}</span>
            {isRTL ? <ArrowLeft className="w-4 h-4 text-slate-400" /> : <ArrowRight className="w-4 h-4 text-slate-400" />}
          </button>
        </div>
        <OpenMeetings lang={lang} apiBase={API_BASE} authHeaders={authHeaders} formatPicked={formatPicked}
          onBooked={() => { if (onMeetingConfirmed) onMeetingConfirmed(); }}
          onSuggestNew={(item) => { setSubject(item.subject || ''); if (Number.isFinite(item.duration)) setDuration(item.duration); setPicked([]); setStep('pick'); }} />
        {requests.length > 0 && (
          <div className="mx-4 mb-2 space-y-2">
            {requests.map(r => (
              <div key={r.sessionId} className="rounded-xl border border-indigo-200 bg-indigo-50 p-3">
                <p className="text-sm font-semibold text-indigo-900 flex items-center gap-1.5">
                  <UserCheck className="w-4 h-4" />
                  {L(`${r.hostName} רוצה למצוא איתך זמן`, `${r.hostName} wants to find a time with you`)}
                </p>
                <p className="text-xs text-indigo-700 mt-1">
                  {L('לאשר השוואה בין היומנים? רק שעות פנוי/תפוס משותפות, בלי פרטי האירועים.', 'Allow comparing calendars? Only free/busy times are shared, never event details.')}
                </p>
                <div className="flex gap-2 mt-2">
                  <button onClick={() => answerRequest(r.sessionId, true)} disabled={answering === r.sessionId}
                    className="flex-1 rounded-lg bg-indigo-600 text-white text-sm font-semibold py-2 disabled:opacity-60">
                    {L('מאשר/ת', 'Allow')}
                  </button>
                  <button onClick={() => answerRequest(r.sessionId, false)} disabled={answering === r.sessionId}
                    className="flex-1 rounded-lg bg-white border border-indigo-200 text-indigo-700 text-sm font-semibold py-2 disabled:opacity-60">
                    {L('לא עכשיו', 'Not now')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="booking-guest-section">
          <label className="booking-label" htmlFor="mutual-contact">
            {L('למי לשלוח? מייל או טלפון (לא חובה)', 'Send to (optional): email or phone')}
          </label>
          <input
            id="mutual-contact"
            type="text"
            inputMode={contact.type === 'phone' ? 'tel' : 'email'}
            autoComplete="off"
            value={contactInput}
            onChange={e => setContactInput(e.target.value)}
            placeholder={L('050-1234567 או friend@mail.com', 'friend@mail.com or +1 555 0100')}
            className="booking-input"
            dir="ltr"
          />
          {hint && (
            <p className={`mt-1.5 text-xs flex items-center gap-1 ${hint.warn ? 'text-amber-700' : 'text-emerald-700'}`}>
              {hint.icon}<span>{hint.text}</span>
            </p>
          )}
        </div>

        {friends.length > 0 && (
          <div className="booking-guest-section">
            <span className="booking-label">{L('או לשלוח לחברים שלי (התראה באפליקציה)', 'Or send to my friends (app notification)')}</span>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {friends.map(f => {
                const on = pickedFriends.includes(f.userId);
                return (
                  <button type="button" key={f.userId} aria-pressed={on}
                    onClick={() => setPickedFriends(p => (on ? p.filter(x => x !== f.userId) : [...p, f.userId].slice(0, MAX_GROUP)))}
                    className={`min-h-[40px] px-3 rounded-full text-sm font-semibold border ${on ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-slate-700 border-slate-200'}`}>
                    {on ? '✓ ' : ''}{f.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="booking-guest-section">
          <label className="booking-label" htmlFor="mutual-subject">{L('על מה הפגישה?', 'What’s it about?')}</label>
          <input
            id="mutual-subject"
            type="text"
            value={subject}
            onChange={e => setSubject(e.target.value)}
            placeholder={L('קפה, שיחה, אימון…', 'Coffee, a call, a workout…')}
            className="booking-input"
            dir={isRTL ? 'rtl' : 'ltr'}
          />
        </div>

        <div className="booking-duration-section">
          <label className="booking-label">{t.bookingDuration || L('משך', 'Duration')}</label>
          <div className="booking-duration-options">
            {[15, 30, 45, 60, 90].map(m => (
              <button key={m} onClick={() => setDuration(m)} className={`booking-duration-btn ${duration === m ? 'active' : ''}`}>
                {m} {L('דק׳', 'min')}
              </button>
            ))}
          </div>
        </div>

        <div className="booking-duration-section">
          <label className="booking-label">{L('כמה אנשים חוץ ממך?', 'How many people besides you?')}</label>
          <div className="flex items-center gap-3" dir="ltr">
            <button type="button" onClick={() => setGroupSize(n => Math.max(1, n - 1))} disabled={groupSize <= 1}
              aria-label={L('פחות', 'Fewer')}
              className="w-10 h-10 rounded-full border border-slate-200 bg-white text-xl font-bold text-slate-700 disabled:opacity-40">−</button>
            <span className="min-w-[2.5rem] text-center text-xl font-bold text-slate-800" aria-live="polite">{groupSize}</span>
            <button type="button" onClick={() => setGroupSize(n => Math.min(MAX_GROUP, n + 1))} disabled={groupSize >= MAX_GROUP}
              aria-label={L('יותר', 'More')}
              className="w-10 h-10 rounded-full border border-slate-200 bg-white text-xl font-bold text-slate-700 disabled:opacity-40">+</button>
          </div>
          <p className="text-xs text-slate-500 mt-1.5">
            {groupSize > 1
              ? L(`כל אחד מה‑${groupSize} יסמן מה מתאים לו, והפגישה תיקבע בזמן שמתאים לכולם.`, `Each of the ${groupSize} marks what works, and the meeting is set for the time that suits everyone.`)
              : L('פגישה אחד על אחד.', 'One-on-one.')}
          </p>
        </div>

        <MeetToggle checked={addMeet} onChange={setAddMeet} googleConnected={googleConnected} lang={lang} />

        <div className="booking-footer">
          <button onClick={() => setStep('pick')} className="booking-confirm-btn">
            <Calendar className="w-5 h-5" /> {L('בחר זמנים שנוחים לי', 'Pick times that suit me')}
          </button>
          <p className="text-xs text-slate-500 text-center mt-2">
            {groupSize > 1
              ? L('כשכולם יענו, נקבע את הזמן שמתאים לכולם ותקבלו את פרטי הפגישה.', 'Once everyone answers, we book the time that suits all and you all get the details.')
              : L('החבר יבחר זמן אחד (ייקבע מיד) או יסמן כמה, ואז תבחר/י ביניהם כאן.', 'Your friend picks one time (booked right away) or marks several, and you choose among them here.')}
          </p>
        </div>

        {contact.type === 'email' && (
          <div className="mx-4 mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-slate-500" /> {L('החבר משתמש ב‑CalendAI?', 'Friend uses CalendAI?')}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {L('אפשר לבקש ממנו אישור להשוות בין היומנים ולמצוא זמן פנוי לשניכם. לא נבדוק את היומן שלו לפני שיאשר.',
                'You can ask them to allow comparing calendars to find a free time for both. We won’t look at their calendar until they approve.')}
            </p>
            <button onClick={handleAskToCompare} disabled={lookupLoading}
              className="mt-2 w-full rounded-lg border border-blue-200 bg-white text-blue-700 text-sm font-semibold py-2 flex items-center justify-center gap-1.5 disabled:opacity-60">
              {lookupLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
              {L('בקש אישור להשוואת יומנים', 'Ask to compare calendars')}
            </button>
            {notFound && (
              <p className="text-xs text-amber-700 mt-2">
                {L('לא מצאנו משתמש CalendAI עם יומן Google במייל הזה. אפשר פשוט לבחור זמנים ולשלוח לו.', 'No CalendAI user with Google Calendar has that email. Just pick times and send them instead.')}
              </p>
            )}
            {lookupError && <p className="text-xs text-red-600 mt-2">{lookupError}</p>}
          </div>
        )}

        {onOpenInvite && (
          <button type="button" onClick={onOpenInvite}
            className="mx-4 mb-6 w-[calc(100%-2rem)] rounded-xl border border-slate-200 bg-white p-3 flex items-center gap-3 text-start hover:bg-slate-50">
            <span className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0"><CalendarCheck className="w-5 h-5" /></span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-semibold text-slate-800">{L('כבר יודעים מתי? שולחים הזמנה', 'Already know when? Send an invite')}</span>
              <span className="block text-xs text-slate-500">{L('הפגישה נכנסת ליומן של כולם, אפשר עם Meet', 'Goes into everyone’s calendar, Meet optional')}</span>
            </span>
          </button>
        )}
      </>,
      { backDisabled: lookupLoading, sub: L('בוחרים כמה זמנים, והצד השני בוחר מה מתאים לו', 'Pick a few times, they choose the one that suits them') }
    );
  }

  // ── PICK TIMES ──
  if (step === 'pick') {
    const shortNames = lang === 'he' ? DAY_SHORT_HE : DAY_SHORT_EN;
    return shell(
      <>
        <div className="px-4">
          <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1" role="tablist">
            {days.map(d => {
              const iso = isoOf(d);
              const count = picked.filter(p => p.date === iso).length;
              const active = iso === activeDayIso;
              return (
                <button key={iso} role="tab" aria-selected={active} onClick={() => setActiveDayIso(iso)}
                  className={`relative shrink-0 w-14 rounded-xl border py-2 text-center transition ${active ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-700'}`}>
                  <span className="block text-[11px] opacity-80">{shortNames[d.getDay()]}</span>
                  <span className="block text-base font-bold leading-tight">{d.getDate()}</span>
                  {count > 0 && (
                    <span className={`absolute -top-1.5 ${isRTL ? '-left-1.5' : '-right-1.5'} min-w-[18px] h-[18px] rounded-full text-[10px] font-bold flex items-center justify-center ${active ? 'bg-white text-blue-700' : 'bg-blue-600 text-white'}`}>{count}</span>
                  )}
                </button>
              );
            })}
          </div>

          {isMotzash && (
            <p className="text-xs text-indigo-700 bg-indigo-50 border border-indigo-100 rounded-lg px-3 py-2 mt-2 mb-0">
              {L(`🕯️ מוצאי שבת: אפשר להציע זמנים מצאת השבת (${motzashStartClock(activeDay)}).`, `🕯️ Saturday night: times start after Shabbat ends (${motzashStartClock(activeDay)}).`)}
            </p>
          )}
          <div className="flex gap-2 mt-2 overflow-x-auto pb-1">
            {DAY_PARTS.map(([he, en, from, to]) => {
              const available = partStarts(from, to).length > 0;
              const on = partIsOn(from, to);
              return (
                <button key={en} type="button" onClick={() => togglePart(from, to)} disabled={!available} aria-pressed={on}
                  className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition disabled:opacity-40 ${on ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-blue-200 text-blue-700'}`}>
                  {on ? '✓ ' : '+ '}{L(`כל ה${he}`, `All ${en.toLowerCase()}`)}
                </button>
              );
            })}
          </div>

          <div ref={gridRef} className="grid grid-cols-3 gap-2 mt-2 mb-2 select-none"
            style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}>
            {startTimes.map(s => {
              const iso = activeDayIso;
              const state = slotState(s);
              const on = isPicked(iso, s);
              const busyOpen = state.reason === 'busy' && !state.disabled;
              return (
                <button key={s} data-slot-start={s} disabled={state.disabled && !on} onClick={() => onSlotClick(iso, s)}
                  onPointerDown={e => { if (e.pointerType === 'mouse' && e.button === 0) dragBegin(s); }}
                  onPointerEnter={e => { if (e.pointerType === 'mouse' && dragRef.current.active) dragVisit(s); }}
                  title={state.reason === 'busy' ? state.title : undefined}
                  aria-pressed={on}
                  className={`rounded-lg border py-2 text-sm font-medium transition ${on
                    ? (state.reason === 'busy' ? 'bg-amber-500 border-amber-500 text-white shadow' : 'bg-blue-600 border-blue-600 text-white shadow')
                    : state.disabled
                      ? 'bg-slate-100 border-slate-100 text-slate-300 line-through'
                      : busyOpen
                        ? 'bg-amber-50 border-amber-200 text-amber-800 hover:border-amber-400'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-blue-400'}`}>
                  {hhmm(s)}
                  {state.reason === 'busy' && (busyOpen || on) && state.title && (
                    <span className="block text-[10px] font-normal leading-tight truncate px-1 opacity-90">{state.title}</span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-500 mb-0.5">{L('טיפ: לחיצה ארוכה על שעה וגרירה בוחרת כמה שעות ברצף.', 'Tip: press and hold a time, then drag to pick several in a row.')}</p>
          <div className="flex items-center justify-between gap-2 mb-2">
            <p className="text-[11px] text-slate-400">{showBusy
              ? L('שעות בכתום תפוסות ביומן שלך, ואפשר לבחור גם אותן.', 'Orange times are busy in your calendar; you can pick them too.')
              : L('שעות מחוקות תפוסות ביומן שלך.', 'Crossed-out times are busy in your calendar.')}</p>
            <label className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 cursor-pointer">
              <input type="checkbox" checked={showBusy} onChange={e => { setShowBusy(e.target.checked); setConfirmBusy(false); }} className="accent-amber-500" />
              {L('אפשר לבחור גם זמן תפוס', 'Let me pick busy times')}
            </label>
          </div>

          <div className="mb-3">
            <button type="button" onClick={() => setShowNight(v => !v)} aria-pressed={showNight}
              className="text-[11px] font-semibold text-blue-700 underline underline-offset-2">
              {showNight ? L('הסתר שעות הלילה (00:00–06:00)', 'Hide night hours (00:00–06:00)') : L('הצג גם שעות הלילה (00:00–06:00)', 'Show night hours too (00:00–06:00)')}
            </button>
          </div>

          <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label className="block text-xs font-semibold text-slate-600 mb-1.5" htmlFor="manual-time">{L('שעה אחרת, ביום שנבחר', 'Another time, on the chosen day')}</label>
            <div className="flex gap-2" dir="ltr">
              <input id="manual-time" type="time" step="300" value={manualTime} onChange={e => { setManualTime(e.target.value); setManualError(""); }}
                className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-800" />
              <button type="button" onClick={addManualTime} disabled={!manualTime}
                className="shrink-0 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-40">{L('הוסף', 'Add')}</button>
            </div>
            {manualError && <p className="text-xs text-red-600 mt-1.5">{manualError}</p>}
          </div>

          <div className="mb-3">
            <label className="block text-xs font-semibold text-slate-600 mb-1.5" htmlFor="host-note">{L('הערה לחבר (לא חובה)', 'Note for your friend (optional)')}</label>
            <textarea id="host-note" value={hostNote} onChange={e => setHostNote(e.target.value.slice(0, 300))} rows={2}
              placeholder={L('למשל: עדיפות לראשון בשש', 'e.g. I prefer Sunday at six')}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-800 resize-none" dir={isRTL ? 'rtl' : 'ltr'} />
          </div>
        </div>

        {picked.length > 0 && (
          <div className="mx-4 mb-2 rounded-xl bg-blue-50 border border-blue-100 p-3">
            <p className="text-xs font-semibold text-blue-800 mb-2">{L(`בחרת ${picked.length} זמנים`, `${picked.length} times picked`)}</p>
            <div className="flex flex-wrap gap-1.5">
              {picked.map(p => (
                <button key={`${p.date}-${p.start}`} onClick={() => { setConfirmBusy(false); togglePick(p.date, p.start); }}
                  className={`inline-flex items-center gap-1 rounded-full bg-white border px-2.5 py-1 text-xs ${isBusyPick(p) ? 'border-amber-300 text-amber-800' : 'border-blue-200 text-blue-800'}`}>
                  {formatPicked(p)}{isBusyPick(p) ? ` · ${L('תפוס', 'busy')}` : ''} <X className="w-3 h-3" />
                </button>
              ))}
            </div>
          </div>
        )}

        {createError && (
          <div className="booking-slot-error"><AlertCircle className="w-4 h-4" /><span>{createError}</span></div>
        )}

        {confirmBusy && busyPicks.length > 0 && (
          <div ref={el => { try { if (el && el.scrollIntoView) el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {} }} className="mx-4 mb-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alertdialog">
            <p className="font-semibold mb-1.5 flex items-center gap-1.5"><AlertCircle className="w-4 h-4 shrink-0" />
              {L(`${busyPicks.length === 1 ? 'זמן אחד שבחרת תפוס' : `${busyPicks.length} זמנים שבחרת תפוסים`} ביומן שלך:`, `${busyPicks.length === 1 ? 'One time you picked is' : `${busyPicks.length} times you picked are`} busy in your calendar:`)}
            </p>
            <ul className="text-xs space-y-0.5 mb-2">
              {busyPicks.map(b => <li key={`${b.date}-${b.start}`}>• {formatPicked(b)}{b.title ? ` (${b.title})` : ''}</li>)}
            </ul>
            <p className="text-xs mb-2.5">{L('אם החבר יבחר אחד מהם, הפגישה תיכנס ליומן שלך על מה שכבר יש שם. לשלוח בכל זאת?', 'If your friend picks one, the meeting goes into your calendar on top of what is there. Send anyway?')}</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => handleCreateLink(true)} disabled={creating}
                className="inline-flex items-center gap-1 rounded-full bg-amber-600 text-white px-3 py-1.5 text-xs font-semibold disabled:opacity-60">
                {creating && <Loader2 className="w-3 h-3 animate-spin" />}{L('כן, ידוע לי שזה תפוס. לשלוח', 'Yes, I know it is busy. Send')}
              </button>
              <button type="button" onClick={() => setConfirmBusy(false)} disabled={creating}
                className="rounded-full bg-white border border-amber-300 px-3 py-1.5 text-xs font-semibold">{L('חזרה לבחירה', 'Back to picking')}</button>
            </div>
          </div>
        )}

        <div className="booking-footer">
          <button onClick={() => handleCreateLink(false)} disabled={!picked.length || creating} className="booking-confirm-btn">
            {creating
              ? <><Loader2 className="w-4 h-4 animate-spin" /> {L('מכין קישור…', 'Creating link…')}</>
              : <><Send className="w-5 h-5" /> {picked.length ? L(`המשך לשליחה (${picked.length})`, `Continue (${picked.length})`) : L('בחר לפחות זמן אחד', 'Pick at least one time')}</>}
          </button>
        </div>
      </>,
      { backArrow: () => setStep('start'), backDisabled: creating, heading: L('מתי נוח לך?', 'When suits you?'), sub: `${meetingTitle} · ${duration} ${L('דק׳', 'min')}`, icon: <Calendar className="w-6 h-6 text-blue-600" /> }
    );
  }

  // ── SHARE ──
  if (step === 'share') {
    const who = contact.type ? contactInput.trim() : '';
    return shell(
      <>
        <div className="mx-4 mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="text-xs font-semibold text-slate-500 mb-1">{L('ההודעה שתישלח', 'Message')}</p>
          <p className="text-sm text-slate-700 whitespace-pre-line break-words">{shareMessage}</p>
        </div>

        <div className="px-4 space-y-2 mb-3">
          {contact.type === 'phone' && (
            <>
              <button onClick={sendWhatsApp} className="booking-share-btn booking-share-whatsapp w-full">
                <MessageCircle className="w-5 h-5" /> {L(`שלח בוואטסאפ ל‑${who}`, `WhatsApp ${who}`)}
              </button>
              <button onClick={sendSms} className="booking-share-btn w-full">
                <Phone className="w-5 h-5" /> {L('שלח ב‑SMS', 'Send by SMS')}
              </button>
            </>
          )}
          {contact.type === 'email' && (
            <button onClick={sendEmail} className="booking-share-btn w-full">
              <Mail className="w-5 h-5" /> {L(`שלח במייל ל‑${who}`, `Email ${who}`)}
            </button>
          )}
          {!contact.type && (
            <>
              <button onClick={sendWhatsApp} className="booking-share-btn booking-share-whatsapp w-full">
                <MessageCircle className="w-5 h-5" /> {L('שלח בוואטסאפ', 'Send on WhatsApp')}
              </button>
              <button onClick={sendEmail} className="booking-share-btn w-full">
                <Mail className="w-5 h-5" /> {L('שלח במייל', 'Send by email')}
              </button>
            </>
          )}
          <button onClick={copyMessage} className="booking-share-btn w-full">
            {copied ? <Check className="w-5 h-5" /> : <Copy className="w-5 h-5" />}
            {copied ? L('הועתק', 'Copied') : L('העתק הודעה וקישור', 'Copy message and link')}
          </button>
        </div>

        <div className="mx-4 mb-2 rounded-xl bg-amber-50 border border-amber-100 p-3 text-xs text-amber-900" data-testid="share-group-size">
          <div className="flex items-center justify-between gap-3">
            <span className="flex gap-2 items-start"><Users className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{groupSize <= 1
                ? L('הקישור הזה לאדם אחד: הראשון שבוחר זמן סוגר אותו. שולח/ת לכמה אנשים? שנה/י כאן.', 'This link is for one person: the first to pick a time closes it. Sending to several people? Change it here.')
                : L(`הקישור הזה ל‑${groupSize} אנשים: הפגישה תיקבע כשכולם יענו.`, `This link is for ${groupSize} people: the meeting is set once everyone answers.`)}</span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0" dir="ltr">
              <button type="button" onClick={() => changeGroupSize(groupSize - 1)} disabled={groupSize <= 1} aria-label={L('פחות', 'Fewer')}
                className="w-8 h-8 rounded-full border border-amber-200 bg-white text-lg font-bold text-slate-700 disabled:opacity-40">−</button>
              <span className="min-w-[1.5rem] text-center text-base font-bold text-slate-800" aria-live="polite">{groupSize}</span>
              <button type="button" onClick={() => changeGroupSize(groupSize + 1)} disabled={groupSize >= MAX_GROUP} aria-label={L('יותר', 'More')}
                className="w-8 h-8 rounded-full border border-amber-200 bg-white text-lg font-bold text-slate-700 disabled:opacity-40">+</button>
            </span>
          </div>
          {sizeError && <p className="text-red-600 mt-1.5">{sizeError}</p>}
        </div>
        <div className="mx-4 mb-4 rounded-xl bg-emerald-50 border border-emerald-100 p-3 text-xs text-emerald-800 flex gap-2">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{groupSize > 1
            ? L(`הקישור מתעדכן לבד: כל מי שעונה מצמצם את הזמנים לאלה שמתאימים לכולם. כשכל ה‑${groupSize} יענו, הפגישה תיכנס ליומן שלך ותקבל התראה.`,
              `The link updates itself: each answer narrows it to times that suit everyone. When all ${groupSize} answer, it goes into your calendar and you get a ping.`)
            : L('הקישור מתעדכן לבד: זמן שתתפוס ביומן בינתיים ייעלם ממנו. כשהחבר יבחר, הפגישה תיכנס ליומן שלך ותקבל התראה.',
              'The link updates itself: a time you fill in the meantime drops off it. When your friend picks, it goes into your calendar and you get a ping.')}
            {wantsMeet && L(' באותו רגע ייווצר גם קישור Google Meet, וכל מי שהשאיר מייל יקבל הזמנה עם היום, השעה והקישור.',
              ' A Google Meet link is made at that moment, and everyone who left an email gets an invite with the day, time and link.')}</span>
        </div>

        <div className="booking-footer">
          <button onClick={onClose} className="booking-success-close-btn">{t.bookingClose || L('סיום', 'Done')}</button>
        </div>
      </>,
      { backArrow: backToPick, heading: L('שלח לחבר', 'Send to your friend'), icon: <Send className="w-6 h-6 text-blue-600" /> }
    );
  }

  // ── WAITING FOR CONSENT ──
  if (step === 'waiting-consent') {
    return shell(
      <div className="px-4 pb-4">
        {consent === 'declined' ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            {L(`${inviteeDisplayName} העדיף/ה לא להשוות יומנים. אפשר לשלוח לו/ה כמה זמנים לבחירה.`, `${inviteeDisplayName} preferred not to compare calendars. You can send a few times to choose from instead.`)}
          </div>
        ) : (
          <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900 flex gap-3">
            <Loader2 className="w-5 h-5 animate-spin shrink-0" />
            <span>{L(`שלחנו ל‑${inviteeDisplayName} בקשה לאשר השוואת יומנים. ברגע שיאשר/תאשר באפליקציה, נציג כאן זמנים פנויים לשניכם.`,
              `We asked ${inviteeDisplayName} to allow comparing calendars. As soon as they approve in the app, free times for both of you show up here.`)}</span>
          </div>
        )}
        {consent !== 'declined' && (
          <button onClick={() => checkConsent(sessionId)} className="mt-3 w-full rounded-lg border border-slate-200 bg-white text-slate-700 text-sm font-semibold py-2">
            {L('בדוק שוב', 'Check again')}
          </button>
        )}
        <button onClick={switchToPickTimes} className="mt-2 w-full booking-confirm-btn">
          <ArrowRight className="w-4 h-4" /> {L('במקום זה: בחר זמנים ושלח', 'Instead: pick times and send')}
        </button>
      </div>,
      { onBack: () => { cancelSession(sessionId); setSessionId(null); setStep('start'); }, heading: L('ממתין לאישור', 'Waiting for approval'), icon: <ShieldCheck className="w-6 h-6 text-blue-600" /> }
    );
  }

  // ── COMPARE: SELECT SLOT ──
  if (step === 'select-slot') {
    return shell(
      <>
        {slotTakenNotice && (
          <div className="booking-slot-error"><AlertCircle className="w-4 h-4" /><span>{slotTakenNotice}</span></div>
        )}
        {availabilityLoading && (
          <div className="booking-ai-result">
            <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
            <p className="booking-ai-message">{L('מחפש זמנים פנויים לשניכם…', 'Finding times you’re both free…')}</p>
          </div>
        )}
        {availabilityError && (
          <div className="booking-slot-error"><AlertCircle className="w-4 h-4" /><span>{availabilityError}</span></div>
        )}
        {!availabilityLoading && !availabilityError && mutualDays.length === 0 && (
          <div className="booking-ai-result">
            <p className="booking-ai-message">{L('לא נמצאו זמנים פנויים לשניכם בשבוע הקרוב.', 'No mutual free time found in the coming week.')}</p>
          </div>
        )}
        {mutualDays.map(({ date, day, freeSlots }) => (
          <div key={date} className="booking-ai-slots">
            <p className="booking-ai-slots-title">{dayLabel(day)} · {date}</p>
            {freeSlots.map((slot, i) => (
              <button key={i} onClick={() => handlePickMutualSlot(date, day, slot)} className="booking-ai-slot-btn">
                <Clock className="w-3 h-3" />
                <span>{slot.startTime} - {slot.endTime}</span>
              </button>
            ))}
          </div>
        ))}
      </>,
      {
        onBack: () => { cancelSession(sessionId); setSessionId(null); setStep('start'); },
        icon: <Calendar className="w-6 h-6 text-blue-600" />,
        sub: (t.mutualWithLabel || L('עם {name}', 'With {name}')).replace('{name}', inviteeDisplayName)
      }
    );
  }

  // ── COMPARE: CONFIRM ──
  if (step === 'confirm' && selectedSlot) {
    // Back is disabled mid-request so a second concurrent confirm can't race the first.
    return shell(
      <>
        <div className="booking-details-summary">
          <div className="booking-details-summary-item">
            <Clock className="w-4 h-4 text-blue-500" />
            <span>{dayLabel(selectedSlot.day)} · {selectedSlot.date} — {selectedSlot.startTime}–{selectedSlot.endTime}</span>
          </div>
          <div className="booking-details-summary-item">
            <Users className="w-4 h-4 text-blue-500" />
            <span>{inviteeDisplayName}</span>
          </div>
        </div>
        {confirmError && (
          <div className="booking-slot-error"><AlertCircle className="w-4 h-4" /><span>{confirmError}</span></div>
        )}
        <div className="booking-footer">
          <button onClick={handleConfirm} disabled={confirming} className="booking-confirm-btn">
            {confirming
              ? <><Loader2 className="w-4 h-4 animate-spin" /> {L('מאשר…', 'Confirming…')}</>
              : <><Check className="w-5 h-5" /> {t.mutualLockIn || L('קבע את הפגישה', 'Lock it in')}</>}
          </button>
        </div>
      </>,
      { onBack: () => setStep('select-slot'), backDisabled: confirming, heading: t.bookingConfirm || L('אישור', 'Confirm'), icon: <Calendar className="w-6 h-6 text-blue-600" /> }
    );
  }

  // ── COMPARE: SUCCESS ──
  if (step === 'success') {
    return shell(
      <div className="booking-success-content">
        <div className="booking-success-icon"><Sparkles className="w-12 h-12 text-green-500" /></div>
        <h3 className="booking-success-heading">{L('הפגישה נקבעה ✅', 'Meeting booked ✅')}</h3>
        <p className="booking-success-desc">{L('הפגישה נוספה ליומן Google של שניכם.', 'The meeting was added to both of your Google Calendars.')}</p>
        <div className="booking-success-details">
          <div className="booking-success-detail-item">
            <span className="booking-success-detail-label">{t.wizardSubject || L('נושא', 'Subject')}</span>
            <span className="booking-success-detail-value">{confirmedSession?.subject || meetingTitle}</span>
          </div>
          <div className="booking-success-detail-item">
            <span className="booking-success-detail-label"><Clock className="w-3 h-3 inline" /> {L('מתי', 'When')}</span>
            <span className="booking-success-detail-value">
              {confirmedSession?.lockedSlot
                ? `${confirmedSession.lockedSlot.date} — ${confirmedSession.lockedSlot.startTime}–${confirmedSession.lockedSlot.endTime}`
                : `${selectedSlot?.date} — ${selectedSlot?.startTime}–${selectedSlot?.endTime}`}
            </span>
          </div>
          <div className="booking-success-detail-item">
            <span className="booking-success-detail-label"><Users className="w-3 h-3 inline" /> {L('עם', 'With')}</span>
            <span className="booking-success-detail-value">{inviteeDisplayName}</span>
          </div>
        </div>
        <MeetLinkCard link={confirmedSession?.meetLink} lang={lang} className="mb-4" />
        <button onClick={onClose} className="booking-success-close-btn">{t.bookingClose || L('סגור', 'Close')}</button>
      </div>,
      { heading: L('נקבע!', 'Booked!'), icon: <Calendar className="w-6 h-6 text-green-600" /> }
    );
  }

  return null;
}
