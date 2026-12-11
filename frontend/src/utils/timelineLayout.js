// Lays out one day's events on the day timeline (DayView).
//
// The day is a grid of equal hour rows. Each event is one block, placed at its
// real start and as tall as its real length (10:30 to 15:00 covers four and a
// half rows), so a long event can't be mistaken for a one-hour one. Events that
// overlap sit side by side in columns.

export const LONG_EVENT_MINUTES = 120;
const DAY_MINUTES = 24 * 60;

// { start, end, duration } in minutes from midnight, or null without a start.
// An event that ends at or before its start runs past midnight: on this day it
// ends at 24:00, but its duration is the real one.
export function eventSpan(event, timeToMinutes) {
  const start = timeToMinutes(event.startTime);
  if (start < 0) return null;
  let end = timeToMinutes(event.endTime);
  if (end < 0) return { start, end: start, duration: 0 };
  let duration = end - start;
  if (end <= start) {
    duration = end + DAY_MINUTES - start;
    end = DAY_MINUTES;
  }
  return { start, end, duration };
}

/**
 * Blocks for the timeline, each { kind: 'event' | 'reminder', event | reminder,
 * span, top, height, col, cols, isLong }. `top` and `height` are pixels from
 * the top of the grid; `col` of `cols` is its column among the blocks it
 * overlaps. A block is at least `minHeight` tall so a 15-minute event can
 * still be read and tapped; that extra height counts for the overlap too.
 */
export function layoutBlocks({
  events, reminders = [], timeToMinutes, reminderMinutes,
  hourHeight = 56, minHeight = 30, reminderHeight = 30, longMinutes = LONG_EVENT_MINUTES,
}) {
  const px = hourHeight / 60;
  const gridHeight = 24 * hourHeight;
  const blocks = [];
  for (const event of events) {
    const span = eventSpan(event, timeToMinutes);
    if (!span) continue;
    const top = span.start * px;
    const height = Math.min(Math.max((span.end - span.start) * px, minHeight), gridHeight - top);
    blocks.push({ kind: 'event', event, span, top, height: Math.max(height, Math.min(minHeight, gridHeight - top)), isLong: span.duration >= longMinutes });
  }
  for (const reminder of reminders) {
    const start = reminderMinutes(reminder);
    if (start === null || start === undefined || start < 0 || Number.isNaN(start)) continue;
    const top = Math.min(start * px, gridHeight - reminderHeight);
    blocks.push({ kind: 'reminder', reminder, span: { start, end: start, duration: 0 }, top, height: reminderHeight, isLong: false });
  }
  blocks.sort((a, b) => a.top - b.top || b.height - a.height);

  // Groups of blocks that overlap (directly or through another block); in each
  // group a block takes the first column that is free at its top.
  let group = [];
  let groupEnd = -1;
  const closeGroup = () => {
    const cols = group.reduce((n, b) => Math.max(n, b.col + 1), 0);
    for (const b of group) b.cols = cols;
    group = [];
  };
  const columnEnds = [];
  for (const b of blocks) {
    if (group.length && b.top >= groupEnd) { closeGroup(); columnEnds.length = 0; }
    let col = columnEnds.findIndex(end => end <= b.top);
    if (col === -1) { col = columnEnds.length; columnEnds.push(0); }
    columnEnds[col] = b.top + b.height;
    b.col = col;
    group.push(b);
    groupEnd = Math.max(groupEnd, b.top + b.height);
  }
  if (group.length) closeGroup();
  return blocks;
}

// "7 שעות", "1.5 שעות", "7h"
export function formatDuration(minutes, lang) {
  const hours = Math.round((minutes / 60) * 2) / 2;
  if (lang === 'he') return hours === 1 ? 'שעה' : `${hours} שעות`;
  return `${hours}h`;
}
