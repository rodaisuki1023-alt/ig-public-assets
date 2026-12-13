const fs = require('node:fs/promises');
const { test, expect } = require('@playwright/test');
const { open, baseState, KEY, go, appConfirm } = require('./helpers.cjs');
const { begin, snap, tab, settled, fixture, FILE_A, SEED, SEED_KEY, dataA } = require('./r63-harness.cjs');

async function downloadBackup(page) {
  const waiting = page.waitForEvent('download');
  await page.locator('.atk-backup-primary').click();
  const download = await waiting;
  return { name: download.suggestedFilename(), data: JSON.parse(await fs.readFile(await download.path(), 'utf8')) };
}
async function openBackup(page) {
  await go(page, 'premium');
  await page.locator('#atkBackupCard').click();
}
async function choose(page, value) {
  await page.locator('.atk-backup-file').setInputFiles({ name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
}
test('R66-C complete zero photos and partial exports remain distinct; incomplete restore needs explicit consent', async ({ page }) => {
  await tab(page, fixture); await settled(page);
  await openBackup(page);
  const complete = await downloadBackup(page);
  expect(complete.data).toMatchObject({ app: 'atokore', format: 3, photoCompleteness: 'complete', photoCount: 0, photos: [] });
  expect(complete.name).not.toContain('photos-incomplete');
  await page.evaluate(() => {
    const real = AtokoreProductPhotos;
    window.AtokoreProductPhotos = { ...real, exportPhotos: async () => { throw Error('photo store unavailable'); } };
  });
  const partial = await downloadBackup(page);
  expect(partial.name).toContain('photos-incomplete');
  expect(partial.data).toMatchObject({ app: 'atokore-partial-backup', photoCompleteness: 'partial', backup: { photos: [] } });
  await expect(page.locator('#atkSafetyBanner .atk-safety-text')).toHaveText(/^写真は含まれていません。/);
  await page.locator('.atk-safety-close').click();
  await page.reload();
  const before = await begin(page, null);
  expect(before.live).toEqual({ [SEED_KEY]: SEED });
  await openBackup(page);

  for (const payload of [partial.data, { app: 'atokore', format: 2, data: dataA, photos: [] },
    { ...complete.data, photoCount: 1, photos: [{ id: '2', name: 'missing bytes' }] }]) {
    await choose(page, payload);
    const confirm = page.locator('#atkConfirm');
    await expect(confirm.getByRole('button', { name: '写真の警告を確認して復元する' })).toBeVisible();
    expect(await appConfirm(page, false)).toContain('写真がすべてそろっているか確認できません');
    expect(await snap(page)).toMatchObject({ live: before.live, rev: before.rev, history: before.history,
      committed: before.committed, post: null, undoOp: before.undoOp });
  }

  const guarded = await page.evaluate(async v =>
    AtokoreDataSafety.applyRestore(AtokoreDataSafety.parseBackup(JSON.stringify(v)), await AtokoreJournal.wholeRev()), partial.data);
  expect(guarded).toBe(false);
  await expect(page.locator('#atkSafetyBanner')).toContainText('写真がすべてそろっているか確認できません');
  await page.locator('.atk-safety-close').click();

  await choose(page, partial.data);
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元しました');
  const restored = await snap(page);
  expect(restored.live).toEqual({});
  expect(restored.aside.map(([, v]) => v)).toEqual([SEED]);
  expect(restored.rev).toBe(before.rev + 1);
});

test('M-1 and L-2 refusal and recovery stay reachable at four widths, two heights and 100/200%', async ({ page }) => {
  await begin(page);
  await openBackup(page);
  await page.evaluate(() => { window.AtokoreProductPhotos = undefined; });
  const banner = page.locator('#atkSafetyBanner'), close = banner.getByRole('button', { name: '閉じる' });
  const output = [];
  for (const width of [320, 375, 393, 430]) for (const height of [568, 844]) {
    await page.setViewportSize({ width, height });
    for (const scale of [1, 2]) {
      await choose(page, JSON.parse(FILE_A));
      await expect(banner).toBeVisible();
      await expect(banner).toHaveAttribute('role', 'alert');
      await expect(banner).toContainText('何も変更していません');
      await page.evaluate(scale => {
        const node = document.getElementById('atkSafetyBanner');
        for (const b of [node, ...node.querySelectorAll('*')]) b.style.removeProperty('font-size');
        const parts = [node, ...node.querySelectorAll('*')];
        const sizes = parts.map(b => parseFloat(getComputedStyle(b).fontSize));
        parts.forEach((b, i) => b.style.setProperty('font-size', (sizes[i] * scale) + 'px', 'important'));
        const j = AtokoreJournal;
        window.AtokoreJournal = { ...j, failed: () => true, committedRev: () => null };
        AtokoreDataSafety.notify('復旧の手順をご確認ください。'.repeat(120), 'error');
        window.AtokoreJournal = j;
      }, scale);
      const rect = await close.boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(height);
      expect(rect.height).toBeGreaterThanOrEqual(44);
      const metrics = await banner.evaluate(e => {
        const b = e.querySelector('.atk-safety-body');
        b.scrollTop = b.scrollHeight;
        return { scroll: b.scrollTop, overflow: document.documentElement.scrollWidth - innerWidth };
      });
      expect(metrics.scroll).toBeGreaterThan(0);
      expect(metrics.overflow).toBeLessThanOrEqual(0);
      output.push({ width, height, scale, rect, ...metrics });
      await close.click();
    }
  }
  console.log(JSON.stringify(output));
});

test('L-3/L-5 keyboard purchase focuses the next row and undo restores position and focus', async ({ page }) => {
  const buys = ['牛乳', '卵', 'おむつ'].map((name, i) => ({ id: 10 + i, name, qty: 1, unit: '個' }));
  await open(page, { [KEY]: baseState({ buys }) }, { receiptExperimental: false });
  await settled(page);
  await go(page, 'buy');
  const purchased = page.getByRole('button', { name: '卵を買った', exact: true });
  await purchased.focus(); await purchased.press('Enter');
  await expect(page.getByRole('button', { name: 'おむつを買った', exact: true })).toBeFocused();
  const undo = page.locator('#atkUndoBar').getByRole('button', { name: '元に戻す' });
  await undo.focus(); await undo.press('Enter');
  await expect(purchased).toBeFocused();
  await expect(page.locator('#buyList .stableBuyStock')).toHaveCount(3);
  expect(await page.locator('#buyList .stableBuyStock').evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label'))))
    .toEqual(['牛乳を買った', '卵を買った', 'おむつを買った']);
  await page.evaluate(() => AtokoreJournal.flush());
  await page.reload(); await settled(page); await go(page, 'buy');
  expect(await page.locator('#buyList .stableBuyStock').evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label'))))
    .toEqual(['牛乳を買った', '卵を買った', 'おむつを買った']);
});
