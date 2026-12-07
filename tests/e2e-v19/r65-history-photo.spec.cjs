// History and the journal commit atomically in v68. The v65 localStorage fault cases are
// preserved at 2fff45e. These cases exercise the corresponding commit and post boundaries.
const { test, expect } = require('@playwright/test');
const { SEED_KEY, SEED, EGG_KEY, A_BYTES, dataA, FILE_A, HISTORY_BEFORE, HISTORY, KEY, fixture, harness, hit, result, tab, settled, snap,
  evidence, begin, undoInUi, withoutLocks, appConfirm, go, seedPhoto } = require('./r63-harness.cjs');
const { stopRenderer } = require('./renderer-stop.cjs');
const titles = s => JSON.parse(s.history).map(h => h.title);
const PERSON = 'person entry while pending';
const addHistory = (p, title) => p.evaluate(t => window.AtokoreHistory.add(t, 'synthetic', 'other'), title);
const noLocks = () => { Object.defineProperty(Navigator.prototype, 'locks', { configurable: true, get() { return undefined; } }); };
const refusedLocks = () => { if (navigator.locks) navigator.locks.request = () => Promise.reject(new DOMException('synthetic refusal', 'SecurityError')); };

async function pauseRestore(page, file = FILE_A) {
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'act'); window.__arm('act'); });
  await page.evaluate(t => window.__prep(t), file);
  await page.evaluate(() => window.__go());
  await hit(page, 'act');
}
function finishedWithPerson(after, before, top = [PERSON]) {
  expect(after).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, undoData: before.committed,
    live: { [EGG_KEY]: A_BYTES }, staged: [], state: 'saved' });
  expect(after.aside.map(([, v]) => v)).toEqual([SEED]);
  expect(titles(after)).toEqual([...top, 'history A']);
}

for (const locks of ['present', 'none', 'refused', 'mixed']) {
  test(`H64-1 [Web Locks ${locks}] history commits before photos; finishing preserves additions and undo restores its captured history`, async ({ page, context }) => {
    if (locks === 'none') await withoutLocks(context);
    if (locks === 'refused') await context.addInitScript(refusedLocks);
    if (locks === 'mixed') await page.addInitScript(noLocks);
    const before = await begin(page);
    const other = await context.newPage(); await tab(other, null); await settled(other);
    await pauseRestore(page);
    const cut = await snap(page);
    const old = await page.evaluate(key => localStorage.getItem(key), HISTORY);
    evidence(`H64-1 cut [${locks}]`, before, { ...cut, old });
    expect(cut).toMatchObject({ committed: dataA, post: { kind: 'restore', rev: before.rev + 1 }, live: { [SEED_KEY]: SEED } });
    expect(titles(cut)).toEqual(['history A']);
    expect(old).toBe(HISTORY_BEFORE);
    await expect(other.locator('html')).toHaveAttribute('data-atk-save-state', 'restore-pending');
    await addHistory(other, PERSON);
    await page.evaluate(() => window.__release('act'));
    expect(await result(page)).toEqual({ ok: true });
    finishedWithPerson(await snap(page), before);
    await expect(other.locator('html')).toHaveAttribute('data-atk-save-state', 'saved');
    await undoInUi(other);
    await expect(other.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
    expect(await snap(other)).toMatchObject({ committed: before.committed, rev: before.rev + 2, post: null, history: HISTORY_BEFORE, live: { [SEED_KEY]: SEED } });
  });
}

// Abort on the authoritative history step, both before and after the put request.
async function abortHistory(page, when) {
  await page.evaluate(when => {
    const original = IDBObjectStore.prototype.put;
    window.__releaseHistoryFault = () => { IDBObjectStore.prototype.put = original; };
    IDBObjectStore.prototype.put = function (data, key) {
      if (key !== 'history-v68') return original.apply(this, arguments);
      if (when === 'before') { this.transaction.abort(); throw new DOMException('synthetic quota', 'QuotaExceededError'); }
      const request = original.apply(this, arguments);
      if (when === 'after') request.addEventListener('success', () => { this.transaction.abort(); });
      return request;
    };
  }, when);
}
for (const point of ['before', 'after']) {
  test(`H64-1 history write failure ${point} put aborts restore and leaves prior history, photos, and undo unchanged`, async ({ page }) => {
    const before = await begin(page);
    await abortHistory(page, point);
    await page.evaluate(t => window.__prep(t), FILE_A);
    await page.evaluate(() => window.__go());
    expect(await result(page)).toEqual({ ok: false });
    untouched(await snap(page), before);
    await page.evaluate(() => window.__releaseHistoryFault());
    await addHistory(page, PERSON);
    expect(titles(await snap(page))).toEqual([PERSON, 'synthetic previous history']);
    await page.evaluate(t => window.__prep(t), FILE_A);
    await page.evaluate(() => window.__go());
    expect(await result(page)).toEqual({ ok: true });
    expect(titles(await snap(page))).toEqual(['history A']);
    await undoInUi(page);
    expect(titles(await snap(page))).toEqual([PERSON, 'synthetic previous history']);
  });
}
test('H64-1 an ordinary add or clear whose history transaction aborts reports failure and changes nothing', async ({ page }) => {
  const before = await begin(page);
  await abortHistory(page, 'after');
  expect(await addHistory(page, PERSON)).toBe(false);
  expect(await page.evaluate(() => AtokoreJournal.changeHistory(null))).toBe(false);
  untouched(await snap(page), before);
  await expect(page.locator('#atkSaveStopped')).toContainText('操作履歴を保存できませんでした');
  await page.evaluate(() => window.__releaseHistoryFault());
  expect(await addHistory(page, PERSON)).toBe(true);
  expect(titles(await snap(page))).toEqual([PERSON, 'synthetic previous history']);
});

test('H64-1 after commit before finishing: a process stop and another tab addition survive restart', async ({ page, context, browserName }) => {
  const before = await begin(page);
  await pauseRestore(page);
  if (browserName === 'chromium') await stopRenderer(page);
  else await page.close({ runBeforeUnload: false });
  const c = await context.newPage(); await tab(c, null); await settled(c);
  await addHistory(c, PERSON);
  await c.reload(); await harness(c); await settled(c);
  finishedWithPerson(await snap(c), before);
});
test('H64-1 two finishers without Web Locks and two concurrent additions preserve both entries', async ({ page, context }) => {
  await withoutLocks(context);
  const before = await begin(page);
  const b = await context.newPage(); await tab(b, null); await settled(b);
  await pauseRestore(page);
  await b.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'actb'); window.__arm('actb'); window.__rf = AtokoreDataSafety.rollForward(); });
  await hit(b, 'actb');
  const added = await Promise.all([addHistory(b, PERSON), addHistory(page, 'second person entry')]);
  expect(added).toEqual([true, true]);
  await Promise.all([page.evaluate(() => window.__release('act')), b.evaluate(() => window.__release('actb'))]);
  expect(await result(page)).toEqual({ ok: true }); await b.evaluate(() => window.__rf);
  const after = await snap(page);
  const top = titles(after).slice(0, 2);
  expect([...top].sort()).toEqual([PERSON, 'second person entry'].sort());
  finishedWithPerson(after, before, top);
});
test('H64-1 delayed finisher, after another tab completed and the person added history, changes nothing', async ({ page, context }) => {
  await withoutLocks(context);
  const before = await begin(page);
  await pauseRestore(page);
  const b = await context.newPage(); await tab(b, null); await settled(b);
  await addHistory(b, PERSON);
  await page.evaluate(() => window.__release('act'));
  expect(await result(page)).toEqual({ ok: true });
  finishedWithPerson(await snap(page), before);
});
test('H64-1 undo history abort leaves the prior restore intact; later undo and addition survive reload', async ({ page }) => {
  const before = await begin(page);
  await page.evaluate(t => window.__prep(t), FILE_A);
  await page.evaluate(() => window.__go());
  expect(await result(page)).toEqual({ ok: true });
  const restored = await snap(page);
  await abortHistory(page, 'after');
  await undoInUi(page);
  await expect(page.locator('#atkSafetyBanner')).toContainText('何も変更していません');
  untouched(await snap(page), restored);
  await page.locator('.atk-safety-close').click();
  await page.locator('#sheet .close').click();
  await page.evaluate(() => window.__releaseHistoryFault());
  await undoInUi(page);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
  await addHistory(page, PERSON);
  await page.reload(); await harness(page); await settled(page);
  expect(await snap(page)).toMatchObject({ committed: before.committed, rev: before.rev + 2, post: null, live: { [SEED_KEY]: SEED }, staged: [], state: 'saved' });
  expect(titles(await snap(page))).toEqual([PERSON, 'synthetic previous history']);
});
for (const common of [true, false]) {
  test(`R66-${common ? 'A' : 'B'}: clear during pending post wins after a restart, with a visible reason`, async ({ page, context }) => {
    const before = await begin(page);
    const b = await context.newPage(); await tab(b, null); await settled(b);
    const file = JSON.parse(FILE_A);
    if (common) file.history.unshift(...JSON.parse(HISTORY_BEFORE));
    await pauseRestore(page, JSON.stringify(file));
    await expect(b.locator('html')).toHaveAttribute('data-atk-save-state', 'restore-pending');
    await b.evaluate(() => window.openAtokoreHistory());
    await b.getByRole('button', { name: '操作履歴を消去', exact: true }).click();
    await appConfirm(b, true);
    expect(titles(await snap(b))).toEqual([]);
    await page.close({ runBeforeUnload: false });
    const c = await context.newPage(); await tab(c, null); await settled(c);
    await expect(c.locator('#atkSafetyBanner')).toContainText('仕上げ中に操作履歴を消去したため');
    expect(await snap(c)).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: '[]',
      live: { [EGG_KEY]: A_BYTES }, staged: [], state: 'saved' });
  });
}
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
  evidence('H64-2 export without module', null, { banner: text, photos: file.backup.photos, items: file.backup.data.items.length });
  expect(file.backup.data.items.length).toBeGreaterThan(0);                                   // the data is still saved
  expect(text).toMatch(/^写真は含まれていません/);
  expect(file).toMatchObject({ app: 'atokore-partial-backup', format: 3, photoCompleteness: 'partial' });
  expect((await download).suggestedFilename()).toMatch(/photos-incomplete/);
  expect(text).not.toMatch(/写真0枚を含みます/);
  expect(await page.locator('#atkSafetyBanner').getAttribute('data-kind')).toBe('error');
});
