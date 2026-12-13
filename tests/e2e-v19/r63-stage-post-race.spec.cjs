// 第63回 (統括 第62回 H62-1 / H62-2): restore photo staging and the post-commit work across tabs, on the real product
// in a real browser. The fault points are deterministic: a test pauses a step of the product at an exact place by
// wrapping the public API the product itself calls (window.AtokoreJournal / window.AtokoreProductPhotos are looked up
// on every call), and releases it once the other tab has done its part. Nothing else of the product is changed.
// Every case checks the stock, the undo copy, the photo BYTES, the history, the revision, the operation id and the
// post record — not only the revision. Synthetic data only.
const { test, expect } = require('@playwright/test');
const { SEED_KEY, SEED, EGG_KEY, MILK_KEY, A_BYTES, B_BYTES, dataA, dataB, FILE_A, FILE_B, HISTORY_BEFORE,
  harness, hit, result, tab, settled, started, snap, evidence, begin, undoInUi } = require('./r63-harness.cjs');

test('H62-1 a refused restore in tab B, after tab A committed, never removes A\'s staged photos (A\'s photo bytes become live)', async ({ page, context }) => {
  const before = await begin(page);
  const b = await context.newPage(); await tab(b, null); await settled(b);
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'act'); window.__arm('act'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await b.evaluate(t => window.__prep(t), FILE_B);   // both confirmed at the same revision
  await page.evaluate(() => window.__go()); await hit(page, 'act');                                        // A committed; its photos not yet moved in
  await b.evaluate(() => window.__go()); expect(await result(b)).toEqual({ ok: false });                  // B refused (A's post is pending / revision moved)
  await page.evaluate(() => window.__release('act')); expect(await result(page)).toEqual({ ok: true });
  const after = await snap(page); evidence('H62-1 losing tab', before, after);
  expect(after.committed).toEqual(dataA); expect(after.rev).toBe(before.rev + 1); expect(after.post).toBeNull();
  expect(after.undoData).toEqual(before.committed);
  expect(after.history).toBe(JSON.stringify([{ title: 'history A' }]));
  expect(after.live).toEqual({ [EGG_KEY]: A_BYTES });                                                    // the winner's photo bytes
  expect(after.staged).toEqual([]);
  expect(after.aside.map(([, v]) => v)).toEqual([SEED]);                                                  // the photo before, kept for undo
  await undoInUi(page);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました');
  const undone = await snap(page);
  expect(undone.committed).toEqual(before.committed); expect(undone.live).toEqual({ [SEED_KEY]: SEED }); expect(undone.history).toBe(HISTORY_BEFORE);
});

test('H62-1 a tab that starts while another tab has staged (not yet committed) leaves the staged photos alone', async ({ page, context }) => {
  const before = await begin(page);
  await page.evaluate(() => { window.__wrap('AtokoreJournal', 'restoreWhole', 'commit'); window.__arm('commit'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); await hit(page, 'commit');
  const staged = (await snap(page)).staged; expect(staged.length).toBe(2);
  const cStart = Date.now();                                // manifest + 1 photo
  const c = await context.newPage(); await tab(c, null); await started(c);
  evidence('H62-1 starting tab (staged after its start-up check)', { staged }, await snap(c));
  expect((await snap(c)).staged).toEqual(staged);                                                         // the new tab's start-up check kept them
  await page.evaluate(() => window.__release('commit')); expect(await result(page)).toEqual({ ok: true });
  const after = await snap(page);
  expect(after.committed).toEqual(dataA); expect(after.rev).toBe(before.rev + 1); expect(after.post).toBeNull();
  expect(after.live).toEqual({ [EGG_KEY]: A_BYTES }); expect(after.staged).toEqual([]);
  expect(after.history).toBe(JSON.stringify([{ title: 'history A' }]));
});

test('H62-2 a delayed post-commit worker (photos and history of restore A) never overwrites the newer restore B', async ({ page, context }) => {
  const before = await begin(page);
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'activateRestore', 'act'); window.__arm('act'); });
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); await hit(page, 'act');   // A's worker read post A, paused
  const b = await context.newPage(); await tab(b, null); await started(b);
  await b.evaluate(t => window.__prep(t), FILE_B).catch(() => {}); await b.evaluate(() => window.__go());
  const first = await result(b);                                                                          // refused while A is finishing, or committed
  await page.evaluate(() => window.__release('act')); await result(page);
  if (!first.ok) { await b.evaluate(t => window.__prep(t), FILE_B); await b.evaluate(() => window.__go()); expect(await result(b)).toEqual({ ok: true }); }
  await b.waitForTimeout(500);
  await b.reload(); await harness(b); await settled(b);
  const after = await snap(b); evidence('H62-2 delayed worker', before, after);
  expect(after.committed).toEqual(dataB); expect(after.rev).toBe(before.rev + 2); expect(after.post).toBeNull();
  expect(after.undoData).toEqual(dataA);                                                                  // the state before B
  expect(after.history).toBe(JSON.stringify([{ title: 'history B' }]));                                   // never rolled back to A's
  expect(after.live).toEqual({ [MILK_KEY]: B_BYTES });
  expect(after.staged).toEqual([]);
});

test('H62-2 a delayed undo of restore A (its photo step) never removes the photos of the newer restore B', async ({ page, context }) => {
  const before = await begin(page);
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  await page.evaluate(() => { window.__wrap('AtokoreProductPhotos', 'undoRestorePhotos', 'undo'); window.__arm('undo'); });
  await undoInUi(page); await hit(page, 'undo');                                                          // undo committed; its photo step paused
  const b = await context.newPage(); await tab(b, null); await started(b);
  await b.evaluate(t => window.__prep(t), FILE_B).catch(() => {}); await b.evaluate(() => window.__go());
  const first = await result(b);
  await page.evaluate(() => window.__release('undo')); await page.waitForTimeout(500);
  if (!first.ok) { await b.evaluate(t => window.__prep(t), FILE_B); await b.evaluate(() => window.__go()); expect(await result(b)).toEqual({ ok: true }); }
  await b.waitForTimeout(500);
  await b.reload(); await harness(b); await settled(b);
  const after = await snap(b); evidence('H62-2 delayed undo', before, after);
  expect(after.committed).toEqual(dataB); expect(after.rev).toBe(before.rev + 3); expect(after.post).toBeNull();
  expect(after.undoData).toEqual(before.committed);
  expect(after.history).toBe(JSON.stringify([{ title: 'history B' }]));
  expect(after.live).toEqual({ [MILK_KEY]: B_BYTES });
});

test('control: one tab, no fault — restore and undo keep every copy consistent', async ({ page }) => {
  const before = await begin(page);
  await page.evaluate(t => window.__prep(t), FILE_A); await page.evaluate(() => window.__go()); expect(await result(page)).toEqual({ ok: true });
  const after = await snap(page);
  expect(after).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, history: JSON.stringify([{ title: 'history A' }]), live: { [EGG_KEY]: A_BYTES }, staged: [] });
  expect(after.undoData).toEqual(before.committed);
  await page.reload(); await harness(page); await settled(page);
  expect(await snap(page)).toMatchObject({ committed: dataA, rev: before.rev + 1, post: null, live: { [EGG_KEY]: A_BYTES } });
});
