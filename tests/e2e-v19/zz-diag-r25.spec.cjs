// 第25回 TEMPORARY CI diagnostics (removed in the next commit): what WebKit does in the two failing scenarios.
const { test } = require('@playwright/test');
const { open, go, stored, baseState, KEY } = require('./helpers.cjs');
const log = (k, v) => console.log('DIAG ' + k + ' ' + JSON.stringify(v));
const state = page => page.evaluate(() => {
  const t = document.querySelector('[data-atk-view="list"]'), b = t?.getBoundingClientRect();
  const at = b ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) : null;
  const d = e => e ? (e.tagName + '#' + e.id + '.' + String(e.className).slice(0, 60) + ' ' + (e.textContent || '').trim().slice(0, 20)) : null;
  return { pg: document.getElementById('pg-stock')?.className, active: [...document.querySelectorAll('.page.on,[id^=pg-].on')].map(x => x.id), pref: localStorage.getItem('atokorePreviewDisplayPrefsV19'), rect: b && [b.left, b.top, b.width, b.height].map(Math.round), at: d(at), scrollY, ih: innerHeight, focus: d(document.activeElement), modal: document.getElementById('modal')?.className, tray: d(document.getElementById('qaTray')), trayVisible: !!document.getElementById('qaTray')?.offsetParent, pressed: [...document.querySelectorAll('[data-atk-view]')].map(x => x.dataset.atkView + ':' + x.getAttribute('aria-pressed')) };
});
test('diag polish flow', async ({ page }) => {
  const initial = baseState(); await open(page, { [KEY]: initial });
  await page.evaluate(() => { window.__ev = []; for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'touchstart', 'touchend']) document.addEventListener(t, e => window.__ev.push(t + '>' + (e.target.tagName + '.' + String(e.target.className).slice(0, 30) + ' ' + (e.target.dataset?.atkView || '')) + ' def=' + e.defaultPrevented), true); for (const t of ['click']) document.addEventListener(t, e => window.__ev.push('bubble-' + t + ' def=' + e.defaultPrevented), false); });
  await page.evaluate(() => AtokoreQuickAdd.openWithEntries([{ name: '半袖肌着', cat: '衣類', unit: '個', qty: 1 }]));
  await page.click('[data-qa-edit="0"]');
  await page.fill('#atkEditName', '半袖肌着 90cm'); await page.fill('#atkEditForm [name="qty"]', '2'); await page.selectOption('#atkEditForm [name="qtyBasis"]', 'unopened'); await page.check('#atkEditForm [name="inUse"]');
  await page.fill('#atkEditForm [name="memo"]', '白いもの'); await page.getByRole('button', { name: '確認画面に反映する' }).click();
  await page.click('#qaCommit');
  await go(page, 'stock');
  log('before', await state(page));
  await page.evaluate(() => { window.__ev = []; });
  await page.click('[data-atk-view="list"]'); await page.waitForTimeout(400);
  log('events1', await page.evaluate(() => window.__ev)); log('after1', await state(page));
  await page.evaluate(() => { window.__ev = []; });
  await page.locator('[data-atk-view="list"]').dispatchEvent('click'); await page.waitForTimeout(400);
  log('events2', await page.evaluate(() => window.__ev)); log('after2', await state(page));
  log('errors', page.__errors);
});
const products = [['パンパース さらさらケア おむつ テープ M', '袋', 2], ['グーン モレ0へ おむつ パンツ L', '袋', 1], ['明治 ほほえみ 粉ミルク 缶', '缶', 3], ['森永 はぐくみ 粉ミルク 缶', '缶', 2], ['ビーンスターク すこやかM1 粉ミルク 缶', '缶', 4], ['アイクレオ グローアップミルク 粉ミルク 缶', '缶', 2], ['Rico おしりふき', 'パック', 2], ['baby care おしりふき', 'パック', 2], ['カークランド おしりふき', 'パック', 2], ['自分のブランド 厚手でやわらかいタイプ おしりふき', 'パック', 2], ['バナナ', '個', 2], ['パンパース とても長いシリーズ名を入力したおむつ 夜用パンツ スーパービッグ', '袋', 2]];
test.describe('diag cards 320', () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test('diag cards', async ({ page }) => {
    await open(page, { [KEY]: baseState({ items: products.map(([name, unit, qty], i) => ({ id: 101 + i, name, unit, qty, cat: i === 10 ? '食料品' : 'ベビー', place: '収納', expType: '期限なし', exp: '', usage: 1 })) }) });
    await go(page, 'stock');
    const imgs = () => page.evaluate(() => ({ list: Math.round(document.getElementById('stockList').getBoundingClientRect().top), pg: document.getElementById('pg-stock').className, pref: localStorage.getItem('atokorePreviewDisplayPrefsV19'), rows: [101, 103, 107].map(id => { const r = document.querySelector('#stockList [data-stock-id="' + id + '"]'), i = r?.querySelector('img'); return { id, top: r && Math.round(r.getBoundingClientRect().top), loading: i?.loading, complete: i?.complete, nw: i?.naturalWidth, src: (i?.currentSrc || i?.getAttribute('src') || '').slice(0, 60), n: r?.querySelectorAll('img').length }; }) }));
    log('t0', await imgs()); await page.waitForTimeout(2500); log('t2.5', await imgs());
    await page.locator('#stockList [data-stock-id="103"]').scrollIntoViewIfNeeded(); await page.waitForTimeout(1500); log('afterScroll103', await imgs());
    log('errors', page.__errors);
  });
});
