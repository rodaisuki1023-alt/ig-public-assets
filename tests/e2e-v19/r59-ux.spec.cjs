// 第59回: the independent UX findings (round 58, on 64b9) re-checked on the latest version, then fixed. Synthetic data.
// P1 focus stayed behind the recovery sheet; P1 the warning vanished after 8 s with no way to recovery; P1 the recovery
// reason / button started below the first screen at 320×568; P2 the recovery result appeared below the screen; P2 the
// warning's 「閉じる」 was 36 px; P2 the free tool's weekday tabs ignored ←／→ and lost the focus after a choice.
const { test, expect } = require('@playwright/test');
const { open, go, baseState, KEY } = require('./helpers.cjs');
const wal = KEY + ':wal:r59-fixture';
const previous = { [KEY]: JSON.stringify(baseState(), null, 2), [wal]: JSON.stringify({ tab: 'r59-fixture', at: 1700000000000, ops: [{ id: 'synthetic-r59', c: 'items', r: '2', t: 'add', f: 'qty', d: 1 }] }) };
const label = '復旧調査用データを保存（復元用ではありません）';
const inModal = page => page.evaluate(() => !!document.activeElement && !!document.activeElement.closest('#modal'));

async function recoveryPage(page) {
  await open(page, previous, { receiptExperimental: false });
  expect(await page.evaluate(() => AtokoreJournal.ready)).toBe(false);
  await go(page, 'premium');
}

test('recovery sheet (320×568): focus moves in, Tab stays in, Esc closes and returns the focus to the card', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await recoveryPage(page);
  const card = page.locator('#atkBackupCard');
  await card.focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#modal')).toHaveAttribute('role', 'dialog');
  expect(await inModal(page)).toBe(true);
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); expect(await inModal(page), 'Tab ' + i).toBe(true); }
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Shift+Tab'); expect(await inModal(page), 'Shift+Tab ' + i).toBe(true); }
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal')).not.toHaveClass(/\bon\b/);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('atkBackupCard');
});

test('recovery sheet (320×568): the reason, where the file goes and the recovery button are on the first screen; its result shows by the button', async ({ page, context }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await recoveryPage(page);
  await page.locator('#atkBackupCard').click();
  const title = page.locator('#sheet .atk-recovery-title'), save = page.getByRole('button', { name: label, exact: true });
  await expect(title).toBeVisible();
  await expect(page.locator('#atkSafetyBanner')).not.toHaveClass(/\bon\b/);   // the warning does not cover the sheet
  expect(await page.evaluate(() => { const h = document.getElementById(document.getElementById('modal').getAttribute('aria-labelledby')); const r = h.getBoundingClientRect(); return document.elementFromPoint(r.left + 4, r.top + r.height / 2) === h || h.contains(document.elementFromPoint(r.left + 4, r.top + r.height / 2)); })).toBe(true);
  const box = async l => (await l.boundingBox());
  const sheetTop = await page.evaluate(() => document.getElementById('sheet').getBoundingClientRect().top);
  expect((await box(title)).y).toBeLessThan(568);
  expect((await box(save)).y + (await box(save)).height, 'button on the first screen of the sheet').toBeLessThanOrEqual(568 + Math.max(0, sheetTop));
  expect(await page.evaluate(() => { const s = [...document.querySelectorAll('#sheet button')]; return s.findIndex(b => b.textContent.includes('復旧調査用')) < s.findIndex(b => b.textContent === 'バックアップファイルを保存'); })).toBe(true);
  await page.screenshot({ path: info.outputPath('recovery-sheet-320.png') });
  await expect(save).not.toHaveAttribute('aria-busy', 'true');
  const [file] = await Promise.all([page.waitForEvent('download'), save.click()]);
  expect(file.suggestedFilename()).toMatch(/^atokore-recovery-\d{8}\.json$/);
  const done = page.locator('#sheet .atk-recovery-status');
  await expect(done).toContainText('復旧調査用ファイルを作成しました');
  const r = await done.boundingBox();
  expect(r.y + r.height, 'the result is visible without scrolling').toBeLessThanOrEqual(568);
  await page.screenshot({ path: info.outputPath('recovery-saved-320.png') });
});

test('save warning: stays past 8 s, offers 「復旧の手順を開く」 when the save order is unknown, 44 px buttons', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await recoveryPage(page);
  await go(page, 'stock');
  await page.evaluate(() => adj(2, 1));
  const banner = page.locator('#atkSafetyBanner');
  await expect(banner).toContainText('保存できませんでした');
  await page.waitForTimeout(8600);
  await expect(banner).toHaveClass(/\bon\b/);
  const action = banner.locator('.atk-safety-action'), close = banner.locator('.atk-safety-close');
  await expect(action).toBeVisible();
  for (const l of [action, close]) { const b = await l.boundingBox(); expect(b.height).toBeGreaterThanOrEqual(43.5); expect(b.width).toBeGreaterThanOrEqual(43.5); }
  await action.click();
  await expect(page.locator('#sheet .atk-recovery-title')).toBeVisible();
  expect(await inModal(page)).toBe(true);
});

// 第68回 checklist B-1: from the unresolved save warning into the recovery dialog, Esc must return the focus to the
// warning's action and the unresolved warning must be shown again (not vanish with the dialog).
test('save warning -> recovery dialog -> Esc: focus returns to the warning action and the warning stays', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await recoveryPage(page);
  await go(page, 'stock');
  await page.evaluate(() => adj(2, 1));
  const banner = page.locator('#atkSafetyBanner');
  await expect(banner).toContainText('保存できませんでした');
  const action = banner.locator('.atk-safety-action');
  await expect(action).toBeVisible();
  await action.focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#sheet .atk-recovery-title')).toBeVisible();
  expect(await inModal(page)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal')).not.toHaveClass(/\bon\b/);
  const after = await page.evaluate(() => { const stopped = document.getElementById('atkSaveStopped'); const stoppedShown = !!stopped && !stopped.hidden && stopped.getBoundingClientRect().height > 0;
    return { focusInWarning: !!document.activeElement?.closest('#atkSafetyBanner, #atkSaveStopped'), focusClass: document.activeElement?.className || '', bannerOn: document.getElementById('atkSafetyBanner')?.classList.contains('on') || false, stoppedShown, warningText: ((stoppedShown ? stopped.innerText : document.getElementById('atkSafetyBanner')?.innerText) || '').slice(0, 60) }; });
  console.log(JSON.stringify({ b1Esc: after }));
  expect(after.focusInWarning, 'focus returns to the warning (banner or its persistent save-stopped form), not to body').toBe(true);
  expect(after.bannerOn || after.stoppedShown, 'the unresolved warning is shown again after Esc').toBe(true);
  expect(after.warningText).toMatch(/保存できませんでした|保存の確認が必要です/);
});

test('healthy state: the backup sheet is a dialog too, and the normal backup stays the main action', async ({ page }) => {
  await open(page, { [KEY]: baseState() }, { receiptExperimental: false });
  expect(await page.evaluate(() => AtokoreJournal.ready)).toBe(true);
  await go(page, 'premium');
  await page.locator('#atkBackupCard').click();
  await expect(page.locator('#modal')).toHaveAttribute('role', 'dialog');
  await expect(page.locator('#sheet .atk-recovery-title')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'バックアップファイルを保存', exact: true })).toBeEnabled();
  await page.locator('#sheet .close').click();
  await expect(page.locator('#modal')).not.toHaveAttribute('role', 'dialog');
});

test('free tool: the weekday tabs follow ←／→／Home／End, keep the focus after a choice, and stay on one row', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/drafts/atokore-tools-v51/hoikuen-mochimono/');
  const tab = n => page.getByRole('tab', { name: n, exact: true });
  await tab('毎日').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab('月')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('月')).toBeFocused();
  await page.keyboard.press('End');
  await expect(tab('土')).toBeFocused(); await expect(tab('土')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('checkbox', { name: 'この子は土曜も登園する' })).toBeVisible();
  await page.keyboard.press('ArrowRight');                                   // wraps to 毎日
  await expect(tab('毎日')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tab('土')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tab('土')).toBeFocused();
  expect(await page.evaluate(() => [...document.querySelectorAll('#dayTabs [role=tab]')].filter(b => b.tabIndex === 0).map(b => b.textContent))).toEqual(['土']);
  const tops = await page.evaluate(() => [...document.querySelectorAll('#dayTabs [role=tab]')].map(b => Math.round(b.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
});

// 第59回 (UX P2): the auditor's 200% text diagnostic (every font size in the packing card doubled at 320 px).
// The add-a-child row grew to its fields' natural width (194 px past the card); it now wraps inside the card.
test('packing card at 320 px with the text doubled: nothing runs past the card or the page', async ({ page }) => {
  const PREP = 'atokorePreviewPrepOwnV19:/ig-public-assets/preview-baby-v19/';
  const fixture = { v: 1, children: [{ id: 'a', name: 'とても長いなまえの上の子', place: '第一園' }, { id: 'b', name: '下の子', place: '第二園' }], week: { a: { '6': [{ id: 'w', name: '土曜セット' }] } }, events: {} };
  await page.setViewportSize({ width: 320, height: 568 });
  await page.clock.setFixedTime(new Date('2026-12-04T09:00:00+09:00'));
  await open(page, { [KEY]: baseState(), [PREP]: fixture }, { receiptExperimental: false });
  await page.evaluate(() => AtokoreJournal.ready);
  await go(page, 'buy');
  await page.locator('#atkPrepSets summary').first().click();
  const r = await page.evaluate(() => {
    const all = [...document.querySelectorAll('#atkPrepSets *')], sizes = all.map(e => parseFloat(getComputedStyle(e).fontSize));
    all.forEach((e, i) => { e.style.fontSize = (sizes[i] * 2) + 'px'; });
    const g = document.querySelector('#atkPrepSets'), gr = g.getBoundingClientRect();
    return { page: document.documentElement.scrollWidth - innerWidth, card: g.scrollWidth - g.clientWidth,
      past: [...g.querySelectorAll('*')].filter(e => { const b = e.getBoundingClientRect(); return b.width && b.right > gr.right + 1; }).map(e => e.tagName + '.' + e.className) };
  });
  expect(r).toEqual({ page: 0, card: 0, past: [] });
});
