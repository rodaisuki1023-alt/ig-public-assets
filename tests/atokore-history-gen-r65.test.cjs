'use strict';
// 第65回 (統括 第64回 H64-1 / H64-2): the 統括's synthetic reproduction, kept as a unit test of the fixed module.
// data-safety-v19.js runs unchanged in a VM with a synthetic localStorage (faults per key) and a journal stub; the
// photo module is the real product-photos-v30.js. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../atokore-live-v125/data-safety-v19.js'), 'utf8');
const photoSource = fs.readFileSync(path.join(__dirname, '../atokore-live-v125/product-photos-v30.js'), 'utf8');
const HISTORY = 'atokoreHistoryV1', GEN = HISTORY + ':gen';

function setup({ post, entries = [], photoApi } = {}) {
  const map = new Map(entries); let fault = null, bodyWritten = false; let currentPost = post; const calls = [];
  const store = {
    getItem: k => map.has(k) ? map.get(k) : null,
    setItem(k, v) {
      if ((k === GEN && (fault === 'gen' || (fault === 'afterBody' && bodyWritten))) || (k === HISTORY && fault === 'body')) throw Object.assign(new Error('synthetic quota'), { name: 'QuotaExceededError' });
      map.set(k, String(v)); if (k === HISTORY) bodyWritten = true;
    },
    removeItem: k => map.delete(k),
  };
  let committed = null;
  const journal = {
    active: () => true, initializing: () => false, failed: () => false,
    readWholeMeta: async () => ({ post: currentPost }),
    finishPost: async op => { calls.push(['finishPost', op]); if (currentPost?.opId !== op) return false; currentPost = null; return true; },
    restoreWhole: async req => { committed = req; currentPost = { ...req.post, opId: req.opId, rev: 11, at: Date.now() }; calls.push(['restoreWhole', req.post.photos]); },
    settleStage: async () => 'revoked',
  };
  const root = { localStorage: store, AtokoreJournal: journal, AtokoreProductPhotos: photoApi, items: [], buys: [], routines: [], navigator: {},
    console: { error: (...a) => calls.push(['error', a[0]]) }, setTimeout, clearTimeout };
  vm.createContext(root); vm.runInContext(source, root);
  return { api: root.AtokoreDataSafety, map, calls, fault: f => { fault = f; bodyWritten = false; }, getPost: () => currentPost, getCommit: () => committed };
}
const titles = raw => JSON.parse(raw).map(h => h.title);
const A = JSON.stringify([{ id: 'r1', ts: 1, title: 'restored A' }]);
const pending = (extra = {}) => ({ opId: 'a', rev: 10, at: 1000, photos: 'none', history: A, historyBase: ['i:old'], ...extra });

test('H64-1 (統括 case) the history went in, only its generation mark was refused; the person adds an entry; the retry keeps it and finishes', async () => {
  const s = setup({ post: pending(), entries: [[HISTORY, JSON.stringify([{ id: 'old', ts: 1, title: 'old' }])], [GEN, '9']] });
  s.fault('afterBody');
  assert.equal(await s.api.rollForward(), 'partial');
  assert.equal(s.map.get(HISTORY), A);                       // the history went in
  assert.equal(s.getPost().opId, 'a');                       // still pending
  s.fault(null);
  s.map.set(HISTORY, JSON.stringify([{ id: 'p1', ts: 2000, title: 'new user action' }, ...JSON.parse(A)]));
  assert.equal(await s.api.rollForward(), 'done');
  assert.deepEqual(titles(s.map.get(HISTORY)), ['new user action', 'restored A']);
  assert.equal(s.map.get(GEN), '10'); assert.equal(s.getPost(), null);
});

test('H64-1 every write of the mark refused: nothing is written; an entry added meanwhile is kept on top once the write goes through', async () => {
  const s = setup({ post: pending(), entries: [[HISTORY, JSON.stringify([{ id: 'old', ts: 1, title: 'old' }])], [GEN, '9']] });
  s.fault('gen');
  assert.equal(await s.api.rollForward(), 'partial');
  assert.deepEqual(titles(s.map.get(HISTORY)), ['old']); assert.equal(s.map.get(GEN), '9');
  s.map.set(HISTORY, JSON.stringify([{ id: 'p1', ts: 2000, title: 'new user action' }, { id: 'old', ts: 1, title: 'old' }]));
  s.fault(null);
  assert.equal(await s.api.rollForward(), 'done');
  assert.deepEqual(titles(s.map.get(HISTORY)), ['new user action', 'restored A']);
});

test('H64-1 the history itself refused: the intent is taken back, so an entry added later never makes the retry skip the restored history', async () => {
  const s = setup({ post: pending(), entries: [[HISTORY, JSON.stringify([{ id: 'old', ts: 1, title: 'old' }])], [GEN, '9']] });
  s.fault('body');
  assert.equal(await s.api.rollForward(), 'partial');
  assert.equal(s.map.get(GEN), '9'); assert.deepEqual(titles(s.map.get(HISTORY)), ['old']);
  s.fault(null);
  s.map.set(HISTORY, JSON.stringify([{ id: 'p1', ts: 2000, title: 'new user action' }, { id: 'old', ts: 1, title: 'old' }]));
  assert.equal(await s.api.rollForward(), 'done');
  assert.deepEqual(titles(s.map.get(HISTORY)), ['new user action', 'restored A']);
});

test('H64-1 the intent of the same record with the history never written (a tab ended between): an entry added since does not make the retry skip it', async () => {
  const s = setup({ post: pending(), entries: [[HISTORY, JSON.stringify([{ id: 'p1', ts: 2000, title: 'new user action' }, { id: 'old', ts: 1, title: 'old' }])], [GEN, JSON.stringify({ rev: 10, b: 'x', a: 'y' })]] });
  assert.equal(await s.api.rollForward(), 'done');
  assert.deepEqual(titles(s.map.get(HISTORY)), ['new user action', 'restored A']); assert.equal(s.map.get(GEN), '10');
});

test('H64-1 a record of the previous version (no history base): entries dated at or after its commit are kept', async () => {
  const post = pending(); delete post.historyBase;
  const s = setup({ post, entries: [[HISTORY, JSON.stringify([{ id: 'p1', ts: 2000, title: 'new user action' }, { id: 'old', ts: 1, title: 'old' }])]] });
  assert.equal(await s.api.rollForward(), 'done');
  assert.deepEqual(titles(s.map.get(HISTORY)), ['new user action', 'restored A']);
});

test('H64-1 the intent of the same record with the history already changed since: never written again', async () => {
  const s = setup({ post: pending(), entries: [[HISTORY, '[]'], [GEN, JSON.stringify({ rev: 10, b: 'x', a: 'y' })]] });
  assert.equal(await s.api.rollForward(), 'done');
  assert.equal(s.map.get(HISTORY), '[]'); assert.equal(s.map.get(GEN), '10');
});

test('H64-1 a newer mark than the record (a later restore or undo): the record writes nothing', async () => {
  const s = setup({ post: pending(), entries: [[HISTORY, '[{"title":"newer"}]'], [GEN, '12']] });
  assert.equal(await s.api.rollForward(), 'done');
  assert.equal(s.map.get(HISTORY), '[{"title":"newer"}]'); assert.equal(s.map.get(GEN), '12');
});

test('H64-2 (統括 case) the photo module is not loaded before a restore: refused, nothing committed', async () => {
  const s = setup({ post: null, entries: [[HISTORY, '[]']] });
  const data = { items: [{ id: 1, name: 'test', qty: 1, unit: '個' }], buys: [], routines: [] };
  const photos = [{ id: '1', name: 'test', unit: '個', jpeg: Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]).toString('base64') }];
  const p = { atob }; vm.createContext(p); vm.runInContext(photoSource, p);
  assert.equal(p.AtokoreProductPhotos.parsePhotos(photos, data.items).length, 1);   // a photo the module accepts
  const parsed = s.api.parseBackup(JSON.stringify({ app: 'atokore', format: 2, data, photos, history: [] }));
  assert.equal(await s.api.applyRestore(parsed, 10), false);
  assert.equal(s.getCommit(), null); assert.equal(s.getPost(), null);
  assert.deepEqual(s.calls.filter(c => c[0] === 'restoreWhole'), []);
});
