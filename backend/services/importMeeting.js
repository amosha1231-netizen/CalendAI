// A guest who confirmed a meeting can have it added to their own CalendAI
// calendar. The meeting's time is in the host's zone; the guest's calendar
// keeps times in the guest's own zone, so the time is moved across first.
const { zonedDateTime } = require('./googleCalendar');

const pad = (n) => String(n).padStart(2, '0');

function partsIn(instant, timeZone) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(instant);
  const v = (t) => Number(p.find(x => x.type === t).value);
  return { date: `${v('year')}-${pad(v('month'))}-${pad(v('day'))}`, min: v('hour') * 60 + v('minute') };
}

/**
 * { date, startTime, endTime } ("HH:MM") in fromZone -> the same moment as
 * { date, startMin, endMin } in toZone. The end keeps the same length and is
 * capped at the end of the start's day.
 */
function convertMeetingTime({ date, startTime, endTime, fromZone, toZone }) {
  const start = zonedDateTime(date, startTime, fromZone);
  const end = zonedDateTime(date, endTime, fromZone);
  const s = partsIn(start, toZone);
  const length = Math.max(15, Math.round((end - start) / 60000));
  return { date: s.date, startMin: s.min, endMin: Math.min(s.min + length, 24 * 60 - 1) };
}

module.exports = { convertMeetingTime };
