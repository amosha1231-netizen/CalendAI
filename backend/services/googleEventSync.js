// Carries edits, moves and deletions of CalendAI events to the Google
// Calendar events they were copied to (linked by `googleEventId`).
//
// Runs after the schedule is saved and never fails the request: Google being
// down or a revoked token only leaves the Google copy as it was.

const { google } = require('googleapis');
const User = require('../models/User');
const { createOAuth2ClientWithRefresh, formatDateTimeWithTimezone } = require('./googleCalendar');
const { diffSchedulesForSync, isEmptyDiff, DAY_NAMES } = require('./scheduleSyncDiff');

// A bug that empties a schedule must not empty the user's Google calendar.
const MAX_DELETES_PER_SAVE = 20;

const RRULES = { daily: 'RRULE:FREQ=DAILY', forever: 'RRULE:FREQ=DAILY', weekly: 'RRULE:FREQ=WEEKLY', monthly: 'RRULE:FREQ=MONTHLY', yearly: 'RRULE:FREQ=YEARLY' };

/** "HH:MM AM/PM" or "HH:MM" → minutes since midnight, or null. */
function clockToMinutes(value) {
  const m = String(value || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (min > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    const pm = m[3].toUpperCase() === 'PM';
    if (pm && h !== 12) h += 12;
    if (!pm && h === 12) h = 0;
  } else if (h > 23) {
    return null;
  }
  return h * 60 + min;
}

function isoDateOf(value) {
  if (!value) return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function todayIn(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Next date (today included) that falls on weekday `dayName` in `timeZone`. */
function nextDateForDayName(dayName, timeZone, now = new Date()) {
  const target = DAY_NAMES.indexOf(dayName);
  if (target < 0) return null;
  const today = todayIn(timeZone, now);
  const [y, m, d] = today.split('-').map(Number);
  const todayDow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(today, (target - todayDow + 7) % 7);
}

function dateTimeOn(iso, minutes, timeZone) {
  const [y, m, d] = iso.split('-').map(Number);
  return formatDateTimeWithTimezone(new Date(y, m - 1, d), Math.floor(minutes / 60), minutes % 60, timeZone);
}

/**
 * The Google fields for `event`, keeping the date of `existing` unless the
 * CalendAI event says otherwise (a date of its own, or a new weekday).
 * Pure: exported for tests. Returns null when the times can't be read.
 */
function buildPatch(event, existing, { dayChanged = false, timeZone, now = new Date(), restore = false } = {}) {
  const tz = existing?.start?.timeZone || timeZone || 'Asia/Jerusalem';
  const startMin = clockToMinutes(event.startTime);
  if (startMin === null) return null;
  let endMin = clockToMinutes(event.endTime);
  if (endMin === null) endMin = startMin + 60;

  const existingDate = isoDateOf(existing?.start?.dateTime || existing?.start?.date);
  const date = isoDateOf(event.targetDate)
    || ((dayChanged || !existingDate) ? nextDateForDayName(event.day, tz, now) : existingDate);
  if (!date) return null;
  const endDate = endMin <= startMin ? addDays(date, 1) : date;
  if (endMin >= 1440) endMin -= 1440;

  const patch = {
    summary: event.title || 'CalendAI Event',
    start: { dateTime: dateTimeOn(date, startMin, tz), timeZone: tz },
    end: { dateTime: dateTimeOn(endDate, endMin, tz), timeZone: tz }
  };
  if (typeof event.description === 'string' && event.description) patch.description = event.description;
  const rule = RRULES[event.recurrence];
  const hadRule = Array.isArray(existing?.recurrence) && existing.recurrence.length > 0;
  if (rule) patch.recurrence = [rule];
  else if (hadRule) patch.recurrence = [];
  if (restore) patch.status = 'confirmed';
  return patch;
}

function isGone(err) {
  const code = err?.code || err?.response?.status;
  return code === 404 || code === 410;
}

async function calendarFor(userId) {
  const user = await User.findById(userId);
  if (!user || !user.googleAccessToken) return null;
  const auth = await createOAuth2ClientWithRefresh(user);
  return google.calendar({ version: 'v3', auth });
}

async function getEvent(calendar, eventId) {
  try {
    return (await calendar.events.get({ calendarId: 'primary', eventId })).data;
  } catch (err) {
    if (isGone(err)) return null;
    throw err;
  }
}

function sendUpdatesFor(existing) {
  return Array.isArray(existing?.attendees) && existing.attendees.length ? 'all' : 'none';
}

async function updateOne(calendar, event, { dayChanged, timeZone, restore = false }) {
  const existing = await getEvent(calendar, event.googleEventId);
  if (!existing) return 'missing';
  // Deleted in Google by the user: leave it deleted, unless this is an undo
  // of a deletion made from CalendAI.
  if (existing.status === 'cancelled' && !restore) return 'cancelled-in-google';
  const requestBody = buildPatch(event, existing, { dayChanged, timeZone, restore });
  if (!requestBody) return 'unreadable';
  await calendar.events.patch({ calendarId: 'primary', eventId: event.googleEventId, requestBody, sendUpdates: sendUpdatesFor(existing) });
  return 'updated';
}

async function deleteOne(calendar, eventId) {
  try {
    await calendar.events.delete({ calendarId: 'primary', eventId, sendUpdates: 'all' });
    return 'deleted';
  } catch (err) {
    if (isGone(err)) return 'already-gone';
    throw err;
  }
}

async function skipOccurrence(calendar, event, date, timeZone) {
  const series = await getEvent(calendar, event.googleEventId);
  if (!series || series.status === 'cancelled') return 'missing';
  const tz = series.start?.timeZone || timeZone || 'Asia/Jerusalem';
  const result = await calendar.events.instances({
    calendarId: 'primary',
    eventId: event.googleEventId,
    timeMin: new Date(`${addDays(date, -1)}T00:00:00Z`).toISOString(),
    timeMax: new Date(`${addDays(date, 2)}T00:00:00Z`).toISOString(),
    maxResults: 10
  });
  const instance = (result.data.items || []).find(item => {
    const start = item.originalStartTime?.dateTime || item.start?.dateTime;
    return start && todayIn(tz, new Date(start)) === date;
  });
  if (!instance) return 'no-instance';
  return deleteOne(calendar, instance.id);
}

/** Apply a diff to Google. Every step is independent and logged. */
async function applyDiff(userId, diff, { timeZone, calendar: injected } = {}) {
  if (isEmptyDiff(diff)) return [];
  const calendar = injected || await calendarFor(userId);
  if (!calendar) return [];
  const results = [];
  const run = async (label, fn) => {
    try {
      results.push({ label, result: await fn() });
    } catch (err) {
      console.error(`[GCal sync] ${label} failed:`, err.message);
      results.push({ label, error: err.message });
    }
  };

  if (diff.removed.length > MAX_DELETES_PER_SAVE) {
    console.warn(`[GCal sync] user ${userId}: ${diff.removed.length} deletions in one save, not deleting any in Google`);
  } else {
    for (const ev of diff.removed) await run(`delete ${ev.googleEventId}`, () => deleteOne(calendar, ev.googleEventId));
  }
  for (const { after, fields } of diff.changed) {
    await run(`update ${after.googleEventId}`, () => updateOne(calendar, after, { dayChanged: fields.includes('day'), timeZone }));
  }
  for (const ev of diff.restored) {
    await run(`restore ${ev.googleEventId}`, () => updateOne(calendar, ev, { timeZone, restore: true }));
  }
  for (const { event, date } of diff.skipped) {
    await run(`skip ${event.googleEventId} ${date}`, () => skipOccurrence(calendar, event, date, timeZone));
  }
  return results;
}

// One Google job at a time per user, so two quick drags land in order.
const queues = new Map();

/**
 * Compare the schedule before and after a save and carry the difference to
 * Google, in the background. Returns the queued promise (tests await it).
 */
function syncScheduleChange(userId, before, after, { timeZone } = {}) {
  let diff;
  try {
    diff = diffSchedulesForSync(before, after, 'googleEventId');
  } catch (err) {
    console.error('[GCal sync] diff failed:', err.message);
    return Promise.resolve([]);
  }
  if (isEmptyDiff(diff)) return Promise.resolve([]);
  const key = String(userId);
  const prev = queues.get(key) || Promise.resolve();
  const job = prev.catch(() => {}).then(() => applyDiff(userId, diff, { timeZone })).catch(err => {
    console.error('[GCal sync] failed:', err.message);
    return [];
  });
  queues.set(key, job);
  job.finally(() => { if (queues.get(key) === job) queues.delete(key); });
  return job;
}

module.exports = { syncScheduleChange, applyDiff, buildPatch, clockToMinutes, nextDateForDayName, MAX_DELETES_PER_SAVE };
