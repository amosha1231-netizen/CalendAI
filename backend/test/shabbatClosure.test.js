const test = require('node:test');
const assert = require('node:assert');
const shabbatService = require('../services/shabbatService');

test('Shabbat closure is on by default and can be switched off', () => {
  const saved = process.env.SHABBAT_CLOSURE;
  try {
    delete process.env.SHABBAT_CLOSURE;
    assert.strictEqual(shabbatService.isClosureEnabled(), true);
    assert.strictEqual(shabbatService.getShabbatStatus().closureEnabled, true);
    for (const v of ['off', 'OFF', 'false', '0', 'no']) {
      process.env.SHABBAT_CLOSURE = v;
      assert.strictEqual(shabbatService.isClosureEnabled(), false, v);
    }
    assert.strictEqual(shabbatService.getShabbatStatus().closureEnabled, false);
    process.env.SHABBAT_CLOSURE = 'on';
    assert.strictEqual(shabbatService.isClosureEnabled(), true);
  } finally {
    if (saved === undefined) delete process.env.SHABBAT_CLOSURE; else process.env.SHABBAT_CLOSURE = saved;
  }
});

test('Shabbat closure applies only to users in Israel', () => {
  assert.strictEqual(shabbatService.isClosureLocation({ timeZone: 'Asia/Jerusalem' }), true);
  assert.strictEqual(shabbatService.isClosureLocation({ timeZone: 'Asia/Tel_Aviv' }), true);
  assert.strictEqual(shabbatService.isClosureLocation({ timeZone: 'America/Los_Angeles' }), false);
  assert.strictEqual(shabbatService.isClosureLocation({ timeZone: 'America/New_York' }), false);
});
