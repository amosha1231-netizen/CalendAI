const assert = require('node:assert/strict');
const { test } = require('node:test');
const cc = require('../services/challengeCommunity');
const FEATURED = require('../config/featuredChallenges');

test('public name is first name and last initial only', () => {
  assert.equal(cc.publicName('Dana Levi'), 'Dana L.');
  assert.equal(cc.publicName('  דנה  בת  לוי '), 'דנה ל.');
  assert.equal(cc.publicName('Amos'), 'Amos');
  assert.equal(cc.publicName(''), '');
  assert.equal(cc.publicName(undefined), '');
});

test('post text: no links, contacts or slurs, max length', () => {
  assert.equal(cc.checkPostText('  יום 6! שתיתי 3 ליטר  ').text, 'יום 6! שתיתי 3 ליטר');
  assert.equal(cc.checkPostText('').code, 'empty');
  assert.equal(cc.checkPostText('x'.repeat(501)).code, 'too_long');
  assert.equal(cc.checkPostText('תראו https://spam.example').code, 'link');
  assert.equal(cc.checkPostText('כנסו ל-www.spam.com').code, 'link');
  assert.equal(cc.checkPostText('תכתבו לי dana@gmail.com').code, 'contact');
  assert.equal(cc.checkPostText('תתקשרו 050-123-4567').code, 'contact');
  assert.equal(cc.checkPostText('איזה fuck').code, 'blocked');
  assert.ok(cc.checkPostText('הלכתי 10,000 צעדים ב-1.12').text);
  assert.ok(cc.checkPostText('זינקתי מהמיטה ב-6').text, 'a word that only starts like a slur is fine');
});

test('next slot is Monday or Thursday at 10:00 Israel time', () => {
  // Sunday Nov 29 2026, 12:00 UTC → Monday Nov 30, 10:00 Israel (UTC+2) = 08:00 UTC
  assert.equal(cc.nextSlot(new Date('2026-11-29T12:00:00Z')).toISOString(), '2026-11-30T08:00:00.000Z');
  // Exactly at the Monday slot → the Thursday after
  assert.equal(cc.nextSlot(new Date('2026-11-30T08:00:00Z')).toISOString(), '2026-12-03T08:00:00.000Z');
  // Summer time (UTC+3): Monday Jul 6 2026, 10:00 Israel = 07:00 UTC
  assert.equal(cc.nextSlot(new Date('2026-07-05T00:00:00Z')).toISOString(), '2026-07-06T07:00:00.000Z');
});

test('completion counts each participant from the day they joined', () => {
  const ps = [
    { userId: 'a', joinedAt: '2026-11-01T10:00:00Z' },
    { userId: 'b', joinedAt: '2026-11-27T10:00:00Z' }
  ];
  const marks = [
    { userId: 'a', date: '2026-11-28' }, { userId: 'b', date: '2026-11-28' },
    { userId: 'a', date: '2026-11-27' },
    { userId: 'a', date: '2026-11-22' }
  ];
  const s = cc.completionStats(ps, marks, '2026-11-28', 7);
  assert.equal(s.days.length, 7);
  assert.equal(s.days[0].date, '2026-11-22');
  assert.deepEqual(s.today, { date: '2026-11-28', done: 2, eligible: 2, pct: 100 });
  assert.deepEqual(s.days[5], { date: '2026-11-27', done: 1, eligible: 2, pct: 50 });
  // a: 7 eligible days, 3 done; b: 2 eligible, 1 done → 4/9
  assert.equal(s.pct, Math.round(400 / 9));
  assert.equal(cc.completionStats([], [], '2026-11-28').pct, 0);
});

test('official posts: 16 per launch challenge, unique keys, both languages', () => {
  const keys = new Set();
  const featured = new Set(FEATURED.map(c => c.key));
  const per = {};
  for (const p of cc.OFFICIAL_POSTS) {
    assert.ok(!keys.has(p.key), p.key);
    keys.add(p.key);
    assert.ok(featured.has(p.challenge), p.challenge);
    assert.ok(p.title && p.text && p.titleEn && p.textEn, p.key);
    assert.ok(p.text.length <= 1500, p.key);
    per[p.challenge] = (per[p.challenge] || 0) + 1;
  }
  assert.deepEqual(per, { 'water-3l': 16, 'walk-10k': 16, 'sleep-23': 16, 'no-phone-bed': 16, 'read-20': 16 });
});

test('seeding inserts as pending and refreshes text only while pending', async () => {
  const calls = [];
  const ChallengePost = { updateOne: async (...args) => { calls.push(args); } };
  const n = await cc.seedOfficialPosts(ChallengePost, new Map([['water-3l', 'g1']]), [
    { key: 'water-3l-01', challenge: 'water-3l', order: 1, title: 'T', text: 'x', titleEn: 'T', textEn: 'x' },
    { key: 'nope-01', challenge: 'nope', order: 1, title: 'T', text: 'x' }
  ]);
  assert.equal(n, 1);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0][0], { officialKey: 'water-3l-01' });
  assert.equal(calls[0][1].$setOnInsert.status, 'pending');
  assert.equal(calls[0][1].$setOnInsert.goalId, 'g1');
  assert.deepEqual(calls[1][0], { officialKey: 'water-3l-01', status: 'pending' });
});

test('feed filter hides unpublished official posts, hidden posts and muted authors', () => {
  const { visibleFilter, toPublicPost } = require('../routes/communityRoutes');
  const anon = visibleFilter('g', null);
  assert.equal(anon.$or.length, 2);
  assert.equal(anon.$or[0].status, 'approved');
  assert.ok(anon.$or[0].publishAt.$lte instanceof Date);
  const viewer = { id: '64b000000000000000000001', isOwner: false, muted: new Set(['64b000000000000000000002']) };
  const f = visibleFilter('g', viewer);
  assert.equal(f.$or.length, 3, 'my own hidden post stays visible to me');
  assert.equal(f.authorId.$nin.length, 1);
  const p = toPublicPost({ _id: 'p1', authorId: '64b000000000000000000001', text: 'hi', likes: ['64b000000000000000000001'], reports: [{ userId: 'x' }] }, viewer, new Map([['64b000000000000000000001', 'Dana L.']]));
  assert.equal(p.author, 'Dana L.');
  assert.equal(p.mine, true);
  assert.equal(p.liked, true);
  assert.equal(p.reports, undefined, 'report counts are for the owner only');
  assert.equal(JSON.stringify(p).includes('64b0'), false, 'no user ids leave the server');
});

test('pre-approved batch: first two per challenge now, the rest one Monday/Thursday slot each, nothing else touched', async () => {
  const docs = [1, 2, 3, 4].map(order => ({ _id: `p${order}`, goalId: 'g1', order }));
  const updates = [];
  const ChallengePost = {
    find: () => ({ sort: () => ({ select: () => ({ lean: async () => docs }) }) }),
    findOne: () => ({ sort: () => ({ select: () => ({ lean: async () => null }) }) }),
    updateOne: async (filter, update) => { updates.push([filter, update.$set]); }
  };
  const now = new Date('2026-11-29T08:00:00Z'); // Sunday
  const n = await cc.approvePreapprovedPosts(ChallengePost, now);
  assert.equal(n, 4);
  assert.equal(updates[0][1].publishAt.toISOString(), now.toISOString());
  assert.equal(updates[1][1].publishAt.toISOString(), now.toISOString());
  assert.equal(updates[2][1].publishAt.toISOString(), '2026-11-30T08:00:00.000Z'); // Monday 10:00 Israel
  assert.equal(updates[3][1].publishAt.toISOString(), '2026-12-03T08:00:00.000Z'); // Thursday
  assert.deepEqual(updates[2][0], { _id: 'p3', status: 'pending' });
  assert.ok(updates.every(u => u[1].status === 'approved'));
});
