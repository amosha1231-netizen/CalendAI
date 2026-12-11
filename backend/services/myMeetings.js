// "My meetings": one list of every meeting the user started, whichever way it
// was set up (a link with times, a find-a-time request to a CalendAI friend, or
// a known-time calendar invite), each with a plain status. Pure functions:
// the route loads the data and passes it in.

const pad = (n) => String(n).padStart(2, '0');

function clockToMin(str) {
  const m = String(str || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  if (m[3]) {
    const pm = m[3].toUpperCase() === 'PM';
    if (pm && h !== 12) h += 12;
    if (!pm && h === 12) h = 0;
  }
  return h * 60 + parseInt(m[2], 10);
}

function isoDate(value) {
  if (!value) return null;
  const s = value instanceof Date ? value.toISOString() : String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function safeLink(v) {
  return typeof v === 'string' && /^https:\/\//.test(v) ? v : null;
}

/** Events of the schedule that came from a link or an invite, keyed for lookup. */
function indexScheduleEvents(schedule) {
  const byBooking = new Map();
  const invites = [];
  const seen = new Set();
  for (const [day, events] of Object.entries(schedule || {})) {
    if (day === 'Today' || !Array.isArray(events)) continue;
    for (const ev of events) {
      if (!ev) continue;
      if (ev.bookingId) {
        byBooking.set(String(ev.bookingId), ev);
      } else if (Array.isArray(ev.attendees) && ev.googleEventId && isoDate(ev.targetDate) && !seen.has(ev.googleEventId)) {
        seen.add(ev.googleEventId);
        invites.push(ev);
      }
    }
  }
  return { byBooking, invites };
}

function eventEmails(ev) {
  if (!ev) return [];
  const list = [ev.guestEmail, ...(Array.isArray(ev.guestEmails) ? ev.guestEmails : []), ...(Array.isArray(ev.attendees) ? ev.attendees : [])]
    .filter(e => typeof e === 'string' && e.trim()).map(e => e.trim());
  return [...new Set(list)];
}

function linkItem(b, ev) {
  const responses = Array.isArray(b.responses) ? b.responses : [];
  const declines = Array.isArray(b.declines) ? b.declines : [];
  let state;
  if (b.status === 'cancelled') state = 'closed';
  else if (b.status === 'completed') state = 'set';
  else if (responses.length) state = 'answered';
  else if (declines.length) state = 'declined';
  else state = 'waiting';

  let date = null;
  let startMin = null;
  if (state === 'set') {
    if (b.isLocked) {
      date = isoDate(b.date);
      startMin = clockToMin(b.startTime);
    } else {
      const slot = (b.slots || []).find(s => s.booked);
      if (slot) { date = isoDate(slot.date || b.date); startMin = slot.hour * 60 + slot.minute; }
    }
  }
  return {
    key: `link:${b.bookingId}`,
    kind: 'link',
    id: b.bookingId,
    title: b.subject || 'Meeting',
    state,
    date,
    startMin,
    durationMin: b.duration || null,
    who: state === 'set' && b.confirmedBy ? [b.confirmedBy] : responses.map(r => r.name).filter(Boolean),
    declinedBy: declines.map(d => d.name).filter(Boolean),
    groupSize: b.groupSize || 1,
    responded: responses.length,
    meetLink: safeLink(b.meetLink) || safeLink(ev && ev.meetLink),
    emails: eventEmails(ev),
    googleEventId: (ev && ev.googleEventId) || null,
    createdAt: b.createdAt || null
  };
}

function mutualItem(s, { isHost, otherName }) {
  const consent = s.inviteeConsent || 'pending';
  let state;
  if (s.status === 'cancelled') state = 'closed';
  else if (s.status === 'completed') state = 'set';
  else if (consent === 'declined') state = 'declined';
  else if (consent === 'pending') state = 'waiting';
  else state = 'answered';
  const slot = s.lockedSlot || {};
  return {
    key: `mutual:${s.sessionId}`,
    kind: 'mutual',
    id: s.sessionId,
    title: s.subject || 'Meeting',
    state,
    date: state === 'set' ? isoDate(slot.date) : null,
    startMin: state === 'set' ? clockToMin(slot.startTime) : null,
    durationMin: s.duration || null,
    who: otherName ? [otherName] : [],
    isHost: !!isHost,
    consent,
    meetLink: safeLink(s.meetLink),
    emails: [],
    googleEventId: isHost ? (s.hostEventId || null) : (s.inviteeEventId || null),
    createdAt: s.createdAt || null
  };
}

function inviteItem(ev) {
  return {
    key: `invite:${ev.googleEventId}`,
    kind: 'invite',
    id: ev.googleEventId,
    title: ev.title || 'Meeting',
    state: 'set',
    date: isoDate(ev.targetDate),
    startMin: clockToMin(ev.startTime),
    durationMin: (() => { const a = clockToMin(ev.startTime); const e = clockToMin(ev.endTime); return a !== null && e !== null && e > a ? e - a : null; })(),
    who: [],
    emails: eventEmails(ev),
    meetLink: safeLink(ev.meetLink),
    googleEventId: ev.googleEventId,
    createdAt: null
  };
}

/**
 * @param {object} input { bookings, mutuals, userId, names (id -> display name), schedule }
 */
function buildMyMeetings({ bookings = [], mutuals = [], userId, names = {}, schedule = {} }) {
  const { byBooking, invites } = indexScheduleEvents(schedule);
  const items = [];
  for (const b of bookings) items.push(linkItem(b, byBooking.get(String(b.bookingId))));
  for (const s of mutuals) {
    const isHost = String(s.hostId) === String(userId);
    const otherId = String(isHost ? s.inviteeId : s.hostId);
    items.push(mutualItem(s, { isHost, otherName: names[otherId] || (isHost ? s.inviteeEmail : '') }));
  }
  for (const ev of invites) items.push(inviteItem(ev));
  return items;
}

/** What Google knows about an event: cancelled, and each guest's answer. */
function guestStatuses(googleEvent) {
  if (!googleEvent) return { deleted: true, guests: [] };
  const guests = (googleEvent.attendees || [])
    .filter(a => !a.self && !a.organizer && !a.resource)
    .map(a => ({ email: a.email, name: a.displayName || '', response: a.responseStatus || 'needsAction' }));
  return { deleted: googleEvent.status === 'cancelled', guests };
}

module.exports = { buildMyMeetings, guestStatuses, clockToMin };
