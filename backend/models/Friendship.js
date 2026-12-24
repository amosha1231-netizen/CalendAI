// ──────────────────────────────────────────────
// A friendship between two accounts. It starts as a request from one person
// (requesterId) to another (recipientId) and becomes 'accepted' only when the
// recipient agrees, so nobody lands in someone's friends list without consent.
// `pair` is the two ids sorted and joined, so one pair has one document.
// ──────────────────────────────────────────────
const mongoose = require('mongoose');

const friendshipSchema = new mongoose.Schema({
  pair: { type: String, required: true },
  requesterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['pending', 'accepted'], default: 'pending' },
  viaMeetingId: { type: mongoose.Schema.Types.ObjectId, ref: 'CommunityMeeting', default: null },
  createdAt: { type: Date, default: Date.now },
  acceptedAt: { type: Date, default: null }
});

friendshipSchema.index({ pair: 1 }, { unique: true });
friendshipSchema.index({ requesterId: 1, status: 1 });
friendshipSchema.index({ recipientId: 1, status: 1 });

module.exports = mongoose.models.Friendship || mongoose.model('Friendship', friendshipSchema);
