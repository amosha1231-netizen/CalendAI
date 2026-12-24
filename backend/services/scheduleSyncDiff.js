// What changed between two saved schedules, for events that are linked to an
// outside calendar (Google today, Outlook later) by an id stored on the event
// (`googleEventId`, `outlookEventId`). Pure, so it can be unit tested.
//
// Only weekday keys count: `Today` is a copy of the current weekday.

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Fields whose change has to reach the outside calendar.
const SYNCED_FIELDS = ['title', 'startTime', 'endTime', 'targetDate', 'day', 'recurrence', 'description'];

function linkedEvents(schedule, idField) {
  const byId = new Map();
  const unlinked = [];
  if (!schedule || typeof schedule !== 'object') return { byId, unlinked };
  for (const day of DAY_NAMES) {
    const events = Array.isArray(schedule[day]) ? schedule[day] : [];
    for (const ev of events) {
      if (!ev || typeof ev !== 'object') continue;
      const id = typeof ev[idField] === 'string' && ev[idField] ? ev[idField] : null;
      const withDay = { ...ev, day: ev.day && ev.day !== 'Today' ? ev.day : day };
      if (id) {
        if (!byId.has(id)) byId.set(id, withDay);
      } else {
        unlinked.push(withDay);
      }
    }
  }
  return { byId, unlinked };
}

function norm(value) {
  if (value === undefined || value === null) return '';
  if (value instanceof Date) return isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return value.slice(0, 10);
  return String(value).trim();
}

function sameEventShape(a, b) {
  return norm(a.title) === norm(b.title) && norm(a.startTime) === norm(b.startTime) && norm(a.day) === norm(b.day);
}

/**
 * @returns {{
 *   removed: object[],                 // gone from the schedule: delete outside
 *   changed: {before, after, fields}[],// time/title/date moved: update outside
 *   restored: object[],                // back after an undo: un-delete outside
 *   skipped: {event, date}[]           // one occurrence of a series skipped
 * }}
 */
function diffSchedulesForSync(before, after, idField = 'googleEventId') {
  const prev = linkedEvents(before, idField);
  const next = linkedEvents(after, idField);
  const removed = [];
  const changed = [];
  const restored = [];
  const skipped = [];

  for (const [id, ev] of prev.byId) {
    if (next.byId.has(id)) continue;
    // A client that loaded the schedule before the id was stored saves the
    // event back without it. It is still there, so keep the outside event.
    if (next.unlinked.some(other => sameEventShape(other, ev))) continue;
    removed.push(ev);
  }

  for (const [id, ev] of next.byId) {
    const old = prev.byId.get(id);
    if (!old) {
      restored.push(ev);
      continue;
    }
    const fields = SYNCED_FIELDS.filter(f => norm(old[f]) !== norm(ev[f]));
    if (fields.length) changed.push({ before: old, after: ev, fields });
    const oldSkips = new Set(Array.isArray(old.skipDates) ? old.skipDates : []);
    for (const date of Array.isArray(ev.skipDates) ? ev.skipDates : []) {
      if (!oldSkips.has(date) && /^\d{4}-\d{2}-\d{2}$/.test(String(date))) skipped.push({ event: ev, date });
    }
  }

  return { removed, changed, restored, skipped };
}

/**
 * A client or cache that loaded the schedule before an event's outside id was
 * stored saves it back without the id. Put the id back on that event (same
 * title, start and weekday) so the link isn't lost. Mutates `after`.
 * Returns how many events got their id back.
 */
function carryOverIds(before, after, idField = 'googleEventId') {
  if (!after || typeof after !== 'object') return 0;
  const prev = linkedEvents(before, idField);
  const next = linkedEvents(after, idField);
  let restoredIds = 0;
  for (const [id, ev] of prev.byId) {
    if (next.byId.has(id)) continue;
    let matched = false;
    for (const key of [...DAY_NAMES, 'Today']) {
      const events = Array.isArray(after[key]) ? after[key] : [];
      for (const other of events) {
        if (!other || typeof other !== 'object' || other[idField]) continue;
        const shaped = { ...other, day: other.day && other.day !== 'Today' ? other.day : (key === 'Today' ? ev.day : key) };
        if (sameEventShape(shaped, ev)) {
          other[idField] = id;
          matched = true;
          break;
        }
      }
    }
    if (matched) {
      next.byId.set(id, ev);
      restoredIds++;
    }
  }
  return restoredIds;
}

function isEmptyDiff(diff) {
  return !diff.removed.length && !diff.changed.length && !diff.restored.length && !diff.skipped.length;
}

module.exports = { diffSchedulesForSync, carryOverIds, isEmptyDiff, DAY_NAMES, SYNCED_FIELDS };
