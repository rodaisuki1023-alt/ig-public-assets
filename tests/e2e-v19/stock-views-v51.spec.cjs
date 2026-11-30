// v51 第24回 (owner-approved mock): the stock screen in three views — 写真3列 / 詳細一覧 / 1行表示 — with − count ＋
// always shown, a level chip with an explicit 3-choice menu in 1行表示, a tidier top, and the choice kept per device.
// Nothing here changes saved products unless a control that changes them is used.
const { test, expect } = require('@playwright/test');
const { open, go, stored, baseState, KEY } = require('./helpers.cjs');

const PREF = 'atokorePreviewDisplayPrefsV19';
const prefs = page => page.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), PREF);
const view = (page, v) => page.locator('[data-atk-view="' + v + '"]').click();
const row = (page, id) => page.locator('#stockList [data-stock-id="' + id + '"]');
const LONG = 'メリーズ さらさらエアスルー パンツ ビッグより大きいサイズ 男女共用 26枚×4袋 ケース販売 長い名前の確認用';

function many(n = 20) {
  const s = baseState();
  for (let i = 4; i <= n; i++) s.items.push({ id: i, name: i === 4 ? LONG : '日用品の確認用 ' + i, cat: i % 2 ? '日用品' : '食料品', qty: i === 5 ? 120 : i % 7, unit: i === 5 ? '缶' : '個', place: '収納', expType: '期限なし', exp: '', usage: 1 });
  return s;
}
async function noSideScroll(page) { expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true); }

test('three views on one line; the choice is saved, survives a reload, and switching changes no product', async ({ page }) => {
  const initial = baseState();
  await open(page, { [KEY]: initial, [PREF]: { stockView: 'cards' } });
  await go(page, 'stock');
  const sw = page.locator('#atkStockView button');
  await expect(sw).toHaveText(['写真3列', '詳細一覧', '1行表示']);
  const tops = await sw.evaluateAll(b => b.map(x => Math.round(x.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);                                         // one line
  for (const v of ['row', 'list', 'cards', 'row']) {
    await view(page, v);
    await expect(page.locator('[data-atk-view="' + v + '"]')).toHaveAttribute('aria-pressed', 'true');
    expect((await prefs(page)).stockView).toBe(v);
  }
  await expect(page.locator('#pg-stock')).toHaveClass(/atk-stock-row-mode/);
  expect(await stored(page)).toEqual(initial);                                  // switching writes no product
  await page.reload(); await page.waitForFunction(() => !!document.getElementById('bfNavAdd'));
  await go(page, 'stock');
  await expect(page.locator('[data-atk-view="row"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(row(page, 1).locator('.atk-lv-chip')).toBeVisible();
  expect(page.__errors).toEqual([]);
});

test('default: a saved choice is kept; existing products without a choice keep 写真3列; a new person starts with 1行表示', async ({ page, browser }, info) => {
  await open(page, { [KEY]: baseState() });
  await go(page, 'stock');
  await expect(page.locator('[data-atk-view="cards"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await prefs(page)).toBe(null);                                         // nothing written for an existing person
  const ctx = await browser.newContext(info.project.use);
  const fresh = await ctx.newPage();
  await open(fresh, { [KEY]: { items: [], buys: [], routines: [] } });
  await go(fresh, 'stock');
  await expect(fresh.locator('[data-atk-view="row"]')).toHaveAttribute('aria-pressed', 'true');
  expect((await prefs(fresh)).stockView).toBe('row');
  await expect(fresh.locator('#stockList [data-stock-id]')).toHaveCount(0);
  expect(fresh.__errors).toEqual([]);
  await ctx.close();
});

for (const v of ['cards', 'list', 'row']) test(`${v}: − count ＋ is always shown, 44px, one tap changes the count once, never below 0`, async ({ page }) => {
  const s = baseState(); s.items[0].qty = 1;
  await open(page, { [KEY]: s, [PREF]: { stockView: v } });
  await go(page, 'stock');
  for (const id of [1, 2, 3]) {
    const btns = row(page, id).locator('.qty button');
    await expect(btns).toHaveCount(2);
    for (const b of await btns.all()) {
      await expect(b).toBeVisible();
      const box = await b.boundingBox(); expect(box.width).toBeGreaterThanOrEqual(43.5); expect(box.height).toBeGreaterThanOrEqual(43.5);
    }
  }
  await row(page, 3).locator('.qty button', { hasText: '＋' }).click();
  expect((await stored(page)).items.find(x => x.id === 3).qty).toBe(7);
  await row(page, 1).locator('.qty button', { hasText: '−' }).click();
  await row(page, 1).locator('.qty button', { hasText: '−' }).click();
  expect((await stored(page)).items.find(x => x.id === 1).qty).toBe(0);
  await expect(row(page, 1).locator('.qty b')).toContainText('0');
  await expect(page.locator('#sheet .atk-level')).toHaveCount(0);              // a count tap never opens the detail
  expect(page.__errors).toEqual([]);
});

test('1行表示: the chip opens three explicit choices; nothing cycles; the count never changes; outside tap and Escape close', async ({ page }) => {
  const initial = baseState();
  await open(page, { [KEY]: initial, [PREF]: { stockView: 'row' } });
  await go(page, 'stock');
  const chip = row(page, 3).locator('.atk-lv-chip');
  await expect(chip).toHaveText('余裕あり');
  await expect(chip).toHaveAttribute('aria-label', /卵の残りの目安：余裕あり（在庫数）/);
  await chip.click();                                                            // tap 1
  const menu = row(page, 3).locator('.atk-lv-menu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-atk-lv-pick]')).toHaveText(['余裕あり', 'そろそろ', '買う']);
  expect(await stored(page)).toEqual(initial);                                   // opening changes nothing
  await menu.locator('[data-atk-lv-pick="low"]').click();                        // tap 2
  let s = await stored(page);
  expect(s.items.find(x => x.id === 3)).toMatchObject({ level: 'low', qty: 6 });
  await expect(row(page, 3).locator('.atk-lv-chip')).toHaveText('そろそろ');
  await expect(row(page, 3).locator('.atk-lv-menu')).toHaveCount(0);
  // The undo appears for a few seconds and puts the level back.
  await row(page, 3).locator('[data-atk-lv-undo]').click();
  s = await stored(page); expect('level' in s.items.find(x => x.id === 3)).toBe(false);
  // Choosing the level that is set changes nothing; 自動に戻す removes the person's choice.
  await row(page, 3).locator('.atk-lv-chip').click();
  await row(page, 3).locator('[data-atk-lv-pick="buy"]').click();
  await row(page, 3).locator('.atk-lv-chip').click();
  await expect(row(page, 3).locator('[data-atk-lv-pick="buy"]')).toHaveAttribute('aria-checked', 'true');
  await row(page, 3).locator('[data-atk-lv-pick="buy"]').click();
  expect((await stored(page)).items.find(x => x.id === 3).level).toBe('buy');
  await row(page, 3).locator('.atk-lv-chip').click();
  await row(page, 3).locator('[data-atk-lv-pick="auto"]').click();
  expect('level' in (await stored(page)).items.find(x => x.id === 3)).toBe(false);
  // Outside tap / Escape close without a change.
  const before = await stored(page);
  await row(page, 2).locator('.atk-lv-chip').click();
  await page.locator('#pg-stock .atk-page-title').click();
  await expect(page.locator('.atk-lv-menu')).toHaveCount(0);
  await row(page, 2).locator('.atk-lv-chip').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.atk-lv-menu')).toHaveCount(0);
  expect(await stored(page)).toEqual(before);
  expect((await stored(page)).items.map(x => x.qty)).toEqual(initial.items.map(x => x.qty));
  await expect(page.locator('#sheet .atk-level')).toHaveCount(0);               // the chip never opens the detail
  expect(page.__errors).toEqual([]);
});

test('1行表示: the name opens the product detail with the whole name; search, category and multi-select still work', async ({ page }) => {
  await open(page, { [KEY]: many(), [PREF]: { stockView: 'row' } });
  await go(page, 'stock');
  const long = row(page, 4);
  // 第27回: measured once the 1行表示 layout is on the screen (WebKit CI once measured before the redraw was done).
  await expect(page.locator('#pg-stock')).toHaveClass(/atk-stock-row-mode/);
  await expect.poll(() => long.locator('.name').evaluate(n => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1)).toBe(true);   // cut after two lines
  await expect(long.locator('.name')).toHaveAttribute('title', LONG);
  await long.locator('.name').click();
  // The detail shows the whole name (its brand on its own line, as before 第24回).
  await expect(page.locator('#sheet')).toContainText('さらさらエアスルー ビッグより大きいサイズ 男女共用 26枚×4袋 ケース販売 長い名前の確認用');
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.fill('#stockSearch', '牛乳'); await page.locator('#stockSearch').dispatchEvent('input');
  await expect(page.locator('#stockList [data-stock-id]')).toHaveCount(1);
  await page.fill('#stockSearch', ''); await page.locator('#stockSearch').dispatchEvent('input');
  await page.locator('#catChips button', { hasText: '日用品' }).first().click();
  const shown = await page.locator('#stockList [data-stock-id]').count();
  expect(shown).toBeGreaterThan(0); expect(shown).toBeLessThan(20);
  await page.locator('#catChips button', { hasText: 'すべて' }).first().click();
  await page.locator('#stockSelectToggle').click();
  await expect(page.locator('#stockBulkActions .atk-bulk-note')).toContainText('各商品1点ずつ');
  await row(page, 2).locator('.stableCheck').check();
  await page.locator('#stockBulkMove').click();
  expect((await stored(page)).buys.some(b => /パンパース/.test(b.name))).toBe(true);
  expect(page.__errors).toEqual([]);
});

for (const width of [320, 375, 390, 430]) test(`${width}px: every view fits — no sideways scroll, 44px controls, long names, a 3-digit count, the switch on one line`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await open(page, { [KEY]: many(), [PREF]: { stockView: 'row' } });
  await go(page, 'stock');
  for (const v of ['row', 'list', 'cards']) {
    await view(page, v);
    await noSideScroll(page);
    const facts = await page.evaluate(() => {
      const r = [...document.querySelectorAll('#stockList [data-stock-id]')].slice(0, 6);
      const small = [...document.querySelectorAll('#stockList .qty button, #stockList .atk-lv-chip, #atkStockView button, #stockSelectToggle')].filter(e => e.getBoundingClientRect().width > 0)
        .filter(e => { const b = e.getBoundingClientRect(); return b.height < 43.5 || b.width < 43.5; }).map(e => e.textContent);
      const overflow = r.filter(x => x.getBoundingClientRect().right > innerWidth + 1).length;
      const big = document.querySelector('#stockList [data-stock-id="5"] .qty b');
      const bigBox = big?.getBoundingClientRect(), btns = [...big.parentElement.querySelectorAll('button')].map(b => b.getBoundingClientRect());
      const overlap = btns.some(b => bigBox && !(b.right <= bigBox.left + 0.5 || b.left >= bigBox.right - 0.5));
      return { small, overflow, overlap, big: big?.textContent };
    });
    expect(facts.small, v).toEqual([]);
    expect(facts.overflow, v).toBe(0);
    expect(facts.overlap, v + ' 120缶 overlaps −/＋').toBe(false);
    expect(facts.big).toContain('120');
  }
  await view(page, 'row');
  const tops = await page.locator('#atkStockView button').evaluateAll(b => b.map(x => Math.round(x.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  expect(page.__errors).toEqual([]);
});

test('393×852: 1行表示 shows at least 10 products and twice 詳細一覧 with the same data and the same scroll', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await open(page, { [KEY]: many(30), [PREF]: { stockView: 'list' } });
  await go(page, 'stock');
  const visible = () => page.evaluate(() => {
    const list = document.getElementById('stockList');
    window.scrollTo(0, list.getBoundingClientRect().top + scrollY);              // the list at the top of the screen
    const nav = document.querySelector('.nav,.bottomNav,nav')?.getBoundingClientRect().top || innerHeight;
    return [...list.querySelectorAll('[data-stock-id]')].filter(r => { const b = r.getBoundingClientRect(); return b.top >= -1 && b.bottom <= Math.min(nav, innerHeight) + 1; }).length;
  });
  const detail = await visible();
  await view(page, 'row');
  const rows = await visible();
  test.info().annotations.push({ type: 'count', description: `詳細一覧 ${detail} / 1行表示 ${rows}` });
  console.log('VISIBLE 詳細一覧', detail, '1行表示', rows);
  expect(rows).toBeGreaterThanOrEqual(Math.max(10, detail * 2));             // 第25回: 10 or more, at least twice 詳細一覧
});

test('a large text setting keeps every control in 1行表示 (the line may wrap, nothing is cut)', async ({ page }) => {
  await open(page, { [KEY]: many(), [PREF]: { stockView: 'row', fontSize: 'large' } });
  await go(page, 'stock');
  await page.evaluate(() => document.body.classList.add('atk-fs-large'));
  await noSideScroll(page);
  for (const id of [1, 4, 5]) {
    await expect(row(page, id).locator('.qty button')).toHaveCount(2);
    await expect(row(page, id).locator('.atk-lv-chip')).toBeVisible();
  }
});

test('1行表示: a chip near the bottom opens its menu upwards, above the tab bar, with all choices on screen', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await open(page, { [KEY]: many(), [PREF]: { stockView: 'row' } });
  await go(page, 'stock');
  for (const id of [1, 3]) {
    const target = row(page, id);
    // Put the row low on the screen, just above the tab bar.
    await target.evaluate(r => { const nav = document.querySelector('.nav,.bottomNav,nav'); const limit = (nav?.getBoundingClientRect().top || innerHeight) - 10; window.scrollBy(0, r.getBoundingClientRect().bottom - limit); });
    await target.locator('.atk-lv-chip').click();
    const box = await page.locator('.atk-lv-menu').evaluate(m => { const b = m.getBoundingClientRect(); const nav = document.querySelector('.nav,.bottomNav,nav'); return { top: b.top, bottom: b.bottom, navTop: nav ? nav.getBoundingClientRect().top : innerHeight }; });
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(box.navTop + 0.5);
    await page.keyboard.press('Escape');
  }
});

// 第25回: shortest rows. Short names one line, long names at most two; sizes of one brand stay readable; 48–56px rows.
const SIZES = ['パンパース さらさらケア おむつ テープ M', 'パンパース さらさらケア おむつ テープ L', 'パンパース さらさらケア パンツ L'];
function sizes() {
  const s = many(20);
  SIZES.forEach((name, i) => { s.items[i] = { ...s.items[i], name }; });
  s.items.push({ id: 99, name: '卵', cat: '食料品', qty: 6, unit: '個', place: '冷蔵庫', expType: '期限なし', exp: '', usage: 1 });
  return s;
}
// Letters are wider on some phones and in WebKit (CI cut the M of テープ M): the same checks with wider letters too.
for (const [width, wide] of [[375, false], [390, false], [393, false], [430, false], [375, true], [393, true]]) test(`${width}px${wide ? ' wide letters' : ''} 1行表示: short name one line, long at most two, M / L / パンツ L readable, rows 48–56px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 852 });
  await open(page, { [KEY]: sizes(), [PREF]: { stockView: 'row' } });
  await go(page, 'stock');
  // The phone's letters are known before the list is drawn: wider letters first, then the list is drawn again.
  if (wide) { await page.addStyleTag({ content: '#stockList .name{letter-spacing:.12em!important}' }); await page.evaluate(() => window.renderStock()); }
  const f = await page.evaluate(() => {
    const lines = n => Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight));
    // The last three letters of the name (the size, e.g. "プ M") are on screen inside the name box.
    const shown = n => { const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT); let node = null; while (w.nextNode()) node = w.currentNode; const t = node.textContent, box = n.getBoundingClientRect(), r = document.createRange(); r.setStart(node, Math.max(0, t.length - 3)); r.setEnd(node, t.length); return [...r.getClientRects()].every(b => b.bottom <= box.bottom + 1 && b.right <= box.right + 1 && b.top >= box.top - 1); };
    const row = id => document.querySelector('#stockList [data-stock-id="' + id + '"]');
    return {
      egg: [lines(row(99).querySelector('.name')), Math.round(row(99).getBoundingClientRect().height)],
      long: lines(row(4).querySelector('.name')),
      sizes: [1, 2, 3].map(id => shown(row(id).querySelector('.name'))),
      heights: [...document.querySelectorAll('#stockList [data-stock-id]')].map(r => Math.round(r.getBoundingClientRect().height)),
      opsSameLine: [1, 4, 99].every(id => { const r = row(id), q = r.querySelector('.qty').getBoundingClientRect(), c = r.querySelector('.atk-lv-chip').getBoundingClientRect(); return Math.abs((q.top + q.bottom) / 2 - (c.top + c.bottom) / 2) < 2; }),
    };
  });
  expect(f.egg[0]).toBe(1);
  expect(f.long).toBeLessThanOrEqual(2);
  expect(f.sizes).toEqual([true, true, true]);
  expect(Math.max(...f.heights)).toBeLessThanOrEqual(56);
  expect(Math.min(...f.heights)).toBeGreaterThanOrEqual(48);
  expect(f.opsSameLine).toBe(true);
  await noSideScroll(page);
});

test('320px 1行表示: the name has the whole first line; picture, chip and − count ＋ share one line under it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, { [KEY]: sizes(), [PREF]: { stockView: 'row' } });
  await go(page, 'stock');
  const f = await page.evaluate(() => {
    const r = document.querySelector('#stockList [data-stock-id="1"]'), mid = e => { const b = e.getBoundingClientRect(); return (b.top + b.bottom) / 2; };
    const name = r.querySelector('.name').getBoundingClientRect();
    return { nameAbove: name.bottom <= r.querySelector('.qty').getBoundingClientRect().top + 1, band: Math.abs(mid(r.querySelector('.qty')) - mid(r.querySelector('.atk-lv-chip'))) < 2 && Math.abs(mid(r.querySelector('.qty')) - mid(r.querySelector('.atk-row-brand'))) < 2, height: Math.round(r.getBoundingClientRect().height) };
  });
  expect(f.nameAbove).toBe(true); expect(f.band).toBe(true); expect(f.height).toBeLessThanOrEqual(90);
  await noSideScroll(page);
});

// 第25回 (WebKit CI): the view buttons and the tools row are placed once. A later redraw — choosing a category that
// shows sub-filters under the categories, or any other redraw — never takes them out of the page and puts them back,
// because a tap that lands while that happens is dropped by WebKit.
test('the view buttons are never moved by later redraws, so a tap on them always switches the view', async ({ page }) => {
  await open(page, { [KEY]: many(), [PREF]: { stockView: 'cards' } });
  await go(page, 'stock');
  await page.evaluate(() => {
    window.__moved = [];
    new MutationObserver(ms => { for (const m of ms) for (const n of m.removedNodes) if (['atkStockView', 'atkStockTools'].includes(n.id) || n.querySelector?.('#atkStockView')) window.__moved.push(n.id || n.className); })
      .observe(document.getElementById('pg-stock'), { childList: true, subtree: true });
  });
  await page.locator('#catChips button', { hasText: 'ベビー' }).click();
  await expect(page.locator('.bf-stock-subfilters')).toBeVisible();
  await page.locator('#catChips button', { hasText: 'すべて' }).click();
  for (let i = 0; i < 3; i++) await page.evaluate(() => window.renderStock());
  expect(await page.evaluate(() => window.__moved)).toEqual([]);
  await view(page, 'list');
  await expect(page.locator('#pg-stock')).toHaveClass(/atk-stock-list-mode/);
  expect(page.__errors).toEqual([]);
});

// 第25回: which words are kept at the end (display only; head + tail is always exactly the saved name).
test('size words kept at the end of a long name: brand words may be cut, the size never', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  const r = await page.evaluate(() => ['パンパース さらさらケア おむつ テープ M', 'パンパース さらさらケア パンツ L', 'ゴミ袋 45L 50枚', 'ムーニー おしりふき 詰替 80枚×3',
    'はいはい 粉ミルク 810g 大缶', 'トイレットペーパー 12ロール ダブル', '卵', '食器用洗剤 詰替 大容量', 'M'].map(n => { const [h, t] = window.AtokorePolish.sizeTail(n); return { ok: h + t === n, t }; }));
  expect(r.every(x => x.ok)).toBe(true);
  expect(r.map(x => x.t)).toEqual(['テープ M', 'パンツ L', '45L 50枚', '詰替 80枚×3', '810g 大缶', '', '', '', '']);
});
