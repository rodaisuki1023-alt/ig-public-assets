// 第59回 (coordinator finding on 6248567, also present in K): applyRestore wrote BEFORE_RESTORE (the undo copy of the
// data before the restore) BEFORE save(), and when save() failed it put the in-memory state back but left the undo copy
// overwritten: the earlier restore could no longer be undone. Synthetic data only; the journal refusal is injected.
// 第61回 (Work High/Medium): the undo copy now lives in the journal and is written by the same commit as the restore
// (stub: tests/atokore-journal-stub.cjs). The same refusals are injected at that commit; the requirements are unchanged:
// a refused restore changes nothing (data, earlier undo copy, history, photos), a saved one does all of it once.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const source = path.resolve(__dirname, '../atokore-live-v125/data-safety-v19.js');
const row = (id, name = 'テスト商品') => ({ id, name, qty: 1, unit: '個' });
const empty = () => ({ items: [], buys: [], routines: [] });

const { journalStub, photoStub } = require('./atokore-journal-stub.cjs');
const LEGACY = { at: 1, data: { ...empty(), items: [row(5, 'テスト以前の控え')] } };
async function screen(t, { fail = null } = {}) {
  const dom = new JSDOM('<body><section id="pg-premium"><div class="section"></div></section><div id="sheet"></div></body>', { url: 'https://example.invalid/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const w = dom.window;
  const initial = { ...empty(), items: [row(11, 'テスト保存済み')] };
  w.eval('var items = [], buys = [], routines = [];');
  w.items = initial.items; w.buys = initial.buys; w.routines = initial.routines;
  w.localStorage.setItem('atokoreTrialV4', JSON.stringify(initial));
  w.localStorage.setItem('atokoreTrialV4BeforeRestore', JSON.stringify(LEGACY));
  w.localStorage.setItem('atokoreHistoryV1', '[{"title":"テスト既存履歴"}]');
  const calls = { confirm: 0 };
  w.AtokoreConfirm = { ask: async () => { calls.confirm++; return true; } };
  const photos = photoStub(); w.AtokoreProductPhotos = photos.api;
  const journal = journalStub(w, initial, { fail }); w.AtokoreJournal = journal.api;
  w.render = () => {};
  w.eval(fs.readFileSync(source, 'utf8'));
  await w.AtokoreDataSafety.startChecked();
  const snapshot = () => Object.fromEntries(Object.keys(w.localStorage).map(k => [k, w.localStorage.getItem(k)]));
  async function choose(state, extra = {}) {
    w.atkOpenBackup();
    const input = w.document.querySelector('.atk-backup-file');
    const text = JSON.stringify({ app: 'atokore', data: state, ...extra });
    Object.defineProperty(input, 'files', { value: [{ size: text.length, text: async () => text }] });
    input.dispatchEvent(new w.Event('change'));
    for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
  }
  return { w, initial, calls, photos, journal, snapshot, choose };
}
const memory = w => JSON.parse(w.JSON.stringify({ items: w.items, buys: w.buys, routines: w.routines }));
const committed = s => ({ rev: s.journal.db.rev, data: s.journal.db.data, undo: s.journal.db.undo, post: s.journal.db.post });

test('the older version\'s undo copy is imported into the journal once, then its localStorage key is removed', async t => {
  const s = await screen(t);
  assert.deepEqual(s.journal.db.undo.data, LEGACY.data);
  assert.equal(s.journal.db.undo.opId, 'legacy');
  assert.equal(s.w.localStorage.getItem('atokoreTrialV4BeforeRestore'), null);
});

for (const code of ['abort', 'quota', 'conflict'])
  test('a restore whose commit is refused (' + code + ') leaves the data, the earlier undo copy, the history and the photos as they were', async t => {
    const s = await screen(t, { fail: kind => kind === 'restore' && code });
    const before = s.snapshot(), journalBefore = committed(s);
    await s.choose({ ...empty(), items: [row(7, 'テスト復元候補')] }, { history: [{ title: 'テスト復元の履歴' }] });
    assert.equal(s.calls.confirm, 1);
    assert.deepEqual(s.snapshot(), before, 'localStorage (data, history) unchanged');
    assert.deepEqual(committed(s), journalBefore, 'journal state and its undo copy unchanged');
    assert.deepEqual(memory(s.w), s.initial, 'in-memory state unchanged');
    assert.equal(s.photos.calls.activate, 0, 'photos were not replaced');
    // 第63回: only this restore's own staged set is removed, once, after the journal revoked it (the start-up check
    // finds no staged set here and removes nothing; before 第63回 it removed every staged set, other tabs' too).
    assert.equal(s.photos.calls.discard, 1, 'this restore\'s own staged photos are dropped once, after the refusal');
    assert.match(s.w.document.getElementById('atkSafetyBanner').textContent, /何も変更していません/);
  });

test('another tab committed meanwhile (revision moved): refused, and that tab\'s undo copy stays', async t => {
  const s = await screen(t);
  const other = { opId: 'other-tab', data: { ...empty(), items: [row(9, 'テスト他タブの控え')] } };
  const realAsk = s.w.AtokoreConfirm.ask;
  s.w.AtokoreConfirm.ask = async (...a) => { s.journal.db.rev += 1; s.journal.db.undo = other; return realAsk(...a); };
  await s.choose({ ...empty(), items: [row(7, 'テスト復元候補')] });
  assert.deepEqual(s.journal.db.undo, other, "the other tab's copy stays");
  assert.match(s.w.document.getElementById('atkSafetyBanner').textContent, /ほかの画面などで内容が保存されたため/);
});

test('a restore that commits: new data, undo copy of the data before, history replaced, photos once, post work finished', async t => {
  const s = await screen(t);
  const next = { ...empty(), items: [row(7, 'テスト復元候補')] };
  await s.choose(next, { history: [{ title: 'テスト復元の履歴' }] });
  assert.deepEqual(memory(s.w), next);
  assert.deepEqual(s.journal.db.data, next);
  assert.deepEqual(s.journal.db.undo.data, s.initial);
  assert.equal(JSON.parse(s.w.localStorage.getItem('atokoreHistoryV1'))[0].title, 'テスト復元の履歴');
  assert.equal(s.photos.calls.stage, 1); assert.equal(s.photos.calls.activate, 1);
  assert.equal(s.journal.db.post, null);
  assert.match(s.w.document.getElementById('atkSafetyBanner').textContent, /復元しました（保存を確定しました/);
});

test('a refused restore with no earlier undo copy leaves no undo copy behind', async t => {
  const s = await screen(t, { fail: kind => kind === 'restore' && 'abort' });
  s.journal.db.undo = null;
  await s.choose({ ...empty(), items: [row(7, 'テスト復元候補')] });
  assert.equal(s.journal.db.undo, null);
  assert.equal(s.w.localStorage.getItem('atokoreTrialV4BeforeRestore'), null);
});

test('when the restored history cannot be written, the restore says so and keeps it as unfinished work', async t => {
  const s = await screen(t);
  const original = s.w.Storage.prototype.setItem;
  s.w.Storage.prototype.setItem = function (k, v) { if (k === 'atokoreHistoryV1') throw new Error('quota'); return original.call(this, k, v); };
  await s.choose({ ...empty(), items: [row(7, 'テスト復元候補')] }, { history: [{ title: 'テスト復元の履歴' }] });
  assert.match(s.w.document.getElementById('atkSafetyBanner').textContent, /変更履歴の反映が終わっていません/);
  assert.equal(s.journal.db.post.kind, 'restore', 'kept for the next start');
  assert.equal(s.w.document.documentElement.dataset.atkSaveState, 'recovery');
  s.w.Storage.prototype.setItem = original;
  assert.equal(await s.w.AtokoreDataSafety.rollForward(), 'done');
  assert.equal(s.journal.db.post, null);
  assert.equal(JSON.parse(s.w.localStorage.getItem('atokoreHistoryV1'))[0].title, 'テスト復元の履歴');
});

test('undo restores the data and history before, once; a second undo is refused', async t => {
  const s = await screen(t);
  await s.choose({ ...empty(), items: [row(7, 'テスト復元候補')] }, { history: [{ title: 'テスト復元の履歴' }] });
  const undoBtn = async () => { s.w.atkOpenBackup(); for (let i = 0; i < 4; i++) await new Promise(r => setImmediate(r)); return s.w.document.querySelector('.atk-backup-undo'); };
  (await undoBtn()).click();
  for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));
  assert.deepEqual(s.journal.db.data, s.initial);
  assert.equal(JSON.parse(s.w.localStorage.getItem('atokoreHistoryV1'))[0].title, 'テスト既存履歴');
  assert.equal(s.photos.calls.undo, 1);
  assert.equal(s.journal.db.undo, null);
  assert.equal(await undoBtn(), null, 'no undo button once used');
});
