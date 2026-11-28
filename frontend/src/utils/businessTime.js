// Display helpers for business bookings: 24-hour times, short Hebrew/English
// dates, and "add to my calendar" links for a confirmed appointment.
// Provider slots are stored as "09:45 AM" strings and dates as "YYYY-MM-DD".

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_HE = { Sunday: 'ראשון', Monday: 'שני', Tuesday: 'שלישי', Wednesday: 'רביעי', Thursday: 'חמישי', Friday: 'שישי', Saturday: 'שבת' };
const DAY_SHORT_HE = { Sunday: 'א׳', Monday: 'ב׳', Tuesday: 'ג׳', Wednesday: 'ד׳', Thursday: 'ה׳', Friday: 'ו׳', Saturday: 'ש׳' };
const DAY_SHORT_EN = { Sunday: 'Sun', Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri', Saturday: 'Sat' };

/** "09:45 AM" → "09:45". Already-24h or unreadable values come back as given. */
export function to24h(time12) {
  const m = String(time12 || '').match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return String(time12 || '');
  let h = parseInt(m[1], 10) % 12;
  if (m[3].toUpperCase() === 'PM') h += 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/** "17:30" → "05:30 PM" (the format the provider API stores). */
export function to12h(time24) {
  const m = String(time24 || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return String(time24 || '');
  const h = parseInt(m[1], 10);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${m[2]} ${ampm}`;
}

/** Weekday name ("Monday") of an ISO date, read as a calendar date (no timezone shift). */
export function dayNameOfIso(iso) {
  const [y, mo, d] = String(iso || '').split('-').map(Number);
  if (!y || !mo || !d) return '';
  return DAY_NAMES[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
}

/** "2026-11-30" → "יום שני, 30.11" / "Mon 30.11". */
export function formatDateShort(iso, lang) {
  const [, mo, d] = String(iso || '').split('-').map(Number);
  if (!mo || !d) return String(iso || '');
  const day = dayNameOfIso(iso);
  return lang === 'he' ? `יום ${DAY_HE[day]}, ${d}.${mo}` : `${DAY_SHORT_EN[day]} ${d}.${mo}`;
}

/** Short weekday label for a day strip: "ב׳" / "Mon". */
export function dayShort(dayName, lang) {
  return lang === 'he' ? DAY_SHORT_HE[dayName] || '' : DAY_SHORT_EN[dayName] || '';
}

/** ISO date `days` after `iso`. */
export function addDaysIso(iso, days) {
  const [y, mo, d] = String(iso).split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function compact(iso, time24) {
  return `${iso.replace(/-/g, '')}T${time24.replace(':', '')}00`;
}

/** Google Calendar "add event" link for a booking, in the business's own timezone. */
export function googleCalendarUrl({ title, date, startTime, endTime, timeZone, details, location }) {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${compact(date, to24h(startTime))}/${compact(date, to24h(endTime))}`,
    ctz: timeZone || 'Asia/Jerusalem'
  });
  if (details) params.set('details', details);
  if (location) params.set('location', location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function icsEscape(text) {
  return String(text || '').replace(/\\/g, '\\\\').replace(/[,;]/g, m => `\\${m}`).replace(/\r?\n/g, '\\n');
}

/** A one-event .ics file (as a data: URL) that iPhone and Outlook calendars open. */
export function icsDataUrl({ uid, title, date, startTime, endTime, timeZone, details, location }) {
  const tz = timeZone || 'Asia/Jerusalem';
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CalendAI//Business booking//EN', 'BEGIN:VEVENT',
    `UID:${uid || `${date}-${to24h(startTime)}`}@calendai.org`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`,
    `DTSTART;TZID=${tz}:${compact(date, to24h(startTime))}`,
    `DTEND;TZID=${tz}:${compact(date, to24h(endTime))}`,
    `SUMMARY:${icsEscape(title)}`
  ];
  if (details) lines.push(`DESCRIPTION:${icsEscape(details)}`);
  if (location) lines.push(`LOCATION:${icsEscape(location)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(lines.join('\r\n'))}`;
}

/** Public page link for a business address. */
export function businessPageUrl(slug) {
  let origin = 'https://www.calendai.org';
  try {
    // Native apps run from capacitor://localhost or https://localhost; the
    // public link must always be the website, so only real web hosts count.
    const host = typeof window !== 'undefined' && window.location ? window.location.hostname : '';
    if (/(^|\.)calendai\.org$/.test(host) || /\.onrender\.com$/.test(host)) {
      origin = window.location.origin;
    }
  } catch (e) { /* keep default */ }
  return `${origin}/b/${slug}`;
}
