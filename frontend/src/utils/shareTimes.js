// The times listed in the WhatsApp / SMS / email message: one line per day,
// start times in order; three or more in a row (30 minutes apart) become a range.
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function groupStartsByDay(picked) {
  const byDate = new Map();
  for (const p of picked) {
    if (!byDate.has(p.date)) byDate.set(p.date, new Set());
    byDate.get(p.date).add(p.start);
  }
  return [...byDate.keys()].sort().map(date => ({ date, starts: [...byDate.get(date)].sort((a, b) => a - b) }));
}

export function formatStarts(starts, step = 30) {
  const parts = [];
  let i = 0;
  while (i < starts.length) {
    let j = i;
    while (j + 1 < starts.length && starts[j + 1] - starts[j] === step) j++;
    if (j - i >= 2) parts.push(`${hhmm(starts[i])}–${hhmm(starts[j])}`);
    else for (let k = i; k <= j; k++) parts.push(hhmm(starts[k]));
    i = j + 1;
  }
  return parts.join(', ');
}

export function offeredTimesText(picked, dayOf) {
  return groupStartsByDay(picked).map(d => `• ${dayOf(d.date)} · ${formatStarts(d.starts)}`).join('\n');
}
