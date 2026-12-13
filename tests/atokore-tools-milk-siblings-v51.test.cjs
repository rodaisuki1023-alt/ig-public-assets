// v51 第32回: the milk refill calculator (purchase planning only) and the siblings' item totals.
const test = require('node:test'), assert = require('node:assert/strict');
const T = require('../atokore-tools-v51/tools-calc-v51.js');
const K = require('../atokore-tools-v51/tools-siblings-v51.js');

test('milk: unopened cans + the opened can, days left, a month in cans (rounded up); the earlier milkDays is unchanged', () => {
  assert.deepEqual(T.milkPlan({ canGrams: 800, cans: 2, openedGrams: 300, perFeedGrams: 20, feedsPerDay: 5 }), { total: 1900, perDay: 100, days: 19, monthGrams: 3000, monthCans: 4, monthDays: 30 });
  assert.equal(T.milkPlan({ canGrams: 800, cans: 0, openedGrams: 250, perFeedGrams: 13.5, feedsPerDay: 7, monthDays: 31 }).days, 2);
  assert.equal(T.milkPlan({ canGrams: 800, cans: 1, openedGrams: '', perFeedGrams: 20, feedsPerDay: 5 }).total, 800, 'a blank opened can is 0');
  assert.deepEqual(T.milkDays({ canGrams: 800, cans: 1, perFeedGrams: 20, feedsPerDay: 5 }), { perDay: 100, days: 8, total: 800 });
});

test('milk: every input is checked and explained; no amount is ever suggested', () => {
  const base = { canGrams: 800, cans: 1, openedGrams: 0, perFeedGrams: 20, feedsPerDay: 5 };
  for (const [patch, re] of [[{ canGrams: '' }, /内容量/], [{ cans: 1.5 }, /未開封/], [{ openedGrams: 900 }, /開封済み/], [{ cans: 0, openedGrams: 0 }, /どちらか|入力してください/],
    [{ perFeedGrams: 0 }, /1回/], [{ feedsPerDay: 21 }, /回数/], [{ monthDays: 27 }, /月の日数/]])
    assert.match(T.milkPlan({ ...base, ...patch }).error, re, JSON.stringify(patch));
  assert.ok(!('suggested' in T.milkPlan(base)));
});

const two = { v: 1, children: [{ id: 'a', name: '上の子' }, { id: 'b', name: '下の子' }], rows: [
  { id: '1', name: 'おむつ', shared: false, per: { a: 0, b: 5 }, have: 3, ex: true },
  { id: '2', name: '着替え', shared: false, per: { a: 2, b: 2 }, have: 6, ex: true },
  { id: '3', name: 'おしりふき', shared: true, need: 1, have: null, ex: true },
  { id: '4', name: 'ビニール袋', shared: true, need: 3, have: 0, ex: false },
  { id: '5', name: '帽子', shared: false, per: { a: 0, b: 0 }, have: null, ex: false },
] };
test('siblings: per-child items are summed, shared ones counted once; blank at home is "check", never "short"', () => {
  assert.deepEqual(K.totals(two).map(x => [x.name, x.need, x.status, x.short]), [['おむつ', 5, 'short', 2], ['着替え', 4, 'enough', 0], ['おしりふき', 1, 'check', 0], ['ビニール袋', 3, 'short', 3], ['帽子', 0, 'none', 0]]);
  assert.deepEqual(K.totals(two)[0].byChild, [{ child: '上の子', qty: 0 }, { child: '下の子', qty: 5 }]);
  assert.equal(K.toText(two), 'きょうだいの持ち物（上の子・下の子）\n■ 足りない物\n□ おむつ あと2（必要5・家に3）\n□ ビニール袋 あと3（必要3・家に0）\n■ 家にある数を確認\n□ おしりふき（必要1）');
});

test('siblings: strict shape — 2 to 4 children, unique names, whole numbers 0-999; anything else is unreadable', () => {
  const bad = [{ ...two, children: [two.children[0]] }, { ...two, children: [...two.children, { id: 'c', name: 'c' }, { id: 'd', name: 'd' }, { id: 'e', name: 'e' }] },
    { ...two, rows: [...two.rows, { ...two.rows[0], id: '9' }] }, { ...two, rows: [{ ...two.rows[0], have: 1.5 }] }, { ...two, rows: [{ ...two.rows[0], per: { a: 1, z: 1 } }] },
    { ...two, rows: [{ ...two.rows[2], need: null }] }, { ...two, v: 2 }, null];
  for (const s of bad) assert.equal(K.valid(s), false, JSON.stringify(s)?.slice(0, 80));
  assert.equal(K.toText(null), ''); assert.deepEqual(K.totals({}), []);
});
