import React, { useState, useEffect, useRef } from "react";
import EmailShareChooser from "./EmailShareChooser";
import { prefersMailApp, openMailApp } from "../utils/emailShare";
import { Calendar, Clock, X, Loader2, Check, Share2, Sun, Filter, MessageSquare, Mail, Copy, ChevronRight, ChevronLeft, Plus } from "lucide-react";
import safeStorage from "../utils/safeStorage";
import { slotStateFor, overlappingEvents, timeInputToMinutes, minutesToTimeInput, rangeDuration } from "../utils/meetingSlots";

const API_BASE = import.meta.env.VITE_API_URL || "";

const ALL_DAY_KEYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HOURS = Array.from({ length: 24 }, (_, i) => i); // the whole day, 00:00 - 23:30

const DAY_NAMES_HE = {
  Sunday: 'ראשון', Monday: 'שני', Tuesday: 'שלישי',
  Wednesday: 'רביעי', Thursday: 'חמישי', Friday: 'שישי', Saturday: 'שבת'
};

const DURATION_OPTIONS = [15, 30, 45, 60, 90, 120];
const MAX_DURATION = 12 * 60; // a manual length can be anything up to 12 hours

function todayIso() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
function addDaysIso(iso, days) { const [y, m, d] = iso.split('-').map(Number); const dt = new Date(y, m - 1, d + days); return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`; }

export default function MeetingWizard({ schedule, lang, t, hostName = 'Host', locationId = 'jerusalem', onClose }) {
  const [step, setStep] = useState(1); // 1 = duration+subject, 2 = select slots, 3 = share link
  const [duration, setDuration] = useState(30);
  const [subject, setSubject] = useState("");
  const [selectedDay, setSelectedDay] = useState(() => {
    const today = new Date().getDay();
    return ALL_DAY_KEYS[today];
  });
  const [selectedSlots, setSelectedSlots] = useState([]); // { hour, minute }
  const [selectedDate, setSelectedDate] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; });
  const [availableRanges, setAvailableRanges] = useState(null);
  const [busyEvents, setBusyEvents] = useState([]); // what fills the chosen day, from the server
  const [showBusyList, setShowBusyList] = useState(false);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [showOnlyFree, setShowOnlyFree] = useState(true);
  const [slotWindow, setSlotWindow] = useState(null); // { startMinutes, endMinutes } that can be offered at all
  const [confirmBusy, setConfirmBusy] = useState(null); // busy slots awaiting "are you sure?"
  const [offeredBusy, setOfferedBusy] = useState([]); // busy slots the link went out with
  const [linkCreating, setLinkCreating] = useState(false);
  const [bookingLink, setBookingLink] = useState("");
  const [bookingId, setBookingId] = useState("");
  const [linkCopied, setLinkCopied] = useState(false);
  const [error, setError] = useState("");
  const [customDuration, setCustomDuration] = useState(false); // "other length" (e.g. over 2 hours)
  const [manualStart, setManualStart] = useState("");
  const [manualEnd, setManualEnd] = useState("");
  const [manualNote, setManualNote] = useState("");

  const isRTL = lang === 'he';

  // Free/busy per date, plain code on the server (no AI). The slow part is
  // reading Google Calendar, so each date is fetched once (whatever the
  // meeting length: the fit is worked out here), the first days start loading
  // as soon as the wizard opens, and the next days load in the background.
  const dayCacheRef = useRef(new Map()); // date -> Promise<data>
  function loadDay(date) {
    const cache = dayCacheRef.current;
    if (cache.has(date)) return cache.get(date);
    const token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt');
    const promise = fetch(`${API_BASE}/api/schedule/free-slots?date=${date}&duration=15&location=${encodeURIComponent(locationId)}&fullDay=1`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then(async res => { const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Availability check failed'); return data; })
      .catch(err => { cache.delete(date); throw err; });
    cache.set(date, promise);
    return promise;
  }

  useEffect(() => { dayCacheRef.current = new Map(); }, [locationId]);

  // Opening the wizard already starts on today and tomorrow.
  useEffect(() => {
    const today = todayIso();
    [today, addDaysIso(today, 1)].forEach(d => loadDay(d).catch(() => {}));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId]);

  useEffect(() => {
    if (step !== 2) return;
    let cancelled = false;
    setAvailabilityLoading(true);
    setError("");
    loadDay(selectedDate)
      .then(data => { if (!cancelled) { setAvailableRanges(data.freeSlots || []); setBusyEvents(Array.isArray(data.busy) ? data.busy : []); setSlotWindow(data.window || null); setSelectedDay(data.day); } })
      .catch(err => { if (!cancelled) { setAvailableRanges([]); setBusyEvents([]); setSlotWindow(null); setError(err.message); } })
      .finally(() => { if (!cancelled) setAvailabilityLoading(false); });
    // The next two days, so tapping them is instant.
    [1, 2].forEach(n => loadDay(addDaysIso(selectedDate, n)).catch(() => {}));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, selectedDate, locationId]);

  // 'loading' | 'closed' (past, Shabbat, can't be offered) | 'free' | 'busy'
  // (something in the calendar takes it; can still be offered on purpose).
  // To the minute: an event at 17:15 makes 17:00 busy, never rounded.
  function slotState(hour, minute) {
    if (availabilityLoading || availableRanges === null) return 'loading';
    return slotStateFor(hour * 60 + minute, duration, availableRanges, slotWindow);
  }

  // Free slots can always be picked; busy ones only once the person chose
  // to see them ("show all").
  function canPick(hour, minute) {
    const state = slotState(hour, minute);
    return state === 'free' || (state === 'busy' && !showOnlyFree);
  }

  function toggleSlot(hour, minute) {
    if (!canPick(hour, minute)) return;
    setSelectedSlots(prev => {
      const exists = prev.find(s => s.hour === hour && s.minute === minute);
      if (exists) return prev.filter(s => s.hour !== hour || s.minute !== minute);
      return [...prev, { hour, minute }];
    });
  }

  function paintSlot(hour, minute, value) {
    if (!canPick(hour, minute)) return;
    setSelectedSlots(prev => {
      const exists = prev.some(s => s.hour === hour && s.minute === minute);
      if (value && !exists) return [...prev, { hour, minute }];
      if (!value && exists) return prev.filter(s => s.hour !== hour || s.minute !== minute);
      return prev;
    });
  }

  // ── iOS-Photos-style long-press-then-drag multi-select ──
  // A quick tap toggles one slot (unchanged). Pressing and holding ~380ms,
  // then dragging the finger across cells, paints every cell it crosses to
  // the same select/deselect state as the first cell. Moving before the
  // long-press fires is treated as a scroll and cancels selection.
  const dragRef = useRef({ timer: null, active: false, paintValue: true, startCell: null, startX: 0, startY: 0 });
  const [dragActive, setDragActive] = useState(false);

  function clearLongPressTimer() {
    if (dragRef.current.timer) {
      clearTimeout(dragRef.current.timer);
      dragRef.current.timer = null;
    }
  }

  function handleSlotPointerDown(e, hour, minute, pickable) {
    if (!pickable) return;
    clearLongPressTimer();
    dragRef.current.startCell = { hour, minute };
    dragRef.current.startX = e.clientX;
    dragRef.current.startY = e.clientY;
    dragRef.current.active = false;
    dragRef.current.timer = setTimeout(() => {
      const alreadySelected = selectedSlots.some(s => s.hour === hour && s.minute === minute);
      dragRef.current.active = true;
      dragRef.current.paintValue = !alreadySelected;
      setDragActive(true);
      paintSlot(hour, minute, dragRef.current.paintValue);
      try { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(10); } catch {}
    }, 380);
  }

  function handleGridPointerMove(e) {
    if (dragRef.current.active) {
      e.preventDefault();
      const el = typeof document !== 'undefined' ? document.elementFromPoint(e.clientX, e.clientY) : null;
      const cellBtn = el && el.closest ? el.closest('[data-slot-cell="true"]') : null;
      if (!cellBtn || cellBtn.disabled) return;
      const h = Number(cellBtn.dataset.hour);
      const m = Number(cellBtn.dataset.minute);
      paintSlot(h, m, dragRef.current.paintValue);
      return;
    }
    if (dragRef.current.timer && dragRef.current.startCell) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 8) clearLongPressTimer();
    }
  }

  function handleGridPointerUp() {
    const wasActive = dragRef.current.active;
    const startCell = dragRef.current.startCell;
    const hadTimer = !!dragRef.current.timer;
    clearLongPressTimer();
    if (!wasActive && hadTimer && startCell) {
      toggleSlot(startCell.hour, startCell.minute);
    }
    dragRef.current.active = false;
    dragRef.current.startCell = null;
    setDragActive(false);
  }

  function handleGridPointerCancel() {
    clearLongPressTimer();
    dragRef.current.active = false;
    dragRef.current.startCell = null;
    setDragActive(false);
  }

  // The events that make a slot busy (Google Calendar ones included), so the
  // grid can say *what* takes the time instead of a bare "busy".
  function busyEventsFor(hour, minute) {
    return overlappingEvents(hour * 60 + minute, duration, busyEvents);
  }

  // A time typed by hand ("from 17:15 to 20:00"): any minute, any length.
  // Every time on one link has the same length, so a different length here
  // becomes the meeting length.
  function addManualSlot() {
    setManualNote("");
    const start = timeInputToMinutes(manualStart);
    if (start === null) { setManualNote(isRTL ? 'בחר שעת התחלה' : 'Pick a start time'); return; }
    const end = manualEnd ? timeInputToMinutes(manualEnd) : start + duration;
    const length = manualEnd ? rangeDuration(manualStart, manualEnd) : duration;
    if (!length || end > 1440) { setManualNote(isRTL ? 'שעת הסיום צריכה להיות אחרי שעת ההתחלה, באותו יום' : 'The end must be after the start, on the same day'); return; }
    if (length > MAX_DURATION) { setManualNote(isRTL ? 'פגישה יכולה להיות עד 12 שעות' : 'A meeting can be up to 12 hours'); return; }
    const state = slotStateFor(start, length, availableRanges, slotWindow);
    if (state === 'closed') { setManualNote(isRTL ? 'אי אפשר להציע את הזמן הזה (עבר, שבת או אחרי חצות)' : "This time can't be offered (past, Shabbat or after midnight)"); return; }
    const hour = Math.floor(start / 60);
    const minute = start % 60;
    if (length !== duration) {
      setDuration(length);
      setCustomDuration(!DURATION_OPTIONS.includes(length));
      if (selectedSlots.length) setManualNote(isRTL ? `אורך הפגישה עודכן ל-${formatLength(length)} לכל הזמנים שבחרת` : `Meeting length is now ${formatLength(length)} for all chosen times`);
    }
    if (state === 'busy') {
      setManualNote(isRTL ? 'שים לב: יש ביומן שלך משהו בזמן הזה. נשאל אותך שוב לפני שליחת הקישור.' : 'Note: something in your calendar takes this time. You will be asked again before the link is made.');
    }
    setSelectedSlots(prev => prev.some(s => s.hour === hour && s.minute === minute) ? prev : [...prev, { hour, minute }]);
    setManualStart("");
    setManualEnd("");
  }

  function removeSlot(hour, minute) {
    setSelectedSlots(prev => prev.filter(s => s.hour !== hour || s.minute !== minute));
  }

  function formatLength(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (isRTL) {
      const hours = h === 0 ? '' : h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`;
      if (!m) return hours;
      return hours ? `${hours} ו-${m} דק׳` : `${m} דק׳`;
    }
    if (!h) return `${m} min`;
    return m ? `${h}h ${m}m` : `${h}h`;
  }

  function formatRange(s) {
    const start = s.hour * 60 + s.minute;
    return `${formatTimeDisplay(s.hour, s.minute)}–${formatMinutes(start + duration)}`;
  }

  const sortedSelected = [...selectedSlots].sort((a, b) => (a.hour * 60 + a.minute) - (b.hour * 60 + b.minute));

  function formatMinutes(total) {
    const normalized = ((total % 1440) + 1440) % 1440;
    return formatTimeDisplay(Math.floor(normalized / 60), normalized % 60);
  }

  function formatTimeDisplay(hour, minute) {
    // Hebrew (and most non-US) users read a 24-hour clock; AM/PM also reads
    // backwards inside right-to-left text ("PM 07:00").
    if (lang !== 'en') return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    const h12 = hour % 12 || 12;
    const ampm = hour >= 12 ? 'PM' : 'AM';
    return `${String(h12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${ampm}`;
  }

  function getDayDate(dayKey) {
    const dayIndex = ALL_DAY_KEYS.indexOf(dayKey);
    const today = new Date();
    const currentDay = today.getDay();
    let diff = dayIndex - currentDay;
    if (diff < 0) diff += 7;
    const date = new Date(today);
    date.setDate(today.getDate() + diff);
    return date.getDate();
  }

  const dateOptions = Array.from({ length: 14 }, (_, index) => { const d = new Date(); d.setDate(d.getDate() + index); return { iso: `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`, day: ALL_DAY_KEYS[d.getDay()], dayNum: d.getDate(), month: d.getMonth()+1 }; });

  // Busy slots among the chosen ones, with what takes each, for the
  // "are you sure?" check and the summary after the link is made.
  function busySelections() {
    return selectedSlots
      .filter(s => slotState(s.hour, s.minute) === 'busy')
      .sort((a, b) => (a.hour * 60 + a.minute) - (b.hour * 60 + b.minute))
      .map(s => ({ ...s, titles: busyEventsFor(s.hour, s.minute).map(ev => ev.title).filter(Boolean) }));
  }

  const handleCreateLink = () => {
    if (selectedSlots.length === 0) {
      setError(t.wizardNoSlots);
      return;
    }
    const busy = busySelections();
    if (busy.length > 0) {
      setConfirmBusy(busy);
      return;
    }
    createLink([]);
  };

  const createLink = async (busyOffered) => {
    setConfirmBusy(null);
    setLinkCreating(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/booking/create-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt') ? { Authorization: `Bearer ${safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt')}` } : {}) },
        body: JSON.stringify({
          subject: subject || "Meeting",
          duration,
          // Busy times offered on purpose stay on the link for the guest.
          slots: selectedSlots.map(s => (slotState(s.hour, s.minute) === 'busy' ? { ...s, busy: true } : s)),
          day: selectedDay,
          date: selectedDate,
          hostName,
          locationId
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create link");
      setBookingLink(data.link);
      setBookingId(data.bookingId);
      setOfferedBusy(busyOffered);
      setStep(3);
    } catch (err) {
      setError(err.message);
    } finally {
      setLinkCreating(false);
    }
  };

  const handleCopyLink = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(bookingLink).then(() => {
        setLinkCopied(true);
        setTimeout(() => setLinkCopied(false), 2500);
      }).catch(() => {
        const textArea = document.createElement('textarea');
        textArea.value = bookingLink;
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
        setLinkCopied(true);
        setTimeout(() => setLinkCopied(false), 2500);
      });
    }
  };

  const handleWhatsAppShare = () => {
    const text = encodeURIComponent(
      `${t.shareWhatsAppText || 'Hey! I invite you to schedule a meeting with me on CalendAI'} ${bookingLink}`
    );
    window.open(`https://wa.me/?text=${text}`, '_blank');
  };

  const [emailDraft, setEmailDraft] = useState(null);
  const handleEmailShare = () => {
    const draft = { subject: t.shareEmailSubject || 'Invitation to Schedule a Meeting - CalendAI', body: `${t.shareEmailBody || 'Pick a time that works for you at:'}${bookingLink}` };
    if (prefersMailApp()) openMailApp(draft);
    else setEmailDraft(draft);
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <EmailShareChooser open={!!emailDraft} email={emailDraft} isHebrew={isRTL} onClose={() => setEmailDraft(null)} />
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()} dir={isRTL ? 'rtl' : 'ltr'}>
        
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b sticky top-0 bg-white z-10 rounded-t-2xl">
          <div className="flex items-center gap-3">
            <Calendar className="w-5 h-5 text-blue-600" />
            <div>
              <h2 className="text-lg font-bold text-slate-800">{t.wizardTitle}</h2>
              <p className="text-xs text-slate-500">
                {step === 1 ? t.wizardStep1Desc : step === 2 ? t.wizardStep2Desc : t.wizardStep3Desc}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-full hover:bg-slate-100">
            <X className="w-5 h-5 text-slate-500" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center justify-center gap-2 px-4 py-3 bg-slate-50 border-b">
          {[1, 2, 3].map(s => (
            <div key={s} className="flex items-center gap-2">
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition ${
                step === s ? 'bg-blue-600 text-white' : 
                step > s ? 'bg-green-500 text-white' : 'bg-slate-200 text-slate-500'
              }`}>
                {step > s ? <Check className="w-3.5 h-3.5" /> : s}
              </div>
              {s < 3 && <div className={`w-8 h-0.5 ${step > s ? 'bg-green-500' : 'bg-slate-200'}`} />}
            </div>
          ))}
        </div>

        {/* Step 1: Duration & Subject */}
        {step === 1 && (
          <div className="p-6 space-y-6">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-3">{t.wizardDuration}</label>
              <div className="flex flex-wrap gap-2">
                {DURATION_OPTIONS.map(m => (
                  <button
                    key={m}
                    onClick={() => { setDuration(m); setCustomDuration(false); }}
                    className={`px-4 py-2 rounded-lg text-sm font-medium border transition ${
                      duration === m && !customDuration
                        ? 'bg-blue-600 text-white border-blue-600' 
                        : 'bg-white text-slate-600 border-slate-300 hover:border-blue-400'
                    }`}
                  >
                    {m <= 60 ? `${m} ${t.wizardDurationMinutes}` : 
                     m === 90 ? t.wizardDuration90 : t.wizardDuration120}
                  </button>
                ))}
                <button
                  onClick={() => setCustomDuration(true)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium border transition ${
                    customDuration
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-600 border-slate-300 hover:border-blue-400'
                  }`}
                >
                  {t.wizardDurationOther || (isRTL ? 'אורך אחר…' : 'Other…')}
                </button>
              </div>
              {customDuration && (
                <div className="mt-3 flex items-center gap-2 flex-wrap text-sm text-slate-700">
                  <select
                    aria-label={isRTL ? 'שעות' : 'Hours'}
                    value={Math.floor(duration / 60)}
                    onChange={e => { const h = Number(e.target.value); const m = duration % 60; setDuration(Math.max(15, Math.min(MAX_DURATION, h * 60 + m))); }}
                    className="px-2 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {Array.from({ length: 13 }, (_, h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                  <span>{isRTL ? 'שעות' : 'hours'}</span>
                  <select
                    aria-label={isRTL ? 'דקות' : 'Minutes'}
                    value={duration % 60}
                    onChange={e => { const m = Number(e.target.value); const h = Math.floor(duration / 60); setDuration(Math.max(15, Math.min(MAX_DURATION, h * 60 + m))); }}
                    className="px-2 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {[0, 15, 30, 45].map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                  <span>{t.wizardDurationMinutes}</span>
                  <span className="text-xs text-slate-500">({formatLength(duration)})</span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">{t.wizardSubject}</label>
              <input
                type="text"
                value={subject}
                onChange={e => setSubject(e.target.value)}
                placeholder={t.wizardSubjectPlaceholder}
                className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                dir={isRTL ? 'rtl' : 'ltr'}
              />
            </div>

            {error && (
              <div className="flex items-center gap-2 text-red-600 text-sm bg-red-50 p-3 rounded-lg border border-red-200">
                <span>{error}</span>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setStep(2)}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-2.5 rounded-lg font-medium transition"
              >
                {t.wizardNext} {isRTL ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Select Slots */}
        {step === 2 && (
          <div className="p-6 space-y-4">
            {/* Day Picker - Scrollable Tabs */}
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">{t.wizardSelectDay}</label>
              <div className="flex gap-1.5 overflow-x-auto pb-2" style={{ scrollbarWidth: 'none' }}>
                {dateOptions.map(({ iso, day: dayKey, dayNum, month }) => {
                  const isToday = iso === dateOptions[0].iso;
                  return (
                    <button
                      key={iso}
                      onClick={() => { setSelectedDate(iso); setSelectedDay(dayKey); setSelectedSlots([]); setAvailableRanges(null); }}
                      className={`flex flex-col items-center gap-0.5 px-3 py-2 rounded-lg border text-xs shrink-0 transition ${
                        selectedDate === iso
                          ? 'bg-blue-600 text-white border-blue-600' 
                          : isToday 
                            ? 'bg-amber-50 border-amber-300 text-amber-800' 
                            : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
                      }`}
                    >
                      <span className="font-semibold">{dayKey === 'Saturday' ? (lang === 'he' ? 'מוצ״ש' : 'Sat night') : (lang === 'he' ? DAY_NAMES_HE[dayKey] : dayKey.slice(0, 3))}</span>
                      <span className="text-[10px] opacity-75">{dayNum}/{month}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Filter Toggle */}
            <div className="flex items-center justify-between">
              <label className="text-sm font-semibold text-slate-700">{t.wizardSelectSlots}</label>
              <button
                onClick={() => {
                  const next = !showOnlyFree;
                  setShowOnlyFree(next);
                  // Back to "free only": drop busy times picked meanwhile.
                  if (next) setSelectedSlots(prev => prev.filter(s => slotState(s.hour, s.minute) === 'free'));
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                  showOnlyFree 
                    ? 'bg-white border-slate-300 text-slate-600' 
                    : 'bg-amber-50 border-amber-300 text-amber-800'
                }`}
              >
                <Filter className="w-3 h-3" />
                {showOnlyFree ? (t.wizardShowBusyToo || t.wizardShowAll) : (t.wizardHideBusy || t.wizardShowOnlyFree)}
              </button>
            </div>

            {availabilityLoading && <p className="text-xs text-slate-500">{t.wizardCheckingCalendar || 'Checking calendar availability…'}</p>}
            {!showOnlyFree && !availabilityLoading && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {t.wizardBusyPickHint || 'Busy times are shown in orange with what takes them. You can tap them to offer them anyway.'}
              </p>
            )}
            {/* Time Slots Grid — tap a slot to toggle it, or press & hold then drag to select a range (like picking multiple photos) */}
            <div
              className="border rounded-lg overflow-hidden max-h-64 overflow-y-auto"
              onPointerMove={handleGridPointerMove}
              onPointerUp={handleGridPointerUp}
              onPointerCancel={handleGridPointerCancel}
              onPointerLeave={handleGridPointerCancel}
            >
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-1 p-2" style={{ touchAction: dragActive ? 'none' : 'auto' }}>
                {HOURS.map(hour => (
                  [0, 30].map(minute => {
                    const state = slotState(hour, minute);
                    const busy = state === 'busy';
                    const blockers = busy ? busyEventsFor(hour, minute) : [];
                    const selected = selectedSlots.some(s => s.hour === hour && s.minute === minute);
                    const pickable = state === 'free' || (busy && !showOnlyFree);

                    // Past / Shabbat times are never offered; busy ones only in "show all".
                    if (state === 'closed') return null;
                    if (busy && showOnlyFree) return null;

                    return (
                      <button
                        key={`${hour}-${minute}`}
                        data-slot-cell="true"
                        data-hour={hour}
                        data-minute={minute}
                        onPointerDown={(e) => handleSlotPointerDown(e, hour, minute, pickable)}
                        onKeyDown={(e) => {
                          // Keyboard activation (Enter/Space) never fires the
                          // pointer events the drag-to-paint logic relies on —
                          // toggle directly so keyboard users can still select a slot.
                          if (!pickable) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleSlot(hour, minute);
                          }
                        }}
                        title={blockers.length ? blockers.map(b => b.title).join(', ') : undefined}
                        aria-pressed={selected}
                        className={`flex items-center justify-center min-w-0 overflow-hidden px-2 py-2.5 rounded-lg text-xs font-medium border transition select-none ${
                          busy
                            ? selected
                              ? 'bg-amber-500 text-white border-amber-600 shadow-sm'
                              : 'bg-amber-50 border-amber-300 text-amber-800 hover:border-amber-500'
                            : selected
                              ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-blue-400 hover:bg-blue-50'
                        }`}
                        disabled={!pickable}
                      >
                        <span className={`flex items-center gap-1 ${busy ? 'w-full min-w-0' : ''}`}>
                          {busy ? (
                            <span className="flex flex-col items-center leading-tight w-full min-w-0">
                              <span className="flex items-center gap-1">{selected && <Check className="w-3 h-3" />}{formatTimeDisplay(hour, minute)}</span>
                              <span dir="auto" className="block w-full text-center text-[10px] truncate">{blockers[0]?.title || t.wizardBusySlot}</span>
                            </span>
                          ) : selected ? (
                            <><Check className="w-3 h-3" /> {formatTimeDisplay(hour, minute)}</>
                          ) : (
                            formatTimeDisplay(hour, minute)
                          )}
                        </span>
                      </button>
                    );
                  })
                ))}
              </div>
            </div>

            {/* Why is the day taken? Lists what fills it, Google Calendar events
                included, since those don't appear in CalendAI's own day view. */}
            {!availabilityLoading && busyEvents.length > 0 && (
              <div className="text-xs">
                <button
                  type="button"
                  onClick={() => setShowBusyList(v => !v)}
                  className="text-blue-600 hover:underline"
                >
                  {isRTL ? `מה תופס את היום הזה? (${busyEvents.length})` : `What fills this day? (${busyEvents.length})`}
                </button>
                {showBusyList && (
                  <ul className="mt-2 space-y-1 bg-slate-50 border border-slate-200 rounded-lg p-2 max-h-40 overflow-y-auto">
                    {busyEvents.map((ev, i) => (
                      <li key={i} className="flex items-center justify-between gap-2">
                        <span className="truncate text-slate-700">{ev.title || t.wizardBusySlot}</span>
                        <span className="shrink-0 text-slate-500 tabular-nums" dir="ltr">
                          {formatMinutes(ev.startMinutes)}–{formatMinutes(ev.endMinutes)}
                          {ev.source === 'google' && <span className="ms-1 px-1 rounded bg-white border border-slate-200 text-[10px]">Google</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Pick a time by hand: any minute (17:15) and any length */}
            <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-2">
              <div className="text-sm font-semibold text-slate-700 flex items-center gap-1.5"><Clock className="w-4 h-4 text-blue-500" /> {t.wizardManualTitle || (isRTL ? 'או בחר שעה ידנית' : 'Or pick a time yourself')}</div>
              <div className="flex items-end gap-2 flex-wrap">
                <label className="text-xs text-slate-600 flex flex-col gap-1">
                  {isRTL ? 'מ-' : 'From'}
                  <input type="time" step="300" value={manualStart} dir="ltr"
                    onChange={e => { setManualStart(e.target.value); setManualNote(""); const s = timeInputToMinutes(e.target.value); if (s !== null && !manualEnd) setManualEnd(minutesToTimeInput(Math.min(s + duration, 1439))); }}
                    className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-sm text-slate-800" />
                </label>
                <label className="text-xs text-slate-600 flex flex-col gap-1">
                  {isRTL ? 'עד' : 'To'}
                  <input type="time" step="300" value={manualEnd} dir="ltr"
                    onChange={e => { setManualEnd(e.target.value); setManualNote(""); }}
                    className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-sm text-slate-800" />
                </label>
                <button type="button" onClick={addManualSlot} disabled={!manualStart || availabilityLoading}
                  className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300">
                  <Plus className="w-4 h-4" /> {isRTL ? 'הוסף' : 'Add'}
                </button>
                {manualStart && rangeDuration(manualStart, manualEnd) && (
                  <span className="text-xs text-slate-500 pb-2">{formatLength(rangeDuration(manualStart, manualEnd))}</span>
                )}
              </div>
              {manualNote && <p className="text-xs text-amber-800">{manualNote}</p>}
            </div>

            {/* What the link will offer */}
            {sortedSelected.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {sortedSelected.map(s => {
                  const busy = slotState(s.hour, s.minute) === 'busy';
                  return (
                    <span key={`${s.hour}-${s.minute}`} className={`inline-flex items-center gap-1 ps-2.5 pe-1 py-1 rounded-full text-xs font-medium border ${busy ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-blue-50 border-blue-200 text-blue-800'}`}>
                      <span dir="ltr" className="tabular-nums">{formatRange(s)}</span>
                      <button type="button" aria-label={isRTL ? 'הסר' : 'Remove'} onClick={() => removeSlot(s.hour, s.minute)} className="p-0.5 rounded-full hover:bg-white/80"><X className="w-3 h-3" /></button>
                    </span>
                  );
                })}
              </div>
            )}

            {/* Selected Count */}
            <div className="text-xs text-slate-500 text-center">
              {selectedSlots.length > 0
                ? `${selectedSlots.length} ${t.wizardSelectSlots || 'slots selected'} (${formatLength(duration)})${busySelections().length ? ` · ${busySelections().length} ${t.wizardBusyCount || 'busy in your calendar'}` : ''}`
                : (t.wizardLongPressHint || (isRTL ? 'טיפ: לחיצה ארוכה + החלקה בוחרת כמה זמנים בבת אחת' : 'Tip: press & hold, then drag to select multiple times at once'))}
            </div>

            {error && (
              <div className="flex items-center gap-2 text-red-600 text-sm bg-red-50 p-3 rounded-lg border border-red-200">
                <span>{error}</span>
              </div>
            )}

            {/* "Are you sure?" when busy calendar times were picked */}
            {confirmBusy && (
              <div role="alertdialog" aria-modal="true" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onClick={() => setConfirmBusy(null)}>
                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4" dir={isRTL ? 'rtl' : 'ltr'} onClick={e => e.stopPropagation()}>
                  <div className="text-center">
                    <div className="text-3xl mb-1">⚠️</div>
                    <h3 className="text-base font-bold text-slate-800">{t.wizardBusyConfirmTitle || 'You picked times that are busy in your calendar'}</h3>
                    <p className="text-sm text-slate-600 mt-1">{t.wizardBusyConfirmText || 'The guest will be able to book them. Are you sure?'}</p>
                  </div>
                  <ul className="bg-amber-50 border border-amber-200 rounded-lg p-2 text-sm space-y-1 max-h-40 overflow-y-auto">
                    {confirmBusy.map(s => (
                      <li key={`${s.hour}-${s.minute}`} className="flex items-center justify-between gap-2">
                        <span className="tabular-nums font-medium text-amber-900" dir="ltr">{formatTimeDisplay(s.hour, s.minute)}</span>
                        <span dir="auto" className="truncate text-amber-800">{s.titles.join(', ') || t.wizardBusySlot}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-col gap-2">
                    <button onClick={() => createLink(confirmBusy)} className="w-full bg-amber-500 hover:bg-amber-600 text-white px-4 py-2.5 rounded-lg font-medium text-sm">
                      {t.wizardBusyConfirmYes || 'Yes, offer them too'}
                    </button>
                    <button onClick={() => setConfirmBusy(null)} className="w-full bg-white border border-slate-300 text-slate-700 px-4 py-2.5 rounded-lg font-medium text-sm hover:bg-slate-50">
                      {t.wizardBusyConfirmBack || 'Back to choosing'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Navigation */}
            <div className="flex items-center justify-between pt-2">
              <button
                onClick={() => setStep(1)}
                className="flex items-center gap-1 text-sm text-slate-600 hover:text-slate-800 px-4 py-2 rounded-lg hover:bg-slate-50 transition"
              >
                {isRTL ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />} {t.cancel}
              </button>
              <button
                onClick={handleCreateLink}
                disabled={selectedSlots.length === 0 || linkCreating}
                className="flex items-center gap-2 bg-green-600 hover:bg-green-700 text-white px-6 py-2.5 rounded-lg font-medium transition disabled:bg-green-400 disabled:cursor-not-allowed"
              >
                {linkCreating ? (
                  <><Loader2 className="w-4 h-4 animate-spin" /> {t.wizardCreatingLink}</>
                ) : (
                  <><Share2 className="w-4 h-4" /> {t.wizardCreateLink}</>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Share Link */}
        {step === 3 && (
          <div className="p-6 space-y-6">
            {/* Success indicator */}
            <div className="text-center">
              <div className="w-14 h-14 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-3">
                <Check className="w-7 h-7 text-green-600" />
              </div>
              <h3 className="text-lg font-bold text-slate-800">{t.wizardStep3Title}</h3>
              <p className="text-sm text-slate-500 mt-1">{t.wizardStep3Desc}</p>
            </div>

            {/* Booking details summary */}
            <div className="bg-slate-50 rounded-lg p-4 border border-slate-200 space-y-2">
              <div className="flex items-center gap-2 text-sm">
                <Calendar className="w-4 h-4 text-blue-500" />
                <span className="font-medium text-slate-700">
                  {selectedDate} · {formatLength(duration)}
                </span>
              </div>
              <div className="flex items-center gap-2 text-sm">
                <Clock className="w-4 h-4 text-blue-500" />
                <span className="text-slate-600">
                  <span dir="ltr" className="tabular-nums">{sortedSelected.map(formatRange).join(', ')}</span>
                </span>
              </div>
              {offeredBusy.length > 0 && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  ⚠️ {t.wizardBusyOffered || 'This link also offers times that are busy in your calendar:'}{' '}
                  <span dir="ltr" className="tabular-nums">{offeredBusy.map(s => formatTimeDisplay(s.hour, s.minute)).join(', ')}</span>
                </div>
              )}
              {subject && (
                <div className="text-sm text-slate-600">
                  <span className="font-medium">{t.wizardSubject}</span> {subject}
                </div>
              )}
            </div>

            {/* Link display */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <label className="block text-xs font-medium text-slate-500 mb-1">{t.shareBookingLinkLabel}</label>
              <div className="text-sm text-slate-800 font-mono break-all bg-white p-2 rounded border border-slate-200" dir="ltr">
                {bookingLink}
              </div>
            </div>

            {/* Share Buttons */}
            <div className="space-y-3">
              <button
                onClick={handleCopyLink}
                className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-3 rounded-lg font-medium transition text-sm"
              >
                {linkCopied ? (
                  <><Check className="w-4 h-4" /> {t.wizardLinkCopied}</>
                ) : (
                  <><Copy className="w-4 h-4" /> {t.wizardCopyLink}</>
                )}
              </button>

              <button
                onClick={handleWhatsAppShare}
                className="w-full flex items-center justify-center gap-2 bg-green-500 hover:bg-green-600 text-white px-4 py-3 rounded-lg font-medium transition text-sm"
              >
                <MessageSquare className="w-4 h-4" /> {t.wizardWhatsApp}
              </button>

              <button
                onClick={handleEmailShare}
                className="w-full flex items-center justify-center gap-2 bg-red-500 hover:bg-red-600 text-white px-4 py-3 rounded-lg font-medium transition text-sm"
              >
                <Mail className="w-4 h-4" /> {t.wizardEmail}
              </button>
            </div>

            {/* Close button */}
            <div className="flex justify-center pt-2">
              <button
                onClick={onClose}
                className="text-sm text-slate-500 hover:text-slate-700 px-6 py-2 rounded-lg hover:bg-slate-50 transition"
              >
                {t.wizardClose}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
