const { stopRenderer } = require('./renderer-stop.cjs');
// 第61回 (Work High/Medium): acceptance tests for restore and "復元前に戻す". Work's round-60 defect reproductions
// (independent-restore / -crash / -crash-retry / -commit / -concurrency / -renderer-stop) are kept with the SAME fault
// conditions and turned into safety requirements: whatever fails or stops, the committed stock, shopping list and
// routines, the previous undo copy, the change history and the photos are exactly as before (or, after a commit, the
// restore is completed once at the next start), and nothing is applied twice. Synthetic data only.
const { test, expect } = require('@playwright/test');
const { open, go, baseState, KEY, HISTORY, appConfirm } = require('./helpers.cjs');
const UNDO_LS = KEY + 'BeforeRestore';
const PHOTO_DB = 'atokorePreviewProductPhotosV19';
const previousUndo = { at: 1, data: baseState({ items: [{ id: 7, name: 'テスト以前の控え', cat: '食料品', qty: 5, unit: '個' }], buys: [], routines: [] }) };
const fixture = { [KEY]: baseState(), [UNDO_LS]: previousUndo, [HISTORY]: [{ title: 'synthetic previous history' }] };
const restored = baseState({ items: [{ id: 3, name: '卵', cat: '食料品', qty: 12, unit: '個' }], buys: [], routines: [] });
const PHOTO = [255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]; // a tiny JPEG header (validated as JPEG by parsePhotos)
const file = (extra = {}) => ({ name: 'synthetic.json', mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ app: 'atokore', format: 2, data: restored, history: [{ title: 'synthetic new history' }],
    photos: [{ id: '3', name: '卵', unit: '個', jpeg: Buffer.from(PHOTO).toString('base64') }], ...extra })) });

// Everything that must be preserved, read from the authoritative stores.
async function snap(page) {
  return page.evaluate(async ({ KEY, HISTORY, UNDO_LS, PHOTO_DB }) => {
    const meta = await AtokoreJournal.readWholeMeta();
    const db = await new Promise((ok, no) => { const r = indexedDB.open(PHOTO_DB, 1); r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('photos')) r.result.createObjectStore('photos'); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    let photos = [];
    try { photos = await new Promise((ok, no) => { const out = [], c = db.transaction('photos').objectStore('photos').openCursor(); c.onsuccess = () => { const x = c.result; if (!x) { ok(out); return; } out.push([x.key, x.value && x.value.bytes ? Array.from(x.value.bytes) : x.value]); x.continue(); }; c.onerror = () => no(c.error); }); } finally { db.close(); }
    return { committed: await AtokoreJournal.readStored(), rev: meta.rev, undo: meta.undo ? { opId: meta.undo.opId, data: meta.undo.data } : null, post: meta.post ? meta.post.kind : null,
      history: JSON.stringify((await AtokoreJournal.readHistory()).entries), legacyUndo: localStorage.getItem(UNDO_LS),
      wal: Object.keys(localStorage).filter(k => k.startsWith(KEY + ':wal:')).length,
      photos: photos.filter(([k]) => typeof k === 'string' && !k.startsWith('r61:stage:')).sort(), staged: photos.filter(([k]) => typeof k === 'string' && k.startsWith('r61:stage:')).length,
      state: document.documentElement.dataset.atkSaveState };
  }, { KEY, HISTORY, UNDO_LS, PHOTO_DB });
}
async function ready(page) { await page.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); }); }
// A live photo for the current product 2 (so "the photos stay" is checked against something real).
async function seedPhoto(page) {
  await page.evaluate(async ({ PHOTO_DB, PHOTO }) => {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(PHOTO_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    await new Promise((ok, no) => { const tx = db.transaction('photos', 'readwrite'); tx.objectStore('photos').put({ bytes: new Uint8Array(PHOTO.concat([2])) }, JSON.stringify(['2', 'パンパース さらさらケア おむつ テープ M', '袋'])); tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
    db.close();
  }, { PHOTO_DB, PHOTO });
}
async function begin(page, entries = fixture) {
  await open(page, entries, { receiptExperimental: false });
  await ready(page);
  await seedPhoto(page);
  return snap(page);
}
async function pick(page, f = file()) {
  await go(page, 'premium');
  await page.locator('#atkBackupCard').click();
  await page.locator('.atk-backup-file').setInputFiles(f);
  await expect(page.locator('#atkConfirm')).toBeVisible();
}
const unchanged = (after, before) => { expect(after.committed).toEqual(before.committed); expect(after.rev).toBe(before.rev); expect(after.undo).toEqual(before.undo);
  expect(after.history).toBe(before.history); expect(after.photos).toEqual(before.photos); expect(after.post).toBeNull(); expect(after.wal).toBe(0); };

test.describe('legacy storage import in isolation', () => {
  test.use({ serviceWorkers: 'block' });
test('migration: an older version\'s undo copy (localStorage) is imported once into the journal, never lost', async ({ page }) => {
  const s = await begin(page);
  expect(s.undo).toEqual({ opId: 'legacy', data: previousUndo.data });
  expect(s.legacyUndo).toBeNull();
  await page.reload(); await ready(page);
  expect((await snap(page)).undo).toEqual(s.undo);
  expect(page.__errors).toEqual([]);
});
});


// 第79回 (R79-4): an older screen writes a newer undo copy (localStorage) while this one imports the copy it read.
// The newer copy is never removed with the imported one, and no undo is offered from copies that disagree.
test('migration: a newer older-version copy written during the import is kept, not removed', async ({ page }) => {
  const newer = { at: 2, data: baseState({ items: [{ id: 8, name: 'テスト移行中の新しい控え', cat: '食料品', qty: 9, unit: '個' }], buys: [], routines: [] }) };
  // The older screen writes at the moment the import puts the copy it read (between the read and the removal).
  // (Matched on the write itself: WebKit's proper tail calls drop importUndo from the stack.)
  await page.addInitScript(({ UNDO_LS, newer }) => {
    const put = IDBObjectStore.prototype.put;
    let once = false;
    IDBObjectStore.prototype.put = function (value, key) {
      if (!once && key === 'undo' && value && value.opId === 'legacy' && value.importRev !== undefined) { once = true; localStorage.setItem(UNDO_LS, JSON.stringify(newer)); }
      return put.call(this, value, key);
    };
  }, { UNDO_LS, newer });
  const s = await begin(page);
  expect(s.undo).toEqual({ opId: 'legacy', data: previousUndo.data });
  expect(JSON.parse(s.legacyUndo)).toEqual(newer);
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  await expect(page.locator('#atkUndoUnproven')).toBeVisible();
  await expect(page.locator('.atk-backup-undo')).toHaveCount(0);
  // R79-3: the recovery file holds both disagreeing copies: the newer one as written and the imported one.
  const save = page.locator('.atk-undo-recovery');
  await expect(save).not.toHaveAttribute('aria-busy', 'true');
  const [d] = await Promise.all([page.waitForEvent('download'), save.click()]);
  const body = JSON.parse(require('node:fs').readFileSync(await d.path(), 'utf8'));
  expect(JSON.parse(body.entries.find(e => e.key === UNDO_LS).raw)).toEqual(newer);
  expect(body.journal.undoCopy.state78).toEqual(previousUndo.data);
  await expect(page.locator('.atk-undo-recovery-status')).toContainText('時点の保存内容');
  await page.reload(); await ready(page);
  const again = await snap(page);
  expect(again.undo).toEqual(s.undo); expect(JSON.parse(again.legacyUndo)).toEqual(newer);
  expect(page.__errors).toEqual([]);
});

test('success: data, undo copy (the state before), history and photos are committed; reload does not apply twice', async ({ page }) => {
  const before = await begin(page);
  await pick(page);
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました（保存を確定しました');
  const after = await snap(page);
  expect(after.committed).toEqual(restored);
  expect(after.rev).toBe(before.rev + 1);
  expect(after.undo.data).toEqual(before.committed);
  expect(after.post).toBeNull();
  expect(JSON.parse(after.history)).toEqual([{ title: 'synthetic new history' }]);
  expect(after.photos.map(([k]) => k).filter(k => k.startsWith('['))).toEqual([JSON.stringify(['3', '卵', '個'])]);
  expect(after.state).toBe('saved');
  await page.reload(); await ready(page);
  const again = await snap(page);
  expect(again.rev).toBe(after.rev); expect(again.committed).toEqual(restored); expect(again.undo).toEqual(after.undo);
  // Undo: back to the state before, with its history and photo; the copy is used once.
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  await page.locator('.atk-backup-undo').click();
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました（保存を確定しました');
  const undone = await snap(page);
  expect(undone.committed).toEqual(before.committed);
  expect(undone.history).toBe(before.history);
  expect(undone.photos.filter(([k]) => k.startsWith('['))).toEqual(before.photos.filter(([k]) => k.startsWith('[')));
  expect(undone.undo).toBeNull();
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  await expect(page.locator('.atk-backup-undo')).toHaveCount(0);
  expect(page.__errors).toEqual([]);
});

// 第79回: after a restore and after an undo, the same tab keeps saving. The page's data was the journal's comparison
// base itself, so an in-place edit right after (＋/− on a row, a row added to the list) showed on screen as 保存確定 and
// was never written: gone at the next start.
test('edits right after a restore and right after an undo in the same tab are saved and survive a reload', async ({ page }) => {
  const before = await begin(page);
  await pick(page);
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました（保存を確定しました');
  const edit = (id, extraId) => page.evaluate(async ([id, extraId]) => {
    adj(id, 1);
    items.push({ id: extraId, name: '合成テスト追加', cat: '食料品', qty: 1, unit: '個' }); save();
    await AtokoreJournal.flush();
  }, [id, extraId]);
  const committedRow = (id) => page.evaluate(async id => (await AtokoreJournal.readStored()).items.find(x => x.id === id) || null, id);
  await edit(3, 901);
  await expect.poll(async () => (await committedRow(3))?.qty).toBe(13);
  expect(await committedRow(901)).toMatchObject({ name: '合成テスト追加', qty: 1 });
  await page.reload(); await ready(page);
  expect((await snap(page)).committed.items.map(x => [x.id, x.qty])).toEqual([[3, 13], [901, 1]]);
  // The undo is refused by nothing here: these are ordinary edits of this version after the restore.
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  await page.locator('.atk-backup-undo').click();
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました（保存を確定しました');
  expect((await snap(page)).committed).toEqual(before.committed);
  await edit(1, 902);
  await expect.poll(async () => (await committedRow(1))?.qty).toBe(2);
  expect(await committedRow(902)).toMatchObject({ name: '合成テスト追加', qty: 1 });
  await page.reload(); await ready(page);
  const last = (await snap(page)).committed;
  expect(last.items.map(x => [x.id, x.qty])).toEqual([[1, 2], [2, 2], [3, 6], [902, 1]]);
  expect(last.buys).toEqual(before.committed.buys); expect(last.routines).toEqual(before.committed.routines);
  expect(page.__errors).toEqual([]);
});

// ---- 第79回 (統括 R79-3): the recovery file holds the authoritative state as it is when the file is written -----
// The sheet is opened with an undo copy that cannot be proven (a replace after the restore), so the recovery button
// is offered while the journal works. The journal part is read at open and again on every change; a stale, missing or
// unfinished read is never written as the latest state.
test.describe('R79-3 recovery file freshness', () => {
  const unprovenSheet = async page => {
    await begin(page);
    await pick(page);
    await appConfirm(page, true);
    await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました（保存を確定しました');
    await page.evaluate(async () => { const v = AtokoreJournal.view(); const d = JSON.parse(JSON.stringify(v.data)); d.items[0].qty = 33;
      AtokoreJournal.replace(d, v.rev, v.has); await AtokoreJournal.flush(); });
    await go(page, 'premium'); await page.locator('#atkBackupCard').click();
    const save = page.locator('.atk-undo-recovery');
    await expect(save).toBeVisible();
    await expect(save).not.toHaveAttribute('aria-busy', 'true');
    return save;
  };
  const tap = async (page, save) => {
    const [d] = await Promise.all([page.waitForEvent('download'), save.click()]);
    return JSON.parse(require('node:fs').readFileSync(await d.path(), 'utf8'));
  };
  const second = async page => { const b = await page.context().newPage(); b.__errors = []; b.on('pageerror', e => b.__errors.push(String(e)));
    await b.goto(page.url(), { waitUntil: 'load' }); await ready(b); return b; };
  // Another tab commits; this tab's journal part is read again before the commit is reported, so a tap that follows
  // the notice has the change. The busy mark is set in the same task that learns of the change.
  const otherCommits = async (page, b) => {
    const rev = await b.evaluate(async () => { adj(3, 1); await AtokoreJournal.flush(); return AtokoreJournal.committedRev(); });
    await expect.poll(() => page.evaluate(() => AtokoreJournal.committedRev())).toBe(rev);
    return rev;
  };
  const done = page => page.locator('.atk-undo-recovery-status');

  test('another tab changes the data after the sheet opened: the file holds that change', async ({ page }) => {
    const save = await unprovenSheet(page);
    const b = await second(page);
    const rev = await otherCommits(page, b);
    await expect(save).not.toHaveAttribute('aria-busy', 'true');
    const body = await tap(page, save);
    expect(body.journal.rev).toBe(rev);
    expect(body.journal.state.items[0].qty).toBe(34);
    expect(body.journal.state).toEqual(await page.evaluate(() => AtokoreJournal.readStored()));
    expect(typeof body.journalReadAt).toBe('string'); expect(body.journalMissing).toBeUndefined();
    await expect(done(page)).toContainText('復旧調査用ファイルを作成しました');
    await expect(done(page)).toContainText('時点の保存内容');
    expect(page.__errors).toEqual([]); expect(b.__errors).toEqual([]);
  });

  test('a change this sheet never heard of: the written file is reported as not the latest; the next tap writes the latest', async ({ page }) => {
    const save = await unprovenSheet(page);
    // A synthetic writer that does not notify (like a tab whose notice was lost): the authoritative record changes.
    const changed = await page.evaluate(async KEY => {
      const db = await new Promise((ok, no) => { const r = indexedDB.open(KEY + ':journal-v51', 1); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      try { return await new Promise((ok, no) => { const tx = db.transaction(['state'], 'readwrite'), st = tx.objectStore('state'), g = st.get('main');
        g.onsuccess = () => { const m = g.result; m.data.items[0].qty = 77; st.put(m, 'main'); }; tx.oncomplete = () => ok(true); tx.onerror = () => no(tx.error); }); }
      finally { db.close(); }
    }, KEY);
    expect(changed).toBe(true);
    const first = await tap(page, save);
    expect(first.journal.state.items[0].qty).toBe(33);
    await expect(done(page)).toContainText('いま作成したファイルは最新ではありません');
    await expect(done(page)).not.toContainText('作成しました');
    const next = await tap(page, save);
    expect(next.journal.state.items[0].qty).toBe(77);
    await expect(done(page)).toContainText('時点の保存内容');
  });

  test('every localStorage write refused (quota): the file is still written, with the authoritative part', async ({ page }) => {
    const save = await unprovenSheet(page);
    await page.evaluate(() => { Storage.prototype.setItem = function () { throw new DOMException('synthetic quota', 'QuotaExceededError'); }; });
    const body = await tap(page, save);
    expect(body.journal.state).toEqual(await page.evaluate(() => AtokoreJournal.readStored()));
    expect(body.journalMissing).toBeUndefined();
    await expect(done(page)).toContainText('時点の保存内容');
  });

  for (const fault of ['read-failed', 'unfinished']) test(`the journal part cannot be read (${fault}): no file claims the latest state`, async ({ page }) => {
    const save = await unprovenSheet(page);
    // Only the recovery read is hit (its own transaction is recognised by the caller): everything else keeps working.
    await page.evaluate(fault => {
      const open = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...a) {
        if (/recoveryDump/.test(new Error().stack || '')) {
          if (fault === 'read-failed') throw new DOMException('synthetic read failure', 'UnknownError');
          return { objectStore: () => ({ get: () => ({}) }) };   // never completes
        }
        return open.apply(this, a);
      };
    }, fault);
    const b = await second(page);
    await otherCommits(page, b);
    let downloads = 0; page.on('download', () => { downloads++; });
    if (fault === 'unfinished') {
      // While the read runs nothing is written; the person is asked to tap again.
      await expect(save).toHaveAttribute('aria-busy', 'true');
      await save.click();
      await expect(done(page)).toContainText('最新の保存内容を読み込んでいます');
    }
    await expect(save).not.toHaveAttribute('aria-busy', 'true', { timeout: 10000 });
    const body = await tap(page, save);
    expect(downloads).toBe(1);
    expect(body.journal).toBeUndefined();
    expect(body.journalMissing).toEqual({ reason: fault });
    expect(body.entries.length).toBeGreaterThan(0);
    await expect(done(page)).toContainText('確定済みの最新の内容は入っていません');
    expect(page.__errors).toEqual([]); expect(b.__errors).toEqual([]);
  });
});

// 第79回 (R79-4): offline, the worker's fallback can serve an older cached journal next to this page's data-safety.
// A journal without this round's undo rule is never trusted to prove an undo copy: refused, nothing changes, and the
// person is told a reload fixes it. (Here the older journal is this one without its rule mark.)
test('a journal of an older round (cached script mix) offers no undo; after a reload with matching parts it does', async ({ page }) => {
  // Every script is looked at (with E2E_BUNDLE the journal is inside a bundle chunk); exactly one carries the mark.
  let mixed = true, marked = 0;
  await page.route(/\.js(\?|$)/, async route => {
    const res = await route.fetch(); let body = await res.text();
    if (mixed && /undoRule:\s*79\s*,/.test(body)) { marked++; body = body.replace(/undoRule:\s*79\s*,/, ''); }
    await route.fulfill({ response: res, body });
  });
  const before = await begin(page);
  await pick(page);
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました（保存を確定しました');
  expect(marked).toBe(1);
  expect(await page.evaluate(() => AtokoreJournal.undoRule)).toBeUndefined();
  const kept = await snap(page);
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  await expect(page.locator('#atkUndoUnproven')).toContainText('アプリの更新の途中で、画面の部品の版がそろっていないため（再読み込みすると直ります）');
  await expect(page.locator('.atk-backup-undo')).toHaveCount(0);
  expect(await snap(page)).toEqual(kept);
  mixed = false;
  await page.reload(); await ready(page);
  expect(await page.evaluate(() => AtokoreJournal.undoRule)).toBe(79);
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  await page.locator('.atk-backup-undo').click();
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました（保存を確定しました');
  expect((await snap(page)).committed).toEqual(before.committed);
  expect(page.__errors).toEqual([]);
});

// 第79回 (R79-4): the history is cleared on purpose after a restore. The undo says before it runs that the history goes
// back to what it was when the copy was made (and that what changed after the restore is not kept); it runs once.
test('history cleared on purpose after the restore: the undo says the history returns to the copy, and runs once', async ({ page }) => {
  const before = await begin(page);
  await pick(page);
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました（保存を確定しました');
  await page.evaluate(async () => { await AtokoreJournal.changeHistory(null); });
  expect(JSON.parse((await snap(page)).history)).toEqual([]);
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  await page.locator('.atk-backup-undo').click();
  await expect(page.locator('#atkConfirm')).toContainText('操作履歴も、退避した時点の内容（1件）に戻ります。復元のあとに変えた内容は残りません。');
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました（保存を確定しました');
  const undone = await snap(page);
  expect(undone.committed).toEqual(before.committed); expect(undone.history).toBe(before.history); expect(undone.undo).toBeNull();
  await page.reload(); await ready(page);
  expect(await snap(page)).toMatchObject({ committed: before.committed, history: before.history, undo: null });
  expect(page.__errors).toEqual([]);
});

for (const quota of [false, true]) test('WAL refusal' + (quota ? ' and every localStorage write refused (quota)' : '') + ': the restore does not need the WAL, the previous undo copy is never at risk', async ({ page }) => {
  const before = await begin(page);
  await pick(page);
  await page.evaluate(({ KEY, quota }) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k.startsWith(KEY + ':wal:') || quota) throw new DOMException('synthetic quota', 'QuotaExceededError'); return write.call(this, k, v); };
  }, { KEY, quota });
  await appConfirm(page, true);
  // Both state and history commit in IndexedDB, without using the WAL or display cache.
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました（保存を確定しました');
  const after = await snap(page);
  expect(after.committed).toEqual(restored);
  expect(after.undo.data).toEqual(before.committed);
  expect(after.post).toBeNull();
  expect(JSON.parse(after.history)).toEqual([{ title: 'synthetic new history' }]);
  await page.reload(); await ready(page);
  const resumed = await snap(page);
  expect(resumed.committed).toEqual(restored); expect(resumed.rev).toBe(after.rev);
  expect(resumed.post).toBeNull(); expect(JSON.parse(resumed.history)).toEqual([{ title: 'synthetic new history' }]);
  expect(resumed.undo.data).toEqual(before.committed);
});

for (const fault of ['transaction-refused', 'abort', 'quota-on-state', 'undo-copy-not-saved'])
  test('IndexedDB ' + fault + ' at the commit: nothing changes, nothing resumes on reload, the old undo copy stays', async ({ page }) => {
    const before = await begin(page);
    await pick(page);
    await page.evaluate(fault => {
      const tx = IDBDatabase.prototype.transaction, put = IDBObjectStore.prototype.put;
      if (fault === 'transaction-refused') IDBDatabase.prototype.transaction = function (names, mode) { if (this.name.endsWith(':journal-v51') && mode === 'readwrite') throw new DOMException('synthetic commit failure', 'QuotaExceededError'); return tx.apply(this, arguments); };
      else IDBObjectStore.prototype.put = function (v, k) {
        if (this.transaction.db.name.endsWith(':journal-v51') && this.name === 'state') {
          if (fault === 'abort' && k === 'main') { this.transaction.abort(); throw new DOMException('aborted', 'AbortError'); }
          if (fault === 'quota-on-state' && k === 'main') throw new DOMException('synthetic quota', 'QuotaExceededError');
          if (fault === 'undo-copy-not-saved' && k === 'undo') throw new DOMException('synthetic quota', 'QuotaExceededError');
        }
        return put.apply(this, arguments);
      };
    }, fault);
    await appConfirm(page, true);
    await expect(page.locator('#atkSafetyBanner')).toContainText('何も変更していません');
    await expect(page.locator('#atkSafetyBanner')).not.toContainText('復元しました');
    unchanged(await snap(page), before);
    await page.reload(); await ready(page);
    const after = await snap(page);
    unchanged(after, before); expect(after.staged).toBe(0);
  });

test('photos cannot be staged (quota in the photo store): the restore is refused before anything is changed', async ({ page }) => {
  const before = await begin(page);
  await pick(page);
  await page.evaluate(PHOTO_DB => { const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (v, k) { if (this.transaction.db.name === PHOTO_DB && typeof k === 'string' && k.startsWith('r61:stage:')) throw new DOMException('synthetic quota', 'QuotaExceededError'); return put.apply(this, arguments); }; }, PHOTO_DB);
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('写真を準備できなかったため、復元を中止しました');
  unchanged(await snap(page), before);
});

test('cache write failure after the commit: the committed state is authoritative, the screen and a reload agree', async ({ page }) => {
  const before = await begin(page);
  await pick(page);
  await page.evaluate(KEY => { const w = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === KEY) throw new DOMException('synthetic quota', 'QuotaExceededError'); return w.call(this, k, v); }; }, KEY);
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました');
  const after = await snap(page);
  expect(after.committed).toEqual(restored); expect(after.undo.data).toEqual(before.committed);
  expect(await page.evaluate(() => items.map(x => x.id))).toEqual([3]);
  await page.reload(); await ready(page);
  expect(await page.evaluate(() => items.map(x => x.id))).toEqual([3]);
  expect(JSON.parse(await page.evaluate(KEY => localStorage.getItem(KEY), KEY)).items.map(x => x.id)).toEqual([3]);
});

test('a history store quota failure aborts the whole commit; retry after restart commits once', async ({ page }) => {
  const before = await begin(page);
  await pick(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (v, k) {
      if (k === 'history-v68') throw new DOMException('synthetic history quota', 'QuotaExceededError');
      return put.apply(this, arguments);
    };
  });
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('何も変更していません');
  await expect(page.locator('#atkSafetyBanner')).not.toContainText('復元しました');
  unchanged(await snap(page), before);
  await page.reload(); await ready(page);
  unchanged(await snap(page), before);
  await pick(page); await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました');
  const s = await snap(page);
  expect(s.post).toBeNull();
  expect(JSON.parse(s.history)).toEqual([{ title: 'synthetic new history' }]);
  expect(s.rev).toBe(before.rev + 1);
  expect(s.photos.filter(([k]) => k.startsWith('['))).toEqual([[JSON.stringify(['3', '卵', '個']), PHOTO]]);
  await expect(page.locator('#atkSaveStopped')).toBeHidden();
});

// Crashes, with the browser's own process stop (CDP Page.crash) while the page is paused at the given point.
async function crashAt(page, context, point) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Debugger.enable');
  await page.evaluate(({ point, PHOTO_DB }) => {
    let photoWrites = 0;
    const tx = IDBDatabase.prototype.transaction, put = IDBObjectStore.prototype.put;
    IDBDatabase.prototype.transaction = function (names, mode) {
      const t = tx.apply(this, arguments);
      if (this.name === PHOTO_DB && mode === 'readwrite') { photoWrites++; if (point === 'after-commit' && photoWrites === 2) { debugger; } }
      return t;
    };
    // Before the start: the restore has been confirmed and takes its operation id; nothing is written yet.
    if (point === 'before-start') { const id = crypto.randomUUID.bind(crypto); crypto.randomUUID = function () { debugger; return id(); }; }
    IDBObjectStore.prototype.put = function (v, k) { const r = put.apply(this, arguments); if (point === 'before-commit' && this.transaction.db.name.endsWith(':journal-v51') && k === 'undo') { debugger; } return r; };
  }, { point, PHOTO_DB });
  const paused = new Promise(resolve => cdp.once('Debugger.paused', resolve));
  const confirm = page.locator('#atkConfirm .atk-confirm-primary').click().catch(() => {});
  await paused;
  // Before the start the page is closed by the browser while paused (Work's "closing the application target"); at the
  // other points its renderer is crashed (CDP Page.crash), as in Work's crash reproductions.
  if (point === 'before-start') { await page.close({ runBeforeUnload: false }); await confirm; return; }
  // Both original crash cases now use the OS-level stop at their unchanged pause points.
  await stopRenderer(page);
  await confirm;
}
for (const [point, kill] of [['before-start', false], ['before-commit', false], ['before-commit', true], ['after-commit', false], ['after-commit', true]])
  test('process stop ' + point + (kill ? ' (renderer SIGKILL)' : '') + ': the next start shows either the whole old state or the whole restore, once', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'CDP pause, Page.crash and renderer process ids exist only in Chromium');
    const before = await begin(page);
    await pick(page);
    await crashAt(page, context, point);
    const observer = await context.newPage();
    await open(observer, null, { receiptExperimental: false }); await ready(observer);
    const after = await snap(observer);
    if (point === 'after-commit') {
      expect(after.committed).toEqual(restored); expect(after.rev).toBe(before.rev + 1); expect(after.undo.data).toEqual(before.committed);
      expect(after.post).toBeNull(); expect(JSON.parse(after.history)).toEqual([{ title: 'synthetic new history' }]);
      expect(after.photos.filter(([k]) => k.startsWith('['))).toEqual([[JSON.stringify(['3', '卵', '個']), PHOTO]]);
      // The restore's own photos aside are the state before (for 復元前に戻す).
      expect(after.photos.filter(([k]) => k.startsWith('r61:aside:')).map(([, v]) => v)).toEqual(before.photos.filter(([k]) => k.startsWith('[')).map(([, v]) => v));
    } else { unchanged(after, before); expect(after.staged).toBe(0); }
    await observer.reload(); await ready(observer);
    expect((await snap(observer)).rev).toBe(after.rev);
  });

test('another tab saves while the confirmation is open: the restore is refused, that tab\'s update and photos are kept', async ({ page, context }) => {
  const before = await begin(page);
  await pick(page);
  const b = await context.newPage();
  await open(b, null, { receiptExperimental: false }); await ready(b);
  await b.evaluate(async () => { adj(2, 1); await AtokoreJournal.flush(); });
  const committedByB = await snap(b);
  expect(committedByB.committed.items.find(x => x.id === 2).qty).toBe(3);
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('ほかの画面などで内容が保存されたため');
  const after = await snap(b);
  expect(after.committed).toEqual(committedByB.committed); expect(after.undo).toEqual(before.undo); expect(after.photos).toEqual(before.photos); expect(after.history).toBe(committedByB.history);
});

test('two tabs restore at once: exactly one restore is committed, the other is refused; the undo copy is the state before', async ({ page, context }) => {
  const before = await begin(page);
  const b = await context.newPage();
  await open(b, null, { receiptExperimental: false }); await ready(b);
  await pick(page);
  const other = baseState({ items: [{ id: 9, name: 'テスト別ファイル', cat: '日用品', qty: 1, unit: '個' }], buys: [], routines: [] });
  await pick(b, { name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'atokore', format: 2, data: other })) });
  await Promise.all([appConfirm(page, true), appConfirm(b, true)]);
  for (const p of [page, b]) await expect(p.locator('#atkSafetyBanner')).toContainText(/復元しました|何も変更していません/);
  const after = await snap(page);
  expect(after.rev).toBe(before.rev + 1);
  expect([restored, other]).toContainEqual(after.committed);
  expect(after.undo.data).toEqual(before.committed);
  const banners = [await page.locator('#atkSafetyBanner').innerText(), await b.locator('#atkSafetyBanner').innerText()];
  expect(banners.filter(t => t.includes('復元しました'))).toHaveLength(1);
  expect(banners.filter(t => t.includes('何も変更していません'))).toHaveLength(1);
});

test('undo pressed twice (two tabs): the state before is restored once; the second is refused', async ({ page, context }) => {
  const before = await begin(page);
  await pick(page); await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました');
  const restoredSnap = await snap(page);
  const b = await context.newPage(); await open(b, null, { receiptExperimental: false }); await ready(b);
  for (const p of [page, b]) { await go(p, 'premium'); await p.locator('#atkBackupCard').click(); await p.locator('.atk-backup-undo').click(); await expect(p.locator('#atkConfirm')).toBeVisible(); }
  await Promise.all([appConfirm(page, true), appConfirm(b, true)]);
  await expect.poll(async () => (await snap(page)).rev).toBe(restoredSnap.rev + 1);
  await expect.poll(async () => (await snap(page)).post).toBeNull();
  const accepted = '復元前の状態に戻しました（保存を確定しました）。';
  const refused = [
    '戻せる控えがありません',
    '確認している間に、ほかの画面などで内容が保存されたため、復元前に戻す操作を中止しました',
    '前回の復元の仕上げ（写真・変更履歴の反映）が終わっていないため、復元前に戻す操作を中止しました',
  ];
  const notices = await Promise.all([page, b].map(async p => {
    const message = p.locator('#atkSafetyBanner .atk-safety-text');
    await expect(message).toBeVisible();
    return message.innerText();
  }));
  expect(notices.filter(t => t === accepted)).toHaveLength(1);
  const refusal = notices.find(t => t !== accepted);
  expect(refused.some(reason => refusal.startsWith(reason))).toBe(true);
  expect(refusal).toContain('以前の「復元前に戻す」の控えもそのままです');
  const after = await snap(page);
  expect(after.committed).toEqual(before.committed);
  expect(after.rev).toBe(restoredSnap.rev + 1);
  expect(after.undo).toBeNull();
  expect(after.post).toBeNull();
  expect(after.history).toBe(before.history);
  expect(after.photos.filter(([k]) => k.startsWith('['))).toEqual(before.photos.filter(([k]) => k.startsWith('[')));
});

test('offline: restore and its undo need no network; restart keeps the committed result', async ({ page, context, browserName }) => {
  const before = await begin(page);
  // 第65回: Playwright's WebKit cannot read a chosen file while the context is offline (File.text() fails with
  // "The I/O read operation failed." even on a blank page; Chromium reads it). There the file is read first and
  // everything after it - confirmation, commit, photos, history, restart - runs offline.
  if (browserName === 'chromium') { await context.setOffline(true); await pick(page); }
  else { await pick(page); await context.setOffline(true); }
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました');
  await context.setOffline(false);
  await page.reload(); await ready(page);
  const s = await snap(page);
  expect(s.committed).toEqual(restored); expect(s.undo.data).toEqual(before.committed); expect(s.post).toBeNull();
});

test('an old backup (format 1: data only, no history or photos) restores; history is kept and photos are set aside for undo', async ({ page }) => {
  const before = await begin(page);
  await pick(page, { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(restored)) });
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました');
  const s = await snap(page);
  expect(s.committed).toEqual(restored); expect(s.history).toBe(before.history);
  expect(s.photos.filter(([k]) => k.startsWith('['))).toEqual([]);
  await go(page, 'premium'); await page.locator('#atkBackupCard').click(); await page.locator('.atk-backup-undo').click(); await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
  const u = await snap(page);
  expect(u.committed).toEqual(before.committed); expect(u.photos.filter(([k]) => k.startsWith('['))).toEqual(before.photos.filter(([k]) => k.startsWith('[')));
});

test('undo of an older version\'s copy brings back that version\'s set-aside photos ("beforeRestore:")', async ({ page }) => {
  await open(page, fixture, { receiptExperimental: false });
  await page.evaluate(async PHOTO_DB => {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(PHOTO_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    await new Promise(ok => { const tx = db.transaction('photos', 'readwrite'); tx.objectStore('photos').put({ bytes: new Uint8Array([1, 2, 3]) }, 'beforeRestore:' + JSON.stringify(['7', 'テスト以前の控え', '個'])); tx.oncomplete = ok; }); db.close();
  }, PHOTO_DB);
  await ready(page);
  await go(page, 'premium'); await page.locator('#atkBackupCard').click(); await page.locator('.atk-backup-undo').click(); await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
  const s = await snap(page);
  expect(s.committed).toEqual(previousUndo.data);
  // 第63回: the photo step also records its journal revision (the H62-2 generation fence, 'r63:gen'); the undo is rev 2.
  expect(s.photos).toEqual([[JSON.stringify(['7', 'テスト以前の控え', '個']), [1, 2, 3]], ['r61:undone:legacy', 'undone'], ['r63:gen', 2]]);
});

test('save states: 保存処理中 → 保存確定 for an edit; 確定待ち is shown before the restore commit and never 復元しました', async ({ page }) => {
  await begin(page);
  await expect(page.locator('html')).toHaveAttribute('data-atk-save-state', 'saved');
  await pick(page);
  // Hold the commit open: the restore is accepted but not yet committed.
  await page.evaluate(() => { const tx = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function (n, m) { const t = tx.apply(this, arguments); if (this.name.endsWith(':journal-v51') && m === 'readwrite' && Array.isArray(n) && n.length === 3 && window.__holdWhole === undefined) { window.__holdWhole = true; const g = t.objectStore('state').get('main'); const spin = () => { if (window.__holdWhole) g.transaction.objectStore('state').get('main').onsuccess = spin; }; g.onsuccess = spin; } return t; }; });
  await page.locator('#atkConfirm .atk-confirm-primary').click();
  await expect(page.locator('html')).toHaveAttribute('data-atk-save-state', 'restore-pending');
  await expect(page.locator('.atk-backup-status')).toContainText('確定を待っています');
  expect(await page.evaluate(() => document.getElementById('atkSafetyBanner')?.textContent || '')).not.toContain('復元しました');
  // (The journal is held open here, so the screen's data is read instead of the store.)
  expect(await page.evaluate(() => items.map(x => x.id))).toEqual([1, 2, 3]);
  await page.evaluate(() => { window.__holdWhole = false; });
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました（保存を確定しました');
  await expect(page.locator('html')).toHaveAttribute('data-atk-save-state', 'saved');
});
