// Time math for dragging an event up or down in the day view.
// Events store times as "HH:MM" (24h) or "HH:MM AM/PM"; a moved event keeps
// the style it had.

export const SNAP_MINUTES = 15;

export function clockToMinutes(value) {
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

/** Minutes since midnight in the same style as `like` ("14:30" or "02:30 PM"). */
export function formatLike(minutes, like) {
  const total = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(total / 60);
  const m = total % 60;
  const mm = String(m).padStart(2, '0');
  if (/AM|PM/i.test(String(like || ''))) {
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${String(h12).padStart(2, '0')}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return `${String(h).padStart(2, '0')}:${mm}`;
}

export function snap(minutes, step = SNAP_MINUTES) {
  return Math.round(minutes / step) * step;
}

/**
 * Where the event lands when dragged by `deltaMinutes`: start snapped to the
 * step and kept inside the day (00:00 to 23:45), length unchanged.
 * Returns null when the event's times can't be read.
 */
export function movedTimes(event, deltaMinutes, step = SNAP_MINUTES) {
  const start = clockToMinutes(event?.startTime);
  if (start === null) return null;
  let end = clockToMinutes(event?.endTime);
  let length = end === null ? 60 : end - start;
  if (length <= 0) length += 1440; // ends after midnight
  const lastStart = 1440 - step;
  const newStart = Math.min(lastStart, Math.max(0, snap(start + deltaMinutes, step)));
  const newEnd = newStart + length;
  return {
    startMinutes: newStart,
    endMinutes: newEnd,
    startTime: formatLike(newStart, event.startTime),
    endTime: formatLike(newEnd, event.endTime || event.startTime),
    changed: newStart !== start,
  };
}

/**
 * Minutes since midnight at screen height `y`, read off the hour rows of the
 * timeline (each `{ hour, top, height }`). Rows can differ in height and
 * folded hours have no row, so the minute comes from the row under `y`.
 */
export function minutesAtY(rows, y) {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) => a.top - b.top);
  if (y <= sorted[0].top) return sorted[0].hour * 60;
  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i];
    const bottom = row.top + row.height;
    if (y < bottom) {
      const frac = row.height > 0 ? (y - row.top) / row.height : 0;
      return row.hour * 60 + Math.min(59, Math.max(0, frac * 60));
    }
  }
  const last = sorted[sorted.length - 1];
  return last.hour * 60 + 59;
}
