// 第61回 Muse P3: what was chosen and typed on the first-run card before the review screen survives a reload; it is
// written only after the person acts, is not stock (nothing saved), and is cleared once saved or the guide is closed.
const { test, expect } = require('@playwright/test');
const { open, stored } = require('./helpers.cjs');
const ONBOARDING = 'atokorePreviewOnboardingV19';
const state = page => page.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), ONBOARDING);

test('first-run picks and reorder lines survive a reload, are not stock, and are cleared after saving', async ({ page }) => {
  await open(page);
  expect(await state(page)).toBeNull();
  for (const n of ['牛乳', 'ティッシュ']) await page.locator(`[data-ob-pick="${n}"]`).click();
  await page.locator('.atk-ob-more summary').click();
  await page.fill('[data-ob-min="ティッシュ"]', '3');
  expect(await stored(page)).toBeNull();
  await page.reload();
  await expect(page.locator('[data-ob-pick="牛乳"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-ob-pick="ティッシュ"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-ob-go]')).toHaveText('選んだ2つを確認する');
  await page.locator('.atk-ob-more summary').click();
  await expect(page.locator('[data-ob-min="ティッシュ"]')).toHaveValue('3');
  expect(await stored(page)).toBeNull(); // a draft is not stock
  await page.click('[data-ob-go]'); await page.click('#qaCommit');
  await expect.poll(async () => (await stored(page))?.items.length).toBe(2);
  expect((await stored(page)).items.find(x => x.name === 'ティッシュ').minQty).toBe(3);
  expect((await state(page)).draft).toBeNull();
  await page.reload();
  await expect(page.locator('[data-ob-pick][aria-pressed="true"]')).toHaveCount(0);
  expect(page.__errors).toEqual([]);
});

test('closing the guide clears the draft', async ({ page }) => {
  await open(page);
  await page.locator('[data-ob-pick="卵"]').click();
  expect((await state(page)).draft.picked).toEqual(['卵']);
  await page.click('[data-ob-later]');
  expect((await state(page)).draft).toBeNull();
});
