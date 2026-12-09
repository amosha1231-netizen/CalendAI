const mongoose = require('mongoose');

/**
 * A personal "friend" invite link the owner sends to one close friend.
 * Opening /?invite=<code> and signing in with Google or Apple gives that
 * friend a free Pro month (services/friendInvites.js). One link, one friend:
 * the first account that redeems it closes it.
 */
const friendInviteSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  label: { type: String, default: '', maxlength: 60 }, // who it is for, shown only to the owner
  expiresAt: { type: Date, required: true },
  redeemedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  redeemedAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.models.FriendInvite || mongoose.model('FriendInvite', friendInviteSchema);
