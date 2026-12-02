// ──────────────────────────────────────────────
// Reminder Model — one-off and recurring pings ("every day at 8: take a pill")
// Times are wall-clock times in the user's own IANA zone; nextFireAt is the
// precomputed instant the dispatcher looks for (see services/reminderSchedule).
// ──────────────────────────────────────────────
const mongoose = require('mongoose');

const reminderSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true, maxlength: 200 },
  emoji: { type: String, default: '🔔' },
  time: { type: String, required: true }, // "HH:mm", 24h
  frequency: { type: String, enum: ['once', 'daily', 'weekly', 'monthly'], required: true },
  daysOfWeek: { type: [Number], default: [] }, // weekly: 0 = Sunday … 6 = Saturday
  dayOfMonth: { type: Number }, // monthly
  date: { type: String }, // once: YYYY-MM-DD in the user's zone
  timezone: { type: String, required: true },
  rrule: { type: String },
  skipShabbat: { type: Boolean, default: true },
  active: { type: Boolean, default: true },
  nextFireAt: { type: Date },
  lastFiredAt: { type: Date },
  source: { type: String, enum: ['ai', 'manual'], default: 'manual' },
  // 'task': the ping of a calendar task, which the user then marks done in the day view.
  kind: { type: String, enum: ['reminder', 'task'], default: 'reminder' },
  sourceText: { type: String, maxlength: 500 },
  // Repeat the ping every few minutes until the user taps "done" (a reminder).
  // false = one ping only (a notification). Missing on older reminders = true.
  nag: { type: Boolean },
  // Dates (YYYY-MM-DD in the reminder's zone) skipped just once ("not this week").
  skipDates: { type: [String], default: [] },
  // The occurrence now being repeated, how many repeats were sent, and when the next one is due.
  nagFireAt: { type: Date },
  nagCount: { type: Number, default: 0 },
  nextNagAt: { type: Date },
  // The latest occurrence the user confirmed ("done"), so it stops repeating.
  ackedFireAt: { type: Date }
}, { timestamps: true });

reminderSchema.index({ active: 1, nextFireAt: 1 });
reminderSchema.index({ nextNagAt: 1 }, { sparse: true });

module.exports = mongoose.models.Reminder || mongoose.model('Reminder', reminderSchema);
