// 第61回 Muse B-1 (before-fix reproduction on L): a save failure right after start shows the save warning; an ordinary
// notice that follows replaces it and fades, although saving is still failing.
const { test, expect } = require('@playwright/test');
const { open, go, baseState, KEY } = require('./helpers.cjs');
test('B-1 L: save warning after an early failure survives a later notice', async ({ page }) => {
  // Every journal commit fails (quota) from the start: saving cannot be confirmed.
  await page.addInitScript(() => { const o = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function (s, m) { if (m === 'readwrite' && /journal/.test(this.name) && window.__failCommits) throw new DOMException('quota', 'QuotaExceededError'); return o.apply(this, arguments); }; });
  await open(page, { [KEY]: baseState() });
  await page.evaluate(() => window.AtokoreJournal.ready);
  await page.evaluate(() => { window.__failCommits = true; });
  await go(page, 'stock'); await page.locator('[data-stock-id="1"] .qty button').last().click();
  const banner = page.locator('#atkSafetyBanner');
  await expect(banner).toHaveClass(/on/); const first = await banner.innerText();
  // An ordinary notice (e.g. a backup was made) arrives afterwards.
  await page.evaluate(() => window.AtokoreDataSafety.notify('バックアップファイルを作成しました', 'info'));
  await page.waitForTimeout(5500);
  const state = await page.evaluate(() => ({ on: document.getElementById('atkSafetyBanner')?.classList.contains('on') || false, text: document.getElementById('atkSafetyBanner')?.innerText || '', pending: window.AtokoreJournal.pendingCount(), failed: window.AtokoreJournal.failed(), persistent: !!document.querySelector('#atkSaveStopped:not([hidden])') }));
  console.log(JSON.stringify({ first: first.slice(0, 60), after: state }));
  expect(state.failed, 'saving is still failing').toBe(true);
  expect(state.on || state.persistent, 'a warning is still shown while saving fails').toBe(true);
});
