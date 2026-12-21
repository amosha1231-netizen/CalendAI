// ──────────────────────────────────────────────
// A recurring community meeting (for example "every Tuesday 18:30, 2 hours").
// The organizer shares the link (/m/<code>); whoever opens it and joins gets
// the meeting in their own calendar every week (a weekly entry tagged with
// communityMeetingId, see services/communityMeetings.js), can answer "coming /
// maybe / not" for each date, and reads the organizer's messages.
// Times are Israel local time (the app's market), stored as "HH:MM".
// ──────────────────────────────────────────────
const mongoose = require('mongoose');

const memberSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  joinedAt: { type: Date, default: Date.now }
}, { _id: false });

const rsvpSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  date: { type: String, required: true }, // YYYY-MM-DD of the occurrence
  status: { type: String, enum: ['yes', 'maybe', 'no'], required: true }
}, { _id: false });

// One occurrence moved to another day/time ("this week only").
const moveSchema = new mongoose.Schema({
  from: { type: String, required: true },
  to: { type: String, required: true },
  startTime: { type: String, required: true }
}, { _id: false });

const communityMeetingSchema = new mongoose.Schema({
  title: { type: String, required: true, maxlength: 80 },
  emoji: { type: String, default: '👥' },
  organizerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  code: { type: String, required: true },
  day: { type: String, required: true }, // Sunday ... Friday
  startTime: { type: String, required: true }, // 24h "HH:MM"
  durationMin: { type: Number, default: 120 },
  place: { type: String, default: '' },
  note: { type: String, default: '' },
  remindMinutes: { type: Number, default: 60 }, // 0 = no reminder
  skipHolidays: { type: Boolean, default: true },
  cancelledDates: { type: [String], default: [] },
  moves: { type: [moveSchema], default: [] },
  remindedDates: { type: [String], default: [] }, // occurrences whose reminder was already sent
  members: [memberSchema],
  rsvps: [rsvpSchema],
  archived: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

communityMeetingSchema.index({ code: 1 }, { unique: true });
communityMeetingSchema.index({ 'members.userId': 1 });
communityMeetingSchema.index({ archived: 1, day: 1 });

module.exports = mongoose.models.CommunityMeeting || mongoose.model('CommunityMeeting', communityMeetingSchema);
