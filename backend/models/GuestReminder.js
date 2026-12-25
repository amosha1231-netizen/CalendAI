const mongoose = require('mongoose');

// One "your meeting is tomorrow" email for a guest who left an address.
// Sent by services/guestReminders.js at sendAt (about a day before, earlier
// when that lands on Shabbat).
const guestReminderSchema = new mongoose.Schema({
  to: { type: String, required: true },
  hostName: { type: String, default: '' },
  title: { type: String, required: true, maxlength: 200 },
  startAt: { type: Date, required: true },
  timeZone: { type: String, default: 'Asia/Jerusalem' },
  meetLink: String,
  rsvpLink: String,
  sendAt: { type: Date, required: true, index: true },
  sentAt: Date,
  attempts: { type: Number, default: 0 }
}, { timestamps: true });

module.exports = mongoose.models.GuestReminder || mongoose.model('GuestReminder', guestReminderSchema);
