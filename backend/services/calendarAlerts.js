/**
 * Calendar alerts — small checks on one day's events that point at a likely
 * mistake, added to the evening digest and the morning brief:
 *   - two timed events that overlap
 *   - an event that starts in the middle of the night (01:00–04:59), which is
 *     usually a mix-up between morning and evening
 * Pure functions, so they are easy to test. Events: { title, startTime, endTime?, allDay? }.
 */
const MAX_ALERTS = 2;
const NIGHT_FROM = 60;      // 01:00
const NIGHT_UNTIL = 5 * 60; // 05:00

function toMinutes(clock) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(clock || ''));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function sameTitle(a, b) {
  return String(a.title || '').trim().toLowerCase() === String(b.title || '').trim().toLowerCase();
}

/** Pairs of timed events whose times overlap (events without an end time are skipped). */
function findOverlaps(events) {
  const timed = (events || [])
    .filter(e => e && !e.allDay)
    .map(e => ({ e, start: toMinutes(e.startTime), end: toMinutes(e.endTime === '24:00' ? '24:00' : e.endTime) }))
    .filter(x => x.start !== null && x.end !== null && x.end > x.start)
    .sort((a, b) => a.start - b.start);
  const pairs = [];
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length && timed[j].start < timed[i].end; j++) {
      if (sameTitle(timed[i].e, timed[j].e)) continue;
      pairs.push([timed[i].e, timed[j].e]);
    }
  }
  return pairs;
}

/** Timed events that start between 01:00 and 04:59. */
function findNightEvents(events) {
  return (events || []).filter(e => {
    if (!e || e.allDay) return false;
    const m = toMinutes(e.startTime);
    return m !== null && m >= NIGHT_FROM && m < NIGHT_UNTIL;
  });
}

function pmGuess(clock) {
  const m = toMinutes(clock);
  const h = Math.floor(m / 60) + 12;
  return `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Up to MAX_ALERTS short lines, ready to add to a push body. */
function buildAlertLines(events, lang = 'he') {
  const he = lang === 'he';
  const lines = [];
  for (const [a, b] of findOverlaps(events)) {
    lines.push(he
      ? `⚠️ חפיפה: ${a.startTime} ${a.title} ו-${b.startTime} ${b.title}`
      : `⚠️ Overlap: ${a.startTime} ${a.title} and ${b.startTime} ${b.title}`);
  }
  for (const e of findNightEvents(events)) {
    lines.push(he
      ? `⚠️ ${e.startTime} ${e.title}: באמת בלילה? אולי התכוונת ל-${pmGuess(e.startTime)}`
      : `⚠️ ${e.startTime} ${e.title}: really at night? Maybe you meant ${pmGuess(e.startTime)}`);
  }
  return lines.slice(0, MAX_ALERTS);
}

module.exports = { findOverlaps, findNightEvents, buildAlertLines, MAX_ALERTS };
