// ──────────────────────────────────────────────
// Calendar invites sent straight from CalendAI.
// The host picks a time and a list of guest emails; the event is created on
// the host's Google Calendar with those guests as attendees and
// sendUpdates: 'all', so Google emails each guest a regular invitation —
// Yes / No / Maybe buttons, an invite.ics for non-Google calendars, and a
// Google Meet link when asked for. Guests don't need a CalendAI account.
// ──────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const { google } = require('googleapis');

const User = require('../models/User');
const { createOAuth2ClientWithRefresh, buildGcalEventBody, insertEventWithOptionalMeet, zonedDateTime } = require('../services/googleCalendar');
const { isValidIsoDate, todayIsoInTimeZone, FRIDAY_SHABBAT_CUTOFF_MIN } = require('../services/mutualAvailability');
const { getRequestTimeZone } = require('../services/userLocation');
const shabbatService = require('../services/shabbatService');
const Reminder = require('../models/Reminder');
const Booking = require('../models/Booking');
const MutualBooking = require('../models/MutualBooking');
const Invite = require('../models/Invite');
const crypto = require('crypto');
const { buildMyMeetings } = require('../services/myMeetings');
const { convertMeetingTime } = require('../services/importMeeting');
const { notifyUser } = require('../services/userNotify');
const { createMeetingPings } = require('../services/meetingPings');
const { scheduleGuestReminders } = require('../services/guestReminders');
const GuestReminder = require('../models/GuestReminder');
const { isShabbatAt } = require('./reminderRoutes');

const DEFAULT_LOCATION_ID = 'jerusalem';
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MAX_ATTENDEES = 50;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Every send makes Google email up to MAX_ATTENDEES people, and every
// conflict check is a live Google API call — keep both metered.
const inviteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again in a minute.', code: 'rate_limited' }
});

function requireAuth(req, res, next) {
  const getAuthenticatedUserId = req.app.get('getAuthenticatedUserId');
  const userId = getAuthenticatedUserId ? getAuthenticatedUserId(req) : null;
  if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) {
    return res.status(401).json({ error: 'Sign in required.', code: 'auth_required' });
  }
  req.userId = String(userId);
  next();
}

function badRequest(code, error) {
  return Object.assign(new Error(error), { status: 400, code });
}

/** "HH:MM" (24h) → minutes since midnight, or null. */
function parseClock24(value) {
  const match = typeof value === 'string' && value.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function formatTime12(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  const period = h >= 12 ? 'PM' : 'AM';
  return `${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
}

/**
 * Validate the date/time window shared by both routes. Applies the same
 * Shabbat rules as the rest of the app: on Saturday only from motzei Shabbat
 * (havdalah), and on Friday nothing running past the 16:00 cutoff.
 */
function parseWindow(body, timeZone) {
  const { date, startTime, endTime } = body || {};
  if (!isValidIsoDate(date)) throw badRequest('invalid_date', 'A valid date (YYYY-MM-DD) is required.');
  const startMin = parseClock24(startTime);
  const endMin = parseClock24(endTime);
  if (startMin === null || endMin === null) throw badRequest('invalid_time', 'startTime and endTime must be HH:MM.');
  if (endMin <= startMin) throw badRequest('end_before_start', 'The meeting must end after it starts.');
  if (date < todayIsoInTimeZone(timeZone)) throw badRequest('date_in_past', 'The date is in the past.');

  const dayName = DAY_NAMES[new Date(`${date}T12:00:00Z`).getUTCDay()];
  const onShabbat = shabbatService.isShabbatDay(dayName)
    ? startMin < shabbatService.motzashStartMinutes(date, { timeZone })
    : (dayName === 'Friday' && endMin > FRIDAY_SHABBAT_CUTOFF_MIN);
  if (onShabbat) {
    throw badRequest('shabbat', 'Meetings cannot be scheduled on Shabbat.');
  }
  return { date, startMin, endMin, dayName };
}

function toHHMM(totalMinutes) {
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`;
}

async function getCalendarForUser(userId) {
  const user = await User.findById(userId);
  if (!user) throw Object.assign(new Error('User not found.'), { status: 404, code: 'user_not_found' });
  if (!user.googleAccessToken) {
    throw Object.assign(new Error('Connect Google Calendar to send invites.'), { status: 409, code: 'google_not_connected' });
  }
  const oauth2Client = await createOAuth2ClientWithRefresh(user);
  return { user, calendar: google.calendar({ version: 'v3', auth: oauth2Client }) };
}

/**
 * Events on the user's primary calendar that overlap [start, end), the same
 * way Google's own "Conflict with N other events" note works: timed events
 * the user hasn't declined and that actually block time.
 */
async function listConflicts(calendar, { date, startMin, endMin }, timeZone) {
  const windowStart = zonedDateTime(date, toHHMM(startMin), timeZone);
  const windowEnd = zonedDateTime(date, toHHMM(endMin), timeZone);
  const result = await calendar.events.list({
    calendarId: 'primary',
    timeMin: windowStart.toISOString(),
    timeMax: windowEnd.toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: 20
  });
  const clock = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  return (result.data?.items || [])
    .filter(ev => ev.status !== 'cancelled'
      && ev.transparency !== 'transparent'
      && ev.start?.dateTime && ev.end?.dateTime
      && !(ev.attendees || []).some(a => a.self && a.responseStatus === 'declined'))
    .map(ev => ({ title: ev.summary || '', startTime: clock(ev.start.dateTime), endTime: clock(ev.end.dateTime) }));
}

function sendError(res, err, fallback) {
  if (err.status) return res.status(err.status).json({ error: err.message, code: err.code || 'error' });
  const googleStatus = Number(err.code) || err.response?.status;
  if (googleStatus === 401) {
    return res.status(401).json({ error: 'Your Google sign-in expired. Please sign in again.', code: 'google_auth_expired' });
  }
  console.error(fallback, err);
  res.status(500).json({ error: fallback, code: 'server_error' });
}

// ──────────────────────────────────────────────
// POST /api/invites/import
// { title, date, startTime, endTime, timeZone, meetLink? }
// A guest who confirmed a meeting puts it in their own CalendAI calendar, with
// the same two pings the host gets. Nothing is written to their Google.
// ──────────────────────────────────────────────
router.post('/import', inviteLimiter, requireAuth, async (req, res) => {
  try {
    const b = req.body || {};
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (!title || title.length > 200) throw badRequest('invalid_title', 'A meeting title is required.');
    if (!isValidIsoDate(b.date)) throw badRequest('invalid_date', 'A valid date (YYYY-MM-DD) is required.');
    const sMin = parseClock24(b.startTime);
    const eMin = parseClock24(b.endTime);
    if (sMin === null || eMin === null || eMin <= sMin) throw badRequest('invalid_time', 'startTime and endTime must be HH:MM.');
    const fromZone = typeof b.timeZone === 'string' && /^[A-Za-z_]+\/[A-Za-z_+\-0-9\/]+$/.test(b.timeZone) ? b.timeZone : 'Asia/Jerusalem';
    const toZone = getRequestTimeZone(req);
    let moved;
    try {
      moved = convertMeetingTime({ date: b.date, startTime: b.startTime, endTime: b.endTime, fromZone, toZone });
    } catch (e) {
      throw badRequest('invalid_time_zone', 'Unknown time zone.');
    }
    if (moved.date < todayIsoInTimeZone(toZone)) throw badRequest('date_in_past', 'The date is in the past.');

    const user = await User.findById(req.userId).select('schedule locationId');
    if (!user) throw Object.assign(new Error('User not found.'), { status: 404, code: 'user_not_found' });
    const dayName = DAY_NAMES[new Date(`${moved.date}T12:00:00Z`).getUTCDay()];
    const startTime = formatTime12(moved.startMin);
    const already = ((user.schedule && user.schedule[dayName]) || []).some(ev => ev
      && String(ev.targetDate || '').slice(0, 10) === moved.date && ev.startTime === startTime && ev.title === title);
    if (already) return res.json({ ok: true, added: false, already: true });

    const meetLink = typeof b.meetLink === 'string' && /^https:\/\//.test(b.meetLink) ? b.meetLink.slice(0, 300) : undefined;
    const localEvent = {
      title,
      day: dayName,
      startTime,
      endTime: formatTime12(moved.endMin),
      recurrence: 'once',
      location: user.locationId || DEFAULT_LOCATION_ID,
      targetDate: moved.date,
      ...(meetLink ? { meetLink } : {})
    };
    const push = { [`schedule.${dayName}`]: localEvent };
    if (moved.date === todayIsoInTimeZone(toZone)) push['schedule.Today'] = localEvent;
    await User.updateOne({ _id: user._id }, { $push: push, $inc: { scheduleRevision: 1 } });
    const pings = await createMeetingPings({
      Reminder, userId: user._id, title, date: moved.date, startMin: moved.startMin,
      timeZone: toZone, isBlocked: instant => isShabbatAt(instant, toZone), hasMeet: !!meetLink
    });
    res.json({ ok: true, added: true, pings });
  } catch (err) {
    sendError(res, err, 'Could not add the meeting.');
  }
});

// ──────────────────────────────────────────────
// GET /api/invites/mine
// Every meeting the user started, with a plain status each (see
// services/myMeetings.js): links, find-a-time requests and known-time invites.
// ──────────────────────────────────────────────
router.get('/mine', requireAuth, async (req, res) => {
  try {
    const [bookings, mutuals, user] = await Promise.all([
      Booking.find({ hostId: req.userId }).sort({ createdAt: -1 }).limit(60).lean(),
      MutualBooking.find({ $or: [{ hostId: req.userId }, { inviteeId: req.userId }] }).sort({ createdAt: -1 }).limit(40).lean(),
      User.findById(req.userId).select('schedule').lean()
    ]);
    const invites = await Invite.find({ hostId: req.userId, googleEventId: { $exists: true } }).select('googleEventId responses token').lean();
    const otherIds = [...new Set(mutuals.map(s => String(String(s.hostId) === req.userId ? s.inviteeId : s.hostId)))];
    const others = otherIds.length ? await User.find({ _id: { $in: otherIds } }).select('displayName email').lean() : [];
    const names = Object.fromEntries(others.map(u => [String(u._id), u.displayName || u.email]));
    const items = buildMyMeetings({ bookings, mutuals, userId: req.userId, names, schedule: user && user.schedule, invites });
    res.json({ ok: true, items });
  } catch (err) {
    sendError(res, err, 'Could not load your meetings.');
  }
});

// ──────────────────────────────────────────────
// Public RSVP page (no sign-in): the guest answers on CalendAI.
//   GET  /api/invites/public/:token
//   POST /api/invites/public/:token/respond  { name, response: yes|no|maybe }
// ──────────────────────────────────────────────
const rsvpLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again in a minute.', code: 'rate_limited' }
});
const TOKEN_RE = /^[A-Za-z0-9_-]{8,40}$/;

router.get('/public/:token', rsvpLimiter, async (req, res) => {
  try {
    if (!TOKEN_RE.test(req.params.token)) return res.status(404).json({ error: 'Invite not found.' });
    const inv = await Invite.findOne({ token: req.params.token }).lean();
    if (!inv) return res.status(404).json({ error: 'Invite not found.' });
    res.json({
      ok: true,
      invite: {
        title: inv.title, hostName: inv.hostName, note: inv.note || '',
        date: inv.date, startTime: inv.startTime, endTime: inv.endTime, timeZone: inv.timeZone,
        meetLink: inv.meetLink || null
      }
    });
  } catch (err) {
    console.error('Public invite error:', err.message);
    res.status(500).json({ error: 'Could not load the invite.' });
  }
});

router.post('/public/:token/respond', rsvpLimiter, async (req, res) => {
  try {
    if (!TOKEN_RE.test(req.params.token)) return res.status(404).json({ error: 'Invite not found.' });
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
    const response = req.body?.response;
    if (!name) return res.status(400).json({ error: 'Please write your name.', code: 'name_required' });
    if (!['yes', 'no', 'maybe'].includes(response)) return res.status(400).json({ error: 'Pick yes, no or maybe.', code: 'bad_response' });
    const key = name.toLowerCase();
    // Answering again with the same name replaces the earlier answer.
    let inv = await Invite.findOneAndUpdate(
      { token: req.params.token, 'responses.key': key },
      { $set: { 'responses.$.response': response, 'responses.$.name': name, 'responses.$.at': new Date() } },
      { new: true }
    ).lean();
    if (!inv) {
      inv = await Invite.findOneAndUpdate(
        { token: req.params.token },
        { $push: { responses: { key, name, response, at: new Date() } } },
        { new: true }
      ).lean();
    }
    if (!inv) return res.status(404).json({ error: 'Invite not found.' });
    const label = { yes: 'מגיע/ה', no: 'לא מגיע/ה', maybe: 'אולי' }[response];
    notifyUser(String(inv.hostId), { title: `📅 ${name}: ${label}`, body: inv.title, url: '/', tag: `invite-${inv.token}` });
    res.json({ ok: true });
  } catch (err) {
    console.error('Invite respond error:', err.message);
    res.status(500).json({ error: 'Could not save your answer.' });
  }
});

// ──────────────────────────────────────────────
// POST /api/invites/conflicts  { date, startTime, endTime }
// Lists the host's existing events that overlap the proposed time.
// ──────────────────────────────────────────────
router.post('/conflicts', inviteLimiter, requireAuth, async (req, res) => {
  try {
    const timeZone = getRequestTimeZone(req);
    const window = parseWindow(req.body, timeZone);
    const { calendar } = await getCalendarForUser(req.userId);
    const conflicts = await listConflicts(calendar, window, timeZone);
    res.json({ conflicts });
  } catch (err) {
    sendError(res, err, 'Could not check your calendar.');
  }
});

// ──────────────────────────────────────────────
// POST /api/invites
// { title, description?, date, startTime, endTime, attendees: [email], addMeet? }
// Creates the event on the host's Google Calendar and has Google email
// every attendee an invitation.
// ──────────────────────────────────────────────
router.post('/', inviteLimiter, requireAuth, async (req, res) => {
  try {
    const timeZone = getRequestTimeZone(req);
    const { title, description, attendees, addMeet = true } = req.body || {};
    if (typeof title !== 'string' || !title.trim() || title.length > 200) throw badRequest('invalid_title', 'A meeting title is required.');
    if (description !== undefined && description !== null && (typeof description !== 'string' || description.length > 2000)) {
      throw badRequest('invalid_description', 'The description is too long.');
    }
    // Guests are recommended, not required: without an email the host makes
    // the meeting (and its Meet link) and shares the details on WhatsApp.
    const emails = [...new Set((Array.isArray(attendees) ? attendees : []).map(e => (typeof e === 'string' ? e.trim().toLowerCase() : '')).filter(Boolean))];
    const invalid = emails.filter(e => e.length > 200 || !EMAIL_RE.test(e));
    if (invalid.length) throw badRequest('invalid_email', `Invalid email: ${invalid[0]}`);
    const window = parseWindow(req.body, timeZone);

    const { user, calendar } = await getCalendarForUser(req.userId);
    const guests = emails.filter(e => e !== String(user.email || '').toLowerCase());
    if (guests.length > MAX_ATTENDEES) throw badRequest('too_many_attendees', `Up to ${MAX_ATTENDEES} guests per invite.`);

    const [y, m, d] = window.date.split('-').map(Number);
    // The guest confirms on a CalendAI page (the link is also in the Google invite).
    const token = crypto.randomBytes(9).toString('base64url');
    const rsvpLink = `${(process.env.CLIENT_URL || req.app.get('frontendUrl') || 'https://www.calendai.org').trim().replace(/\/+$/, '')}/?rsvp=${token}`;
    const baseDescription = description ? description.trim() : 'Sent with CalendAI';
    const requestBody = buildGcalEventBody({
      title: title.trim(),
      description: `${baseDescription}\n\n✅ לאישור הגעה · Confirm here: ${rsvpLink}`,
      eventDate: new Date(y, m - 1, d),
      startHour: Math.floor(window.startMin / 60), startMinute: window.startMin % 60,
      endHour: Math.floor(window.endMin / 60), endMinute: window.endMin % 60,
      timeZone,
      attendees: guests.map(email => ({ email })),
      addMeet: addMeet !== false
    });
    // Guests get Google's invite email right away (it carries the Meet link).
    const { event, meetLink } = await insertEventWithOptionalMeet(calendar, { requestBody, sendUpdates: guests.length ? 'all' : 'none' });
    let rsvpSaved = true;
    try {
      await Invite.create({
        token, hostId: user._id, hostName: user.displayName || '', title: title.trim(), note: description ? description.trim() : '',
        date: window.date, startTime: toHHMM(window.startMin), endTime: toHHMM(window.endMin), timeZone,
        meetLink: meetLink || undefined, googleEventId: event.id || undefined
      });
    } catch (saveErr) {
      rsvpSaved = false;
      console.error('Invite sent but saving the RSVP page failed:', saveErr.message);
    }

    // Mirror it into the CalendAI schedule so it shows up in the app right
    // away. Google has already emailed the guests at this point, so a failure
    // here is logged and reported but never undoes the invite.
    const localEvent = {
      title: title.trim(),
      day: window.dayName,
      startTime: formatTime12(window.startMin),
      endTime: formatTime12(window.endMin),
      recurrence: 'once',
      location: user.locationId || DEFAULT_LOCATION_ID,
      targetDate: window.date,
      googleEventId: event.id || null,
      attendees: guests,
      ...(meetLink ? { meetLink } : {})
    };
    let savedToSchedule = true;
    try {
      const push = { [`schedule.${window.dayName}`]: localEvent };
      if (window.date === todayIsoInTimeZone(timeZone)) push['schedule.Today'] = localEvent;
      await User.updateOne({ _id: user._id }, { $push: push, $inc: { scheduleRevision: 1 } });
    } catch (saveErr) {
      savedToSchedule = false;
      console.error('Invite sent but saving to the schedule failed:', saveErr.message);
    }

    // The host gets a ping about a day before and 30 minutes before (never on Shabbat).
    const pings = await createMeetingPings({
      Reminder, userId: user._id, title: title.trim(), date: window.date, startMin: window.startMin,
      timeZone, isBlocked: instant => isShabbatAt(instant, timeZone), hasMeet: !!meetLink
    });

    // Guests with an address also get a "tomorrow" email (needs RESEND_API_KEY on the server).
    await scheduleGuestReminders({
      GuestReminder, emails: guests, hostName: user.displayName || '', title: title.trim(), date: window.date,
      startMin: window.startMin, timeZone, meetLink, rsvpLink: rsvpSaved ? rsvpLink : undefined,
      isBlocked: instant => isShabbatAt(instant, timeZone)
    });

    res.json({
      ok: true,
      pings,
      rsvpLink: rsvpSaved ? rsvpLink : null,
      eventId: event.id || null,
      htmlLink: event.htmlLink || null,
      meetLink,
      attendees: guests,
      event: localEvent,
      savedToSchedule
    });
  } catch (err) {
    sendError(res, err, 'Could not send the invite.');
  }
});

module.exports = router;
// Exposed for unit testing only.
module.exports.parseWindow = parseWindow;
module.exports.parseClock24 = parseClock24;
