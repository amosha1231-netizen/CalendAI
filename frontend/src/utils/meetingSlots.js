// Meeting wizard: is a time free, busy, or not offerable at all? Pure, so the
// "no double booking" rule can be tested without the component.
// Run: node --test src/utils/meetingSlots.test.js

export function parseClock12(value) {
  const m = String(value || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return 0;
  let h = Number(m[1]) % 12;
  if (m[3].toUpperCase() === 'PM') h += 12;
  return h * 60 + Number(m[2]);
}

/**
 * 'closed' (past, Shabbat, past the end of the day) | 'free' (the whole
 * meeting fits inside one free range, to the minute) | 'busy'.
 * ranges: free ranges from /api/schedule/free-slots; window: what can be offered.
 */
export function slotStateFor(startMinutes, duration, ranges, window) {
  const end = startMinutes + duration;
  if (!window || startMinutes < window.startMinutes || end > window.endMinutes) return 'closed';
  const free = (ranges || []).some(range => {
    const rs = Number.isFinite(range.startMinutes) ? range.startMinutes : parseClock12(range.startTime);
    const re = Number.isFinite(range.endMinutes) ? range.endMinutes : parseClock12(range.endTime);
    return startMinutes >= rs && end <= re;
  });
  return free ? 'free' : 'busy';
}

/** Busy events that overlap [start, start+duration). Touching edges don't count. */
export function overlappingEvents(startMinutes, duration, busy) {
  return (busy || []).filter(ev => ev.startMinutes < startMinutes + duration && ev.endMinutes > startMinutes);
}

/** "17:15" -> 1035, or null. */
export function timeInputToMinutes(value) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(value || ''));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function minutesToTimeInput(total) {
  const n = ((Math.round(total) % 1440) + 1440) % 1440;
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

/** Meeting length from a manual "from - to"; null when the end isn't after the start. */
export function rangeDuration(startValue, endValue) {
  const s = timeInputToMinutes(startValue);
  const e = timeInputToMinutes(endValue);
  if (s === null || e === null || e <= s) return null;
  return e - s;
}
