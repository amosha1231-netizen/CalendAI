// ──────────────────────────────────────────────
// Shared Google Calendar helpers.
// Extracted from server.js so both the single-user sync path and the
// peer-to-peer mutual-scheduling path reuse the same OAuth/refresh and
// event-body logic instead of duplicating it.
// ──────────────────────────────────────────────
const crypto = require('crypto');
const { google } = require('googleapis');
const User = require('../models/User');
const { zonedTimeToInstant } = require('./reminderSchedule');

const isProduction = process.env.NODE_ENV === 'production' || !!process.env.RENDER;
const PRODUCTION_BACKEND_URL = 'https://calendai-backend-dfmi.onrender.com';
const BACKEND_URL = (process.env.BACKEND_URL?.trim() || (isProduction ? PRODUCTION_BACKEND_URL : 'http://localhost:5000')).replace(/\/+$/, '');
const GOOGLE_CALLBACK_URL = (process.env.GOOGLE_CALLBACK_URL?.trim() || `${BACKEND_URL}/api/auth/google/callback`).replace(/\/+$/, '');

/**
 * Format a Date with given hours and minutes into an ISO 8601 string
 * with the correct timezone offset for the given IANA timezone.
 * This avoids the bug where toISOString() always outputs UTC (Z),
 * which causes Google Calendar to misinterpret the time.
 * @param {Date} date - The base date
 * @param {number} hours - The hour (0-23) in the target timezone
 * @param {number} minutes - The minute (0-59) in the target timezone
 * @param {string} timeZone - IANA timezone string (e.g., 'Asia/Jerusalem')
 * @returns {string} ISO 8601 string with offset (e.g., '2026-08-24T07:00:00+03:00')
 */
function formatDateTimeWithTimezone(date, hours, minutes, timeZone) {
  // Read the calendar day off `date` using its own local getters, not via
  // Intl.DateTimeFormat(timeZone) — every caller builds `date` from literal
  // Y/M/D components (new Date(y, m-1, d), optionally with .setHours()) in
  // the server's own local zone, intending it as "this calendar day", not a
  // specific UTC instant. Re-reading it through an unrelated target
  // `timeZone` (e.g. a UTC server + an America/* location) rolls the day
  // backward whenever that zone is far enough behind UTC that local
  // midnight falls on the previous UTC day — silently booking the Google
  // Calendar event one day earlier than the date the user actually picked.
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');

  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset'
  }).format(date);
  // A zero UTC offset renders as the bare string "GMT" (no "+00:00" suffix),
  // so the offset regex below doesn't match it — without this case, a
  // UTC+0 location (e.g. London in winter) would silently fall through to
  // the '+03:00' last-resort default and every event would be booked 3
  // hours off from the time the user actually picked.
  const offsetMatch = formatted.match(/GMT([+-]\d{2}:\d{2})/);
  const offset = offsetMatch ? offsetMatch[1] : (formatted.includes('GMT') ? '+00:00' : '+03:00');

  return `${year}-${month}-${day}T${hh}:${mm}:00${offset}`;
}

/**
 * Resolve a zoned wall-clock time (ISO date + "HH:MM") into an absolute Date,
 * correctly accounting for the IANA timezone's offset (including DST).
 * Generalizes the single-purpose "zonedMidnight" helper previously inlined
 * in /api/schedule/free-slots to any time-of-day, for freebusy windowing.
 * @param {string} isoDate - "YYYY-MM-DD"
 * @param {string} timeHHMM - "HH:MM" (24-hour)
 * @param {string} timeZone - IANA timezone string
 * @returns {Date}
 */
function zonedDateTime(isoDate, timeHHMM, timeZone) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const [hour, minute] = timeHHMM.split(':').map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(guess));
    const value = type => Number(parts.find(p => p.type === type).value);
    const observed = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'));
    guess += target - observed;
  }
  return new Date(guess);
}

/**
 * Helper: Refresh Google access token and save to DB.
 * Sets up token refresh handler on the OAuth2 client.
 * @param {Object} user - The user document with googleAccessToken and googleRefreshToken
 * @returns {Promise<google.auth.OAuth2>} Configured OAuth2 client with auto-refresh
 */
async function createOAuth2ClientWithRefresh(user) {
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID?.trim(),
    process.env.GOOGLE_CLIENT_SECRET?.trim(),
    GOOGLE_CALLBACK_URL
  );

  oauth2Client.setCredentials({
    access_token: user.googleAccessToken,
    refresh_token: user.googleRefreshToken || undefined
  });

  // Auto-refresh tokens: when Google issues a new access token, save it to DB
  oauth2Client.on('tokens', async (tokens) => {
    if (tokens.access_token) {
      try {
        await User.findByIdAndUpdate(user._id, {
          googleAccessToken: tokens.access_token,
          ...(tokens.refresh_token ? { googleRefreshToken: tokens.refresh_token } : {})
        });
        console.log(`[Google Calendar] Tokens refreshed for user ${user._id}`);
      } catch (err) {
        console.error('[Google Calendar] Failed to save refreshed tokens:', err.message);
      }
    }
  });

  // Force refresh if the current access token might be expired
  try {
    const tokenInfo = oauth2Client.credentials;
    if (tokenInfo.refresh_token && tokenInfo.expiry_date && tokenInfo.expiry_date < Date.now()) {
      console.log('[Google Calendar] Access token expired, refreshing...');
      const { credentials } = await oauth2Client.refreshAccessToken();
      oauth2Client.setCredentials(credentials);
    }
  } catch (refreshErr) {
    console.warn('[Google Calendar] Token refresh pre-check failed:', refreshErr.message);
    // Continue anyway — the actual API call will trigger a retry
  }

  return oauth2Client;
}

/**
 * Build a Google Calendar event request body. Factored out of the
 * duplicated body-building code in syncEventToGoogleCalendar and
 * /api/add-to-google-calendar so single-user and mutual (dual-insert)
 * event creation share one implementation.
 */
function buildGcalEventBody({ title, description, eventDate, startHour, startMinute, endHour, endMinute, timeZone, reminders, recurrenceRule, attendees, addMeet }) {
  const requestBody = {
    summary: title || 'CalendAI Event',
    start: { dateTime: formatDateTimeWithTimezone(eventDate, startHour, startMinute, timeZone), timeZone },
    end: { dateTime: formatDateTimeWithTimezone(eventDate, endHour, endMinute, timeZone), timeZone },
  };
  if (description) requestBody.description = description;
  if (reminders) requestBody.reminders = reminders;
  if (recurrenceRule) requestBody.recurrence = [recurrenceRule];
  if (attendees && attendees.length) requestBody.attendees = attendees;
  // Ask Google to attach a fresh Meet link. Only honored when the insert is
  // sent with conferenceDataVersion: 1 — use insertEventWithOptionalMeet().
  if (addMeet) {
    requestBody.conferenceData = {
      createRequest: {
        requestId: crypto.randomUUID(),
        conferenceSolutionKey: { type: 'hangoutsMeet' }
      }
    };
  }
  return requestBody;
}

/**
 * Insert an event, creating its Google Meet link when the body asks for one.
 * Some accounts (e.g. Workspace domains with Meet turned off) reject the
 * conference request outright — the meeting itself matters more than the
 * link, so retry once without it instead of failing the whole insert.
 * Resolves to the inserted event plus its Meet URL (null when none).
 */
async function insertEventWithOptionalMeet(calendar, { calendarId = 'primary', requestBody, sendUpdates }) {
  const params = { calendarId, requestBody };
  if (sendUpdates) params.sendUpdates = sendUpdates;
  let response;
  if (requestBody.conferenceData) {
    try {
      response = await calendar.events.insert({ ...params, conferenceDataVersion: 1 });
    } catch (err) {
      console.warn('[Google Calendar] Meet link creation failed, inserting without it:', err.message);
      const { conferenceData, ...withoutMeet } = requestBody;
      response = await calendar.events.insert({ ...params, requestBody: withoutMeet });
    }
  } else {
    response = await calendar.events.insert(params);
  }
  const data = response?.data || {};
  const videoEntry = (data.conferenceData?.entryPoints || []).find(e => e.entryPointType === 'video');
  return { event: data, meetLink: data.hangoutLink || videoEntry?.uri || null };
}

/**
 * A day's events from the user's primary Google calendar, as
 * { title, startTime: "HH:mm", allDay } in `timeZone`. Cancelled and
 * "free" (transparent) events are left out. Used by the evening digest.
 */
async function listGoogleEventsForDay(user, isoDate, timeZone) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const start = zonedTimeToInstant(y, m, d, 0, 0, timeZone);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const end = zonedTimeToInstant(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, timeZone);
  const auth = await createOAuth2ClientWithRefresh(user);
  const calendar = google.calendar({ version: 'v3', auth });
  const result = await calendar.events.list({
    calendarId: 'primary', timeMin: start.toISOString(), timeMax: end.toISOString(),
    singleEvents: true, orderBy: 'startTime', maxResults: 100, timeZone
  });
  const clock = value => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
  const out = [];
  for (const event of result.data.items || []) {
    if (event.status === 'cancelled' || event.transparency === 'transparent' || !event.start) continue;
    const title = event.summary || 'Google Calendar';
    if (event.start.date) {
      if (event.start.date <= isoDate && (!event.end || !event.end.date || event.end.date > isoDate)) out.push({ title, startTime: '', allDay: true });
    } else if (event.start.dateTime) {
      const s = new Date(event.start.dateTime);
      const e = event.end && event.end.dateTime ? new Date(event.end.dateTime) : null;
      const endTime = !e ? '' : (e >= end ? '24:00' : clock(e));
      out.push({ title, startTime: s < start ? '00:00' : clock(s), endTime, allDay: false });
    }
  }
  return out;
}

/**
 * Text for the confirmed meeting's Google event (and so for the invite email
 * Google sends). Hebrew and English, since guests may read either.
 */
function bookingConfirmedDescription({ subject, hostName, guestName, date, startTime, endTime }) {
  const when = `${date ? `${date} ` : ''}${startTime}–${endTime}`.trim();
  return [
    `✅ הפגישה נקבעה · Meeting confirmed`,
    `${subject || 'Meeting'} · ${when}`,
    [hostName, guestName].filter(Boolean).join(' & '),
    '',
    'נקבע דרך CalendAI · Scheduled with CalendAI: https://www.calendai.org'
  ].join('\n');
}

module.exports = {
  bookingConfirmedDescription,
  GOOGLE_CALLBACK_URL,
  formatDateTimeWithTimezone,
  zonedDateTime,
  createOAuth2ClientWithRefresh,
  buildGcalEventBody,
  insertEventWithOptionalMeet,
  listGoogleEventsForDay
};
