// 第63回: shared harness of the restore race / fault-injection specs (r63-*.spec.cjs). It pauses a step of the real
// product at an exact place by wrapping the public API the product itself calls (window.AtokoreJournal /
// window.AtokoreProductPhotos are looked up on every call) and reads every authoritative copy for a full comparison.
const { expect } = require('@playwright/test');
const { open, go, baseState, KEY, HISTORY, appConfirm } = require('./helpers.cjs');
const PHOTO_DB = 'atokorePreviewProductPhotosV19';
const JPEG = [255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1];
const SEED_KEY = JSON.stringify(['2', 'パンパース さらさらケア おむつ テープ M', '袋']), SEED = JPEG.concat([2]);
const EGG_KEY = JSON.stringify(['3', '卵', '個']), MILK_KEY = JSON.stringify(['4', '牛乳', '本']);
const A_BYTES = JPEG.concat([0xa1]), B_BYTES = JPEG.concat([0xb2]);
const dataA = baseState({ items: [{ id: 3, name: '卵', cat: '食料品', qty: 12, unit: '個' }], buys: [], routines: [] });
const dataB = baseState({ items: [{ id: 4, name: '牛乳', cat: '食料品', qty: 2, unit: '本' }], buys: [], routines: [] });
const backup = (data, history, photo) => JSON.stringify({ app: 'atokore', format: 3, photoCompleteness: 'complete', photoCount: 1, data, history: [{ title: history }], photos: [photo] });
const FILE_A = backup(dataA, 'history A', { id: '3', name: '卵', unit: '個', jpeg: Buffer.from(A_BYTES).toString('base64') });
const FILE_B = backup(dataB, 'history B', { id: '4', name: '牛乳', unit: '本', jpeg: Buffer.from(B_BYTES).toString('base64') });
// A backup with neither a history nor photos (format 2 without the optional parts).
const dataN = baseState({ items: [{ id: 5, name: 'おしりふき', cat: 'ベビー', qty: 3, unit: 'パック' }], buys: [], routines: [] });
const FILE_NOHIST = JSON.stringify({ app: 'atokore', format: 2, data: dataN });
const HISTORY_BEFORE = JSON.stringify([{ title: 'synthetic previous history' }]);
const fixture = { [KEY]: baseState(), [HISTORY]: [{ title: 'synthetic previous history' }] };

// Test harness inside a page: gates (deterministic pause points) and a restore that is prepared (the revision the
// person confirmed, like an open confirmation dialog) separately from being confirmed.
async function harness(page) {
  await page.evaluate(() => {
    window.__gates = {}; window.__hits = {};
    window.__arm = name => { let open; const p = new Promise(r => { open = r; }); window.__gates[name] = { p, open }; };
    window.__release = name => { window.__gates[name]?.open(); delete window.__gates[name]; };
    window.__wrap = (obj, fn, name) => {
      const real = window[obj], copy = { ...real };
      copy[fn] = async (...a) => { window.__hits[name] = (window.__hits[name] || 0) + 1; const g = window.__gates[name]; if (g) await g.p; return real[fn](...a); };
      window[obj] = copy;
    };
    // Pauses AFTER the real call returned (a worker that did its photo step and has not yet written the history).
    window.__wrapAfter = (obj, fn, name) => {
      const real = window[obj], copy = { ...real };
      copy[fn] = async (...a) => { const r = await real[fn](...a); window.__hits[name] = (window.__hits[name] || 0) + 1; const g = window.__gates[name]; if (g) await g.p; return r; };
      window[obj] = copy;
    };
    window.__prep = async text => { window.__parsed = AtokoreDataSafety.parseBackup(text); window.__rev = await AtokoreJournal.wholeRev(); return window.__rev; };
    window.__go = () => { window.__done = AtokoreDataSafety.applyRestore(window.__parsed, window.__rev, { acceptIncompletePhotos: true }).then(ok => ({ ok }), e => ({ error: String(e) })); };
  });
}
const hit = (page, name) => expect.poll(() => page.evaluate(n => window.__hits[n] || 0, name), { timeout: 10000 }).toBeGreaterThan(0);
const result = page => page.evaluate(() => window.__done);
async function tab(page, entries) {
  await open(page, entries, { receiptExperimental: false });
  await harness(page);
}
async function settled(page) { await page.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); }); }
// Starts the page's start-up check without waiting for it (it may wait for another tab that is finishing).
async function started(page, ms = 1500) { await page.evaluate(ms => Promise.race([AtokoreDataSafety.startChecked(), new Promise(r => setTimeout(r, ms))]), ms); }
async function seedPhoto(page) {
  await page.evaluate(async ({ PHOTO_DB, SEED_KEY, SEED }) => {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(PHOTO_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    await new Promise((ok, no) => { const tx = db.transaction('photos', 'readwrite'); tx.objectStore('photos').put({ bytes: new Uint8Array(SEED) }, SEED_KEY); tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
    db.close();
  }, { PHOTO_DB, SEED_KEY, SEED });
}
// The authoritative copies, compared in full.
async function snap(page) {
  return page.evaluate(async ({ HISTORY, PHOTO_DB }) => {
    const meta = await AtokoreJournal.readWholeMeta();
    const db = await new Promise((ok, no) => { const r = indexedDB.open(PHOTO_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    let rows = [];
    try { rows = await new Promise((ok, no) => { const out = [], c = db.transaction('photos').objectStore('photos').openCursor(); c.onsuccess = () => { const x = c.result; if (!x) { ok(out); return; } out.push([x.key, x.value && x.value.bytes ? Array.from(x.value.bytes) : x.value]); x.continue(); }; c.onerror = () => no(c.error); }); } finally { db.close(); }
    const live = Object.fromEntries(rows.filter(([k]) => typeof k === 'string' && k.startsWith('[')));
    return { committed: await AtokoreJournal.readStored(), rev: meta.rev, undoOp: meta.undo ? meta.undo.opId : null, undoData: meta.undo ? meta.undo.data : null,
      post: meta.post ? { kind: meta.post.kind, opId: meta.post.opId, rev: meta.post.rev } : null, history: JSON.stringify((await AtokoreJournal.readHistory()).entries), live,
      staged: rows.filter(([k]) => typeof k === 'string' && k.startsWith('r61:stage:')).map(([k]) => k).sort(),
      aside: rows.filter(([k]) => typeof k === 'string' && (k.startsWith('r61:aside:') || k.startsWith('beforeRestore:'))).map(([k, v]) => [k, v]).sort(),
      state: document.documentElement.dataset.atkSaveState };
  }, { HISTORY, PHOTO_DB });
}
// The whole state of a case is written to the log before it is judged (evidence of what happened, pass or fail).
const evidence = (name, before, after) => console.log('EVIDENCE ' + name + ' ' + JSON.stringify({ before, after }));
async function begin(page) { await tab(page, fixture); await settled(page); await seedPhoto(page); return snap(page); }
async function undoInUi(page) {
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  await page.locator('.atk-backup-undo').click();
  await appConfirm(page, true);
}

// Raw access to the photo store, as a fault: `edit` gets [key, value] rows (photo bytes as arrays) and returns
// [key, value, remove] edits, computed here in Node (no eval in the page, whose CSP forbids it).
async function photoStore(page, edit) {
  const io = (p, { PHOTO_DB, edits }) => p.evaluate(async ({ PHOTO_DB, edits }) => {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(PHOTO_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    try {
      if (edits) { await new Promise((ok, no) => { const tx = db.transaction('photos', 'readwrite'), s = tx.objectStore('photos'); for (const [k, v, del] of edits) del ? s.delete(k) : s.put(v, k); tx.oncomplete = ok; tx.onerror = () => no(tx.error); }); return null; }
      return await new Promise((ok, no) => { const out = [], c = db.transaction('photos').objectStore('photos').openCursor(); c.onsuccess = () => { const x = c.result; if (!x) { ok(out); return; } out.push([x.key, x.value && x.value.bytes ? { bytes: Array.from(x.value.bytes) } : x.value]); x.continue(); }; c.onerror = () => no(c.error); });
    } finally { db.close(); }
  }, { PHOTO_DB, edits });
  const rows = await io(page, { PHOTO_DB, edits: null });
  const edits = edit(rows) || [];
  if (edits.length) await io(page, { PHOTO_DB, edits });
  return edits.map(([k]) => k);
}
// Every tab of the context runs without Web Locks (very old browsers): only the generation fences protect.
async function withoutLocks(context) { await context.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'locks', { configurable: true, get() { return undefined; } }); }); }
module.exports = { PHOTO_DB, JPEG, SEED_KEY, SEED, EGG_KEY, MILK_KEY, A_BYTES, B_BYTES, dataA, dataB, dataN, FILE_A, FILE_B, FILE_NOHIST, HISTORY_BEFORE, fixture,
  harness, hit, result, tab, settled, started, seedPhoto, snap, evidence, begin, undoInUi, photoStore, withoutLocks, open, go, baseState, KEY, HISTORY, appConfirm };
