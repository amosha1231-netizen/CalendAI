import React, { useState, useEffect } from "react";
import { Calendar, Clock, Loader2, Check, X, Sparkles, ExternalLink, Mail, Phone, MessageSquare, Users } from "lucide-react";
import MeetLinkCard from "./MeetLinkCard";
import DeclineBox from "./DeclineBox";
import ShabbatGate from "./ShabbatGate";
import { getUserTimeZone, isValidTimeZone, zonedTimeToDate, formatUtcOffset } from "../utils/userLocation";
import { detectContact } from "../utils/contactDetect";

const API_BASE = import.meta.env.VITE_API_URL || "";

const DAY_NAMES_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_NAMES_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

function isValidEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export default function GuestBookingView(props) {
  return (
    <ShabbatGate t={props.t} lang={props.lang}>
      <GuestBookingViewScreen {...props} />
    </ShabbatGate>
  );
}

function GuestBookingViewScreen({ bookingId, lang, t, onClose }) {
  const [booking, setBooking] = useState(null);
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [closedInfo, setClosedInfo] = useState(null); // why the link no longer takes answers
  // One-on-one links: the guest can mark one time (booked right away) or
  // several (the host then picks one of them). Positions in `slots`.
  const [picks, setPicks] = useState([]);
  const selectedSlotIndex = picks.length === 1 ? picks[0] : null;
  const [hostPicksResult, setHostPicksResult] = useState(null);
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  // Multi-slot links ask for one field — email or phone — and tell them apart.
  const [guestContact, setGuestContact] = useState("");
  const [guestNotes, setGuestNotes] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [calendarSyncWarning, setCalendarSyncWarning] = useState("");
  const [meetLink, setMeetLink] = useState("");
  // Group links: everyone marks all the times that work for them.
  const [group, setGroup] = useState(null);
  const [groupPicks, setGroupPicks] = useState([]); // positions in `slots`
  const [groupResult, setGroupResult] = useState(null);
  const [declined, setDeclined] = useState(false); // told the sender none of the times suit
  const [pendingHost, setPendingHost] = useState(null); // someone already answered with several times

  const isRTL = lang === 'he';
  const dayNames = lang === 'he' ? DAY_NAMES_HE : DAY_NAMES_EN;

  useEffect(() => {
    if (!bookingId) return;
    const fetchBooking = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/booking/${bookingId}`);
        const data = await res.json();
        if (!res.ok) {
          if (data && data.code) setClosedInfo({ code: data.code, hostName: data.hostName, subject: data.subject });
          throw new Error(data.error || "Booking not found");
        }
        setBooking(data.booking);
        setSlots(Array.isArray(data.slots) ? data.slots : []);
        setGroup(data.group || null);
        setPendingHost(data.pendingHost || null);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };
    fetchBooking();
  }, [bookingId]);

  // Slot times are wall-clock times in the host's zone. When the guest is in
  // another zone and the booking has a real date, show them in the guest's zone.
  const guestTimeZone = getUserTimeZone();
  const hostTimeZone = booking?.hostTimezone;
  const showInGuestZone = !!(booking?.date && isValidTimeZone(hostTimeZone) && hostTimeZone !== guestTimeZone);
  const locale = lang === 'he' ? 'he-IL' : lang === 'fr' ? 'fr-FR' : lang === 'es' ? 'es-ES' : 'en-US';

  // A slot can carry its own date (links offering several days); older links use the booking's.
  function slotInstant(hour, minute, date = booking?.date) {
    return date ? zonedTimeToDate(date, hour, minute, hostTimeZone || guestTimeZone) : null;
  }

  function formatTimeDisplay(hour, minute, date) {
    const hour12 = lang === 'en';
    if (showInGuestZone) {
      const instant = slotInstant(hour, minute, date || booking?.date);
      if (instant) {
        return new Intl.DateTimeFormat(locale, { timeZone: guestTimeZone, hour: '2-digit', minute: '2-digit', hour12 }).format(instant);
      }
    }
    if (!hour12) return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    const h12 = hour % 12 || 12;
    const ampm = hour >= 12 ? 'PM' : 'AM';
    return `${String(h12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${ampm}`;
  }

  // "10:00 AM" / "10:00" → displayed in the guest's format and zone.
  function formatTimeString(value) {
    const match = String(value || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (!match) return value;
    let hour = parseInt(match[1], 10);
    const minute = parseInt(match[2], 10);
    if (match[3]) {
      const pm = match[3].toUpperCase() === 'PM';
      if (pm && hour !== 12) hour += 12;
      if (!pm && hour === 12) hour = 0;
    }
    return formatTimeDisplay(hour, minute);
  }

  function formatBookingDate() {
    if (!booking?.date) {
      return `${getDayDisplayName(booking?.day)} · ${getDayDate(booking?.day)} ${getMonthName(booking?.day)}`;
    }
    // Use the first time on offer so a meeting that falls on another calendar
    // day in the guest's zone shows that day.
    const first = booking.isLocked ? null : slots[selectedSlotIndex ?? 0];
    const lockedMatch = String(booking.startTime || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    let instant = null;
    if (first) instant = slotInstant(first.hour, first.minute, first.date || booking.date);
    else if (lockedMatch) {
      let h = parseInt(lockedMatch[1], 10);
      if (lockedMatch[3]) { const pm = lockedMatch[3].toUpperCase() === 'PM'; if (pm && h !== 12) h += 12; if (!pm && h === 12) h = 0; }
      instant = slotInstant(h, parseInt(lockedMatch[2], 10));
    }
    if (!instant) instant = slotInstant(12, 0);
    if (!instant) return booking.date;
    return new Intl.DateTimeFormat(locale, {
      timeZone: showInGuestZone ? guestTimeZone : (hostTimeZone || guestTimeZone),
      weekday: 'long', day: 'numeric', month: 'long'
    }).format(instant);
  }

  const timeZoneNote = showInGuestZone
    ? (t.guestTimezoneNote || 'Times are shown in your time zone') + ` (${guestTimeZone.split('/').pop().replace(/_/g, ' ')}, ${formatUtcOffset(guestTimeZone)})`
    : '';

  function getDayDisplayName(dayKey) {
    const dayIndex = DAY_NAMES_EN.indexOf(dayKey);
    if (dayIndex === -1) return dayKey;
    return dayNames[dayIndex];
  }

  function getDayDate(dayKey) {
    const dayIndex = DAY_NAMES_EN.indexOf(dayKey);
    if (dayIndex === -1) return '';
    const today = new Date();
    const currentDay = today.getDay();
    let diff = dayIndex - currentDay;
    if (diff < 0) diff += 7;
    const date = new Date(today);
    date.setDate(today.getDate() + diff);
    return date.getDate();
  }

  function getMonthName(dayKey) {
    const dayIndex = DAY_NAMES_EN.indexOf(dayKey);
    if (dayIndex === -1) return '';
    const today = new Date();
    const currentDay = today.getDay();
    let diff = dayIndex - currentDay;
    if (diff < 0) diff += 7;
    const date = new Date(today);
    date.setDate(today.getDate() + diff);
    const monthNames = lang === 'he'
      ? ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
      : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return monthNames[date.getMonth()];
  }

  // Get the display name for meeting types
  function getMeetingTypeDisplay(typeId) {
    if (!typeId) return t.wizardSubject || 'Meeting';
    const meetingLabels = {
      'quick': t.bookingQuickChat || 'Quick Chat',
      'standard': t.bookingStandard || 'Standard Meeting',
      'consultation': t.bookingConsultation || 'Consultation'
    };
    return meetingLabels[typeId] || typeId;
  }

  // Group offered times by day when the host offered several days.
  const slotGroups = (() => {
    const indexed = slots.map((slot, index) => ({ slot, index }));
    if (!slots.some(s => s.date)) return [{ key: 'all', label: '', items: indexed }];
    const groups = [];
    for (const item of indexed) {
      const date = item.slot.date || booking?.date || '';
      let group = groups.find(g => g.key === date);
      if (!group) {
        const instant = slotInstant(12, 0, date);
        const label = instant
          ? new Intl.DateTimeFormat(locale, { timeZone: hostTimeZone || guestTimeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(instant)
          : date;
        group = { key: date, label, items: [] };
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  })();

  // Google Calendar "add event" link for the picked time (works without CalendAI).
  const addToCalendarUrl = (() => {
    if (!booking || booking.isLocked || selectedSlotIndex === null || !slots[selectedSlotIndex]) return '';
    const slot = slots[selectedSlotIndex];
    const start = slotInstant(slot.hour, slot.minute, slot.date || booking.date);
    if (!start) return '';
    const end = new Date(start.getTime() + Number(booking.duration || 30) * 60000);
    const fmt = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const text = `${booking.subject || 'Meeting'}${booking.hostName ? ` · ${booking.hostName}` : ''}`;
    const details = meetLink ? `Google Meet: ${meetLink}\n\nCalendAI` : 'CalendAI';
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(text)}&dates=${fmt(start)}/${fmt(end)}&details=${encodeURIComponent(details)}${meetLink ? `&location=${encodeURIComponent(meetLink)}` : ''}`;
  })();

  const handleConfirm = async () => {
    if (!guestName.trim()) return;
    setConfirming(true);
    setConfirmError("");

    // For locked bookings, we don't need a slotIndex - the backend uses startTime/endTime directly
    const isLocked = booking?.isLocked;
    
    try {
      const res = await fetch(`${API_BASE}/api/booking/${bookingId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // For locked bookings, slotIndex is ignored by backend (it uses booking.startTime/endTime)
          // For multi-slot, we need slotIndex
          // Each slot carries its index into the link's full list (some may have dropped off).
          slotIndex: isLocked ? 0 : (selectedSlotIndex !== null ? (slots[selectedSlotIndex]?.index ?? selectedSlotIndex) : undefined),
          guestName: guestName.trim(),
          ...(isLocked
            ? { guestEmail: guestEmail.trim(), guestPhone: guestPhone.trim() }
            : {
                guestEmail: detectContact(guestContact).type === 'email' ? guestContact.trim() : '',
                guestPhone: detectContact(guestContact).type === 'phone' ? guestContact.trim() : ''
              }),
          guestNotes: guestNotes.trim()
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Confirmation failed");
      if (data.googleCalendar && !data.googleCalendar.success) {
        setCalendarSyncWarning(lang === 'he'
          ? 'הפגישה נשמרה ב‑CalendAI, אך הסנכרון ליומן Google נכשל. יש לבדוק את החיבור ולסנכרן מחדש.'
          : 'The meeting was saved in CalendAI, but Google Calendar sync failed. Check the calendar connection and sync again.');
      }
      setMeetLink(data.googleCalendar?.meetLink || "");
      setConfirmed(true);
    } catch (err) {
      setConfirmError(err.message);
    } finally {
      setConfirming(false);
    }
  };

  const handleGroupRespond = async () => {
    if (!guestName.trim() || !groupPicks.length) return;
    setConfirming(true);
    setConfirmError("");
    const kind = detectContact(guestContact).type;
    try {
      const res = await fetch(`${API_BASE}/api/booking/${bookingId}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guestName: guestName.trim(),
          guestEmail: kind === 'email' ? guestContact.trim() : '',
          guestPhone: kind === 'phone' ? guestContact.trim() : '',
          slotIndexes: groupPicks.map(i => slots[i]?.index ?? i)
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save your answer");
      setGroupResult(data);
    } catch (err) {
      setConfirmError(err.message);
    } finally {
      setConfirming(false);
    }
  };

  // Several times marked on a one-on-one link: the host chooses one of them.
  const handleRespondMany = async () => {
    if (!guestName.trim() || picks.length < 2) return;
    setConfirming(true);
    setConfirmError("");
    const kind = detectContact(guestContact).type;
    try {
      const res = await fetch(`${API_BASE}/api/booking/${bookingId}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guestName: guestName.trim(),
          guestEmail: kind === 'email' ? guestContact.trim() : '',
          guestPhone: kind === 'phone' ? guestContact.trim() : '',
          guestNotes: guestNotes.trim(),
          slotIndexes: picks.map(i => slots[i]?.index ?? i)
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save your answer");
      setHostPicksResult(data);
    } catch (err) {
      setConfirmError(err.message);
    } finally {
      setConfirming(false);
    }
  };

  // Loading state
  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="bg-white rounded-2xl shadow-xl p-8 text-center max-w-sm w-full">
          <Loader2 className="w-8 h-8 text-blue-600 animate-spin mx-auto mb-4" />
          <p className="text-slate-600">{t.bookingAiFinderLoading || 'Loading...'}</p>
        </div>
      </div>
    );
  }

  // The link was already used (or is being confirmed right now): say so plainly.
  if (error && closedInfo) {
    const host = closedInfo.hostName || (isRTL ? 'מי ששלח/ה את הקישור' : 'the person who sent the link');
    const busy = closedInfo.code === 'processing';
    const closedByHost = closedInfo.code === 'cancelled';
    const group = (closedInfo.groupSize || 1) > 1;
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="bg-white rounded-2xl shadow-xl p-8 text-center max-w-sm w-full">
          <div className="w-14 h-14 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <Clock className="w-7 h-7 text-amber-600" />
          </div>
          <h3 className="text-lg font-bold text-slate-800 mb-2">
            {busy
              ? (isRTL ? 'מישהו בדיוק קובע זמן בקישור הזה' : 'Someone is booking this link right now')
              : closedByHost
                ? (isRTL ? 'הקישור הזה נסגר' : 'This link was closed')
                : (isRTL ? 'הפגישה בקישור הזה כבר נקבעה' : 'This meeting is already set')}
          </h3>
          <p className="text-sm text-slate-600 mb-5">
            {busy
              ? (isRTL ? 'נסו לרענן את הדף בעוד כמה שניות.' : 'Try refreshing in a few seconds.')
              : closedByHost
                ? (isRTL ? `${host} סגר/ה את הקישור. אם עדיין רוצים להיפגש, בקשו קישור חדש.` : `${host} closed this link. If you still want to meet, ask for a new link.`)
              : group
                ? (isRTL
                    ? `${closedInfo.subject ? `"${closedInfo.subject}" ` : 'הפגישה '}כבר נקבע/ה על ידי ${host}. הפרטים נשלחו למי שענה. אם לא קיבלת אותם, פנה/י ל-${host}.`
                    : `${closedInfo.subject ? `"${closedInfo.subject}" ` : 'The meeting '}was already set by ${host}. Everyone who answered got the details. If you didn't, ask ${host}.`)
              : (isRTL
                  ? `${closedInfo.subject ? `"${closedInfo.subject}" ` : ''}כבר נקבע/ה, כי מישהו אחר בחר זמן לפניך. הקישור מיועד לאדם אחד. אם גם את/ה רוצה להיפגש, בקש/י מ-${host} קישור חדש.`
                  : `${closedInfo.subject ? `"${closedInfo.subject}" ` : 'It '}was already booked: someone picked a time before you. This link is for one person. If you want to meet too, ask ${host} for a new link.`)}
          </p>
          {busy ? (
            <button onClick={() => { try { window.location.reload(); } catch (e) {} }}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white px-5 py-3 rounded-xl text-sm font-semibold mb-3">
              {isRTL ? 'רענון' : 'Refresh'}
            </button>
          ) : (
            <a href="https://www.calendai.org" target="_blank" rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-5 py-3 rounded-xl text-sm font-semibold mb-3">
              <Sparkles className="w-4 h-4" />
              {isRTL ? 'לתאם פגישות משלך ב‑CalendAI' : 'Schedule your own meetings with CalendAI'}
            </a>
          )}
          <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700 font-medium">
            {t.bookingClose || 'Close'}
          </button>
        </div>
      </div>
    );
  }

  // Error state
  if (error) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="bg-white rounded-2xl shadow-xl p-8 text-center max-w-sm w-full">
          <div className="w-14 h-14 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <X className="w-7 h-7 text-red-500" />
          </div>
          <h3 className="text-lg font-bold text-slate-800 mb-2">{t.bookingSlotUnavailable || 'Booking Error'}</h3>
          <p className="text-sm text-slate-500 mb-4">{error}</p>
          <button onClick={onClose} className="text-sm text-blue-600 hover:text-blue-800 font-medium">
            {t.bookingClose || 'Close'}
          </button>
        </div>
      </div>
    );
  }

  // ── LOCKED BOOKING VIEW (single exact time, no slot selection) ──
  if (booking?.isLocked && booking?.startTime && booking?.endTime) {
    // Already confirmed
    if (confirmed) {
      return (
        <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
          <div className="bg-white rounded-2xl shadow-xl p-8 text-center max-w-md w-full">
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <Check className="w-8 h-8 text-green-600" />
            </div>
            <h3 className="text-xl font-bold text-slate-800 mb-2">{t.bookingSuccessTitle || t.guestViewSuccess}</h3>
            <p className="text-sm text-slate-500 mb-6">{t.bookingSuccessDesc || t.guestViewSuccessDesc}</p>
            {calendarSyncWarning && <p role="status" className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4">{calendarSyncWarning}</p>}
            <MeetLinkCard link={meetLink} lang={lang} className="mb-4" />

            {/* Meeting Details */}
            <div className="bg-slate-50 rounded-lg p-4 border border-slate-200 mb-6 text-right">
              <p className="font-bold text-slate-800 mb-2">{getMeetingTypeDisplay(booking.meetingType)}</p>
              <div className="flex items-center gap-2 text-sm mb-1">
                <Calendar className="w-4 h-4 text-blue-500" />
                <span className="font-medium text-slate-700">
                  {formatBookingDate()}
                </span>
              </div>
              <div className="flex items-center gap-2 text-sm text-slate-600 mb-1">
                <Clock className="w-4 h-4 text-blue-500" />
                <span>{formatTimeString(booking.startTime)} – {formatTimeString(booking.endTime)} · {booking.duration} {t.wizardDurationMinutes || 'min'}</span>
              </div>
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <span className="font-medium">{t.wizardSubject}:</span> {booking.subject}
              </div>
            </div>

            {/* Referral Banner */}
            <div className="bg-gradient-to-br from-indigo-50 to-blue-50 border border-indigo-200 rounded-xl p-5 mb-6">
              <div className="flex items-center gap-2 mb-2">
                <Sparkles className="w-5 h-5 text-indigo-500" />
                <span className="text-sm font-bold text-indigo-800">{t.referralBannerTitle || t.referralBannerSubtitle || 'Want to manage your time with AI too?'}</span>
              </div>
              <p className="text-xs text-indigo-600 mb-3">{t.referralBannerDesc || 'Join CalendAI and start getting the most out of your time!'}</p>
              <a
                href="https://www.calendai.org"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-lg text-sm font-semibold transition shadow-md"
              >
                <Sparkles className="w-4 h-4" />
                {t.referralBannerButton || 'Start Free'}
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700 font-medium">
              {t.bookingClose || 'Close'}
            </button>
          </div>
        </div>
      );
    }

    // Main locked booking view - show meeting card + guest details form
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg">
          {/* Header */}
          <div className="p-6 border-b">
            <div className="flex items-center gap-3 mb-1">
              <Calendar className="w-6 h-6 text-blue-600" />
              <h2 className="text-xl font-bold text-slate-800">
                {getMeetingTypeDisplay(booking.meetingType)}
              </h2>
            </div>
            <p className="text-sm text-slate-500 mt-1">
              {booking.hostName ? (
                <>{t.guestViewSubtitle?.replace('{hostName}', booking.hostName) || `Schedule a meeting with ${booking.hostName}`}</>
              ) : (
                t.guestViewSubtitle || 'Confirm your meeting time'
              )}
            </p>
          </div>

          <div className="p-6 space-y-5">
            {/* Locked Meeting Time Card */}
            <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-blue-800 mb-4 text-center">
                {t.guestViewMeetingDetails || 'Meeting Details'}
              </h3>
              
              {/* Subject / Meeting type */}
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 bg-blue-100 rounded-full flex items-center justify-center">
                  <Calendar className="w-5 h-5 text-blue-600" />
                </div>
                <div>
                  <p className="text-sm text-slate-500">{t.wizardSubject || 'Subject'}</p>
                  <p className="font-semibold text-slate-800">{booking.subject || getMeetingTypeDisplay(booking.meetingType)}</p>
                </div>
              </div>

              {/* Date */}
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 bg-blue-100 rounded-full flex items-center justify-center">
                  <Calendar className="w-5 h-5 text-blue-600" />
                </div>
                <div>
                  <p className="text-sm text-slate-500">{t.bookingDayPicker || 'Day'}</p>
                  <p className="font-semibold text-slate-800">
                    {formatBookingDate()}
                  </p>
                </div>
              </div>

              {/* Time */}
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-blue-100 rounded-full flex items-center justify-center">
                  <Clock className="w-5 h-5 text-blue-600" />
                </div>
                <div>
                  <p className="text-sm text-slate-500">{t.bookingDuration || 'Duration'}</p>
                  <p className="font-semibold text-slate-800">
                    {formatTimeString(booking.startTime)} – {formatTimeString(booking.endTime)} 
                    <span className="text-slate-500 font-normal"> · {booking.duration} {t.wizardDurationMinutes || 'min'}</span>
                  </p>
                </div>
              </div>
              {timeZoneNote && <p className="mt-3 text-xs text-blue-700 bg-blue-50 rounded-lg px-3 py-2">{timeZoneNote}</p>}
            </div>

            {/* Guest Details Form */}
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-700">{t.bookingDetailsTitle || 'Your Details'}</h3>

              {/* Name */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">{t.guestViewName || 'Your Name'} *</label>
                <input
                  type="text"
                  value={guestName}
                  onChange={e => setGuestName(e.target.value)}
                  placeholder={t.guestViewNamePlaceholder || 'Enter your name'}
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  dir={isRTL ? 'rtl' : 'ltr'}
                />
              </div>

              {/* Email */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">{t.bookingGuestEmail || 'Email'} *</label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="email"
                    value={guestEmail}
                    onChange={e => setGuestEmail(e.target.value)}
                    placeholder={t.bookingGuestEmailPlaceholder || 'Enter your email'}
                    className="w-full pl-10 pr-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    dir="ltr"
                  />
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  {t.bookingGuestEmailHint || (isRTL ? 'כדי שנוכל לשלוח לך ולמארח אישור פגישה במייל' : "So we can email both you and the host a confirmation")}
                </p>
              </div>

              {/* Phone */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">{t.bookingGuestPhone || 'Phone / WhatsApp'}</label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="tel"
                    value={guestPhone}
                    onChange={e => setGuestPhone(e.target.value)}
                    placeholder={t.bookingGuestPhonePlaceholder || 'Enter your phone number'}
                    className="w-full pl-10 pr-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    dir="ltr"
                  />
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">{t.bookingGuestNotes || 'Notes / Topic'}</label>
                <div className="relative">
                  <MessageSquare className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
                  <textarea
                    value={guestNotes}
                    onChange={e => setGuestNotes(e.target.value)}
                    placeholder={t.bookingGuestNotesPlaceholder || 'Enter a short description or topic'}
                    rows={2}
                    className="w-full pl-10 pr-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
                    dir={isRTL ? 'rtl' : 'ltr'}
                  />
                </div>
              </div>
            </div>

            {/* Error */}
            {confirmError && (
              <div className="flex items-center gap-2 text-sm text-red-600 bg-red-50 p-3 rounded-lg border border-red-200">
                <span>{confirmError}</span>
              </div>
            )}

            {/* Confirm Button */}
            <button
              onClick={handleConfirm}
              disabled={!guestName.trim() || !isValidEmail(guestEmail) || confirming}
              className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-xl font-semibold transition disabled:bg-blue-400 disabled:cursor-not-allowed shadow-lg"
            >
              {confirming ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> {t.guestViewConfirming || 'Confirming...'}</>
              ) : (
                <><Check className="w-5 h-5" /> {t.guestViewConfirm || 'Confirm Meeting'}</>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── GROUP LINK: mark every time that works ──
  if (booking && group) {
    const host = booking.hostName || (isRTL ? 'המארח' : 'The host');
    const shell = (children) => (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg">{children}</div>
      </div>
    );

    if (groupResult) {
      const booked = groupResult.state === 'booked';
      const noCommon = groupResult.state === 'no-common';
      const slot = groupResult.slot;
      const left = Math.max(0, (groupResult.groupSize || 0) - (groupResult.responded || 0));
      return shell(
        <div className="p-8 text-center">
          <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${noCommon ? 'bg-amber-100' : 'bg-green-100'}`}>
            {noCommon ? <Users className="w-8 h-8 text-amber-600" /> : <Check className="w-8 h-8 text-green-600" />}
          </div>
          <h3 className="text-xl font-bold text-slate-800 mb-2">
            {booked
              ? (isRTL ? 'נקבע! 🎉' : 'It’s set! 🎉')
              : noCommon
                ? (isRTL ? 'אין זמן שמתאים לכולם' : 'No time suits everyone')
                : (isRTL ? 'מעולה שאישרת! 🙌' : 'Thanks for answering! 🙌')}
          </h3>
          <p className="text-sm text-slate-600 mb-6">
            {booked
              ? (isRTL
                  ? `כולם ענו, והפגישה נקבעה ל${slot ? `${slotGroups.find(g => g.key === (slot.date || booking.date))?.label || ''} ${formatTimeDisplay(slot.hour, slot.minute, slot.date)}` : 'זמן שמתאים לכולם'}. ${detectContact(guestContact).type === 'email' ? 'הזמנה ליומן בדרך למייל שלך.' : ''}`
                  : `Everyone answered. It’s booked for ${slot ? `${slotGroups.find(g => g.key === (slot.date || booking.date))?.label || ''} ${formatTimeDisplay(slot.hour, slot.minute, slot.date)}` : 'a time that suits all'}. ${detectContact(guestContact).type === 'email' ? 'A calendar invite is on its way to your email.' : ''}`)
              : noCommon
                ? (isRTL ? `${host} קיבל/ה הודעה ויציע/תציע זמנים חדשים.` : `${host} has been told and will suggest new times.`)
                : (isRTL
                    ? `נחכה לאישור של שאר חברי הקבוצה (עוד ${left}). כשכולם יענו, נקבע את הזמן שמתאים לכולם${detectContact(guestContact).type === 'email' ? ' ותקבל/י הזמנה ליומן במייל' : ''}.`
                    : `We’ll wait for the rest of the group (${left} more). Once everyone answers we’ll book the time that suits all${detectContact(guestContact).type === 'email' ? ' and email you a calendar invite' : ''}.`)}
          </p>
          {booked && <MeetLinkCard link={groupResult.googleCalendar?.meetLink} lang={lang} className="mb-6" />}
          <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700 font-medium">{t.bookingClose || 'Close'}</button>
        </div>
      );
    }

    const togglePick = (i) => setGroupPicks(prev => (prev.includes(i) ? prev.filter(x => x !== i) : [...prev, i]));
    const answered = group.responded || 0;
    return shell(
      <>
        <div className="p-6 border-b">
          <div className="flex items-center gap-3 mb-1">
            <Users className="w-6 h-6 text-blue-600" />
            <h2 className="text-xl font-bold text-slate-800">{booking.subject}</h2>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            {isRTL ? `${host} מתאם/ת פגישה קבוצתית · ${booking.duration} דק׳` : `${host} is planning a group meeting · ${booking.duration} min`}
          </p>
          <div className="mt-3">
            <div className="flex justify-between text-xs text-slate-500 mb-1">
              <span>{isRTL ? `${answered} מתוך ${group.groupSize} כבר ענו` : `${answered} of ${group.groupSize} answered`}</span>
              {group.names && group.names.length > 0 && <span className="truncate max-w-[60%]">{group.names.join(', ')}</span>}
            </div>
            <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full bg-blue-600 rounded-full" style={{ width: `${Math.min(100, (answered / group.groupSize) * 100)}%` }} />
            </div>
          </div>
          {timeZoneNote && <p className="mt-2 text-xs text-blue-700 bg-blue-50 rounded-lg px-3 py-2">{timeZoneNote}</p>}
        </div>

        <div className="p-6 space-y-5">
          {slots.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-6">
              {group.noCommonTime
                ? (isRTL ? `לא נשאר זמן שמתאים לכולם. ${host} יציע/תציע זמנים חדשים.` : `No time suits everyone any more. ${host} will suggest new times.`)
                : (t.wizardNoSlotsAvailable || 'No available slots')}
            </p>
          ) : (
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">{isRTL ? 'סמנו את כל הזמנים שמתאימים לכם' : 'Mark every time that works for you'}</label>
              {answered > 0 && (
                <p className="text-xs text-slate-500 mb-3">{isRTL ? 'מוצגים רק זמנים שמתאימים לכל מי שכבר ענה.' : 'Only times that suit everyone who answered are shown.'}</p>
              )}
              {slotGroups.map(g => (
                <div key={g.key} className="mb-3">
                  {g.label && <p className="text-xs font-bold text-slate-500 mb-2">{g.label}</p>}
                  <div className="grid grid-cols-3 gap-2">
                    {g.items.map(({ slot, index }) => {
                      const on = groupPicks.includes(index);
                      return (
                        <button key={index} onClick={() => togglePick(index)} aria-pressed={on}
                          className={`flex items-center justify-center gap-1 px-2 py-3 rounded-xl text-sm font-medium border-2 transition ${on ? 'bg-blue-600 text-white border-blue-600 shadow-md' : 'bg-white text-slate-700 border-slate-200 hover:border-blue-400'}`}>
                          {on && <Check className="w-3.5 h-3.5" />}{formatTimeDisplay(slot.hour, slot.minute, slot.date)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {groupPicks.length > 0 && (
            <div className="space-y-4 border-t pt-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">{t.guestViewName || 'Your Name'} *</label>
                <input type="text" value={guestName} onChange={e => setGuestName(e.target.value)}
                  placeholder={t.guestViewNamePlaceholder || 'Enter your name'}
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  dir={isRTL ? 'rtl' : 'ltr'} />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">{isRTL ? 'מייל או טלפון' : 'Email or phone'} *</label>
                <input type="text" inputMode="email" autoComplete="email" value={guestContact} onChange={e => setGuestContact(e.target.value)}
                  placeholder={isRTL ? '050-1234567 או name@mail.com' : 'name@mail.com or phone'}
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  dir="ltr" />
                <p className="text-xs text-slate-400 mt-1">{isRTL ? 'כדי שתקבל/י את הזמן הסופי' : 'So you get the final time'}</p>
              </div>
            </div>
          )}

          {confirmError && (
            <div className="text-sm text-red-600 bg-red-50 p-3 rounded-lg border border-red-200">{confirmError}</div>
          )}

          <DeclineBox isRTL={isRTL} apiBase={API_BASE} bookingId={bookingId} initialName={guestName} initialContact={guestContact} onDone={() => setDeclined(true)} />

          <button onClick={handleGroupRespond}
            disabled={!groupPicks.length || !guestName.trim() || !detectContact(guestContact).type || confirming}
            className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-xl font-semibold transition disabled:bg-blue-400 disabled:cursor-not-allowed shadow-lg">
            {confirming
              ? <><Loader2 className="w-4 h-4 animate-spin" /> {t.guestViewConfirming || 'Saving...'}</>
              : <><Check className="w-5 h-5" /> {groupPicks.length
                  ? (isRTL ? `אישור (${groupPicks.length} זמנים)` : `Confirm (${groupPicks.length} times)`)
                  : (isRTL ? 'בחרו לפחות זמן אחד' : 'Pick at least one time')}</>}
          </button>
        </div>
      </>
    );
  }

  // ── "NONE OF THESE SUIT ME" sent ──
  if (declined) {
    const host = booking?.hostName || (isRTL ? 'מי ששלח/ה את הקישור' : 'the sender');
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="bg-white rounded-2xl shadow-xl p-8 text-center max-w-md w-full">
          <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <Check className="w-8 h-8 text-blue-600" />
          </div>
          <h3 className="text-xl font-bold text-slate-800 mb-2">{isRTL ? 'עדכנו אותו/ה' : 'We let them know'}</h3>
          <p className="text-sm text-slate-600 mb-6">
            {isRTL ? `${host} יראה שאף זמן לא התאים לך, ויוכל להציע זמנים חדשים.` : `${host} will see that none of the times suit you, and can suggest new ones.`}
          </p>
          <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700 font-medium">{t.bookingClose || 'Close'}</button>
        </div>
      </div>
    );
  }

  // ── ONE-ON-ONE, SEVERAL TIMES MARKED: waiting for the host to choose ──
  if (hostPicksResult || (pendingHost && !confirmed)) {
    const host = booking?.hostName || (isRTL ? 'המארח' : 'The host');
    const n = hostPicksResult ? picks.length : (pendingHost?.count || 0);
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="bg-white rounded-2xl shadow-xl p-8 text-center max-w-md w-full">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <Check className="w-8 h-8 text-green-600" />
          </div>
          <h3 className="text-xl font-bold text-slate-800 mb-2">
            {hostPicksResult ? (isRTL ? 'נשלח! 🙌' : 'Sent! 🙌') : (isRTL ? 'כבר ענו על הקישור הזה' : 'This link was already answered')}
          </h3>
          <p className="text-sm text-slate-600 mb-6">
            {isRTL
              ? `${host} קיבל/ה את ${n} הזמנים ${hostPicksResult ? 'שסימנת' : 'שסומנו'} ויבחר/תבחר אחד מהם.${hostPicksResult && detectContact(guestContact).type === 'email' ? ' כשייקבע, תקבל/י הזמנה ליומן במייל.' : ''}`
              : `${host} got the ${n} times ${hostPicksResult ? 'you marked' : 'that were marked'} and will choose one.${hostPicksResult && detectContact(guestContact).type === 'email' ? ' Once it is set, a calendar invite will reach your email.' : ''}`}
          </p>
          <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700 font-medium">{t.bookingClose || 'Close'}</button>
        </div>
      </div>
    );
  }

  // ── MULTI-SLOT LEGACY VIEW (same as before) ──
  
  // Confirmed state - Enhanced success screen
  if (confirmed) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="bg-white rounded-2xl shadow-xl p-8 text-center max-w-md w-full">
          {/* Success Icon */}
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <Check className="w-8 h-8 text-green-600" />
          </div>
          <h3 className="text-xl font-bold text-slate-800 mb-2">{t.bookingSuccessTitle || t.guestViewSuccess}</h3>
          <p className="text-sm text-slate-500 mb-6">{t.bookingSuccessDesc || t.guestViewSuccessDesc}</p>

          {/* Booking Details */}
          {booking && selectedSlotIndex !== null && slots[selectedSlotIndex] && (
            <div className="bg-slate-50 rounded-lg p-4 border border-slate-200 mb-6">
              <div className="flex items-center gap-2 text-sm mb-2">
                <Calendar className="w-4 h-4 text-blue-500" />
                <span className="font-medium text-slate-700">
                  {formatBookingDate()}
                </span>
              </div>
              <div className="flex items-center gap-2 text-sm text-slate-600 mb-2">
                <Clock className="w-4 h-4 text-blue-500" />
                <span>{formatTimeDisplay(slots[selectedSlotIndex].hour, slots[selectedSlotIndex].minute, slots[selectedSlotIndex].date)} · {booking.duration} {t.wizardDurationMinutes || 'min'}</span>
              </div>
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <span className="font-medium">{t.wizardSubject}:</span> {booking.subject}
              </div>
            </div>
          )}

          <MeetLinkCard link={meetLink} lang={lang} className="mb-4" />

          {/* Both sides get the details: the host is pinged and has it in their calendar;
              the guest saves it here (and gets a Google invite by email if they left one). */}
          {addToCalendarUrl && (
            <a
              href={addToCalendarUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-5 py-3 rounded-xl text-sm font-semibold transition shadow-md mb-3"
            >
              <Calendar className="w-4 h-4" />
              {isRTL ? 'הוסף ליומן שלי' : 'Add to my calendar'}
            </a>
          )}
          <p className="text-xs text-slate-500 mb-6">
            {isRTL
              ? `${booking?.hostName || 'המארח'} קיבל/ה הודעה, והפגישה כבר ביומן שלו/ה.${detectContact(guestContact).type === 'email' ? ' שלחנו לך הזמנה ליומן במייל.' : ''}`
              : `${booking?.hostName || 'The host'} has been notified and has it in their calendar.${detectContact(guestContact).type === 'email' ? ' A calendar invite is on its way to your email.' : ''}`}
          </p>

          {/* Referral Banner */}
          <div className="bg-gradient-to-br from-indigo-50 to-blue-50 border border-indigo-200 rounded-xl p-5 mb-6">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="w-5 h-5 text-indigo-500" />
              <span className="text-sm font-bold text-indigo-800">{t.referralBannerTitle || t.referralBannerSubtitle || 'Want to manage your time with AI too?'}</span>
            </div>
            <p className="text-xs text-indigo-600 mb-3">{t.referralBannerDesc || 'Join CalendAI and start getting the most out of your time!'}</p>
            <a
              href="https://www.calendai.org"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-lg text-sm font-semibold transition shadow-md"
            >
              <Sparkles className="w-4 h-4" />
              {t.referralBannerButton || 'Start Free'}
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700 font-medium">
            {t.bookingClose || 'Close'}
          </button>
        </div>
      </div>
    );
  }

  // Main booking view (multi-slot)
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg">
        {/* Header */}
        <div className="p-6 border-b">
          <div className="flex items-center gap-3 mb-1">
            <Calendar className="w-6 h-6 text-blue-600" />
            <h2 className="text-xl font-bold text-slate-800">
              {booking?.subject ? (
                <>{t.guestViewTitle || 'Pick a Time'} · {booking.subject}</>
              ) : (
                t.guestViewTitle || 'Pick a Time'
              )}
            </h2>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            {booking?.hostName ? (
              <>{t.guestViewSubtitle?.replace('{hostName}', booking.hostName) || `Schedule a meeting with ${booking.hostName}`}</>
            ) : (
              t.guestViewSubtitle || 'Select a time slot below'
            )}
          </p>
          {booking && (
            <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
              <Clock className="w-3 h-3" />
              <span>{booking.duration} {t.wizardDurationMinutes || 'min'}</span>
              {slotGroups.length <= 1 && (<>
                <span className="mx-1">·</span>
                <span>{formatBookingDate()}</span>
              </>)}
            </div>
          )}
          {timeZoneNote && <p className="mt-2 text-xs text-blue-700 bg-blue-50 rounded-lg px-3 py-2">{timeZoneNote}</p>}
        </div>

        <div className="p-6 space-y-5">
          {/* Available Slots */}
          {slots.length === 0 ? (
            <div className="text-center py-8">
              <p className="text-slate-500 text-sm">{t.wizardNoSlotsAvailable || 'No available slots'}</p>
            </div>
          ) : (
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                {t.guestViewSelectSlot || 'Select a time slot'}
              </label>
              <p className="text-xs text-slate-500 mb-3">
                {isRTL
                  ? 'אפשר לסמן זמן אחד, או כמה זמנים שמתאימים לך (גם בימים שונים) ואז המארח יבחר אחד מהם.'
                  : 'Mark one time, or several that work for you (on different days too) and the host will choose one.'}
              </p>
              {slotGroups.map(group => (
              <div key={group.key} className="mb-3">
              {group.label && <p className="text-xs font-bold text-slate-500 mb-2">{group.label}</p>}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {group.items.map(({ slot, index }) => {
                  const isSelected = picks.includes(index);
                  return (
                    <button
                      key={index}
                      aria-pressed={isSelected}
                      onClick={() => setPicks(prev => (prev.includes(index) ? prev.filter(x => x !== index) : [...prev, index]))}
                      className={`flex items-center justify-center px-3 py-3 rounded-xl text-sm font-medium border-2 transition ${
                        isSelected
                          ? 'bg-blue-600 text-white border-blue-600 shadow-md'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-blue-400 hover:bg-blue-50'
                      }`}
                    >
                      {isSelected ? (
                        <><Check className="w-3.5 h-3.5 mr-1" /> {formatTimeDisplay(slot.hour, slot.minute, slot.date)}</>
                      ) : (
                        formatTimeDisplay(slot.hour, slot.minute, slot.date)
                      )}
                    </button>
                  );
                })}
              </div>
              </div>
              ))}
            </div>
          )}

          {/* Guest Details Form - shown when a slot is selected */}
          {picks.length > 0 && (
            <div className="space-y-4 border-t pt-4">
              <h3 className="text-sm font-semibold text-slate-700">{t.bookingDetailsTitle || 'Your Details'}</h3>

              {/* Name */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">{t.guestViewName || 'Your Name'} *</label>
                <input
                  type="text"
                  value={guestName}
                  onChange={e => setGuestName(e.target.value)}
                  placeholder={t.guestViewNamePlaceholder || 'Enter your name'}
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  dir={isRTL ? 'rtl' : 'ltr'}
                />
              </div>

              {/* Email or phone — one field, detected automatically */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">{isRTL ? 'מייל או טלפון' : 'Email or phone'} *</label>
                <div className="relative">
                  {detectContact(guestContact).type === 'phone'
                    ? <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    : <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />}
                  <input
                    type="text"
                    inputMode="email"
                    autoComplete="email"
                    value={guestContact}
                    onChange={e => setGuestContact(e.target.value)}
                    placeholder={isRTL ? '050-1234567 או name@mail.com' : 'name@mail.com or phone'}
                    className="w-full pl-10 pr-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    dir="ltr"
                  />
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  {detectContact(guestContact).type === 'email'
                    ? (isRTL ? 'נשלח לך הזמנה ליומן במייל' : "We'll email you a calendar invite")
                    : detectContact(guestContact).type === 'phone'
                      ? (isRTL ? 'זיהינו מספר טלפון. אחרי האישור תוכל/י להוסיף את הפגישה ליומן' : 'Phone number detected. You can add the meeting to your calendar after confirming')
                      : (isRTL ? 'כדי ששניכם תקבלו את פרטי הפגישה' : 'So you both get the meeting details')}
                </p>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">{t.bookingGuestNotes || 'Notes / Topic'}</label>
                <div className="relative">
                  <MessageSquare className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
                  <textarea
                    value={guestNotes}
                    onChange={e => setGuestNotes(e.target.value)}
                    placeholder={t.bookingGuestNotesPlaceholder || 'Enter a short description or topic'}
                    rows={2}
                    className="w-full pl-10 pr-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-800 focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
                    dir={isRTL ? 'rtl' : 'ltr'}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Error */}
          {confirmError && (
            <div className="flex items-center gap-2 text-sm text-red-600 bg-red-50 p-3 rounded-lg border border-red-200">
              <span>{confirmError}</span>
            </div>
          )}

          {/* Confirm Button */}
          <button
            onClick={picks.length > 1 ? handleRespondMany : handleConfirm}
            disabled={!picks.length || !guestName.trim() || !detectContact(guestContact).type || confirming}
            className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-xl font-semibold transition disabled:bg-blue-400 disabled:cursor-not-allowed shadow-lg"
          >
            {confirming ? (
              <><Loader2 className="w-4 h-4 animate-spin" /> {t.guestViewConfirming || 'Confirming...'}</>
            ) : picks.length > 1 ? (
              <><Check className="w-5 h-5" /> {isRTL ? `שליחת ${picks.length} זמנים למארח` : `Send ${picks.length} times to the host`}</>
            ) : (
              <><Check className="w-5 h-5" /> {t.guestViewConfirm || 'Confirm Booking'}</>
            )}
          </button>

          {slots.length > 0 && !booking?.isLocked && (
            <DeclineBox isRTL={isRTL} apiBase={API_BASE} bookingId={bookingId} initialName={guestName} initialContact={guestContact} onDone={() => setDeclined(true)} />
          )}
        </div>
      </div>
    </div>
  );
}
