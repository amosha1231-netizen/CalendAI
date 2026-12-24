// "Meet a friend" with someone from the friends list: the host ticks friends on
// the send screen, and each accepted friend gets a push with the meeting link.
// Only accepted friendships count, so a made-up id gets nothing.
const mongoose = require('mongoose');

const MAX_FRIENDS = 10;

async function pingFriendsAboutMeeting({ Friendship, notifyUser, hostId, hostName, friendUserIds, subject, bookingId, logger = console }) {
  try {
    const ids = [...new Set((Array.isArray(friendUserIds) ? friendUserIds : []).map(String))]
      .filter(id => mongoose.Types.ObjectId.isValid(id) && id !== String(hostId))
      .slice(0, MAX_FRIENDS);
    if (!ids.length) return 0;
    const pairs = ids.map(id => [String(hostId), id].sort().join(':'));
    const rows = await Friendship.find({ pair: { $in: pairs }, status: 'accepted' }).select('pair').lean();
    const ok = new Set(rows.map(r => r.pair));
    let sent = 0;
    for (const id of ids) {
      if (!ok.has([String(hostId), id].sort().join(':'))) continue;
      await notifyUser(id, {
        title: `📅 ${hostName || 'A friend'} wants to meet`,
        body: `${subject || 'Meeting'} · tap to pick a time`,
        url: `/book/${bookingId}`,
        tag: `friend-meet-${bookingId}`
      });
      sent++;
    }
    return sent;
  } catch (err) {
    logger.error('Friend meeting ping failed (non-fatal):', err.message);
    return 0;
  }
}

module.exports = { pingFriendsAboutMeeting, MAX_FRIENDS };
