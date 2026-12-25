// "Your meeting is tomorrow" email to guests who left an address. The Google
// invite already went out at booking; this is the reminder about a day before.
// Never sent on Shabbat: it moves back a day at a time (up to 3 days).
const { zonedTimeToInstant } = require('./reminderSchedule');

const DAY_MS = 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_ATTEMPTS = 3;

function esc(s) {
  return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function reminderSendAt({ date, startMin, timeZone, isBlocked = () => false, now = new Date() }) {
  const [y, m, d] = String(date).split('-').map(Number);
  if (!y || !m || !d || !Number.isFinite(startMin)) return null;
  const startAt = zonedTimeToInstant(y, m, d, Math.floor(startMin / 60), startMin % 60, timeZone);
  let at = new Date(startAt.getTime() - DAY_MS);
  for (let i = 0; i < 3 && isBlocked(at); i++) at = new Date(at.getTime() - DAY_MS);
  if (isBlocked(at) || at <= now) return null;
  return { startAt, sendAt: at };
}

async function scheduleGuestReminders({ GuestReminder, emails, hostName, title, date, startMin, timeZone, meetLink, rsvpLink, isBlocked, now = new Date(), logger = console }) {
  try {
    const when = reminderSendAt({ date, startMin, timeZone, isBlocked, now });
    if (!when) return 0;
    const list = [...new Set((emails || []).map(e => String(e || '').trim().toLowerCase()).filter(e => EMAIL_RE.test(e)))].slice(0, 20);
    for (const to of list) {
      await GuestReminder.create({ to, hostName, title: String(title).slice(0, 200), startAt: when.startAt, timeZone, meetLink, rsvpLink, sendAt: when.sendAt });
    }
    return list.length;
  } catch (err) {
    logger.error('Guest reminders failed (non-fatal):', err.message);
    return 0;
  }
}

function buildEmail(r) {
  const fmt = (opts, loc) => new Intl.DateTimeFormat(loc, { timeZone: r.timeZone, ...opts }).format(r.startAt);
  const dayHe = fmt({ weekday: 'long', day: 'numeric', month: 'long' }, 'he-IL');
  const dayEn = fmt({ weekday: 'long', day: 'numeric', month: 'long' }, 'en-GB');
  const time = fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'en-GB');
  const who = r.hostName ? ` עם ${r.hostName}` : '';
  const whoEn = r.hostName ? ` with ${r.hostName}` : '';
  const lines = [];
  const rows = [];
  rows.push(`<p style="font-size:18px;margin:0 0 6px"><b>${esc(r.title)}</b>${esc(who)}</p>`);
  rows.push(`<p style="margin:0 0 14px">${esc(dayHe)} · ${esc(time)}<br><span style="color:#666">${esc(dayEn)} · ${esc(time)}${esc(whoEn)}</span></p>`);
  lines.push(`${r.title}${who}`, `${dayHe} · ${time}`, `${dayEn} · ${time}${whoEn}`);
  if (r.meetLink) {
    rows.push(`<p><a href="${esc(r.meetLink)}">🎥 הצטרפות לפגישה · Join (Google Meet)</a></p>`);
    lines.push(`Meet: ${r.meetLink}`);
  }
  if (r.rsvpLink) {
    rows.push(`<p><a href="${esc(r.rsvpLink)}">✅ לאישור או שינוי תשובה · Confirm or change your answer</a></p>`);
    lines.push(`RSVP: ${r.rsvpLink}`);
  }
  rows.push('<p style="color:#888;font-size:12px;margin-top:20px">נשלח מ-CalendAI · Sent with CalendAI</p>');
  return {
    subject: `מחר: ${r.title} · Tomorrow: ${r.title}`.slice(0, 150),
    html: `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.5">${rows.join('')}</div>`,
    text: lines.join('\n')
  };
}

/** Sends what is due. Returns the number sent. Pure of timers, so it can be tested. */
async function sendDueGuestReminders({ GuestReminder, sendMail, isBlocked = () => false, now = new Date(), logger = console }) {
  const due = await GuestReminder.find({ sentAt: { $exists: false }, attempts: { $lt: MAX_ATTEMPTS }, sendAt: { $lte: now }, startAt: { $gt: now } }).limit(50);
  let sent = 0;
  for (const r of due) {
    if (isBlocked(now, r.timeZone)) continue; // wait until Shabbat is over (skipped if the meeting starts first)
    try {
      const mail = buildEmail(r);
      const out = await sendMail({ to: r.to, ...mail });
      if (out.sent) { r.sentAt = new Date(); sent++; }
      else if (out.reason === 'not_configured') continue;
      else r.attempts += 1;
      await r.save();
    } catch (err) {
      logger.error('Guest reminder send failed:', err.message);
      r.attempts += 1;
      await r.save().catch(() => {});
    }
  }
  return sent;
}

function startGuestReminderDispatcher({ GuestReminder, sendMail, isBlocked, isReady = () => true, everyMs = 60000 }) {
  const timer = setInterval(() => {
    if (!isReady()) return;
    sendDueGuestReminders({ GuestReminder, sendMail, isBlocked }).catch(err => console.error('Guest reminder sweep failed:', err.message));
  }, everyMs);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = { reminderSendAt, scheduleGuestReminders, buildEmail, sendDueGuestReminders, startGuestReminderDispatcher };
