// 第61回 Muse C-2 / C-3.
// C-2: a product photo saved on this device can be seen large from the detail screen — a dialog with focus on 閉じる,
//      Tab kept inside, Esc / both 閉じる / the dark area close it, the focus returns to the opener; nothing is sent,
//      the photo record is untouched; at 200% text on 320px the close buttons stay on screen and 44px+.
// C-3: an unregistered consumable from the packing check (also one needed by two children) goes straight to the
//      shopping list, one by one or all at once; never twice; stock is never created or changed; family sharing OFF.
const { test, expect } = require('@playwright/test');
const zlib = require('node:zlib');
const { open, go, stored, baseState, KEY } = require('./helpers.cjs');
const DB = 'atokorePreviewProductPhotosV19';
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function crc32(data) { let c = 0xffffffff; for (const b of data) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0); } return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const l = Buffer.from(type), s = Buffer.alloc(4), c = Buffer.alloc(4); s.writeUInt32BE(data.length); c.writeUInt32BE(crc32(Buffer.concat([l, data]))); return Buffer.concat([s, l, data, c]); }
function png() {
  const h = Buffer.alloc(13); h.writeUInt32BE(80, 0); h.writeUInt32BE(40, 4); h[8] = 8; h[9] = 2;
  const px = Buffer.alloc(40 * 241); for (let y = 0; y < 40; y++) for (let x = 0; x < 80; x++) { const i = y * 241 + 1 + x * 3; px[i] = 230; px[i + 1] = 80; px[i + 2] = 20; }
  return { name: 'p.png', mimeType: 'image/png', buffer: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', zlib.deflateSync(px)), chunk('IEND', Buffer.alloc(0))]) };
}
const photoKeys = page => page.evaluate(async db => { const d = await new Promise((ok, no) => { const r = indexedDB.open(db, 1); r.onsuccess = () => ok(r.result); r.onerror = no; });
  const k = await new Promise((ok, no) => { const r = d.transaction('photos').objectStore('photos').getAllKeys(); r.onsuccess = () => ok(r.result); r.onerror = no; }); d.close(); return k.map(String).sort(); }, DB);

async function withPhoto(page, width) {
  await page.setViewportSize({ width, height: 700 });
  const s = baseState(); s.items[1].qty = 1;
  await open(page, { [KEY]: s }); await go(page, 'stock');
  await page.locator('#stockList [data-stock-id="2"] .name').click();
  await page.click('.atk-photo-open');
  await page.locator('#atkPhotoEditor input[type=file]').setInputFiles(png());
  await page.click('.atk-photo-save');
  await expect(page.locator('.atk-detail-photo')).toBeVisible();
  return s;
}

for (const width of [320, 393]) test(`C-2 photo viewer: open, Tab trap, Esc/閉じる/backdrop, focus back, nothing sent (${width}px)`, async ({ page }) => {
  const sent = []; page.on('request', r => { if (!/^(GET|HEAD)$/.test(r.method())) sent.push(r.method() + ' ' + r.url()); });
  await withPhoto(page, width);
  const keys = await photoKeys(page);
  const zoom = page.getByRole('button', { name: '写真を大きく見る' });
  await expect(zoom).toBeVisible();
  const box = await zoom.boundingBox(); expect(box.height).toBeGreaterThanOrEqual(44);
  const viewer = page.getByRole('dialog', { name: /の写真$/ });
  // Esc
  await zoom.click();
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole('button', { name: '閉じる' }).first()).toBeFocused();
  await page.keyboard.press('Tab'); await expect(viewer.getByRole('button', { name: '閉じる' }).last()).toBeFocused();
  await page.keyboard.press('Tab'); await expect(viewer.getByRole('button', { name: '閉じる' }).first()).toBeFocused();
  await page.keyboard.press('Shift+Tab'); expect(await page.evaluate(() => !!document.activeElement.closest('#atkPhotoViewer'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(zoom).toBeFocused();
  await expect(page.locator('.atk-detail-photo')).toBeVisible(); // the detail sheet stays open under it
  // bottom 閉じる (one-handed)
  await zoom.click(); await viewer.getByRole('button', { name: '閉じる' }).last().click();
  await expect(viewer).toHaveCount(0); await expect(zoom).toBeFocused();
  // tap on the photo itself opens it too; the dark area closes it
  await page.locator('.atk-detail-photo').click(); await expect(viewer).toBeVisible();
  await page.mouse.click(5, Math.round((await page.viewportSize()).height / 2));
  await expect(viewer).toHaveCount(0); await expect(zoom).toBeFocused();
  expect(sent).toEqual([]);
  expect(await photoKeys(page)).toEqual(keys);
  expect(page.__errors || []).toEqual([]);
});

test('C-2 photo viewer at 200% text, 320px: both 閉じる on screen and 44px+, the photo keeps room', async ({ page }) => {
  await withPhoto(page, 320);
  await page.getByRole('button', { name: '写真を大きく見る' }).click();
  await page.evaluate(() => { const all = [...document.querySelectorAll('body, body *')]; const s = all.map(e => parseFloat(getComputedStyle(e).fontSize)); all.forEach((e, i) => e.style.setProperty('font-size', s[i] * 2 + 'px', 'important')); });
  const r = await page.evaluate(() => { const b = [...document.querySelectorAll('#atkPhotoViewer button')].map(e => e.getBoundingClientRect()); const i = document.querySelector('#atkPhotoViewer img').getBoundingClientRect();
    return { buttons: b.map(x => ({ top: x.top, bottom: x.bottom, h: x.height, right: x.right })), img: i.height, vh: innerHeight, vw: innerWidth, scroll: document.documentElement.scrollWidth - innerWidth }; });
  for (const b of r.buttons) { expect(b.top).toBeGreaterThanOrEqual(0); expect(b.bottom).toBeLessThanOrEqual(r.vh); expect(b.h).toBeGreaterThanOrEqual(44); expect(b.right).toBeLessThanOrEqual(r.vw); }
  expect(r.img).toBeGreaterThan(100); expect(r.scroll).toBeLessThanOrEqual(0);
});

// The default packing list's consumables are registered with stock, so only the items added here are unregistered.
const stock = () => baseState({ items: [{ id: 1, name: 'おしりふき', cat: 'ベビー', qty: 2, unit: 'パック' }, { id: 2, name: 'パンパース おむつ テープ M', cat: 'ベビー', qty: 2, unit: '袋' }], buys: [], routines: [] });
async function packItem(page, name) { await page.locator('#atkPackAddInput').fill(name); await page.locator('#atkPackAddButton').click(); }

test('C-3 unregistered consumables: one / all to the shopping list, never twice, stock unchanged, sharing off', async ({ page }) => {
  const sent = []; page.on('request', r => { if (!/^(GET|HEAD)$/.test(r.method())) sent.push(r.method() + ' ' + r.url()); });
  const initial = stock();
  await open(page, { [KEY]: initial }); await go(page, 'buy');
  expect(await page.evaluate(() => window.AtokoreHousehold?.householdId?.() ?? null)).toBe(null); // family sharing OFF
  for (const n of ['ベビーフード', '麦茶パック', 'ガーゼ', 'マスク']) await packItem(page, n);
  const box = page.locator('#atkPackShort'); await box.locator('summary').click();
  const unreg = box.locator('.atk-pack-unreg');
  await expect(unreg.locator('li')).toHaveCount(4);
  await expect(unreg.locator('[data-pack-unreg-all]')).toHaveText('未登録の4件を買い物リストへ');
  // one
  await unreg.getByRole('button', { name: '買い物リストへ' }).first().click();
  await expect(box.locator('.atk-pack-short-msg')).toHaveText('ベビーフードを買い物リストに追加しました。');
  let s = await stored(page);
  expect(s.buys.map(b => b.name)).toEqual(['ベビーフード']);
  expect(s.items).toEqual(initial.items);
  await expect(unreg.locator('li')).toHaveCount(3);
  // 麦茶パック is typed into the shopping list by hand: it is no longer offered, and "all" adds only the other two.
  await page.locator('#buyName').fill('麦茶パック'); await page.getByRole('button', { name: '追加', exact: true }).first().click();
  await expect(unreg.locator('li')).toHaveCount(2);
  await expect(unreg).not.toContainText('麦茶パック');
  await unreg.locator('[data-pack-unreg-all]').click();
  await expect(box.locator('.atk-pack-short-msg')).toHaveText('2件を買い物リストに追加しました。');
  s = await stored(page);
  expect(s.buys.map(b => b.name).sort()).toEqual(['ガーゼ', 'ベビーフード', 'マスク', '麦茶パック'].sort());
  expect(s.buys.filter(b => b.name === '麦茶パック')).toHaveLength(1);
  expect(s.items).toEqual(initial.items);
  await expect(box.locator('.atk-pack-unreg')).toHaveCount(0);
  // The shopping owner refuses a second row for the same name (the path every add goes through).
  expect(await page.evaluate(() => window.AtokoreKitShoppingV50.add('ガーゼ')?.status)).toBe('already');
  // tapping again changes nothing; a reload shows no unregistered offer and no duplicate
  await page.reload(); await go(page, 'buy');
  s = await stored(page);
  expect(s.buys).toHaveLength(4); expect(s.items).toEqual(initial.items);
  expect(sent).toEqual([]);
});

test('C-3 an item needed by two children is added once (one shopping row), stock unchanged', async ({ page }) => {
  const initial = stock();
  await open(page, { [KEY]: initial }); await go(page, 'buy');
  const prep = page.locator('#atkPrepSets');
  await prep.locator('summary').first().click();
  for (const name of ['上の子', '下の子']) { await prep.locator('[data-prep-kid-name]').fill(name); await prep.locator('[data-prep-add-child]').click(); }
  for (const child of ['上の子', '下の子']) {
    await prep.locator('[data-prep-child]').selectOption({ label: child });
    await prep.locator('[data-prep-when]').selectOption('date');
    await prep.locator('[data-prep-date]').fill(today());
    await prep.locator('[data-prep-label]').fill('遠足');
    await prep.locator('[data-prep-name]').fill('レジャーシート用ウェットティッシュ');
    await prep.locator('[data-prep-add]').click();
  }
  const box = page.locator('#atkPackShort'); await box.locator('summary').click();
  const unreg = box.locator('.atk-pack-unreg');
  await expect(unreg.locator('li')).toHaveText(/レジャーシート用ウェットティッシュ（2人分）/);
  await unreg.getByRole('button', { name: '買い物リストへ' }).click();
  await expect(box.locator('.atk-pack-short-msg')).toHaveText('レジャーシート用ウェットティッシュを買い物リストに追加しました。');
  const s = await stored(page);
  expect(s.buys.map(b => b.name)).toEqual(['レジャーシート用ウェットティッシュ']);
  expect(s.items).toEqual(initial.items);
});
