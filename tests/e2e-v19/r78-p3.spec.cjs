// 第78回 (Muse R77 P3): the recovery dialog's accessible name, a notice shown while the save warning is up, the search
// placeholder at 200% text, and the 補充の目安（試算） list read by assistive technology. Synthetic data, emulator only
// (real VoiceOver stays a separate gate).
const { test, expect } = require('@playwright/test');
const { open, go, baseState, KEY } = require('./helpers.cjs');
const wal = KEY + ':wal:r78-fixture';
const previous = { [KEY]: JSON.stringify(baseState(), null, 2), [wal]: JSON.stringify({ tab: 'r78-fixture', at: 1700000000000, ops: [{ id: 'synthetic-r78', c: 'items', r: '2', t: 'add', f: 'qty', d: 1 }] }) };
async function double(page) {
  await page.evaluate(() => {
    const all = [...document.querySelectorAll('body, body *')].filter(e => !e.dataset.x2);
    const sizes = all.map(e => parseFloat(getComputedStyle(e).fontSize));
    all.forEach((e, i) => { e.style.setProperty('font-size', (sizes[i] * 2) + 'px', 'important'); e.dataset.x2 = '1'; });
  });
}
const overlap = (a, b) => !!a && !!b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

test('recovery and backup dialogs have an accessible name that says what they are', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page, previous, { receiptExperimental: false });
  await go(page, 'premium');
  await page.locator('#atkBackupCard').click();
  const modal = page.locator('#modal');
  await expect(modal).toHaveAttribute('role', 'dialog');
  const name = await page.evaluate(() => { const m = document.getElementById('modal'); const ids = (m.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean); return ids.map(id => document.getElementById(id)?.textContent.trim()).join(' ') || m.getAttribute('aria-label') || ''; });
  console.log(JSON.stringify({ test: 'dialog-name', recovery: name }));
  expect(name).toMatch(/復旧|保存/);
  await expect(modal).toHaveAccessibleName(name);
});

for (const width of [320, 393]) test(`a notice shown while the save warning is up does not cover it (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 568 });
  await open(page, previous, { receiptExperimental: false });
  await go(page, 'stock');
  // 第79回: the change is made once the storage has refused the unverified seed (its warning first, then the refused
  // save's). WebKit sometimes ran the tap before that, and the later start-up warning replaced the save's: 2 of 20 on
  // 556b6e6 (the fixture, not the product, decides the order).
  await page.waitForFunction(() => window.AtokoreJournal?.failed?.() === true);
  await page.evaluate(() => adj(2, 1));
  const banner = page.locator('#atkSafetyBanner');
  await expect(banner).toContainText('保存できませんでした');
  await page.evaluate(() => window.notifyAtokoreV125H?.('合成のお知らせ'));
  await expect(page.locator('#stableToastV125h.on')).toBeVisible();
  const r = await page.evaluate(() => { const rect = el => { if (!el) return null; const s = getComputedStyle(el), b = el.getBoundingClientRect(); return s.display === 'none' || s.visibility === 'hidden' || !b.width || !b.height || (s.opacity === '0') ? null : { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
    const toasts = [...document.querySelectorAll('#qaNotice.on,#stableToastV125h.on')].map(rect).filter(Boolean);
    return { banner: rect(document.getElementById('atkSafetyBanner')), stopped: rect(document.getElementById('atkSaveStopped')), toasts, undo: rect(document.getElementById('atkUndoBar')) }; });
  console.log(JSON.stringify({ test: 'notice-overlap', width, r }));
  expect(r.toasts.length, 'the notice is on screen while it is measured').toBeGreaterThan(0);
  for (const t of r.toasts) { expect(overlap(t, r.banner), 'toast over the warning').toBe(false); expect(overlap(t, r.stopped), 'toast over the save-stopped form').toBe(false); expect(overlap(t, r.undo), 'toast over the undo bar').toBe(false); }
});

for (const width of [320, 375, 393, 430]) test(`stock search placeholder is whole at 200% text (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await open(page, { [KEY]: baseState() });
  await go(page, 'stock'); await double(page);
  const measure = () => page.evaluate(() => { const i = document.getElementById('stockSearch'), s = getComputedStyle(i);
    const c = document.createElement('canvas').getContext('2d'); c.font = s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily;
    const inner = i.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    return { placeholder: i.placeholder, text: Math.ceil(c.measureText(i.placeholder).width), inner: Math.floor(inner), h: i.getBoundingClientRect().height, scroll: document.documentElement.scrollWidth - innerWidth, fontSize: s.fontSize }; });
  // the box is re-measured until the page has laid out the larger text (no fixed wait)
  await expect.poll(async () => { const m = await measure(); return m.text <= m.inner; }, { message: 'placeholder fits the box' }).toBe(true);
  const r = await measure();
  console.log(JSON.stringify({ test: 'placeholder-200', width, r }));
  expect(r.text, 'placeholder fits the box').toBeLessThanOrEqual(r.inner);
  expect(r.h).toBeGreaterThanOrEqual(44); expect(r.scroll).toBeLessThanOrEqual(0);
});

test('補充の目安（試算）: each row is a list item and each add button names its product', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  await page.evaluate(() => showPremium('predict'));
  const sheet = page.locator('#sheet');
  await expect(sheet.getByRole('heading', { name: '補充の目安（試算）' })).toBeVisible();
  const items = sheet.getByRole('list').getByRole('listitem');
  await expect(items).toHaveCount(baseState().items.length);
  for (const it of baseState().items) await expect(sheet.getByRole('button', { name: it.name + 'を買い物リストに追加' })).toHaveCount(1);
  const names = await sheet.locator('.atk-insight-row button').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label') || b.textContent));
  expect(new Set(names).size).toBe(names.length);
  // the visible label is unchanged
  for (const b of await sheet.locator('.atk-insight-row button').all()) await expect(b).toHaveText('買い物リストに追加');
});
