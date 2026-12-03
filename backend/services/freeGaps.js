/**
 * Free time between events, to the minute. Pure (no Mongo, no clock), so the
 * double-booking rules can be tested directly.
 *
 * busy: [{ start, end }] in minutes since midnight. An end at or before the
 * start runs past midnight (e.g. 23:00-07:00) and is pushed to the next day.
 * openFrom / dayEnd: the part of the day that can be offered at all.
 * Returns gaps of at least `minGap` minutes, nothing rounded to the hour.
 */
function computeFreeGaps(busy, { openFrom, dayEnd, minGap = 15 }) {
  const blocks = (busy || [])
    .map(({ start, end }) => {
      if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
      return { start, end: end <= start ? end + 1440 : end };
    })
    .filter(Boolean)
    .filter(b => b.end > openFrom)
    .sort((a, b) => a.start - b.start);

  const gaps = [];
  let cursor = openFrom;
  for (const block of blocks) {
    if (block.start >= dayEnd) break;
    if (block.start - cursor >= minGap) gaps.push({ start: cursor, end: block.start });
    cursor = Math.max(cursor, block.end);
  }
  if (dayEnd - cursor >= minGap) gaps.push({ start: cursor, end: dayEnd });
  return gaps;
}

/** Does a meeting of `duration` minutes from `start` fit wholly inside one gap? */
function fitsInGaps(start, duration, gaps) {
  const end = start + duration;
  return (gaps || []).some(g => start >= g.start && end <= g.end);
}

module.exports = { computeFreeGaps, fitsInGaps };
