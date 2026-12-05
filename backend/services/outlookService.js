// Outlook (Microsoft 365 / Outlook.com) calendar sync through Microsoft Graph.
//
// Same idea as Google (services/googleEventSync.js): an event created in
// CalendAI is copied to the user's Outlook calendar and keeps the Outlook id
// (`outlookEventId`); later saves compare the schedule before and after and
// carry moves, renames, deletions and "just this time" skips to Outlook.
// Never fails the request: a missing or revoked Microsoft sign-in only leaves
// the Outlook copy as it was.

const User = require('../models/User');
const { diffSchedulesForSync, isEmptyDiff, DAY_NAMES } = require('./scheduleSyncDiff');
const { clockToMinutes, nextDateForDayName } = require('./googleEventSync');

const GRAPH = 'https://graph.microsoft.com/v1.0';
const TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const OUTLOOK_SCOPES = 'openid profile email offline_access Calendars.ReadWrite';
const MAX_DELETES_PER_SAVE = 20;

// Graph takes Windows zone names everywhere and IANA names in most places;
// the zones our users are in get their Windows name, anything else goes as is.
const WINDOWS_ZONES = {
  'Asia/Jerusalem': 'Israel Standard Time',
  'Europe/London': 'GMT Standard Time',
  'Europe/Paris': 'Romance Standard Time',
  'Europe/Berlin': 'W. Europe Standard Time',
  'Europe/Madrid': 'Romance Standard Time',
  'Europe/Rome': 'W. Europe Standard Time',
  'Europe/Amsterdam': 'W. Europe Standard Time',
  'America/New_York': 'Eastern Standard Time',
  'America/Chicago': 'Central Standard Time',
  'America/Denver': 'Mountain Standard Time',
  'America/Los_Angeles': 'Pacific Standard Time',
  'America/Toronto': 'Eastern Standard Time',
  'Australia/Sydney': 'AUS Eastern Standard Time',
  'UTC': 'UTC'
};
function graphZone(timeZone) {
  return WINDOWS_ZONES[timeZone] || timeZone || 'UTC';
}

function isoDateOf(value) {
  if (!value) return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function localDateTime(iso, minutes) {
  const h = String(Math.floor(minutes / 60)).padStart(2, '0');
  const m = String(minutes % 60).padStart(2, '0');
  return `${iso}T${h}:${m}:00`;
}

function recurrenceFor(event, startDate) {
  const [y, m, d] = startDate.split('-').map(Number);
  const dow = DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()].toLowerCase();
  const range = { type: 'noEnd', startDate };
  switch (event.recurrence) {
    case 'daily':
    case 'forever':
      return { pattern: { type: 'daily', interval: 1 }, range };
    case 'weekly':
      return { pattern: { type: 'weekly', interval: 1, daysOfWeek: [dow] }, range };
    case 'monthly':
      return { pattern: { type: 'absoluteMonthly', interval: 1, dayOfMonth: d }, range };
    case 'yearly':
      return { pattern: { type: 'absoluteYearly', interval: 1, dayOfMonth: d, month: m }, range };
    default:
      return null;
  }
}

/**
 * Graph body for `event`. The date is the event's own date, else the date the
 * Outlook copy already has (`existingDate`), else the next date on its
 * weekday. Pure: exported for tests. Null when the times can't be read.
 */
function buildOutlookBody(event, { timeZone = 'Asia/Jerusalem', existingDate = null, dayChanged = false, now = new Date() } = {}) {
  const startMin = clockToMinutes(event.startTime);
  if (startMin === null) return null;
  let endMin = clockToMinutes(event.endTime);
  if (endMin === null) endMin = startMin + 60;
  const date = isoDateOf(event.targetDate)
    || ((dayChanged || !existingDate) ? nextDateForDayName(event.day, timeZone, now) : existingDate);
  if (!date) return null;
  const endDate = endMin <= startMin ? addDays(date, 1) : date;
  if (endMin >= 1440) endMin -= 1440;
  const zone = graphZone(timeZone);
  const body = {
    subject: event.title || 'CalendAI Event',
    start: { dateTime: localDateTime(date, startMin), timeZone: zone },
    end: { dateTime: localDateTime(endDate, endMin), timeZone: zone },
    recurrence: recurrenceFor(event, date)
  };
  if (typeof event.description === 'string' && event.description) {
    body.body = { contentType: 'text', content: event.description };
  }
  const isReminder = event.isReminder === true || event.eventType === 'reminder' || event.eventType === 'notification';
  if (isReminder) {
    body.isReminderOn = true;
    body.reminderMinutesBeforeStart = 0;
  }
  return body;
}

class GraphError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Fresh access token for `user` (refreshing and saving it when needed), or null. */
async function accessTokenFor(user, { force = false, fetchImpl = fetch } = {}) {
  if (!user) return null;
  const expiresAt = user.microsoftTokenExpiresAt ? new Date(user.microsoftTokenExpiresAt).getTime() : 0;
  const stillGood = user.microsoftAccessToken && expiresAt && expiresAt > Date.now() + 60_000;
  if (!force && (stillGood || (!expiresAt && user.microsoftAccessToken && !user.microsoftRefreshToken))) {
    return user.microsoftAccessToken;
  }
  if (!user.microsoftRefreshToken) return user.microsoftAccessToken || null;
  const clientId = process.env.MICROSOFT_CLIENT_ID?.trim();
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return user.microsoftAccessToken || null;
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: user.microsoftRefreshToken,
      scope: OUTLOOK_SCOPES
    })
  });
  if (!res.ok) {
    console.warn(`[Outlook] token refresh failed for user ${user._id}: ${res.status}`);
    return null;
  }
  const tokens = await res.json();
  const update = {
    microsoftAccessToken: tokens.access_token,
    microsoftTokenExpiresAt: new Date(Date.now() + (Number(tokens.expires_in) || 3600) * 1000)
  };
  if (tokens.refresh_token) update.microsoftRefreshToken = tokens.refresh_token;
  Object.assign(user, update);
  await User.updateOne({ _id: user._id }, { $set: update }).catch(err =>
    console.error('[Outlook] could not save refreshed token:', err.message));
  return tokens.access_token;
}

/** A small Graph client for one user: request(method, path, body, headers). */
function graphClient(user, { fetchImpl = fetch } = {}) {
  return async function request(method, path, body, headers = {}) {
    let token = await accessTokenFor(user, { fetchImpl });
    if (!token) throw new GraphError(401, 'No Microsoft sign-in');
    const send = (t) => fetchImpl(`${GRAPH}${path}`, {
      method,
      headers: { Authorization: `Bearer ${t}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    let res = await send(token);
    if (res.status === 401 && user.microsoftRefreshToken) {
      token = await accessTokenFor(user, { force: true, fetchImpl });
      if (token) res = await send(token);
    }
    if (!res.ok) throw new GraphError(res.status, `Graph ${method} ${path.split('?')[0]}: ${res.status}`);
    if (res.status === 204) return null;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
}

function hasOutlook(user) {
  return Boolean(user && (user.microsoftRefreshToken || user.microsoftAccessToken));
}

/**
 * Copy a new CalendAI event to the user's Outlook calendar and remember its
 * id on the event (`event.outlookEventId`). Never throws.
 */
async function syncEventToOutlook(userId, event, timeZone, { request: injected } = {}) {
  try {
    let request = injected;
    if (!request) {
      const user = await User.findById(userId);
      if (!hasOutlook(user)) return { success: false, error: 'No Microsoft sign-in', eventId: null };
      request = graphClient(user);
    }
    const body = buildOutlookBody(event, { timeZone });
    if (!body) return { success: false, error: 'Unreadable time', eventId: null };
    if (!body.recurrence) delete body.recurrence;
    const created = await request('POST', '/me/events', body);
    const id = created && created.id ? created.id : null;
    if (id) event.outlookEventId = id;
    return { success: Boolean(id), eventId: id };
  } catch (err) {
    console.error('[Outlook] create failed (non-fatal):', err.message);
    return { success: false, error: err.message, eventId: null };
  }
}

const gone = err => err && (err.status === 404 || err.status === 410);

async function getOutlookEvent(request, id, timeZone) {
  try {
    return await request('GET', `/me/events/${encodeURIComponent(id)}?$select=start,end,recurrence,isCancelled`, null,
      { Prefer: `outlook.timezone="${graphZone(timeZone)}"` });
  } catch (err) {
    if (gone(err)) return null;
    throw err;
  }
}

async function deleteOutlookEvent(request, id) {
  try {
    await request('DELETE', `/me/events/${encodeURIComponent(id)}`);
    return 'deleted';
  } catch (err) {
    if (gone(err)) return 'already-gone';
    throw err;
  }
}

/** Apply a schedule diff to Outlook. Exported for tests (with a fake request). */
async function applyOutlookDiff(diff, { request, timeZone = 'Asia/Jerusalem', now = new Date() }) {
  const results = [];
  const run = async (label, fn) => {
    try {
      results.push({ label, result: await fn() });
    } catch (err) {
      console.error(`[Outlook] ${label} failed:`, err.message);
      results.push({ label, error: err.message });
    }
  };

  if (diff.removed.length > MAX_DELETES_PER_SAVE) {
    console.warn(`[Outlook] ${diff.removed.length} deletions in one save, not deleting any in Outlook`);
  } else {
    for (const ev of diff.removed) await run(`delete ${ev.outlookEventId}`, () => deleteOutlookEvent(request, ev.outlookEventId));
  }

  for (const { after, fields } of diff.changed) {
    await run(`update ${after.outlookEventId}`, async () => {
      const existing = await getOutlookEvent(request, after.outlookEventId, timeZone);
      if (!existing) return 'missing';
      const body = buildOutlookBody(after, {
        timeZone, now,
        existingDate: isoDateOf(existing.start && existing.start.dateTime),
        dayChanged: fields.includes('day')
      });
      if (!body) return 'unreadable';
      // Without a rule change, leave the series' own rule as Outlook has it.
      if (!fields.includes('recurrence') && !fields.includes('day') && !fields.includes('targetDate')) delete body.recurrence;
      await request('PATCH', `/me/events/${encodeURIComponent(after.outlookEventId)}`, body);
      return 'updated';
    });
  }

  // A deleted Outlook event can't be brought back through Graph; an undo
  // leaves the CalendAI event without an Outlook copy.
  for (const ev of diff.restored) results.push({ label: `restore ${ev.outlookEventId}`, result: 'not-supported' });

  for (const { event, date } of diff.skipped) {
    await run(`skip ${event.outlookEventId} ${date}`, async () => {
      const qs = `startDateTime=${addDays(date, -1)}T00:00:00Z&endDateTime=${addDays(date, 2)}T00:00:00Z&$select=id,start,originalStart`;
      let list;
      try {
        list = await request('GET', `/me/events/${encodeURIComponent(event.outlookEventId)}/instances?${qs}`, null,
          { Prefer: `outlook.timezone="${graphZone(timeZone)}"` });
      } catch (err) {
        if (gone(err)) return 'missing';
        throw err;
      }
      const instance = ((list && list.value) || []).find(i => isoDateOf(i.start && i.start.dateTime) === date);
      if (!instance) return 'no-instance';
      return deleteOutlookEvent(request, instance.id);
    });
  }
  return results;
}

const queues = new Map();

/** Compare schedules around a save and carry the difference to Outlook, in the background. */
function syncScheduleChangeToOutlook(userId, before, after, { timeZone } = {}) {
  let diff;
  try {
    diff = diffSchedulesForSync(before, after, 'outlookEventId');
  } catch (err) {
    console.error('[Outlook] diff failed:', err.message);
    return Promise.resolve([]);
  }
  if (isEmptyDiff(diff)) return Promise.resolve([]);
  const key = String(userId);
  const prev = queues.get(key) || Promise.resolve();
  const job = prev.catch(() => {}).then(async () => {
    const user = await User.findById(userId);
    if (!hasOutlook(user)) return [];
    return applyOutlookDiff(diff, { request: graphClient(user), timeZone });
  }).catch(err => {
    console.error('[Outlook] sync failed:', err.message);
    return [];
  });
  queues.set(key, job);
  job.finally(() => { if (queues.get(key) === job) queues.delete(key); });
  return job;
}

module.exports = {
  OUTLOOK_SCOPES,
  buildOutlookBody,
  applyOutlookDiff,
  accessTokenFor,
  graphClient,
  hasOutlook,
  syncEventToOutlook,
  syncScheduleChangeToOutlook,
  graphZone,
  MAX_DELETES_PER_SAVE
};
