// v51 第29回: the outing checklist (atokore-tools-v51/tools-outing-v51.js). The presets are examples only.
const test = require('node:test'), assert = require('node:assert/strict');
const O = require('../atokore-tools-v51/tools-outing-v51.js');

test('examples per age: no duplicates, no amounts claimed, the current insurance documents; unknown age gives none', () => {
  for (const age of Object.keys(O.AGES)) {
    const l = O.exampleList(age), long = O.exampleList(age, true);
    assert.equal(new Set(l).size, l.length, age);
    assert.ok(long.length > l.length && l.every(n => long.includes(n)), 'long adds rows: ' + age);
    assert.ok(l.length <= O.MAX_ROWS && l.every(n => n.length <= O.MAX_NAME));
    assert.ok(l.includes('マイナ保険証または資格確認書・子どもの医療証'));
    assert.ok(!l.some(n => /健康保険証|[0-9０-９]+枚|必ず|必須/.test(n)), age);
  }
  assert.ok(O.exampleList('m0').includes('おしりふき') && !O.exampleList('y3').includes('おしりふき'));
  assert.deepEqual(O.exampleList('adult'), []); assert.deepEqual(O.exampleList('__proto__'), []);
});

test('changing the age swaps only the examples; the visitor\'s own rows (and their checks) stay', () => {
  let s = O.rebuild(null, 'm0', false);
  assert.ok(O.valid(s)); assert.ok(s.rows.every(r => r.ex && !r.done));
  const a = O.addRows(s, '日焼け止め、薬,おしりふき\n'); s = a.state;
  assert.equal(a.added, 2); assert.deepEqual(a.duplicate, ['おしりふき']);
  s.rows.find(r => r.n === '薬').done = true;
  s = O.rebuild(s, 'y3', true);
  assert.equal(s.age, 'y3'); assert.equal(s.long, true);
  assert.deepEqual(s.rows.filter(r => !r.ex).map(r => [r.n, r.done]), [['日焼け止め', false], ['薬', true]]);
  assert.ok(!s.rows.some(r => r.n === 'おしりふき'), 'a y3 example list has no diaper wipes');
});

test('limits and strict shape: 40 rows, duplicate names, bad fields are unreadable', () => {
  let s = O.rebuild(null, null, false);
  const r = O.addRows(s, Array.from({ length: 45 }, (_, i) => 'item' + i).join('、'));
  assert.equal(r.state.rows.length, O.MAX_ROWS); assert.equal(r.full, true);
  for (const bad of [null, {}, { v: 2, age: null, long: false, rows: [] }, { v: 1, age: 'x', long: false, rows: [] }, { v: 1, age: null, long: 'no', rows: [] },
    { v: 1, age: null, long: false, rows: [{ n: 'a', ex: false, done: false }, { n: 'a', ex: true, done: false }] }, { v: 1, age: null, long: false, rows: [{ n: '', ex: false, done: false }] }])
    assert.equal(O.valid(bad), false, JSON.stringify(bad));
});

test('text: heading with the age, unchecked rows first', () => {
  let s = O.rebuild(null, 'y1', false); s = O.addRows(s, '帽子').state; s.rows[0].done = true;
  const t = O.toText(s).split('\n');
  assert.equal(t[0], 'お出かけの持ち物（1〜2歳）');
  assert.equal(t[t.length - 1], '☑ ' + s.rows[0].n); assert.ok(t.includes('□ 帽子'));
  assert.equal(O.toText({}), '');
});
