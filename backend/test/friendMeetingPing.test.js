const test = require('node:test');
const assert = require('node:assert/strict');
const { pingFriendsAboutMeeting } = require('../services/friendMeetingPing');

const HOST = '64b000000000000000000001';
const F1 = '64b000000000000000000002';
const F2 = '64b000000000000000000003';
const pairOf = (a, b) => [a, b].sort().join(':');

function setup(acceptedPairs) {
  const sent = [];
  const Friendship = { find: q => ({ select: () => ({ lean: async () => q.pair.$in.filter(p => acceptedPairs.includes(p)).map(pair => ({ pair })) }) }) };
  const notifyUser = async (id, msg) => { sent.push([id, msg]); return { sent: 1 }; };
  return { sent, Friendship, notifyUser };
}

test('only accepted friends get the meeting link', async () => {
  const { sent, Friendship, notifyUser } = setup([pairOf(HOST, F1)]);
  const n = await pingFriendsAboutMeeting({ Friendship, notifyUser, hostId: HOST, hostName: 'Dana', friendUserIds: [F1, F2, 'junk', HOST], subject: 'Coffee', bookingId: 'dyn_1' });
  assert.equal(n, 1);
  assert.equal(sent[0][0], F1);
  assert.equal(sent[0][1].url, '/book/dyn_1');
});

test('empty or invalid input sends nothing and never throws', async () => {
  const { sent, Friendship, notifyUser } = setup([]);
  assert.equal(await pingFriendsAboutMeeting({ Friendship, notifyUser, hostId: HOST, friendUserIds: undefined, bookingId: 'x' }), 0);
  assert.equal(await pingFriendsAboutMeeting({ Friendship: { find: () => { throw new Error('db'); } }, notifyUser, hostId: HOST, friendUserIds: [F1], bookingId: 'x', logger: { error() {} } }), 0);
  assert.equal(sent.length, 0);
});
