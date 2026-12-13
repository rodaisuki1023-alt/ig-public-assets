// E2E_LEGACY_ROOT points at independently built, unmodified v19 previews of the named commits.
const { test, expect } = require('@playwright/test');
const { APP, seed } = require('./helpers.cjs');
const { tab, settled, snap, hit, result, fixture, seedPhoto, HISTORY, FILE_A, HISTORY_BEFORE, dataA, SEED, EGG_KEY, A_BYTES } = require('./r63-harness.cjs');

test.describe('legacy tabs on the same origin', () => {
  test.skip(!process.env.E2E_LEGACY_ROOT, 'requires the pinned legacy preview builds');
  test.use({ serviceWorkers: 'block' });

  for (const legacy of ['8fe7787', 'a055ecb', '0087bda', '2fff45e']) {
    test(`High-1 unmodified ${legacy} write and reload cannot change authoritative history`, async ({ page, context }) => {
      const old = await context.newPage();
      await seed(old,fixture);
      await old.goto('/legacy-r68/' + legacy + '/');
      await old.evaluate(() => window.AtokoreJournal?.ready);
      await tab(page,null); await settled(page); await seedPhoto(page);
      const before = await snap(page);
      await page.evaluate(() => {
        window.__wrap('AtokoreProductPhotos', 'activateRestore', 'act');
        window.__arm('act');
      });
      await page.evaluate(t => window.__prep(t), FILE_A);
      await page.evaluate(() => window.__go());
      await hit(page, 'act');
      const committed = await snap(page);
      expect(committed).toMatchObject({ committed: dataA, rev: before.rev + 1, post: { kind: 'restore' } });
      expect(JSON.parse(committed.history).map(x => x.title)).toEqual(['history A']);

      await page.evaluate(() => AtokoreHistory.add('最新版の追加', 'synthetic'));
      await old.evaluate(() => AtokoreHistory.add('旧版の追加', 'synthetic'));
      await expect(page.locator('#atkSaveStopped')).toBeVisible();
      await page.evaluate(() => window.__release('act'));
      expect(await result(page)).toEqual({ ok: true });
      await old.reload();
      await old.evaluate(async () => { await window.AtokoreJournal?.ready; await window.AtokoreDataSafety?.startChecked?.(); });
      const c = await context.newPage(); await tab(c, null); await settled(c);
      expect(await snap(c)).toMatchObject({ rev: before.rev + 1, committed: dataA, post: null,
        undoData: before.committed, live: { [EGG_KEY]: A_BYTES } });
      expect((await snap(c)).aside.map(([, bytes]) => bytes)).toEqual([SEED]);
      expect(JSON.parse((await snap(c)).history).map(x => x.title)).toEqual(['最新版の追加', 'history A']);
      await expect(c.locator('#atkSaveStopped')).toContainText('古い版の画面で操作履歴が変更されました');
      expect(await old.evaluate(key => JSON.parse(localStorage.getItem(key)).some(x => x.title === '旧版の追加'), HISTORY)).toBe(true);
      await seed(old,fixture);
      await old.goto(APP); await settled(old);
      expect(JSON.parse((await snap(old)).history).map(x => x.title)).toEqual(['最新版の追加', 'history A']);
      expect(await c.evaluate(k => AtokoreJournal.historyRecovery().legacyRaw === localStorage.getItem(k), HISTORY)).toBe(false);
      expect(JSON.parse((await snap(c)).history)).not.toEqual(JSON.parse(HISTORY_BEFORE));
    });
  }
});
