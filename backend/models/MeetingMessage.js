// ──────────────────────────────────────────────
// A message on a community meeting's page. Text only (no links, phones or
// emails). The organizer's messages can be marked "announce" and pushed to
// everyone. Three reports hide a message until the organizer checks it.
// ──────────────────────────────────────────────
const mongoose = require('mongoose');

const meetingMessageSchema = new mongoose.Schema({
  meetingId: { type: mongoose.Schema.Types.ObjectId, ref: 'CommunityMeeting', required: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, required: true },
  announce: { type: Boolean, default: false },
  reports: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  hidden: { type: Boolean, default: false },
  removed: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

meetingMessageSchema.index({ meetingId: 1, createdAt: -1 });
meetingMessageSchema.index({ authorId: 1, createdAt: -1 });

module.exports = mongoose.models.MeetingMessage || mongoose.model('MeetingMessage', meetingMessageSchema);
