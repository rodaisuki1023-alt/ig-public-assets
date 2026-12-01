// v51 第35回: the free tools keep the visitor's own numbers on the device (Work 第34回 P1), and the app no longer shows the
// earlier prices on the my-page preview (P1). No network; '' and '0' differ; an unreadable save is never overwritten.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const S = require('../atokore-tools-v51/tools-store-v51.js');
const mem = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };
const F = ['bags', 'perBag', 'loose', 'perDay'];

test('saved and read back as typed: 0 is not blank, decimals kept, the saved time in JST; nothing else is stored', () => {
  const st = mem(), a = S.open('k', F, st);
  assert.equal(a.save({ bags: '2', perBag: '60', loose: '0', perDay: '6.5', extra: 'x' }, Date.parse('2026-12-01T00:05:00Z')), true);
  const o = JSON.parse(st.m.get('k'));
  assert.deepEqual(o, { v: 1, savedAt: '2026-12-01T00:05:00.000Z', values: { bags: '2', perBag: '60', loose: '0', perDay: '6.5' } });
  const b = S.open('k', F, st);
  assert.deepEqual(b.saved().values, { bags: '2', perBag: '60', loose: '0', perDay: '6.5' });
  assert.equal(S.jstLabel(o.savedAt), '12月1日 9:05');
  a.save({ bags: '', perBag: '-3', loose: '1e5', perDay: '<b>' });
  assert.deepEqual(JSON.parse(st.m.get('k')).values, { bags: '', perBag: '', loose: '', perDay: '' }, 'invalid input is never stored');
});

test('an unreadable save is not overwritten until the person clears it; a storage that refuses still lets the page work', () => {
  for (const bad of ['{"v":2}', 'not json', '{"v":1,"savedAt":"x","values":{}}', '{"v":1,"savedAt":"2026-12-01T00:00:00Z","values":{"name":"ゆうと"}}']) {
    const st = mem({ k: bad }), a = S.open('k', F, st);
    assert.equal(a.locked(), true, bad); assert.equal(a.save({ bags: '1' }), false); assert.equal(st.m.get('k'), bad);
    assert.equal(a.clear(), true); assert.equal(st.m.has('k'), false); assert.equal(a.locked(), false); assert.equal(a.save({ bags: '1' }), true);
  }
  const full = { getItem: () => null, setItem: () => { throw Error('QuotaExceeded'); }, removeItem: () => {} };
  assert.equal(S.open('k', F, full).save({ bags: '1' }), false);
  const blocked = { getItem: () => { throw Error('SecurityError'); }, setItem: () => {}, removeItem: () => {} };
  assert.equal(S.open('k', F, blocked).locked(), true, 'storage blocked: treated as unreadable, never written');
});

test('the my-page preview names no price (prices are asked only in the demand validation); it still says nothing is sold', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'atokore-live-v125', 'index.html'), 'utf8');
  const d = (html.match(/id="atkPremiumDisclosure">([^<]*)</) || [])[1];
  assert.ok(d, 'disclosure found'); assert.doesNotMatch(d, /\d[\d,]*円/); assert.match(d, /購入・契約・請求は発生しません/); assert.match(d, /検討中/);
  assert.doesNotMatch(html, /月398円|年3,980円|年3980円/);
});
