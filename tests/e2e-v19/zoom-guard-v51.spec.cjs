// v51 第26回 (owner request): no unintended zoom while using the app — double-tap / quick taps, two-finger pinch on
// the app, and text fields zooming in on focus — in Safari and the home-screen app. Scrolling, − ＋, photos, the
// existing features and accessibility stay as they are; a person can allow pinch zoom again in 表示設定.
// (A real pinch cannot be made in Playwright: the gesture events Safari sends are dispatched instead. The real
// iPhone check is separate.)
const { test, expect } = require('@playwright/test');
const { open, go, stored, baseState, KEY } = require('./helpers.cjs');

const PREF = 'atokorePreviewDisplayPrefsV19';
const prefs = page => page.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), PREF);
// Same as Safari: a cancelable gesture event on the element where the two fingers start.
const pinch = (page, selector) => page.evaluate(sel => {
  const el = document.querySelector(sel); if (!el) return 'missing';
  return ['gesturestart', 'gesturechange', 'gestureend'].map(type => { const e = new Event(type, { bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; });
}, selector);
// The effective touch-action of an element (the page when no selector). A browser without touch-action support
// (WebKit on Linux in CI; iOS Safari has it) drops the property, so there the app's declared rules are applied by
// selector instead: the same rules, checked the other way.
const TA = ([sel, chain]) => {
  const one = el => {
    if (CSS.supports('touch-action', 'pan-x pan-y')) return getComputedStyle(el).touchAction;
    const text = document.getElementById('atokoreZoomGuardStyles')?.textContent || '';
    let v = 'auto'; for (const m of text.matchAll(/([^{}]+)\{touch-action:([^}]+)\}/g)) if (el.matches(m[1])) v = m[2].trim();
    return v;
  };
  const el = sel ? document.querySelector(sel) : document.documentElement;
  if (!chain) return one(el);
  const out = []; for (let e = el; e; e = e.parentElement) out.push(one(e)); return out;
};
const touchAction = (page, sel, chain = false) => page.evaluate(TA, [sel || null, chain]);

test('by default: no double-tap zoom, no pinch on the app; the viewport is unchanged so the phone\'s own zoom still works', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  await go(page, 'stock');
  expect(await page.locator('meta[name=viewport]').getAttribute('content')).toBe('width=device-width,initial-scale=1,viewport-fit=cover');
  await expect(page.locator('html')).toHaveClass(/atk-zoom-guard/);
  expect(await touchAction(page)).toBe('manipulation');                      // panning stays, double-tap zoom goes
  for (const sel of ['#stockList [data-stock-id="1"]', '#stockList [data-stock-id="1"] .qty button', '.tabs', 'body', '#stockSearch'])
    expect(await pinch(page, sel), sel).toEqual([true, true, true]);
  // The controls also tell the browser "pan only" (scrolling kept, no pinch).
  for (const sel of ['#stockList [data-stock-id="1"]', '#stockList [data-stock-id="1"] .qty button', '.tabs', '#stockSearch', '[data-atk-view="row"]'])
    expect(await touchAction(page, sel), sel).toBe('pan-x pan-y');
  expect(await prefs(page)).toBe(null);                                     // nothing is written until a choice is made
  expect(page.__errors).toEqual([]);
});

test('a pinch that starts on a photo shown for viewing still zooms (product photo, photo preview, whole receipt)', async ({ page }) => {
  await open(page, { [KEY]: baseState() });
  await go(page, 'stock');
  await page.evaluate(() => {
    const box = document.createElement('div'); box.id = 'zz';
    box.innerHTML = '<img class="atk-detail-photo" alt=""><img class="atk-photo-preview" alt=""><details class="receiptWhole" open><summary>写真</summary><img alt=""><canvas></canvas></details><div data-atk-zoomable><span>表</span></div>';
    document.getElementById('pg-stock').append(box);
  });
  for (const sel of ['#zz .atk-detail-photo', '#zz .atk-photo-preview', '#zz .receiptWhole img', '#zz .receiptWhole canvas', '#zz [data-atk-zoomable] span'])
    expect(await pinch(page, sel), sel).toEqual([false, false, false]);
  for (const sel of ['#zz .atk-detail-photo', '#zz .atk-photo-preview', '#zz .receiptWhole img'])
    expect(await touchAction(page, sel), sel).not.toBe('pan-x pan-y');
  expect(await pinch(page, '#zz .receiptWhole summary'), 'the summary row is not a photo').toEqual([true, true, true]);
  // The real place: a product photo at the top of the detail sheet, as product-photos-v30 puts it. No element from
  // the photo up to the page says "pan only", so the browser itself still lets a pinch start there.
  await page.locator('#stockList [data-stock-id="1"] .name').click();
  await page.evaluate(() => { const head = document.querySelector('#sheet [data-atk-detail-id]'); const img = document.createElement('img'); img.className = 'atk-detail-photo'; img.id = 'zzReal'; img.alt = ''; head.prepend(img); });
  expect(await pinch(page, '#zzReal')).toEqual([false, false, false]);
  const chain = await touchAction(page, '#zzReal', true);
  expect(chain.length).toBeGreaterThan(3);
  expect(chain.filter(v => /pan-x|pan-y|none/.test(v) && v !== 'manipulation')).toEqual([]);
});

test('表示設定 → 画面の拡大: two clear choices; allowing brings pinch and double-tap back; kept after reload; other settings kept', async ({ page }) => {
  await open(page, { [KEY]: baseState(), [PREF]: { font: 'large', stockView: 'row' } });
  await page.evaluate(() => window.openAtokoreDisplaySettings());
  const group = page.getByRole('group', { name: '画面の拡大' });
  await expect(group.getByRole('button')).toHaveCount(2);
  const deny = group.getByRole('button', { name: /拡大しない/ }), allow = group.getByRole('button', { name: /拡大できる/ });
  await expect(deny).toHaveAttribute('aria-pressed', 'true'); await expect(allow).toHaveAttribute('aria-pressed', 'false');
  for (const b of [deny, allow]) { const r = await b.boundingBox(); expect(r.height).toBeGreaterThanOrEqual(44); }
  await allow.click();
  await expect(page.locator('html')).not.toHaveClass(/atk-zoom-guard/);
  expect(await touchAction(page)).toBe('auto');
  expect(await touchAction(page, '.tabs')).toBe('auto');
  expect(await pinch(page, 'body')).toEqual([false, false, false]);
  await expect(page.getByRole('group', { name: '画面の拡大' }).getByRole('button', { name: /拡大できる/ })).toHaveAttribute('aria-pressed', 'true');
  expect(await prefs(page)).toEqual({ font: 'large', stockView: 'row', allowZoom: true });
  await page.reload(); await page.waitForFunction(() => !!document.getElementById('bfNavAdd'));
  await expect(page.locator('html')).not.toHaveClass(/atk-zoom-guard/);
  await expect(page.locator('body')).toHaveClass(/atk-fs-large/);
  await page.evaluate(() => window.openAtokoreDisplaySettings());
  await page.getByRole('group', { name: '画面の拡大' }).getByRole('button', { name: /拡大しない/ }).click();
  await expect(page.locator('html')).toHaveClass(/atk-zoom-guard/);
  expect(await prefs(page)).toEqual({ font: 'large', stockView: 'row', allowZoom: false });
  expect(page.__errors).toEqual([]);
});

test('quick taps on ＋ and − each count (no tap is taken for a zoom); the list still scrolls', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 393, height: 600 });
  const s = baseState(); for (let i = 4; i <= 30; i++) s.items.push({ id: i, name: '確認用 ' + i, cat: '日用品', qty: 1, unit: '個', usage: 1 });
  await open(page, { [KEY]: s, [PREF]: { stockView: 'row' } });
  await go(page, 'stock');
  const plus = page.locator('#stockList [data-stock-id="3"] .qty button', { hasText: '＋' });
  const before = (await stored(page)).items.find(x => x.id === 3).qty;
  await plus.tap(); await plus.tap(); await plus.tap();
  await expect.poll(async () => (await stored(page)).items.find(x => x.id === 3).qty).toBe(before + 3);
  const minus = page.locator('#stockList [data-stock-id="3"] .qty button', { hasText: '−' });
  await minus.tap(); await minus.tap();
  await expect.poll(async () => (await stored(page)).items.find(x => x.id === 3).qty).toBe(before + 1);
  const y = await page.evaluate(() => scrollY);
  // Mobile WebKit in Playwright has no mouse wheel; there the page is scrolled by script (a touch pan cannot be made).
  if (browserName === 'webkit') await page.evaluate(() => window.scrollBy(0, 600)); else await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y);
  expect(page.__errors).toEqual([]);
});

// iOS zooms in on a text field whose text is under 16px. Every field rule in every stylesheet ends at 16px or more
// (display.js rewrites small ones to max(16px, …)), and every field on the main screens measures 16px or more, at
// all four text sizes.
const FIELD = /(?:^|[\s>+~,(])(?:input|select|textarea)(?:[\s.#[(:>+~,)]|$)/;
for (const font of ['tiny', 'small', 'standard', 'large']) test(`text size ${font}: no text field is under 16px, so iOS does not zoom in when typing`, async ({ page }) => {
  await open(page, { [KEY]: baseState(), [PREF]: { font } });
  await page.waitForLoadState('load');
  const rules = await page.evaluate(src => {
    const FIELD = new RegExp(src), bad = [];
    const walk = rules => { for (const r of Array.from(rules || [])) { if (r.cssRules) walk(r.cssRules); const sel = r.selectorText || '', v = r.style?.getPropertyValue('font-size') || ''; if (!FIELD.test(sel) || !v) continue; const m = /^(\d+(?:\.\d+)?)px$/.exec(v.trim()); if (m && Number(m[1]) < 16) bad.push(sel + ' ' + v); } };
    for (const s of Array.from(document.styleSheets)) { try { walk(s.cssRules); } catch (_) {} }
    return bad;
  }, FIELD.source);
  expect(rules).toEqual([]);
  const small = [];
  const check = async where => {
    for (const f of await page.evaluate(() => [...document.querySelectorAll('input,select,textarea')].filter(e => !['checkbox', 'radio', 'file', 'hidden', 'range', 'color', 'button', 'submit'].includes(e.type)).map(e => ({ id: e.id || e.name || e.className || e.tagName, fs: parseFloat(getComputedStyle(e).fontSize) }))))
      if (f.fs < 16) small.push(where + ' ' + f.id + ' ' + f.fs);
  };
  for (const p of ['home', 'stock', 'add', 'buy', 'premium']) { await go(page, p); await check(p); }
  await go(page, 'stock'); await page.locator('#stockList [data-stock-id="1"] .name').click(); await check('detail');
  await page.evaluate(() => window.closeM?.());
  await page.evaluate(() => AtokoreQuickAdd.openWithEntries([{ name: '半袖肌着', cat: '衣類', unit: '個', qty: 1 }])); await check('review');
  await page.click('[data-qa-edit="0"]'); await check('edit');
  await page.evaluate(() => window.openAtokoreDisplaySettings()); await check('settings');
  expect(small).toEqual([]);
  expect(page.__errors).toEqual([]);
});
