// v51 第11回: speed changes keep every behaviour (hidden lists drawn when shown, −／＋ quick path, OCR parts
// only with OCR on, lazy pictures), the direct count entry, and purchase / undo / reload consistency.
const { test, expect } = require('@playwright/test');
const { open, go, stored, historyEntries, baseState, KEY } = require('./helpers.cjs');

test('a hidden list is drawn when its page is shown, by go() or by any page switch', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  // This scenario mutates in-memory state on purpose, so it must follow the initial journal read.
  await page.evaluate(() => AtokoreJournal.ready);
  await go(page, 'home');
  // Data changes while the shopping page is hidden (another module, the family sync...).
  await page.evaluate(() => { buys.push({ id: 77, name: 'トマト', qty: 2, unit: '個' }); refreshAtokoreUiV125H(); });
  expect(await page.evaluate(() => AtokoreViews.stale())).toEqual(expect.arrayContaining(['buy']));
  await go(page, 'buy');
  await expect(page.locator('#buyList [data-buy-id="77"]')).toContainText('トマト');
  // A switch that only flips the class (not showPage) is drawn before the next paint too.
  await page.evaluate(() => { items.find(x => x.id === 3).qty = 9; go('buy'); refreshAtokoreUiV125H(); document.querySelectorAll('.page').forEach(p => p.classList.remove('on')); document.getElementById('pg-stock').classList.add('on'); });
  await expect(page.locator('#stockList [data-stock-id="3"] .qty b')).toHaveText('9個');
  expect(page.__errors).toEqual([]);
});

test('−／＋: every tap is saved and crossing the reorder line updates the mark', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  await go(page, 'stock');
  const plus = page.locator('#stockList [data-stock-id="1"] button.icon', { hasText: '＋' });
  const shown = await page.evaluate(() => {
    const b = document.querySelector('#stockList [data-stock-id="1"] .qty button:last-child');
    b.click(); const now = document.querySelector('#stockList [data-stock-id="1"] .qty b').textContent;   // same task: patched
    return now;
  });
  expect(shown).toBe('2本');
  for (let i = 0; i < 4; i++) await plus.click();
  await expect(page.locator('#stockList [data-stock-id="1"] .qty b')).toHaveText('6本');
  await expect(page.locator('#stockList [data-stock-id="1"] .bf-stock-count')).toHaveText('残り 6本');
  const s = await stored(page);
  expect(s.items.find(x => x.id === 1).qty).toBe(6);
  // The level mark (a decoration of the full redraw) follows: 牛乳 is no longer at its reorder line.
  await expect(page.locator('#stockList [data-stock-id="1"] .atk-lv-tag')).toHaveText('余裕あり');
  // The undo bar still offers the last change; history has one entry per tap.
  await expect(page.locator('#atkUndoBar')).toContainText('牛乳の数量を変更しました');
  await expect.poll(async () => (await historyEntries(page)).filter(h => /牛乳/.test(h.detail || '')).length).toBe(5);
  // Shopping quantity −／＋ on the shopping page.
  await go(page, 'buy');
  await page.locator('#buyList [data-buy-id="10"] .qty button:last-child').click();
  await expect(page.locator('#buyList [data-buy-id="10"] .qty b')).toHaveText('2パック');
  expect((await stored(page)).buys.find(x => x.id === 10).qty).toBe(2);
  expect(page.__errors).toEqual([]);
});

test('quantity-only updates keep stock and shopping rows and their controls mounted', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  await page.evaluate(() => AtokoreJournal.ready);
  for (const [pageId, selector, qty] of [
    ['stock', '#stockList [data-stock-id="3"]', '7個'],
    ['buy', '#buyList [data-buy-id="10"]', '2パック'],
  ]) {
    await go(page, pageId);
    await page.evaluate(s => { window.quantityRowBefore = document.querySelector(s); }, selector);
    await page.locator(selector).locator('.qty button:last-child').click();
    await page.evaluate(async () => {
      await AtokoreJournal.flush();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
    });
    await expect(page.locator(selector).locator('.qty b')).toHaveText(qty);
    expect(await page.evaluate(s => window.quantityRowBefore === document.querySelector(s), selector)).toBe(true);
  }
  expect(page.__errors).toEqual([]);
});

test('a failed save on −／＋ is undone at once, never shown as done', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  await go(page, 'stock');
  // Storage full: every write throws (as in storage.spec "save failures never look like success").
  await page.evaluate(() => { Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); }; });
  await page.locator('#stockList [data-stock-id="1"] button.icon', { hasText: '＋' }).click();
  await expect(page.locator('#atkSafetyBanner')).toContainText('保存できませんでした');
  await expect(page.locator('#stockList [data-stock-id="1"] .qty b')).toHaveText('1本');
  expect(await page.evaluate(() => items.find(x => x.id === 1).qty)).toBe(1);
  await expect(page.locator('#atkUndoBar')).toHaveCount(0);
});

test('OCR parts are read only while OCR is on; pictures of hidden screens wait until shown', async ({ page, browser }, info) => {
  const loaded = p => p.evaluate(() => ['AtokoreReceiptImage', 'AtokoreReceiptOcr', 'AtokoreReceiptLines', 'AtokoreReceiptStructure'].map(k => !!window[k]));
  await open(page, { [KEY]: baseState() }, { receiptExperimental: false });
  expect(await loaded(page)).toEqual([false, false, false, false]);
  expect(await page.evaluate(() => [...document.scripts].some(s => /receipt-ppocr/.test(s.src)))).toBe(false);
  expect(await page.evaluate(() => [...document.querySelectorAll('img.bf-baby-art')].every(i => i.loading === 'lazy'))).toBe(true);
  const ctx = await browser.newContext({ ...info.project.use });
  try {
    const on = await ctx.newPage();
    await open(on, { [KEY]: baseState() }, { receiptExperimental: true });
    expect(await loaded(on)).toEqual([true, true, true, true]);
    expect(on.__errors).toEqual([]);
  } finally { await ctx.close(); }
  expect(page.__errors).toEqual([]);
});

test('direct count entry in the product sheet: one step, recorded like ＋／－, wrong input refused', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  await go(page, 'stock');
  await page.evaluate(() => window.atkShowDetail(2));
  const box = page.locator('#sheet .atk-detail-setqty');
  await box.locator('summary').click();
  const input = box.locator('[data-atk-setqty-input]');
  for (const bad of ['-1', '1.5', '']) {
    await input.fill(bad);
    await box.getByRole('button', { name: 'この数にする' }).click();
    await expect(page.locator('#sheet .atk-detail-setqty-note')).toHaveText('0〜9999の整数で入力してください。');
  }
  expect((await stored(page)).items.find(x => x.id === 2).qty).toBe(2);
  await input.fill('60');
  await page.locator('#sheet .atk-detail-setqty').getByRole('button', { name: 'この数にする' }).click();
  await expect(page.locator('#sheet .atk-detail-qty')).toContainText('60 袋');
  expect((await stored(page)).items.find(x => x.id === 2).qty).toBe(60);
  await expect.poll(async () => (await historyEntries(page))[0]?.detail).toContain('2袋 → 60袋');
  const sum = await page.locator('#sheet .atk-detail-setqty summary').boundingBox();
  expect(sum.height).toBeGreaterThanOrEqual(44);
  expect(page.__errors).toEqual([]);
});

test('purchase, undo and reload agree: stock, shopping list and history, and no undo after a reload', async ({ page }) => {
  await open(page, { [KEY]: baseState({ buys: [{ id: 10, name: 'おしりふき詰替', qty: 1, unit: 'パック' }, { id: 11, name: '牛乳', qty: 2, unit: '本' }] }) });
  await go(page, 'buy');
  await page.locator('#buyList [data-buy-id="11"] .stableBuyStock').click();
  await page.locator('#atkUndoBar').getByRole('button', { name: '元に戻す', exact: true }).click();
  let s = await stored(page);
  expect(s.items.find(x => x.id === 1).qty).toBe(1);
  expect(s.buys.map(b => b.id).sort()).toEqual([10, 11]);
  await page.locator('#buyList [data-buy-id="11"] .stableBuyStock').click();
  // Let the purchase commit settle first: reloading mid-commit trips the beforeunload guard
  // (WebKit cancels the navigation when the dialog is dismissed).
  await expect.poll(async () => (await stored(page)).items.find(x => x.id === 1).qty).toBe(3);
  await expect.poll(() => page.evaluate(() => AtokoreJournal.historyStatus().pending)).toBe(0);
  await page.reload();
  await page.waitForFunction(() => !!document.getElementById('bfNavAdd'));
  s = await stored(page);
  expect(s.items.find(x => x.id === 1).qty).toBe(3);
  expect(s.buys.map(b => b.id)).toEqual([10]);
  await go(page, 'buy');
  await expect(page.locator('#atkLastPurchaseUndo')).toHaveCount(0);     // kept in memory only: a reload ends it
  await go(page, 'stock');
  await expect(page.locator('#stockList [data-stock-id="1"] .qty b')).toHaveText('3本');
  expect(page.__errors).toEqual([]);
});

test('keyboard / VoiceOver focus stays on the same row across the redraw after −／＋ and Enter opens it', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  await go(page, 'stock');
  const row = page.locator('#stockList [data-stock-id="3"]');
  await row.locator('.qty button').last().click();
  await row.focus();
  await page.waitForTimeout(150);                       // the redraw after the next frame has run
  expect(await page.evaluate(() => document.activeElement?.closest?.('[data-stock-id]')?.dataset.stockId)).toBe('3');
  await page.keyboard.press('Enter');
  await expect(page.locator('#modal')).toHaveClass(/on/);
  await page.click('#sheet .close');
  // The button itself keeps focus too (the n-th control of the same row).
  await row.locator('.qty button').last().focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => { const a = document.activeElement; return [a?.closest?.('[data-stock-id]')?.dataset.stockId, a?.textContent]; })).toEqual(['3', '＋']);
  expect((await stored(page)).items.find(x => x.id === 3).qty).toBe(8);
  expect(page.__errors).toEqual([]);
});

// 通常CI再開の回 (WebKit CI, #119 393e178): stock cards that a browser may skip (content-visibility) left
// the pictures of cards near the screen unloaded in WebKit. The cards are drawn normally again; this keeps it
// that way in any browser. The pictures are lazy on purpose (第11回): one far below the screen may wait until
// it comes near (WebKit waits longer than Chromium), so the check scrolls to the last card and expects its
// picture then (WebKit CI 013c623: the first version of this test expected it without scrolling — wrong).
for (const width of [320, 430]) {
  test(`stock cards are never skipped, and the picture of a card below the screen loads when scrolled to (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 568 });
    const items = Array.from({ length: 12 }, (_, i) => ({ id: 101 + i, name: ['パンパース さらさらケア おむつ テープ M', 'グーン モレ0へ おむつ パンツ L', '明治 ほほえみ 粉ミルク 缶'][i % 3], unit: '袋', qty: 2, cat: 'ベビー', place: '収納', expType: '期限なし', exp: '', usage: 1 }));
    await open(page, { [KEY]: baseState({ items }) });
    await go(page, 'stock');
    const cards = () => page.evaluate(() => [...document.querySelectorAll('#stockList > [data-stock-id]')].map(c => ({
      cv: getComputedStyle(c).contentVisibility || 'visible', below: c.getBoundingClientRect().top > innerHeight })));
    const f = await cards();
    expect(f.length).toBe(12); expect(f.some(x => x.below)).toBe(true);
    expect(f.every(x => x.cv === 'visible')).toBe(true);
    const last = page.locator('#stockList > [data-stock-id="112"]');
    await last.scrollIntoViewIfNeeded();
    await expect.poll(() => last.locator('.atk-row-brand img').evaluate(i => i.naturalWidth), { timeout: 10000 }).toBeGreaterThan(0);
    await page.getByRole('button', { name: /詳細一覧/ }).click();
    expect((await cards()).every(x => x.cv === 'visible')).toBe(true);
    expect(page.__errors).toEqual([]);
  });
}

test('journal startup keeps the visible stock row when the saved state is unchanged', async ({ page }) => {
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function(name, ...args) {
      const request = open.call(this, name, ...args);
      if (name.endsWith(':journal-v51')) {
        Object.defineProperty(request, 'onsuccess', {
          set(listener) {
            request.addEventListener('success', event => {
              window.releaseStockJournal = () => listener.call(request, event);
            }, { once: true });
          },
        });
      }
      return request;
    };
  });
  await open(page, { [KEY]: baseState() });
  await go(page, 'stock');
  const row = page.locator('#stockList > [data-stock-id="2"]');
  await row.evaluate(node => { window.stockBeforeJournal = node; });
  await page.waitForFunction(() => typeof window.releaseStockJournal === 'function');
  await page.evaluate(async () => {
    window.releaseStockJournal();
    await AtokoreJournal.ready;
    // Let the initialization render scheduled in the next task run.
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(await row.evaluate(node => node === window.stockBeforeJournal)).toBe(true);
  expect(await row.locator('.qty b').innerText()).toContain('2');
  expect(page.__errors).toEqual([]);
});
