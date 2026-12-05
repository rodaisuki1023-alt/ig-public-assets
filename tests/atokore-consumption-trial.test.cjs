const test = require('node:test');
const assert = require('node:assert/strict');
const { suggestDailyUse } = require('../scripts/atokore/consumption-trial.cjs');

const scope = { today: '2026-12-04', productId: 'synthetic', size: 'M', unit: '枚' };
const row = (from, to, open, purchased, close) => ({
  from, to, open, purchased, close, productId: 'synthetic', size: 'M',
  unit: '枚', complete: true, otherAdjustments: false,
});
const samples = [
  row('2026-11-19', '2026-11-24', 40, 100, 110),
  row('2026-11-24', '2026-11-29', 110, 0, 80),
  row('2026-11-29', '2026-12-04', 80, 0, 50),
];

test('bulk and no-purchase intervals can corroborate identical consumption', () => {
  assert.deepEqual(suggestDailyUse(samples, scope), { status: 'suggestion', perDay: 6, intervals: 3 });
});
test('refuses purchases alone, missing or overlapping observations and mismatched products', () => {
  assert.equal(suggestDailyUse([{ purchased: 60 }], scope).reason, 'insufficient');
  for (const change of [
    { close: undefined }, { complete: false }, { otherAdjustments: true }, { size: 'L' },
    { unit: '缶' }, { productId: 'other' }, { from: '2026-11-17' },
  ]) assert.equal(suggestDailyUse([samples[0], { ...samples[1], ...change }, samples[2]], scope).reason, 'unverified');
});
test('refuses volatile data and stale observations', () => {
  assert.equal(suggestDailyUse([...samples.slice(0, 2), { ...samples[2], close: 20 }], scope).reason, 'unstable');
  assert.equal(suggestDailyUse(samples, { ...scope, today: '2026-12-19' }).reason, 'stale');
});
