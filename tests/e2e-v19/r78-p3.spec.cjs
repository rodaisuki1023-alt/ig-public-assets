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

// 第82回 (Muse R81 P3): the days left in 補充の目安（試算） are shown only where the saved data gives them (the product's
// own 1日に使う量 and a confirmed count: the same estimate as on its stock card); otherwise 未算出 with the reason.
test('R82 補充の目安（試算）: days from a saved rate only (same as the stock card); otherwise 未算出 with the reason', async ({ page }) => {
  const day = (n = 0) => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const track = (ago, extra = {}) => ({ v: 1, base: 60, since: day(ago), perDay: 6, perPack: 60, refillDays: 5, pieceUnit: '枚', size: null, snoozeUntil: null, confirmedAt: day(ago), ...extra });
  const s = baseState();
  s.items = [
    { id: 11, name: 'パンパース さらさらケア テープ M 60枚', cat: 'ベビー', qty: 1, unit: '袋', track: track(2) },
    { id: 12, name: 'メリーズ さらさらエアスルー パンツ L 44枚', cat: 'ベビー', qty: 2, unit: '袋' },
    { id: 13, name: 'グーン モレ0へ パンツ L 50枚', cat: 'ベビー', qty: 1, unit: '袋', track: track(60) },
  ];
  await open(page, { [KEY]: s });
  const expected = await page.evaluate(() => items.map(x => {
    const L = AtokoreStockLevels, UI = AtokoreStockLevelsUI, e = L.estimate(x, UI.today());
    return { id: x.id, status: e.status, reason: e.reason || null, range: e.range || null };
  }));
  expect(expected.map(e => e.status)).toEqual(['estimate', 'none', 'unknown']);
  await page.evaluate(() => showPremium('predict'));
  const rows = page.locator('#sheet .atk-insight-row');
  const textOf = async name => (await rows.filter({ hasText: name }).locator('.atk-insight-days').textContent()).trim();
  const tracked = await textOf('さらさらケア');
  const [a, b] = expected[0].range;
  expect(tracked).toContain('あと' + a + '〜' + b + '日');
  expect(tracked).toContain('1日6枚で計算');
  // the stock card's own estimate gives the same numbers
  await page.click('#sheet .close');
  await go(page, 'stock');
  await page.locator('#stockList [data-stock-id="11"] .name').click();
  await expect(page.locator('#sheet')).toContainText('あと' + a + '〜' + b + '日');
  await page.click('#sheet .close');
  await page.evaluate(() => showPremium('predict'));
  expect(await textOf('さらさらエアスルー')).toBe('残り日数：未算出（1日に使う量が登録されていないため。商品の「詳しく管理する」で登録すると計算します）');
  const stale = await textOf('モレ0へ');
  expect(stale).toMatch(/^残り日数：未算出。前回の確認から\d+日たちました/);
  // no day count is written for the two without a basis
  for (const t of [await textOf('さらさらエアスルー'), stale]) expect(t).not.toMatch(/あと\d/);
  await expect(page.locator('#sheet')).toContainText('登録した「1日に使う量」がある商品だけ計算します');
  expect(page.__errors).toEqual([]);
});
