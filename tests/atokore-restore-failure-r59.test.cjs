// 第59回 (coordinator finding on 6248567, also present in K): applyRestore wrote BEFORE_RESTORE (the undo copy of the
// data before the restore) BEFORE save(), and when save() failed it put the in-memory state back but left the undo copy
// overwritten: the earlier restore could no longer be undone. Synthetic data only; the journal refusal is injected.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const source = path.resolve(__dirname, '../atokore-live-v125/data-safety-v19.js');
const row = (id, name = 'テスト商品') => ({ id, name, qty: 1, unit: '個' });
const empty = () => ({ items: [], buys: [], routines: [] });

function screen(t, journal) {
  const dom = new JSDOM('<body><section id="pg-premium"><div class="section"></div></section><div id="sheet"></div></body>', { url: 'https://example.invalid/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const w = dom.window;
  const initial = { ...empty(), items: [row(11, 'テスト保存済み')] };
  w.eval('var items = [], buys = [], routines = [];');
  w.items = initial.items; w.buys = initial.buys; w.routines = initial.routines;
  w.localStorage.setItem('atokoreTrialV4', JSON.stringify(initial));
  w.localStorage.setItem('atokoreTrialV4BeforeRestore', JSON.stringify({ at: 1, data: { ...empty(), items: [row(5, 'テスト以前の控え')] } }));
  w.localStorage.setItem('atokoreHistoryV1', '[{"title":"テスト既存履歴"}]');
  const calls = { confirm: 0, photos: 0 };
  w.AtokoreConfirm = { ask: async () => { calls.confirm++; return true; } };
  w.AtokoreProductPhotos = { parsePhotos: x => x, replaceAll: async () => { calls.photos++; } };
  w.render = () => {};
  if (journal) w.AtokoreJournal = journal(w);
  w.eval(fs.readFileSync(source, 'utf8'));
  const snapshot = () => Object.fromEntries(Object.keys(w.localStorage).map(k => [k, w.localStorage.getItem(k)]));
  async function choose(state, extra = {}) {
    w.atkOpenBackup();
    const input = w.document.querySelector('.atk-backup-file');
    const text = JSON.stringify({ app: 'atokore', data: state, ...extra });
    Object.defineProperty(input, 'files', { value: [{ size: text.length, text: async () => text }] });
    input.dispatchEvent(new w.Event('change'));
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
  }
  return { w, initial, calls, snapshot, choose };
}
const memory = w => JSON.parse(w.JSON.stringify({ items: w.items, buys: w.buys, routines: w.routines }));

test('a restore whose save is refused leaves the data, the earlier undo copy, the history and the photos as they were', async t => {
  const s = screen(t, () => ({ capture: () => false }));
  const before = s.snapshot();
  await s.choose({ ...empty(), items: [row(7, 'テスト復元候補')] }, { history: [{ title: 'テスト復元の履歴' }] });
  assert.equal(s.calls.confirm, 1);
  assert.deepEqual(s.snapshot(), before, 'localStorage (data, BeforeRestore, history) unchanged');
  assert.deepEqual(memory(s.w), s.initial, 'in-memory state back to what is stored');
  assert.equal(s.calls.photos, 0, 'photos were not replaced');
});

test('a refused restore never overwrites an undo copy another tab wrote meanwhile', async t => {
  const other = JSON.stringify({ at: 2, data: { ...empty(), items: [row(9, 'テスト他タブの控え')] } });
  const s = screen(t, w => ({ capture: () => { w.localStorage.setItem('atokoreTrialV4BeforeRestore', other); return false; } }));
  await s.choose({ ...empty(), items: [row(7, 'テスト復元候補')] });
  assert.equal(s.w.localStorage.getItem('atokoreTrialV4BeforeRestore'), other, "the other tab's copy stays");
});

test('a restore that saves keeps the old behaviour: new data, undo copy of the data before, history replaced, photos once', async t => {
  const s = screen(t, () => ({ capture: () => true }));
  const next = { ...empty(), items: [row(7, 'テスト復元候補')] };
  await s.choose(next, { history: [{ title: 'テスト復元の履歴' }] });
  assert.deepEqual(memory(s.w), next);
  assert.deepEqual(JSON.parse(s.w.localStorage.getItem('atokoreTrialV4BeforeRestore')).data, s.initial);
  assert.equal(JSON.parse(s.w.localStorage.getItem('atokoreHistoryV1'))[0].title, 'テスト復元の履歴');
  assert.equal(s.calls.photos, 1);
});

test('a refused restore with no earlier undo copy leaves no undo copy behind', async t => {
  const s = screen(t, () => ({ capture: () => false }));
  s.w.localStorage.removeItem('atokoreTrialV4BeforeRestore');
  await s.choose({ ...empty(), items: [row(7, 'テスト復元候補')] });
  assert.equal(s.w.localStorage.getItem('atokoreTrialV4BeforeRestore'), null);
});

test('when the restored history cannot be written, the restore says so instead of hiding it', async t => {
  const s = screen(t, () => ({ capture: () => true }));
  const original = s.w.Storage.prototype.setItem;
  s.w.Storage.prototype.setItem = function (k, v) { if (k === 'atokoreHistoryV1') throw new Error('quota'); return original.call(this, k, v); };
  await s.choose({ ...empty(), items: [row(7, 'テスト復元候補')] }, { history: [{ title: 'テスト復元の履歴' }] });
  assert.match(s.w.document.getElementById('atkSafetyBanner').textContent, /履歴/);
});
