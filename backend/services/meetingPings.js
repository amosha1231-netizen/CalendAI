// Pings for the host of a meeting set through CalendAI (a known-time invite
// or a time picked on a link): one about a day before and one shortly before.
// They are ordinary one-off reminders (no repeats), so they show in the
// reminders screen and the user can delete them there.
//
// Nothing pings on Shabbat: when "a day before" falls on Shabbat it moves
// back a day at a time (Sunday 10:00 meeting -> Friday 10:00), and a
// "shortly before" ping that falls on Shabbat is left out.
const { localParts, zonedTimeToInstant } = require('./reminderSchedule');

const DAY_MS = 24 * 60 * 60 * 1000;
const SOON_MIN = 30;

function pad(n) { return String(n).padStart(2, '0'); }

/** The pings' times: [{ when: 'dayBefore' | 'soon', at: Date }], only those still ahead. */
function meetingPingTimes({ date, startMin, timeZone, isBlocked = () => false, now = new Date() }) {
  const [y, m, d] = String(date).split('-').map(Number);
  if (!y || !m || !d || !Number.isFinite(startMin)) return [];
  const start = zonedTimeToInstant(y, m, d, Math.floor(startMin / 60), startMin % 60, timeZone);
  const out = [];
  let dayBefore = new Date(start.getTime() - DAY_MS);
  for (let i = 0; i < 3 && isBlocked(dayBefore); i++) dayBefore = new Date(dayBefore.getTime() - DAY_MS);
  if (!isBlocked(dayBefore) && dayBefore > now) out.push({ when: 'dayBefore', at: dayBefore });
  const soon = new Date(start.getTime() - SOON_MIN * 60 * 1000);
  if (!isBlocked(soon) && soon > now) out.push({ when: 'soon', at: soon });
  return out;
}

/**
 * Creates the pings. Best effort: a failure is logged and never undoes the
 * meeting. Returns how many were made.
 */
async function createMeetingPings({ Reminder, userId, title, date, startMin, timeZone, isBlocked, hasMeet = false, now = new Date(), logger = console }) {
  try {
    const times = meetingPingTimes({ date, startMin, timeZone, isBlocked, now });
    const [, mm, dd] = String(date).split('-');
    const at = `${Number(dd)}.${Number(mm)} ${pad(Math.floor(startMin / 60))}:${pad(startMin % 60)}`;
    const name = String(title || '').trim().slice(0, 150) || 'Meeting';
    let made = 0;
    for (const t of times) {
      const p = localParts(t.at, timeZone);
      await Reminder.create({
        userId,
        title: `${name} · ${at}`.slice(0, 200),
        emoji: t.when === 'soon' && hasMeet ? '🎥' : '📅',
        time: `${pad(p.hour)}:${pad(p.minute)}`,
        frequency: 'once',
        date: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
        timezone: timeZone,
        nextFireAt: t.at,
        source: 'manual',
        kind: 'reminder',
        nag: false,
        sourceText: 'meeting'
      });
      made++;
    }
    return made;
  } catch (err) {
    logger.error('Meeting pings failed (non-fatal):', err.message);
    return 0;
  }
}

module.exports = { meetingPingTimes, createMeetingPings };
