// 第65回 (統括 第64回 H64-1 / H64-2): the history of a restore and its generation mark, and a restore or backup while the
// photo module is not available — on the real product in a real browser, with deterministic fault points.
//   H64-1: the history (one localStorage key) and its generation mark (another key) cannot be written together. A write
//          refused or cut between the two must never let a later retry overwrite what the person added to the history
//          since, with Web Locks present, absent, refused or mixed, across tabs, after a crash and for data written by
//          the previous version.
//   H64-2: without the photo module (failed or late load, gone while the confirmation is open) a restore of a backup
//          must not complete as if it had no photos; a backup saved without the photo module must say so.
// Every case compares the stock, the undo copy, the photo BYTES, the history, the revision, the operation id and the
// post record. Synthetic data only.
const { test, expect } = require('@playwright/test');
const { SEED_KEY, SEED, EGG_KEY, A_BYTES, dataA, FILE_A, HISTORY_BEFORE, HISTORY, KEY, fixture, harness, hit, result, tab, settled, snap,
  evidence, begin, undoInUi, withoutLocks, appConfirm, go, seedPhoto } = require('./r63-harness.cjs');
const GEN = HISTORY + ':gen';
const titles = s => JSON.parse(s.history || '[]').map(h => h.title);
const PERSON = 'person entry while pending';
const addHistory = (p, title) => p.evaluate(t => window.AtokoreHistory.add(t, 'synthetic', 'other'), title);
const noLocks = () => { Object.defineProperty(Navigator.prototype, 'locks', { configurable: true, get() { return undefined; } }); };
const refusedLocks = () => { if (navigator.locks) navigator.locks.request = () => Promise.reject(new DOMException('synthetic refusal', 'SecurityError')); };
// Fault on localStorage (the store of the history and of its generation mark):
//   'all'       every write of the generation mark is refused (quota), until cleared;
//   'afterBody' a write of the generation mark is refused once the history itself was written (the 統括 case: the
//               history went in, its mark did not);
//   'body'      every write of the history itself is refused (its mark may go in, the history does not);
//   'stuckIntent' the intent mark goes in, then nothing more: the history, taking the intent back and removing it are
//               all refused — the state a tab leaves when it ends between the intent and the history.
async function storageFault(page, mode) {
  await page.evaluate(([mode, hist, gen]) => {
    if (!window.__lsReal) {
      window.__lsReal = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        const f = window.__lsFault;
        const stuck = f && f.mode === 'stuckIntent' && ((k === f.gen && (f.genWrites = (f.genWrites || 0) + 1) > 1) || k === f.hist);
        if (stuck || (f && this === localStorage && ((k === f.gen && (f.mode === 'all' || (f.mode === 'afterBody' && f.body))) || (k === f.hist && f.mode === 'body')))) {
          f.refused = (f.refused || 0) + 1; throw new DOMException('synthetic quota', 'QuotaExceededError');
        }
        const r = window.__lsReal.call(this, k, v);
        if (f && this === localStorage && k === f.hist) f.body = true;
        return r;
      };
    }
    if (!window.__lsRealRemove) {
      window.__lsRealRemove = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function (k) {
        const f = window.__lsFault;
        if (f && f.mode === 'stuckIntent' && this === localStorage && k === f.gen) { f.refused = (f.refused || 0) + 1; throw new DOMException('synthetic failure', 'UnknownError'); }
        return window.__lsRealRemove.call(this, k);
      };
    }
    window.__lsFault = mode ? { mode, hist, gen, body: false } : null;
  }, [mode, HISTORY, GEN]);
}
// A forced end of the tab: Page.crash in Chromium; WebKit has no CDP, so there the tab is closed at once (no unload
// handlers). Either way nothing more is written by that tab after the fault.
async function crash(page, context, browserName) {
  if (browserName === 'chromium') { void (await context.newCDPSession(page)).send('Page.crash').catch(() => {}); await page.waitForEvent('crash'); }
  else await page.close({ runBeforeUnload: false });
}
const refusedCount = page => page.evaluate(() => (window.__lsFault && window.__lsFault.refused) || 0);
async function restoreUnderFault(page, mode) {
  await storageFault(page, mode);
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go());
  expect(await result(page)).toEqual({ ok: true });                                     // committed: the data is real
  const refused = await refusedCount(page); await storageFault(page, null);
  return refused;
}
// After the restart: the restore is finished, the person's entry is on top of the restored history, nothing else moved.
function finishedWithPerson(after, before, top = [PERSON]) {
  expect(after.committed).toEqual(dataA); expect(after.rev).toBe(before.rev + 1); expect(after.post).toBeNull();
  expect(after.undoData).toEqual(before.committed); expect(after.live).toEqual({ [EGG_KEY]: A_BYTES });
  expect(after.aside.map(([, v]) => v)).toEqual([SEED]); expect(after.staged).toEqual([]); expect(after.state).toBe('saved');
  expect(titles(after)).toEqual([...top, 'history A']);
}

// ---------------------------------------------------------------------------------------------------------------- H64-1
for (const locks of ['present', 'none', 'refused', 'mixed']) {
  test(`H64-1 [Web Locks ${locks}] the history went in, its generation mark was refused; the person adds to the history; the retry keeps it`, async ({ page, context }) => {
    if (locks === 'none') await withoutLocks(context);
    if (locks === 'refused') await context.addInitScript(refusedLocks);
    if (locks === 'mixed') await page.addInitScript(noLocks);                         // this tab only; the restart tab has them
    const before = await begin(page);
    const refused = await restoreUnderFault(page, 'afterBody');
    const cut = await snap(page); evidence(`H64-1 afterBody cut [${locks}]`, before, { ...cut, refused });
    expect(refused).toBeGreaterThan(0);
    expect(cut.committed).toEqual(dataA); expect(cut.post).toMatchObject({ kind: 'restore', rev: before.rev + 1 }); expect(cut.state).toBe('recovery');
    expect(cut.live).toEqual({ [EGG_KEY]: A_BYTES });
    await addHistory(page, PERSON);
    const c = await context.newPage(); await tab(c, null); await settled(c);           // the retry (a restart)
    const after = await snap(c); evidence(`H64-1 afterBody retried [${locks}]`, cut, after);
    finishedWithPerson(after, before);
    await undoInUi(c); await expect(c.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
    expect(await snap(c)).toMatchObject({ committed: before.committed, rev: before.rev + 2, post: null, history: HISTORY_BEFORE, live: { [SEED_KEY]: SEED } });
  });
}

test('H64-1 every write of the generation mark is refused (quota stays); the person adds to the history while pending; after recovery it is kept', async ({ page, context }) => {
  const before = await begin(page);
  const refused = await restoreUnderFault(page, 'all');
  const cut = await snap(page); evidence('H64-1 all refused cut', before, { ...cut, refused });
  expect(cut.post).toMatchObject({ kind: 'restore', rev: before.rev + 1 }); expect(cut.state).toBe('recovery');
  await addHistory(page, PERSON);
  // A retry while the quota still refuses changes nothing the person sees as theirs.
  await storageFault(page, 'all'); await page.evaluate(() => AtokoreDataSafety.rollForward()); await storageFault(page, null);
  expect(titles(await snap(page))[0]).toBe(PERSON);
  await page.reload(); await harness(page); await settled(page);
  const after = await snap(page); evidence('H64-1 all refused retried', cut, after);
  finishedWithPerson(after, before);
});

test('H64-1 crash between the history and its generation mark; the person adds to the history in another open tab; restart', async ({ page, context, browserName }) => {
  const before = await begin(page);
  const b = await context.newPage(); await tab(b, null); await settled(b);            // open before the crash
  await restoreUnderFault(page, 'afterBody');
  await crash(page, context, browserName);
  const cut = await snap(b); evidence('H64-1 crash cut', before, cut);
  expect(cut.post).toMatchObject({ kind: 'restore', rev: before.rev + 1 });
  await addHistory(b, PERSON);
  const c = await context.newPage(); await tab(c, null); await settled(c);
  const after = await snap(c); evidence('H64-1 crash restarted', cut, after);
  finishedWithPerson(after, before);
});

test('H64-1 without Web Locks two tabs finish the same restore at once, the person added to the history while it was pending; checked once, written once', async ({ page, context }) => {
  await withoutLocks(context);
  const before = await begin(page);
  const b = await context.newPage(); await tab(b, null); await settled(b);
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'act'); window.__arm('act'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); await hit(page, 'act');
  await b.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'actb'); window.__arm('actb'); window.__rf = AtokoreDataSafety.rollForward(); });
  await hit(b, 'actb');                                                                 // both workers hold the same record
  await addHistory(b, PERSON);
  await Promise.all([page.evaluate(() => window.__release('act')), b.evaluate(() => window.__release('actb'))]);
  expect(await result(page)).toEqual({ ok: true }); const other = await b.evaluate(() => window.__rf);
  const after = await snap(page); evidence('H64-1 two workers', before, { ...after, other });
  finishedWithPerson(after, before);
  expect(titles(await snap(b))).toEqual([PERSON, 'history A']);
});

test('H64-1 without Web Locks a worker paused before the generation check, after another tab finished the record and the person added to the history, changes nothing', async ({ page, context }) => {
  await withoutLocks(context);
  const before = await begin(page);
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'act'); window.__arm('act'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); await hit(page, 'act');
  const b = await context.newPage(); await tab(b, null); await settled(b);            // b finishes the record
  expect(await snap(b)).toMatchObject({ post: null, history: JSON.stringify([{ title: 'history A' }]) });
  await addHistory(b, PERSON);
  await page.evaluate(() => window.__release('act')); expect(await result(page)).toEqual({ ok: true });
  const after = await snap(page); evidence('H64-1 delayed check', before, after);
  finishedWithPerson(after, before);
});

test('H64-1 migration: a restore left pending by the previous version (no history base, no generation mark); the person adds to the history; this version finishes it', async ({ page, context, browserName }) => {
  const before = await begin(page);
  const b = await context.newPage(); await tab(b, null); await settled(b);
  // As 0087bda wrote it: the post record has no history base.
  await page.evaluate(() => { const real = window.AtokoreJournal; window.AtokoreJournal = { ...real, restoreWhole: req => { if (req.post) delete req.post.historyBase; return real.restoreWhole(req); } }; });
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'act'); window.__arm('act'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); await hit(page, 'act');
  await page.evaluate(g => localStorage.removeItem(g), GEN);
  await crash(page, context, browserName);
  await addHistory(b, PERSON);
  const c = await context.newPage(); await tab(c, null); await settled(c);
  const after = await snap(c); evidence('H64-1 migration', before, after);
  finishedWithPerson(after, before);
});

test('H64-1 the undo of a restore: its history went in, its generation mark was refused; the person adds to the history; the retry keeps it', async ({ page, context }) => {
  const before = await begin(page);
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  await addHistory(page, 'person after the restore');                                  // undone with the restore (as the dialog says)
  await storageFault(page, 'afterBody');
  await undoInUi(page);
  await expect.poll(() => refusedCount(page)).toBeGreaterThan(0); await storageFault(page, null);
  const cut = await snap(page); evidence('H64-1 undo cut', before, cut);
  expect(cut.post).toMatchObject({ kind: 'undo', rev: before.rev + 2 }); expect(cut.committed).toEqual(before.committed);
  await addHistory(page, PERSON);
  const c = await context.newPage(); await tab(c, null); await settled(c);
  const after = await snap(c); evidence('H64-1 undo retried', cut, after);
  expect(after).toMatchObject({ committed: before.committed, rev: before.rev + 2, post: null, live: { [SEED_KEY]: SEED }, staged: [], state: 'saved' });
  expect(titles(after)).toEqual([PERSON, 'synthetic previous history']);
});

test('H64-1 the history itself was refused (its mark may have gone in); the person adds to the history; the retry writes the restored history once and keeps the entry', async ({ page, context }) => {
  const before = await begin(page);
  const refused = await restoreUnderFault(page, 'body');
  const cut = await snap(page); evidence('H64-1 body refused cut', before, { ...cut, refused });
  expect(refused).toBeGreaterThan(0); expect(cut.post).toMatchObject({ kind: 'restore', rev: before.rev + 1 }); expect(cut.history).toBe(HISTORY_BEFORE);
  await addHistory(page, PERSON);
  const c = await context.newPage(); await tab(c, null); await settled(c);
  const after = await snap(c); evidence('H64-1 body refused retried', cut, after);
  finishedWithPerson(after, before);
});

test('H64-1 a tab ended after the intent mark and before the history (the intent stays); the person adds to the history; the retry still writes the restored history and keeps the entry', async ({ page, context, browserName }) => {
  const before = await begin(page);
  const b = await context.newPage(); await tab(b, null); await settled(b);
  const refused = await restoreUnderFault(page, 'stuckIntent');
  await crash(page, context, browserName);
  const cut = await snap(b); evidence('H64-1 stuck intent cut', before, { ...cut, refused, mark: await b.evaluate(g => localStorage.getItem(g), GEN) });
  expect(refused).toBeGreaterThan(0); expect(cut.post).toMatchObject({ kind: 'restore', rev: before.rev + 1 }); expect(cut.history).toBe(HISTORY_BEFORE);
  expect(JSON.parse(await b.evaluate(g => localStorage.getItem(g), GEN))).toMatchObject({ rev: before.rev + 1 });
  await addHistory(b, PERSON);
  const c = await context.newPage(); await tab(c, null); await settled(c);
  const after = await snap(c); evidence('H64-1 stuck intent restarted', cut, after);
  finishedWithPerson(after, before);
});

test('H64-1 the history went in, its mark was refused, then the person cleared the history: the retry never brings the restored entries back', async ({ page, context }) => {
  const before = await begin(page);
  await restoreUnderFault(page, 'afterBody');
  const cut = await snap(page); expect(titles(cut)).toEqual(['history A']); expect(cut.post).toMatchObject({ kind: 'restore' });
  await page.evaluate(h => localStorage.setItem(h, '[]'), HISTORY);                    // as 「操作履歴をすべて消去」 writes it
  const c = await context.newPage(); await tab(c, null); await settled(c);
  const after = await snap(c); evidence('H64-1 cleared after the write', cut, after);
  expect(after).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: '[]', live: { [EGG_KEY]: A_BYTES }, staged: [], state: 'saved' });
});

test('control: ordinary history updates around a restore, its undo and a restart, no fault', async ({ page }) => {
  const before = await begin(page);
  await addHistory(page, 'person before');
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  expect(titles(await snap(page))).toEqual(['history A']);
  await addHistory(page, 'person after the restore');
  await page.reload(); await harness(page); await settled(page);
  expect(titles(await snap(page))).toEqual(['person after the restore', 'history A']);
  await undoInUi(page); await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
  const undone = await snap(page);
  expect(titles(undone)).toEqual(['person before', 'synthetic previous history']);
  await addHistory(page, 'person after the undo');
  await page.reload(); await harness(page); await settled(page);
  const after = await snap(page); evidence('control history', before, after);
  expect(after).toMatchObject({ committed: before.committed, rev: before.rev + 2, post: null, live: { [SEED_KEY]: SEED }, state: 'saved' });
  expect(titles(after)).toEqual(['person after the undo', 'person before', 'synthetic previous history']);
});

// ---------------------------------------------------------------------------------------------------------------- H64-2
// The photo module never becomes available (its script failed or was blocked): any assignment is dropped.
const photoModuleMissing = () => { Object.defineProperty(window, 'AtokoreProductPhotos', { configurable: true, get() { return undefined; }, set() {} }); };
async function chooseFile(page, text) {
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  await page.setInputFiles('.atk-backup-file', { name: 'synthetic-backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
}
// Either the restore is refused before the confirmation, or (the defect) the confirmation is shown: then it is
// accepted, to record what the product does with it.
async function refusedOrConfirmed(page) {
  const status = page.locator('.atk-backup-status'), confirm = page.locator('#atkConfirm');
  await expect.poll(async () => (await confirm.isVisible()) || /写真/.test(await status.innerText())).toBe(true);
  if (await confirm.isVisible()) return { confirmText: await appConfirm(page, true) };
  return { status: await status.innerText() };
}
function untouched(after, before) {
  expect(after.committed).toEqual(before.committed); expect(after.rev).toBe(before.rev); expect(after.post).toBeNull();
  expect(after.undoOp).toBe(before.undoOp); expect(after.history).toBe(before.history); expect(after.live).toEqual(before.live);
  expect(after.staged).toEqual([]); expect(after.aside).toEqual(before.aside);
}

test('H64-2 the photo module did not load: a restore of a backup WITH a photo is refused before the confirmation, never shown as 0 photos; nothing changes', async ({ page }) => {
  await page.addInitScript(photoModuleMissing);
  const before = await begin(page);
  await chooseFile(page, FILE_A);
  const seen = await refusedOrConfirmed(page);
  await page.waitForTimeout(300);
  const after = await snap(page); evidence('H64-2 module missing (UI)', before, { ...after, seen });
  expect(seen.confirmText).toBeUndefined();
  expect(seen.status).toContain('写真の機能を読み込めていない');
  untouched(after, before);
  // The same through the restore itself (the one place every restore goes through).
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go());
  expect(await result(page)).toEqual({ ok: false });
  untouched(await snap(page), before);
});

// 第65回: the app's service worker caches the photo script; in WebKit Playwright does not route what a service
// worker answers, so a reload could take the script from it past the failure/hold below. Blocked for these two.
test.describe('the photo script on the network', () => {
test.use({ serviceWorkers: 'block' });
test('H64-2 the photo script failed on the network: the restore is refused; after a reload that loads it, the same restore works', async ({ page }) => {
  test.skip(!!process.env.E2E_BUNDLE, 'the bundle build has no separate photo script to fail');
  // Blocked from the first load (a cached copy would hide the failure in WebKit).
  await page.route(/product-photos-v30\.js/, r => r.abort('failed'));
  const before = await begin(page);
  expect(await page.evaluate(() => !!window.AtokoreProductPhotos)).toBe(false);
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go());
  const refused = await result(page);
  const cut = await snap(page); evidence('H64-2 network failure', before, { ...cut, refused });
  expect(refused).toEqual({ ok: false }); untouched(cut, before);
  await page.unroute(/product-photos-v30\.js/);
  await page.reload(); await harness(page); await settled(page);
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  expect(await snap(page)).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, live: { [EGG_KEY]: A_BYTES }, staged: [] });
});

test('H64-2 the photo script is late: a restore before it has loaded is refused; once it has loaded the restore works', async ({ page }) => {
  test.skip(!!process.env.E2E_BUNDLE, 'the bundle build has no separate photo script to delay');
  // The route is in place from the first load (passing through), so no browser cache can serve the photo script
  // past it on the reload; only then is the script held (WebKit served it from its memory cache otherwise).
  let held = null, release;
  await page.route(/product-photos-v30\.js/, async r => { if (held) await held; await r.continue(); });
  await tab(page, fixture); await settled(page); await seedPhoto(page);
  const before = await snap(page);
  held = new Promise(r => { release = r; });
  await page.goto(page.url(), { waitUntil: 'commit' });
  await page.waitForFunction(() => !!window.AtokoreDataSafety && !!window.AtokoreJournal);
  await page.evaluate(() => AtokoreJournal.ready);
  expect(await page.evaluate(() => !!window.AtokoreProductPhotos)).toBe(false);
  const early = await page.evaluate(async t => { const p = AtokoreDataSafety.parseBackup(t); const rev = await AtokoreJournal.wholeRev(); return AtokoreDataSafety.applyRestore(p, rev); }, FILE_A);
  const cut = await snap(page); evidence('H64-2 late script', before, { ...cut, early });
  expect(early).toBe(false); untouched(cut, before);
  release(); await page.waitForFunction(() => !!document.getElementById('bfNavAdd') && !!window.AtokoreProductPhotos);
  await harness(page); await settled(page);
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  expect(await snap(page)).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, live: { [EGG_KEY]: A_BYTES }, staged: [] });
});
});

test('H64-2 the photo module becomes unavailable while the confirmation is open: the restore is refused; nothing changes', async ({ page }) => {
  const before = await begin(page);
  await chooseFile(page, FILE_A);
  await expect(page.locator('#atkConfirm')).toBeVisible();
  await page.evaluate(() => { window.AtokoreProductPhotos = undefined; });
  await appConfirm(page, true);
  await page.waitForTimeout(500);
  const after = await snap(page); evidence('H64-2 gone during confirmation', before, after);
  await expect(page.locator('#atkSafetyBanner')).toContainText('写真の機能を読み込めていない');
  untouched(after, before);
});

test('H64-2 a backup saved while the photo module is not available says that it has no photos (never a silent "0 photos")', async ({ page }) => {
  await page.addInitScript(photoModuleMissing);
  await tab(page, fixture); await settled(page); await seedPhoto(page);
  await go(page, 'premium'); await page.locator('#atkBackupCard').click();
  const download = page.waitForEvent('download');
  await page.locator('.atk-backup-primary').click();
  const file = JSON.parse(await (await download).createReadStream().then(s => new Promise((ok, no) => { const c = []; s.on('data', d => c.push(d)); s.on('end', () => ok(Buffer.concat(c).toString('utf8'))); s.on('error', no); })));
  const text = await page.locator('#atkSafetyBanner').innerText();
  evidence('H64-2 export without module', null, { banner: text, photos: file.photos, items: file.data.items.length });
  expect(file.data.items.length).toBeGreaterThan(0);                                   // the data is still saved
  expect(text).toContain('写真の機能を読み込めなかったため');
  expect(text).not.toMatch(/写真0枚を含みます/);
  expect(await page.locator('#atkSafetyBanner').getAttribute('data-kind')).toBe('error');
});
