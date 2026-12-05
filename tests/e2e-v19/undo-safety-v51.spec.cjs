// 第39回: purchase-undo safety (synthetic data, emulator only). The 取り消す button on the shopping page is reused across
// redraws (第38回), so a tap can never undo a purchase other than the one shown when the finger went down, a redraw never
// loses the tap, and every undo reaches the right purchase exactly once (stock, shopping row, history, the server's ops).
// L1b / S4b failed on 第38回 B (e9e9c39: B was undone by a press made on A); L2 / S5 failed on 第38回 A (the tap was lost).
const { test, expect } = require('@playwright/test');
const { open, go, stored, baseState, KEY, HISTORY, appConfirm } = require('./helpers.cjs');
const localDay = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const tracked = (extra = {}) => ({ v: 1, base: 60, since: localDay(), perDay: 6, perPack: 60, refillDays: 5, pieceUnit: '枚', size: null, snoozeUntil: null, confirmedAt: localDay(), ...extra });
function purchaseState() { const s = baseState(); s.items[1].track = tracked();
  s.buys = [{ id: 20, name: 'パンパース さらさらケア おむつ テープ M', qty: 2, unit: '袋', stockId: 2 }, { id: 21, name: '牛乳', qty: 1, unit: '本', stockId: 1 }]; return s; }
const lastP = page => page.locator('#atkLastPurchaseUndo');
const undoBtn = page => lastP(page).locator('[data-atk-last-undo]');
const buyRow = (page, id) => page.locator(`#buyList [data-buy-id="${id}"]`).getByRole('button', { name: /を買った$/ });
const qtyOf = async (page, id) => (await stored(page)).items.find(x => x.id === id).qty;
const buysOf = async page => (await stored(page)).buys.map(b => b.id).sort();
async function press(page) { const b = await undoBtn(page).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); }
// B is bought while the finger is still down on A's button (a second finger / another control): no pointer movement.
const buyWithoutPointer = (page, id) => page.evaluate(i => document.querySelector(`#buyList [data-buy-id="${i}"] button[aria-label$="を買った"]`).click(), id);

test.describe('local purchases (no sharing)', () => {
  test.beforeEach(async ({ page }) => { page.__errors = []; page.on('pageerror', e => page.__errors.push(e.message)); await open(page, { [KEY]: purchaseState() }); await go(page, 'buy'); });

  test('L1 press on A, B is bought before the release: neither A nor B is undone; B\'s panel stays', async ({ page }) => {
    await buyRow(page, 20).click();                                    // A: diaper 2 -> 4
    await expect(lastP(page)).toContainText('パンパース');
    await press(page);
    await buyWithoutPointer(page, 21);                                 // B: milk 1 -> 2, the panel now shows B
    await expect(lastP(page)).toContainText('牛乳');
    await page.mouse.up();
    await page.waitForTimeout(800);
    expect(await qtyOf(page, 2)).toBe(4); expect(await qtyOf(page, 1)).toBe(2);   // nothing undone
    expect(await buysOf(page)).toEqual([]);
    await expect(lastP(page)).toContainText('牛乳');                    // B can still be undone on purpose
    await undoBtn(page).click();
    await expect.poll(() => qtyOf(page, 1)).toBe(1); expect(await qtyOf(page, 2)).toBe(4);
    expect(page.__errors).toEqual([]);
  });
  test('L1b press on A, B is bought, and the finger is still on the button when released (the button did not move away): B is NOT undone', async ({ page }) => {
    await buyRow(page, 20).click();
    await expect(lastP(page)).toContainText('パンパース');
    expect(await buysOf(page)).toEqual([21]);
    const seqA = await lastP(page).getAttribute('data-atk-last-for');
    expect(Number(seqA)).toBeGreaterThan(0);
    // Removing the last shopping row can move the button above WebKit's viewport.
    // Start with both positions on screen so this case exercises the replacement guard.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const pressedButton = await undoBtn(page).elementHandle();
    const mouseEvents = await pressedButton.evaluateHandle(button => {
      const events = [];
      for (const type of ['mousedown', 'mouseup']) {
        button.addEventListener(type, event => {
          if (event.isTrusted) events.push([type, button.closest('#atkLastPurchaseUndo').dataset.atkLastFor]);
        }, { once: true });
      }
      return events;
    });
    await press(page);
    expect(await mouseEvents.jsonValue()).toEqual([['mousedown', seqA]]);
    await buyWithoutPointer(page, 21);
    await expect(lastP(page)).toContainText('牛乳');
    const seqB = await lastP(page).getAttribute('data-atk-last-for');
    expect(Number(seqB)).toBe(Number(seqA) + 1);
    expect(await buysOf(page)).toEqual([]);
    expect(await pressedButton.evaluate(button => button === document.querySelector('#atkLastPurchaseUndo [data-atk-last-undo]'))).toBe(true);
    const undoHistory = () => page.evaluate(key => {
      const history = JSON.parse(localStorage.getItem(key) || '[]');
      return (Array.isArray(history) ? history : history.entries || []).filter(entry => entry.title === '「買った」を取り消し');
    }, HISTORY);
    expect(await undoHistory()).toEqual([]);
    const point = await pressedButton.evaluate(button => {
      const rect = button.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    await page.mouse.move(point.x, point.y);
    const release = await pressedButton.evaluate((button, { x, y }) => ({
      inViewport: x >= 0 && x < innerWidth && y >= 0 && y < innerHeight,
      hit: button.contains(document.elementFromPoint(x, y)),
    }), point);
    expect(release).toEqual({ inViewport: true, hit: true });
    await page.mouse.up(); await page.waitForTimeout(800);
    expect(await mouseEvents.jsonValue()).toEqual([['mousedown', seqA], ['mouseup', seqB]]);
    expect(await qtyOf(page, 1)).toBe(2); expect(await qtyOf(page, 2)).toBe(4);          // neither undone
    expect(await buysOf(page)).toEqual([]);
    expect(await undoHistory()).toEqual([]);
    await expect(page.locator('body')).toContainText('取り消していません');                 // told why, and B can still be undone on purpose
    await undoBtn(page).click(); await expect.poll(() => qtyOf(page, 1)).toBe(1); expect(await qtyOf(page, 2)).toBe(4);
    expect(await buysOf(page)).toEqual([21]);
    expect((await stored(page)).buys[0]).toMatchObject({ id: 21, stockId: 1, name: '牛乳', qty: 1, unit: '本' });
    const undos = await undoHistory();
    expect(undos).toHaveLength(1);
    expect(undos[0].refs).toEqual([{ id: 21, kind: 'buy', name: '牛乳', unit: '本' }]);
    expect(page.__errors).toEqual([]);
  });
  for (const ev of ['atokore-page-changed', 'visibilitychange', 'pageshow']) test(`L2 press on A, the panel redraws (${ev}) before the release: A is undone once`, async ({ page }) => {
    await buyRow(page, 20).click(); await press(page);
    await page.evaluate(t => (t === 'pageshow' ? window : document).dispatchEvent(new Event(t)), ev);
    await page.mouse.up();
    await expect.poll(() => qtyOf(page, 2)).toBe(2);
    expect(await buysOf(page)).toEqual([20, 21]);
    await expect(lastP(page)).toHaveCount(0);
    expect(page.__errors).toEqual([]);
  });
  test('L3 double tap with the pointer: one undo only, the shopping row comes back once', async ({ page }) => {
    await buyRow(page, 20).click();
    const b = await undoBtn(page).boundingBox(); await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
    await expect.poll(() => qtyOf(page, 2)).toBe(2);
    expect((await stored(page)).buys.filter(x => x.id === 20)).toHaveLength(1);
    expect(page.__errors).toEqual([]);
  });
  test('L4 screen change during the press: the release lands elsewhere, nothing is undone; back on the list it still undoes A once', async ({ page }) => {
    await buyRow(page, 20).click(); await press(page);
    await go(page, 'home'); await page.mouse.up(); await go(page, 'buy');
    expect(await qtyOf(page, 2)).toBe(4);
    await undoBtn(page).click(); await expect.poll(() => qtyOf(page, 2)).toBe(2);
    expect(page.__errors).toEqual([]);
  });
  test('L5 the same purchase twice (bar, then the panel; panel, then the bar): one undo; history has one undo entry for that row', async ({ page }) => {
    await buyRow(page, 20).click();
    await undoBtn(page).click(); await expect.poll(() => qtyOf(page, 2)).toBe(2);
    const bar = page.locator('#atkUndoBar'); if (await bar.count()) await bar.getByRole('button', { name: '元に戻す', exact: true }).click().catch(() => {});
    await page.waitForTimeout(500);
    const s = await stored(page);
    expect(s.items.find(x => x.id === 2).qty).toBe(2); expect(s.buys.filter(x => x.id === 20)).toHaveLength(1);
    const hist = await page.evaluate(k => JSON.parse(localStorage.getItem(k) || '[]'), HISTORY);
    const undos = (Array.isArray(hist) ? hist : hist.entries || []).filter(h => /「買った」を取り消し/.test(JSON.stringify(h)));
    expect(undos).toHaveLength(1);
    expect(JSON.stringify(undos[0])).toContain('パンパース'); expect(JSON.stringify(undos[0])).not.toContain('牛乳');
    expect(page.__errors).toEqual([]);
  });
});

test('L6 the deadline passes while the finger is down: nothing is undone', async ({ page }) => {
  page.__errors = []; page.on('pageerror', e => page.__errors.push(e.message));
  await page.clock.install(); await open(page, { [KEY]: purchaseState() }); await go(page, 'buy');
  const t0 = (await page.evaluate(() => Date.now())) + 1000; await page.clock.pauseAt(t0);
  await buyRow(page, 20).click();
  await page.clock.fastForward('09:59'); await expect(lastP(page)).toBeVisible();
  await press(page);
  await page.clock.fastForward('00:02');                                // 10:01: the deadline timer removes the panel
  await page.mouse.up(); await page.waitForTimeout(300);
  expect(await qtyOf(page, 2)).toBe(4); expect(await buysOf(page)).toEqual([21]);
  expect(page.__errors).toEqual([]);
});

// ---- shared household (emulator) ----
const EMU = 'http://127.0.0.1:' + (process.env.E2E_HH_PORT || 4720);
const CFG = { url: EMU, anonKey: 'emu-anon-key', google: true, guest: true, email: false };
const MILK = '牛乳', DIAPER = 'パンパース さらさらケア おむつ テープ M', ROW = { [MILK]: 20, [DIAPER]: 21 };
async function sharedPhone(browser, info, request) {
  await request.post(EMU + '/__test/reset');
  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage(); page.__errors = []; page.on('pageerror', e => page.__errors.push(e.message));
  await page.addInitScript(c => window.ATOKORE_HOUSEHOLD_CONFIG = c, CFG);
  const s = baseState(); s.buys = [{ id: 20, name: MILK, qty: 1, unit: '本', stockId: 1 }, { id: 21, name: DIAPER, qty: 1, unit: '袋', stockId: 2 }];
  await open(page, { [KEY]: s });
  await go(page, 'premium'); await page.click('#atkHouseholdCard');
  await page.getByRole('button', { name: 'Googleでログイン', exact: true }).click();
  await page.fill('#atkHhName', 'パパ'); await page.getByRole('button', { name: '世帯を作る', exact: true }).click(); await appConfirm(page, true);
  await expect(page.locator('#atkHouseholdStatus')).toHaveText(/^(\d+人で共有中|家族と共有中)$/);
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.evaluate(() => window.AtokoreHousehold.syncNow()); await go(page, 'buy');
  return { ctx, page };
}
const sbuy = (page, name) => page.locator(`#buyList [data-buy-id="${ROW[name]}"]`).getByRole('button', { name: /を買った$/ }).click();
const sqty = async (page, name) => (await stored(page)).items.find(x => x.name === name).qty;
const ticketOps = (page, id) => page.evaluate(i => (window.AtokoreHousehold.capturePurchases([i]) || []).map(x => x.op), id);
// Records every undo request (its ops) and can hold the first one.
async function watchUndo(page, holdFirst) {
  const seen = []; let release; const held = new Promise(r => { release = r; }); let first = true;
  await page.route('**/rest/v1/rpc/hh_undo_purchases**', async route => {
    let ops = []; try { ops = JSON.parse(route.request().postData() || '{}').p_ops || []; } catch (_) {}
    seen.push(ops);
    if (holdFirst && first) { first = false; const how = await held; if (how === 'fail') return route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"unavailable"}' }); }
    return route.continue();
  });
  return { seen, release };
}

test('S1 A answers late, B answers first: each undo carries its own purchase\'s op and undoes only that item', async ({ browser, request }, info) => {
  test.setTimeout(120000); const { ctx, page } = await sharedPhone(browser, info, request);
  try {
    const milk0 = await sqty(page, MILK), diaper0 = await sqty(page, DIAPER);
    await sbuy(page, MILK); const opA = await ticketOps(page, 20);
    await go(page, 'home'); await go(page, 'buy');
    const w = await watchUndo(page, true);
    await lastP(page).getByRole('button', { name: '取り消す' }).click();          // A's undo is held
    await expect.poll(() => w.seen.length).toBe(1);
    await sbuy(page, DIAPER); const opB = await ticketOps(page, 21);
    await expect(lastP(page)).toContainText('パンパース');
    await lastP(page).getByRole('button', { name: '取り消す' }).click();          // B's undo answers first
    await expect.poll(() => w.seen.length).toBe(2);
    await expect.poll(() => sqty(page, DIAPER)).toBe(diaper0);
    w.release('continue');                                                        // A's late answer
    await expect.poll(() => sqty(page, MILK)).toBe(milk0);
    expect(w.seen).toEqual([opA, opB]); expect(opA).not.toEqual(opB); expect(opA.length).toBe(1);
    expect(page.__errors).toEqual([]);
  } finally { await ctx.close(); }
});
test('S2 a redraw while A\'s undo is running: still busy and disabled, a second tap sends nothing, one undo only', async ({ browser, request }, info) => {
  test.setTimeout(120000); const { ctx, page } = await sharedPhone(browser, info, request);
  try {
    const milk0 = await sqty(page, MILK);
    await sbuy(page, MILK); await go(page, 'home'); await go(page, 'buy');
    const w = await watchUndo(page, true);
    await lastP(page).getByRole('button', { name: '取り消す' }).click(); await expect.poll(() => w.seen.length).toBe(1);
    for (const ev of ['atokore-page-changed', 'visibilitychange']) await page.evaluate(t => document.dispatchEvent(new Event(t)), ev);
    const k = undoBtn(page); await expect(k).toBeDisabled(); await expect(k).toHaveText('取り消し中…');
    await k.click({ force: true }); await page.waitForTimeout(300); expect(w.seen.length).toBe(1);
    w.release('continue'); await expect.poll(() => sqty(page, MILK)).toBe(milk0); expect(w.seen.length).toBe(1);
    expect(page.__errors).toEqual([]);
  } finally { await ctx.close(); }
});
test('S3 offline then back online: the offline tap undoes nothing and says why; after reconnecting one tap undoes once', async ({ browser, request }, info) => {
  test.setTimeout(120000); const { ctx, page } = await sharedPhone(browser, info, request);
  try {
    const milk0 = await sqty(page, MILK);
    await sbuy(page, MILK); await go(page, 'home'); await go(page, 'buy'); const bought = await sqty(page, MILK);
    const w = await watchUndo(page, false);
    await ctx.setOffline(true);
    await lastP(page).getByRole('button', { name: '取り消す' }).click();
    await expect(lastP(page).locator('[role=alert]')).toBeVisible();
    expect(await sqty(page, MILK)).toBe(bought);
    await ctx.setOffline(false); await page.evaluate(() => window.AtokoreHousehold.syncNow()).catch(() => {});
    await lastP(page).getByRole('button', { name: '取り消す' }).click();
    await expect.poll(() => sqty(page, MILK)).toBe(milk0);
    expect(w.seen.filter(o => o.length).length).toBe(1);
    expect(page.__errors).toEqual([]);
  } finally { await ctx.close(); }
});
test('S4 press on A, B is bought before the release (shared): no undo request at all', async ({ browser, request }, info) => {
  test.setTimeout(120000); const { ctx, page } = await sharedPhone(browser, info, request);
  try {
    await sbuy(page, MILK); await go(page, 'home'); await go(page, 'buy');
    const milk1 = await sqty(page, MILK);
    const w = await watchUndo(page, false);
    await press(page);
    await buyWithoutPointer(page, 21);
    await expect(lastP(page)).toContainText('パンパース');
    const diaper1 = await sqty(page, DIAPER);
    await page.mouse.up(); await page.waitForTimeout(1500);
    expect(w.seen).toEqual([]); expect(await sqty(page, MILK)).toBe(milk1); expect(await sqty(page, DIAPER)).toBe(diaper1);
    expect(page.__errors).toEqual([]);
  } finally { await ctx.close(); }
});
test('S4b press on A, B is bought, the finger is still on the (same) button at the release (shared): no undo request', async ({ browser, request }, info) => {
  test.setTimeout(120000); const { ctx, page } = await sharedPhone(browser, info, request);
  try {
    await sbuy(page, MILK); await go(page, 'home'); await go(page, 'buy');
    const w = await watchUndo(page, false);
    await press(page);
    await buyWithoutPointer(page, 21); await expect(lastP(page)).toContainText('パンパース');
    const milk1 = await sqty(page, MILK), diaper1 = await sqty(page, DIAPER);
    const b = await undoBtn(page).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.up(); await page.waitForTimeout(1500);
    expect(w.seen).toEqual([]); expect(await sqty(page, MILK)).toBe(milk1); expect(await sqty(page, DIAPER)).toBe(diaper1);
    expect(page.__errors).toEqual([]);
  } finally { await ctx.close(); }
});
test('S5 return from the background during the press: A\'s own op is sent once', async ({ browser, request }, info) => {
  test.setTimeout(120000); const { ctx, page } = await sharedPhone(browser, info, request);
  try {
    const milk0 = await sqty(page, MILK);
    await sbuy(page, MILK); const opA = await ticketOps(page, 20); await go(page, 'home'); await go(page, 'buy');
    const w = await watchUndo(page, false);
    await press(page); await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pageshow')); });
    await page.mouse.up();
    await expect.poll(() => sqty(page, MILK)).toBe(milk0); expect(w.seen).toEqual([opA]);
    expect(page.__errors).toEqual([]);
  } finally { await ctx.close(); }
});

// 第41回 (WebKit CI on 1ae8120): in WebKit a click is not delivered when the node under the pointer is removed between the
// press and the release. The redraw rewrote the button's text (textContent) even when it did not change, which replaced its
// text node, so in WebKit the tap after a redraw was lost (L2, S5) and the refusal message never came (L1b), while Chromium
// still clicked. A redraw now writes a text only when it changes: the button and its text node stay the same objects.
test('L7 a redraw keeps the 取り消す button AND its text node (WebKit drops a click whose pressed node was replaced)', async ({ page }) => {
  page.__errors = []; page.on('pageerror', e => page.__errors.push(e.message));
  await open(page, { [KEY]: purchaseState() }); await go(page, 'buy');
  await buyRow(page, 20).click();
  await page.evaluate(() => { const b = document.querySelector('[data-atk-last-undo]'); window.__k = b; window.__t = b.firstChild; window.__s = document.querySelector('#atkLastPurchaseUndo span').firstChild; });
  for (const ev of ['atokore-page-changed', 'visibilitychange']) await page.evaluate(t => document.dispatchEvent(new Event(t)), ev);
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  const same = await page.evaluate(() => { const b = document.querySelector('[data-atk-last-undo]'); return { button: b === window.__k, text: b.firstChild === window.__t, label: document.querySelector('#atkLastPurchaseUndo span').firstChild === window.__s }; });
  expect(same).toEqual({ button: true, text: true, label: true });
  await buyWithoutPointer(page, 21);                                   // B: the label changes, the button's text does not
  const afterB = await page.evaluate(() => { const b = document.querySelector('[data-atk-last-undo]'); return { button: b === window.__k, text: b.firstChild === window.__t }; });
  expect(afterB).toEqual({ button: true, text: true });
  expect(page.__errors).toEqual([]);
});
