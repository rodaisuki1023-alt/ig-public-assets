// 第63回: deterministic fault injection around the restore photo staging and its post-commit work, on the real product
// in a real browser (統括 第62回 H62-1 / H62-2, the cases beyond r63-stage-post-race.spec.cjs):
//   - a missing staged set never completes the restore silently, and the person has a safe way out;
//   - who may remove a staged set is decided by the operation's lock and the journal (revocation), not by the clock:
//     a dead owner's set is removed at once, a live owner's old set is kept, and without Web Locks a revoked operation
//     can never commit afterwards;
//   - the generation fences alone (no Web Locks) stop a delayed photo step of an older restore or undo;
//   - quota during the photo step, a crash after the commit, and data written by the previous version (a055ecb).
// Every case compares the stock, the undo copy, the photo BYTES, the history, the revision, the operation id and the
// post record in full. Synthetic data only.
const { test, expect } = require('@playwright/test');
const { SEED_KEY, SEED, EGG_KEY, MILK_KEY, A_BYTES, B_BYTES, dataA, dataB, dataN, FILE_A, FILE_B, FILE_NOHIST, HISTORY_BEFORE, HISTORY,
  harness, hit, result, tab, settled, started, snap, evidence, begin, undoInUi, photoStore, withoutLocks, appConfirm } = require('./r63-harness.cjs');
const HISTORY_A = JSON.stringify([{ title: 'history A' }]), HISTORY_B = JSON.stringify([{ title: 'history B' }]);
const STAGE = 'r61:stage:';
const manifestOf = staged => staged.find(k => !k.slice(STAGE.length).includes(':'));
const opOf = staged => manifestOf(staged).slice(STAGE.length);
const age = ms => rows => rows.filter(([k]) => k.startsWith(STAGE) && !k.slice(STAGE.length).includes(':')).map(([k, v]) => [k, { ...v, at: Date.now() - ms }]);
const unchanged = (after, before) => {
  expect(after.committed).toEqual(before.committed); expect(after.rev).toBe(before.rev); expect(after.undoOp).toBe(before.undoOp);
  expect(after.undoData).toEqual(before.undoData); expect(after.post).toBeNull(); expect(after.history).toBe(before.history);
  expect(after.live).toEqual(before.live); expect(after.staged).toEqual([]); expect(after.aside).toEqual(before.aside);
};
// Pauses this page's own restore at its commit (photos staged, nothing committed yet).
async function stagedAndPaused(page) {
  await page.evaluate(() => { window.__wrap('AtokoreJournal', 'restoreWhole', 'commit'); window.__arm('commit'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); await hit(page, 'commit');
  const s = await snap(page); expect(s.staged.length).toBe(2); return s;
}
// Pauses this page's own restore after its commit, before its photos are moved in.
async function committedAndPaused(page) {
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'act'); window.__arm('act'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); await hit(page, 'act');
  const s = await snap(page); expect(s.post).toMatchObject({ kind: 'restore' }); return s.post.opId;
}

test('photo-missing: the staged set of a committed restore is gone — the restore is never finished silently, and the person finishes it without the photos', async ({ page, context }) => {
  const before = await begin(page);
  const other = await context.newPage(); await tab(other, null); await settled(other);                           // already open before the fault
  const op = await committedAndPaused(page);
  const removed = await photoStore(page, rows => rows.filter(([k]) => k.startsWith(STAGE)).map(([k]) => [k, null, true]));
  expect(removed.length).toBe(2);
  await page.evaluate(() => window.__release('act')); expect(await result(page)).toEqual({ ok: true });
  const stopped = await snap(page); evidence('photo-missing stopped', before, stopped);
  expect(stopped.committed).toEqual(dataA); expect(stopped.rev).toBe(before.rev + 1); expect(stopped.undoData).toEqual(before.committed);
  expect(stopped.post).toEqual({ kind: 'restore', opId: op, rev: before.rev + 1 }); expect(stopped.undoOp).toBe(op); // still pending: not done
  // The committed history is written at once (not held back until the person decides); the photos stay as they were.
  expect(stopped.live).toEqual({ [SEED_KEY]: SEED }); expect(stopped.history).toBe(HISTORY_A); expect(stopped.state).toBe('recovery');
  await expect(page.locator('#atkSaveStopped')).toContainText('写真の反映を止めています');
  await expect(page.locator('.atk-save-stopped-finish')).toBeVisible();
  // While it is pending, no other restore can commit over it.
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'act2'); });
  await page.evaluate(t => window.__prep(t), FILE_B); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: false });
  expect((await snap(page)).committed).toEqual(dataA);
  // A tab that was already open learns it from its own refused attempt and offers the same way out.
  await other.evaluate(t => window.__prep(t), FILE_B); await other.evaluate(() => window.__go()); expect(await result(other)).toEqual({ ok: false });
  await expect(other.locator('.atk-save-stopped-finish')).toBeVisible();
  expect(await other.evaluate(() => document.documentElement.dataset.atkSaveState)).toBe('recovery');
  // The person changes the history while it is pending: the later finish never overwrites it.
  const PERSON = JSON.stringify([{ title: 'person edit while pending' }]);
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [HISTORY, PERSON]);
  // A restart keeps it pending and shown.
  await page.reload(); await harness(page); await settled(page);
  expect(await snap(page)).toMatchObject({ post: { kind: 'restore', rev: before.rev + 1 }, state: 'recovery', live: { [SEED_KEY]: SEED } });
  await page.locator('.atk-save-stopped-finish').click(); await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元の仕上げを終えました');
  const finished = await snap(page); evidence('photo-missing finished', stopped, finished);
  expect(finished).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: PERSON, live: { [SEED_KEY]: SEED }, staged: [], state: 'saved', undoOp: op });
  await expect(page.locator('.atk-save-stopped-finish')).toBeHidden();
  // 復元前に戻す leaves the earlier photo as it is (it was never set aside) and brings back the data and history.
  await undoInUi(page); await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
  const undone = await snap(page);
  expect(undone).toMatchObject({ committed: before.committed, rev: before.rev + 2, post: null, history: HISTORY_BEFORE, live: { [SEED_KEY]: SEED }, staged: [] });
});

test('revocation without Web Locks: a clean-up that released an old staged set makes that restore unable to commit; nothing changes', async ({ page, context }) => {
  await withoutLocks(context);
  const before = await begin(page);
  expect(await page.evaluate(() => navigator.locks)).toBeUndefined();
  const staged = await stagedAndPaused(page);
  await photoStore(page, age(11 * 60 * 1000));                                       // older than the fallback lease
  const c = await context.newPage(); await tab(c, null); await settled(c);
  expect((await snap(c)).staged).toEqual([]);                                         // released by the start-up clean-up
  await page.evaluate(() => window.__release('commit')); expect(await result(page)).toEqual({ ok: false });
  await expect(page.locator('#atkSafetyBanner')).toContainText('写真の準備データが整理されたため');
  const after = await snap(page); evidence('revoked without locks', before, after);
  unchanged(after, before);
  expect(await page.evaluate(op => AtokoreJournal.settleStage(op), opOf(staged.staged))).toBe('revoked');
  // A new attempt is a new operation and succeeds.
  await page.evaluate(() => { window.__release('commit'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  expect(await snap(page)).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: HISTORY_A, live: { [EGG_KEY]: A_BYTES }, staged: [] });
});

test('without Web Locks a young staged set is never released (the fallback lease), and its restore commits', async ({ page, context }) => {
  await withoutLocks(context);
  const before = await begin(page);
  const staged = await stagedAndPaused(page);
  const c = await context.newPage(); await tab(c, null); await settled(c);
  expect((await snap(c)).staged).toEqual(staged.staged);
  await page.evaluate(() => window.__release('commit')); expect(await result(page)).toEqual({ ok: true });
  expect(await snap(page)).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: HISTORY_A, live: { [EGG_KEY]: A_BYTES }, staged: [] });
});

test('dead owner: the tab that staged is closed before its commit — the next start releases the set at once (no waiting) and that operation can never commit', async ({ page, context }) => {
  const before = await begin(page);
  const staged = await stagedAndPaused(page); const op = opOf(staged.staged);
  await page.close({ runBeforeUnload: false });                                        // its operation lock is released
  const c = await context.newPage(); await tab(c, null); await settled(c);
  const after = await snap(c); evidence('dead owner', before, after);
  unchanged(after, before);
  // The same operation arriving late (a resumed tab) is refused by the journal with nothing changed.
  const late = await c.evaluate(async ({ op, data, rev }) => AtokoreJournal.restoreWhole({ opId: op, data, ifRev: rev,
    undo: { at: Date.now(), historyCaptured: true, history: null, photos: 'none' }, post: { photos: 'none' } }).then(() => 'committed', e => e.code), { op, data: dataA, rev: before.rev });
  expect(late).toBe('revoked');
  unchanged(await snap(c), before);
});

test('live owner: a staged set far older than the lease is kept while its tab still holds the operation lock, and commits', async ({ page, context }) => {
  const before = await begin(page);
  const staged = await stagedAndPaused(page);
  await photoStore(page, age(60 * 60 * 1000));                                         // an hour old: the age alone decides nothing
  const c = await context.newPage(); await tab(c, null); await settled(c);
  expect((await snap(c)).staged).toEqual(staged.staged);
  expect(await c.evaluate(op => AtokoreJournal.settleStage(op), opOf(staged.staged))).toBe('uncommitted');
  await page.evaluate(() => window.__release('commit')); expect(await result(page)).toEqual({ ok: true });
  const after = await snap(page); evidence('live owner, old set', before, after);
  expect(after).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: HISTORY_A, live: { [EGG_KEY]: A_BYTES }, staged: [] });
  expect(after.undoData).toEqual(before.committed);
});

test('H62-2 without Web Locks: a delayed photo step of restore A, after another tab finished A and committed B, changes nothing (generation fence)', async ({ page, context }) => {
  await withoutLocks(context);
  const before = await begin(page);
  await committedAndPaused(page);                                                      // A's worker read post A, paused
  const b = await context.newPage(); await tab(b, null); await settled(b);             // B's start finishes A (no lock to wait for)
  expect(await snap(b)).toMatchObject({ committed: dataA, post: null, live: { [EGG_KEY]: A_BYTES }, history: HISTORY_A });
  await b.evaluate(t => window.__prep(t), FILE_B); await b.evaluate(() => window.__go()); expect(await result(b)).toEqual({ ok: true });
  await page.evaluate(() => window.__release('act')); expect(await result(page)).toEqual({ ok: true });
  const after = await snap(page); evidence('H62-2 fence without locks (worker)', before, after);
  expect(after.committed).toEqual(dataB); expect(after.rev).toBe(before.rev + 2); expect(after.post).toBeNull();
  expect(after.undoData).toEqual(dataA); expect(after.history).toBe(HISTORY_B); expect(after.live).toEqual({ [MILK_KEY]: B_BYTES });
  expect(after.staged).toEqual([]); expect(after.state).toBe('saved');                                          // not reported as failed
  await page.reload(); await harness(page); await settled(page);
  expect(await snap(page)).toMatchObject({ committed: dataB, rev: before.rev + 2, post: null, history: HISTORY_B, live: { [MILK_KEY]: B_BYTES } });
});

test('H62-2 without Web Locks: a delayed undo photo step of restore A, after B committed, never removes B\'s photos (generation fence)', async ({ page, context }) => {
  await withoutLocks(context);
  const before = await begin(page);
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'undoRestorePhotos', 'undo'); window.__arm('undo'); });
  await undoInUi(page); await hit(page, 'undo');                                                                 // undo committed; its photo step paused
  const b = await context.newPage(); await tab(b, null); await settled(b);                                       // B's start finishes the undo
  expect(await snap(b)).toMatchObject({ committed: before.committed, post: null, live: { [SEED_KEY]: SEED }, history: HISTORY_BEFORE });
  await b.evaluate(t => window.__prep(t), FILE_B); await b.evaluate(() => window.__go()); expect(await result(b)).toEqual({ ok: true });
  await page.evaluate(() => window.__release('undo')); await page.waitForTimeout(500);
  const after = await snap(page); evidence('H62-2 fence without locks (undo)', before, after);
  expect(after.committed).toEqual(dataB); expect(after.rev).toBe(before.rev + 3); expect(after.post).toBeNull();
  expect(after.undoData).toEqual(before.committed); expect(after.history).toBe(HISTORY_B); expect(after.live).toEqual({ [MILK_KEY]: B_BYTES });
  expect(after.aside.map(([, v]) => v)).toEqual([SEED]);
});

test('quota while the photos are moved in: the commit stays, the post-commit work stays pending, and the next start completes it', async ({ page }) => {
  const before = await begin(page);
  await page.evaluate(() => {
    const real = window.AtokoreProductPhotos, copy = { ...real }; let once = true;
    copy.activateRestore = async (...a) => { if (once) { once = false; throw new DOMException('synthetic quota', 'QuotaExceededError'); } return real.activateRestore(...a); };
    window.AtokoreProductPhotos = copy;
  });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  await expect(page.locator('#atkSafetyBanner')).toContainText('写真の反映が終わっていません');
  const cut = await snap(page); evidence('quota on activation', before, cut);
  expect(cut.committed).toEqual(dataA); expect(cut.rev).toBe(before.rev + 1); expect(cut.post).toMatchObject({ kind: 'restore', rev: before.rev + 1 }); expect(cut.undoOp).toBe(cut.post.opId);
  expect(cut.live).toEqual({ [SEED_KEY]: SEED }); expect(cut.staged.length).toBe(2); expect(cut.state).toBe('recovery');
  // Another restore cannot commit over the unfinished one.
  await page.evaluate(t => window.__prep(t), FILE_B); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: false });
  await page.reload(); await harness(page); await settled(page);
  const after = await snap(page);
  expect(after).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: HISTORY_A, live: { [EGG_KEY]: A_BYTES }, staged: [], state: 'saved' });
  expect(after.undoData).toEqual(before.committed); expect(after.aside.map(([, v]) => v)).toEqual([SEED]); expect(after.undoOp).toBe(cut.post.opId);
});

// 第65回: WebKit has no CDP. There the forced end is the tab closed at once without its unload handlers (as in
// r65-history-photo); a renderer SIGKILL needs Chromium's process ids and is not run in WebKit.
async function forcedEnd(page, context, browserName) {
  if (browserName !== 'chromium') return page.close({ runBeforeUnload: false });
  const crashed = page.waitForEvent('crash');
  void (await context.newCDPSession(page)).send('Page.crash').catch(() => {});
  await crashed;
}

for (const kill of [false, true])
  test('crash after the commit, before the photos are moved in' + (kill ? ' (renderer SIGKILL)' : ' (Page.crash)') + ': the next start completes the same restore once', async ({ page, context, browserName }) => {
    test.skip(kill && browserName !== 'chromium', 'renderer process ids exist only in Chromium (CDP)');
    const before = await begin(page);
    const op = await committedAndPaused(page);
    if (kill) { const crashed = page.waitForEvent('crash'); const procs = (await (await context.browser().newBrowserCDPSession()).send('SystemInfo.getProcessInfo')).processInfo.filter(p => p.type === 'renderer'); for (const p of procs) process.kill(p.id, 'SIGKILL'); await crashed; }
    else await forcedEnd(page, context, browserName);
    const c = await context.newPage(); await tab(c, null); await settled(c);
    const after = await snap(c); evidence('crash after commit' + (kill ? ' SIGKILL' : ''), before, after);
    expect(after).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: HISTORY_A, live: { [EGG_KEY]: A_BYTES }, staged: [], state: 'saved' });
    expect(after.undoData).toEqual(before.committed); expect(after.aside.map(([, v]) => v)).toEqual([SEED]); expect(after.undoOp).toBe(op);
    expect(after.aside.map(([k]) => k)).toEqual(['r61:aside:' + op + ':' + SEED_KEY]);
    await c.reload(); await harness(c); await settled(c);
    expect(await snap(c)).toMatchObject({ rev: before.rev + 1, post: null, live: { [EGG_KEY]: A_BYTES } });
  });

test('migration: a restore left pending by the previous version (manifest without v, no generation marks) is completed by this version', async ({ page, context, browserName }) => {
  const before = await begin(page);
  await committedAndPaused(page);
  // As a055ecb wrote it: no `v` in the manifest, no 'r63:gen' in the photo store, no history generation.
  await photoStore(page, rows => rows.filter(([k]) => k.startsWith(STAGE) && !k.slice(STAGE.length).includes(':')).map(([k, v]) => [k, { n: v.n, at: v.at }]).concat(rows.filter(([k]) => k === 'r63:gen').map(([k]) => [k, null, true])));
  await page.evaluate(k => localStorage.removeItem(k + ':gen'), 'atokorePreviewHistoryV19');
  await forcedEnd(page, context, browserName);
  const c = await context.newPage(); await tab(c, null); await settled(c);
  const after = await snap(c); evidence('migration pending post', before, after);
  expect(after).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: HISTORY_A, live: { [EGG_KEY]: A_BYTES }, staged: [], state: 'saved' });
  expect(after.undoData).toEqual(before.committed); expect(after.aside.map(([, v]) => v)).toEqual([SEED]);
  await undoInUi(c); await expect(c.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
  expect(await snap(c)).toMatchObject({ committed: before.committed, rev: before.rev + 2, post: null, history: HISTORY_BEFORE, live: { [SEED_KEY]: SEED } });
});

test('migration: an orphaned staged set of the previous version (no lock, no v) is kept while young and released once older than the lease; its operation can then never commit', async ({ page, context }) => {
  const before = await begin(page);
  const op = 'legacy-orphan-0001';
  const put = at => photoStore(page, () => [[STAGE + op, { n: 1, at }], [STAGE + op + ':' + EGG_KEY, { note: 'synthetic staged photo' }]]);
  await put(Date.now());
  const c = await context.newPage(); await tab(c, null); await settled(c);
  expect((await snap(c)).staged).toEqual([STAGE + op, STAGE + op + ':' + EGG_KEY].sort());               // young: kept
  await put(Date.now() - 11 * 60 * 1000);
  await c.reload(); await harness(c); await settled(c);
  const after = await snap(c); evidence('migration orphan', before, after);
  unchanged(after, before);
  expect(await c.evaluate(op => AtokoreJournal.settleStage(op), op)).toBe('revoked');
});

test('H62-2 without Web Locks: a delayed worker that already moved its photos in never writes its history over a newer state (a newer restore WITHOUT history, then the person\'s own change)', async ({ page, context }) => {
  await withoutLocks(context);
  const before = await begin(page);
  await page.evaluate(() => { window.__wrapAfter('AtokoreProductPhotos', 'activateRestore', 'after-act'); window.__arm('after-act'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); await hit(page, 'after-act');   // A's photos in, history not yet
  const b = await context.newPage(); await tab(b, null); await settled(b);                                                     // B finishes A
  expect(await snap(b)).toMatchObject({ committed: dataA, post: null, history: HISTORY_A, live: { [EGG_KEY]: A_BYTES } });
  await b.evaluate(t => window.__prep(t), FILE_NOHIST); await b.evaluate(() => window.__go()); expect(await result(b)).toEqual({ ok: true });
  const PERSON = JSON.stringify([{ title: 'person edit after the newer restore' }]);
  await b.evaluate(([k, v]) => localStorage.setItem(k, v), [HISTORY, PERSON]);
  await page.evaluate(() => window.__release('after-act')); expect(await result(page)).toEqual({ ok: true });
  const after = await snap(page); evidence('H62-2 history fence, newer restore without history', before, after);
  expect(after.committed).toEqual(dataN); expect(after.rev).toBe(before.rev + 2); expect(after.post).toBeNull(); expect(after.undoData).toEqual(dataA);
  expect(after.history).toBe(PERSON);                                                                                          // never rolled back to A's
  expect(after.live).toEqual({}); expect(after.aside.map(([, v]) => v)).toEqual([A_BYTES]); expect(after.staged).toEqual([]);
  expect(after.state).toBe('saved');
});

test('Web Locks present but refused (sandboxed document): restore and undo still run, one at a time in the tab, with every copy consistent', async ({ page, context }) => {
  await context.addInitScript(() => { if (navigator.locks) navigator.locks.request = () => Promise.reject(new DOMException('synthetic refusal', 'SecurityError')); });
  const before = await begin(page);
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  const after = await snap(page);
  expect(after).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: HISTORY_A, live: { [EGG_KEY]: A_BYTES }, staged: [], state: 'saved' });
  expect(after.undoData).toEqual(before.committed);
  await undoInUi(page); await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
  expect(await snap(page)).toMatchObject({ committed: before.committed, rev: before.rev + 2, post: null, history: HISTORY_BEFORE, live: { [SEED_KEY]: SEED }, staged: [] });
});
