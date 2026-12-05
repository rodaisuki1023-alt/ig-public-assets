// 第40回: touch safety of 取り消す (synthetic data, emulator only). On touch, the browser sends the compatibility
// mousedown / mouseup only AFTER the finger is lifted. 第39回 C recorded the press on both pointerdown and mousedown, so the
// late mousedown overwrote A's press with B and B was undone (found by the coordinator's independent check, issue #96).
// Here the press is taken from the Pointer Events only (pointerId, pointerType), a cancelled or multi-finger press with
// mixed purchases undoes nothing, and a press whose purchase is unknown is refused. Real touch input goes through CDP
// (Chromium); a synthetic event sequence covers both engines; a tap and a keyboard press still undo in one go.
const { test, expect } = require('@playwright/test');
const { open, go, stored, baseState, KEY, HISTORY, appConfirm } = require('./helpers.cjs');
const localDay = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const tracked = () => ({ v: 1, base: 60, since: localDay(), perDay: 6, perPack: 60, refillDays: 5, pieceUnit: '枚', size: null, snoozeUntil: null, confirmedAt: localDay() });
function purchaseState() { const s = baseState(); s.items[1].track = tracked();
  s.buys = [{ id: 20, name: 'パンパース さらさらケア おむつ テープ M', qty: 2, unit: '袋', stockId: 2 }, { id: 21, name: '牛乳', qty: 1, unit: '本', stockId: 1 }]; return s; }
// Twins: two purchases whose labels are the same length, so the button stays exactly under the finger when the panel
// switches from A to B (otherwise the finger ends beside the moved button and the test proves nothing).
const TWIN_M = 'パンパース さらさらケア おむつ テープ M', TWIN_L = 'パンパース さらさらケア おむつ テープ L';
function twinState() { const s = baseState(); s.items.push({ id: 4, name: TWIN_L, cat: 'ベビー', qty: 1, unit: '袋', place: '収納', expType: '期限なし', exp: '', usage: 1 });
  // A third row stays on the list, so buying B does not empty it (an empty list shortens the page and scrolls it).
  s.buys = [{ id: 20, name: TWIN_M, qty: 1, unit: '袋', stockId: 2 }, { id: 21, name: TWIN_L, qty: 1, unit: '袋', stockId: 4 }, { id: 22, name: '卵', qty: 1, unit: '個', stockId: 3 }, { id: 23, name: 'おしりふき詰替', qty: 1, unit: 'パック' }]; return s; }
const lastP = page => page.locator('#atkLastPurchaseUndo');
const undoBtn = page => lastP(page).locator('[data-atk-last-undo]');
const qtyOf = async (page, id) => (await stored(page)).items.find(x => x.id === id).qty;
const buysOf = async page => (await stored(page)).buys.map(b => b.id).sort();
// The other purchase is made by "another finger / another control": a click with no pointer at the undo button.
const buyOther = (page, id) => page.evaluate(i => document.querySelector(`#buyList [data-buy-id="${i}"] button[aria-label$="を買った"]`).click(), id);
const centre = async page => { await undoBtn(page).scrollIntoViewIfNeeded(); const b = await undoBtn(page).boundingBox(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; };
async function cdpOf(page, browserName) { test.skip(browserName !== 'chromium', 'CDP touch input exists only in Chromium; the synthetic sequence below runs in both engines'); return page.context().newCDPSession(page); }
const touch = (cdp, type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
async function touchPage(browser, info) {
  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, hasTouch: true, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage(); page.__errors = []; page.on('pageerror', e => page.__errors.push(e.message)); return { ctx, page };
}
async function localTouch(browser, info, state = purchaseState()) { const r = await touchPage(browser, info); await open(r.page, { [KEY]: state }); await go(r.page, 'buy'); return r; }
const tapBuy = (page, id) => page.locator(`#buyList [data-buy-id="${id}"]`).getByRole('button', { name: /を買った$/ }).click();

test.describe('touch (CDP, Chromium): local purchases', () => {
  test('T1 touch down on A, B is bought, finger lifted on the same (unmoved) button: nothing is undone; B can then be undone by a tap', async ({ browser, browserName }, info) => {
    const { ctx, page } = await localTouch(browser, info, twinState());
    try {
      const cdp = await cdpOf(page, browserName);
      await tapBuy(page, 20); const p = await centre(page);                // A: M 2 -> 3
      await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 1 }]);
      await buyOther(page, 21); await expect(lastP(page)).toContainText('テープ L');   // B: L 1 -> 2
      expect(await centre(page)).toEqual(p);                                // the finger is on B's button now
      await touch(cdp, 'touchEnd', []); await page.waitForTimeout(800);
      expect(await qtyOf(page, 2)).toBe(3); expect(await qtyOf(page, 4)).toBe(2); expect(await buysOf(page)).toEqual([22, 23]);
      await expect(page.locator('body')).toContainText('取り消していません');
      await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 2 }]); await touch(cdp, 'touchEnd', []);   // a fresh tap undoes B
      await expect.poll(() => qtyOf(page, 4)).toBe(1); expect(await qtyOf(page, 2)).toBe(3);
      expect(page.__errors).toEqual([]);
    } finally { await ctx.close(); }
  });
  test('T3 a plain tap and a tap with a redraw of the same purchase in between: undone once; stock, row and history agree', async ({ browser, browserName }, info) => {
    const { ctx, page } = await localTouch(browser, info);
    try {
      const cdp = await cdpOf(page, browserName);
      await tapBuy(page, 20); let p = await centre(page);
      await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 1 }]);
      for (const ev of ['atokore-page-changed', 'visibilitychange']) await page.evaluate(t => document.dispatchEvent(new Event(t)), ev);
      await touch(cdp, 'touchEnd', []);
      await expect.poll(() => qtyOf(page, 2)).toBe(2); expect(await buysOf(page)).toEqual([20, 21]);
      await tapBuy(page, 21); p = await centre(page);                     // a plain tap
      await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 3 }]); await touch(cdp, 'touchEnd', []);
      await expect.poll(() => qtyOf(page, 1)).toBe(1);
      const hist = await page.evaluate(k => JSON.parse(localStorage.getItem(k) || '[]'), HISTORY);
      const undos = (Array.isArray(hist) ? hist : hist.entries || []).filter(h => /「買った」を取り消し/.test(JSON.stringify(h)));
      expect(undos).toHaveLength(2);
      expect(page.__errors).toEqual([]);
    } finally { await ctx.close(); }
  });
  test('T5 two fingers: one went down on A, the other on B (after B was bought): nothing is undone', async ({ browser, browserName }, info) => {
    const { ctx, page } = await localTouch(browser, info, twinState());
    try {
      const cdp = await cdpOf(page, browserName);
      await tapBuy(page, 20); const p = await centre(page);
      await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 1 }]);
      await buyOther(page, 21); await expect(lastP(page)).toContainText('テープ L');
      await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 1 }, { x: p.x + 4, y: p.y, id: 2 }]);
      await touch(cdp, 'touchEnd', [{ x: p.x + 4, y: p.y, id: 2 }]); await touch(cdp, 'touchEnd', []);
      await page.waitForTimeout(800);
      expect(await qtyOf(page, 2)).toBe(3); expect(await qtyOf(page, 4)).toBe(2);
      expect(page.__errors).toEqual([]);
    } finally { await ctx.close(); }
  });
  test('T6 a cancelled touch (touchCancel) and a scroll during the touch undo nothing; the next tap undoes once', async ({ browser, browserName }, info) => {
    const { ctx, page } = await localTouch(browser, info);
    try {
      const cdp = await cdpOf(page, browserName);
      await tapBuy(page, 20); const p = await centre(page);
      await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 1 }]); await touch(cdp, 'touchCancel', []);
      await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 2 }]); await touch(cdp, 'touchMove', [{ x: p.x, y: p.y - 160, id: 2 }]); await touch(cdp, 'touchEnd', []);
      await page.waitForTimeout(600);
      expect(await qtyOf(page, 2)).toBe(4);
      const q = await centre(page);
      await touch(cdp, 'touchStart', [{ x: q.x, y: q.y, id: 3 }]); await touch(cdp, 'touchEnd', []);
      await expect.poll(() => qtyOf(page, 2)).toBe(2); expect((await stored(page)).buys.filter(x => x.id === 20)).toHaveLength(1);
      expect(page.__errors).toEqual([]);
    } finally { await ctx.close(); }
  });
  test('T9 the 10-minute deadline passes while the finger is down: nothing is undone', async ({ browser, browserName }, info) => {
    const { ctx, page } = await touchPage(browser, info);
    try {
      const cdp = await cdpOf(page, browserName);
      await page.clock.install(); await open(page, { [KEY]: purchaseState() }); await go(page, 'buy');
      const t0 = (await page.evaluate(() => Date.now())) + 1000; await page.clock.pauseAt(t0);
      await tapBuy(page, 20); await page.clock.fastForward('09:59'); await expect(lastP(page)).toBeVisible();
      const p = await centre(page); await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 1 }]);
      await page.clock.fastForward('00:02'); await touch(cdp, 'touchEnd', []); await page.waitForTimeout(300);
      expect(await qtyOf(page, 2)).toBe(4); expect(await buysOf(page)).toEqual([21]);
      expect(page.__errors).toEqual([]);
    } finally { await ctx.close(); }
  });
});

// The same event order as the coordinator's reproduction, fired at the real button in BOTH engines:
// pointerdown(touch, A) -> [B bought] -> pointerup(touch) -> mousedown -> mouseup -> click(detail 1).
async function fireTouchSequence(page, between) {
  await page.evaluate(() => { const b = document.querySelector('[data-atk-last-undo]'); const o = { bubbles: true, cancelable: true, composed: true };
    b.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerId: 41, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1 })); });
  await between();
  await page.evaluate(() => { const b = document.querySelector('[data-atk-last-undo]'); const o = { bubbles: true, cancelable: true, composed: true };
    b.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerId: 41, pointerType: 'touch', isPrimary: true, button: 0, buttons: 0 }));
    b.dispatchEvent(new MouseEvent('mousedown', { ...o, detail: 1, button: 0, buttons: 1 }));
    b.dispatchEvent(new MouseEvent('mouseup', { ...o, detail: 1, button: 0, buttons: 0 }));
    b.dispatchEvent(new PointerEvent('click', { ...o, detail: 1, pointerId: 41, pointerType: 'touch', button: 0 })); });
}
test.describe('touch event sequence (both engines): local purchases', () => {
  test.beforeEach(async ({ page }) => { page.__errors = []; page.on('pageerror', e => page.__errors.push(e.message)); await open(page, { [KEY]: purchaseState() }); await go(page, 'buy'); });
  test('T7 compatibility mousedown after the lift does not re-target the press: B is not undone', async ({ page }) => {
    await tapBuy(page, 20);
    await fireTouchSequence(page, async () => { await buyOther(page, 21); await expect(lastP(page)).toContainText('牛乳'); });
    await page.waitForTimeout(500);
    expect(await qtyOf(page, 1)).toBe(2); expect(await qtyOf(page, 2)).toBe(4);
    await expect(page.locator('body')).toContainText('取り消していません');
    expect(page.__errors).toEqual([]);
  });
  test('T7b the same sequence on the same purchase (a redraw only): A is undone once', async ({ page }) => {
    await tapBuy(page, 20);
    await fireTouchSequence(page, () => page.evaluate(() => document.dispatchEvent(new Event('atokore-page-changed'))));
    await expect.poll(() => qtyOf(page, 2)).toBe(2); expect((await stored(page)).buys.filter(x => x.id === 20)).toHaveLength(1);
    expect(page.__errors).toEqual([]);
  });
  test('T7c pointercancel then the late compatibility events: nothing is undone', async ({ page }) => {
    await tapBuy(page, 20);
    await page.evaluate(() => { const b = document.querySelector('[data-atk-last-undo]'); const o = { bubbles: true, cancelable: true };
      b.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerId: 42, pointerType: 'touch', isPrimary: true }));
      b.dispatchEvent(new PointerEvent('pointercancel', { ...o, pointerId: 42, pointerType: 'touch', isPrimary: true }));
      b.dispatchEvent(new MouseEvent('mousedown', { ...o, detail: 1 })); b.dispatchEvent(new MouseEvent('mouseup', { ...o, detail: 1 }));
      b.dispatchEvent(new MouseEvent('click', { ...o, detail: 1 })); });
    await page.waitForTimeout(400); expect(await qtyOf(page, 2)).toBe(4);
    await undoBtn(page).click(); await expect.poll(() => qtyOf(page, 2)).toBe(2);       // a normal tap afterwards works
    expect(page.__errors).toEqual([]);
  });
  test('T8 keyboard (Enter and Space) and an accessibility click (detail 0) undo the purchase shown, once', async ({ page }) => {
    await tapBuy(page, 20); await undoBtn(page).focus(); await page.keyboard.press('Enter');
    await expect.poll(() => qtyOf(page, 2)).toBe(2);
    await tapBuy(page, 21); await undoBtn(page).focus(); await page.keyboard.press(' ');
    await expect.poll(() => qtyOf(page, 1)).toBe(1);
    await tapBuy(page, 20); await undoBtn(page).evaluate(b => b.click());              // what assistive tech does
    await expect.poll(() => qtyOf(page, 2)).toBe(2);
    expect(page.__errors).toEqual([]);
  });
});

// ---- shared household (emulator) ----
const EMU = 'http://127.0.0.1:' + (process.env.E2E_HH_PORT || 4720);
const CFG = { url: EMU, anonKey: 'emu-anon-key', google: true, guest: true, email: false };
const MILK = '牛乳', DIAPER = 'パンパース さらさらケア おむつ テープ M';
async function sharedTouch(browser, info, request, twins = false) {
  await request.post(EMU + '/__test/reset');
  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, hasTouch: true, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage(); page.__errors = []; page.on('pageerror', e => page.__errors.push(e.message));
  await page.addInitScript(c => window.ATOKORE_HOUSEHOLD_CONFIG = c, CFG);
  const s = twins ? twinState() : baseState(); if (!twins) s.buys = [{ id: 20, name: MILK, qty: 1, unit: '本', stockId: 1 }, { id: 21, name: DIAPER, qty: 1, unit: '袋', stockId: 2 }];
  await open(page, { [KEY]: s });
  await go(page, 'premium'); await page.click('#atkHouseholdCard');
  await page.getByRole('button', { name: 'Googleでログイン', exact: true }).click();
  await page.fill('#atkHhName', 'パパ'); await page.getByRole('button', { name: '世帯を作る', exact: true }).click(); await appConfirm(page, true);
  await expect(page.locator('#atkHouseholdStatus')).toHaveText(/^(\d+人で共有中|家族と共有中)$/);
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.evaluate(() => window.AtokoreHousehold.syncNow()); await go(page, 'buy');
  return { ctx, page };
}
const sqty = async (page, name) => (await stored(page)).items.find(x => x.name === name).qty;
async function watchUndo(page, holdFirst) {
  const seen = []; let release; const held = new Promise(r => { release = r; }); let first = true;
  await page.route('**/rest/v1/rpc/hh_undo_purchases**', async route => {
    let ops = []; try { ops = JSON.parse(route.request().postData() || '{}').p_ops || []; } catch (_) {}
    seen.push(ops); if (holdFirst && first) { first = false; await held; } return route.continue();
  });
  return { seen, release };
}
test('T2 shared, touch (CDP): down on A, B is bought, lifted on the same (unmoved) button: no undo request at all', async ({ browser, request, browserName }, info) => {
  test.setTimeout(120000); const { ctx, page } = await sharedTouch(browser, info, request, true);
  try {
    const cdp = await cdpOf(page, browserName);
    await tapBuy(page, 20); await go(page, 'home'); await go(page, 'buy');
    const w = await watchUndo(page, false); const p = await centre(page);
    await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 1 }]);
    await buyOther(page, 21); await expect(lastP(page)).toContainText('テープ L');
    expect(await centre(page)).toEqual(p);
    const m1 = await sqty(page, TWIN_M), l1 = await sqty(page, TWIN_L);
    await touch(cdp, 'touchEnd', []); await page.waitForTimeout(1500);
    expect(w.seen).toEqual([]); expect(await sqty(page, TWIN_M)).toBe(m1); expect(await sqty(page, TWIN_L)).toBe(l1);
    expect(page.__errors).toEqual([]);
  } finally { await ctx.close(); }
});
test('T2b shared, touch sequence (both engines): the late compatibility mousedown sends no undo for B', async ({ browser, request }, info) => {
  test.setTimeout(120000); const { ctx, page } = await sharedTouch(browser, info, request);
  try {
    await tapBuy(page, 20); await go(page, 'home'); await go(page, 'buy');
    const w = await watchUndo(page, false);
    await fireTouchSequence(page, async () => { await buyOther(page, 21); await expect(lastP(page)).toContainText('パンパース'); });
    await page.waitForTimeout(1500); expect(w.seen).toEqual([]);
    expect(page.__errors).toEqual([]);
  } finally { await ctx.close(); }
});
test('T10 shared, touch: a tap, a redraw while it runs, a second tap: one request with A\'s own op; the item comes back once', async ({ browser, request }, info) => {
  test.setTimeout(120000); const { ctx, page } = await sharedTouch(browser, info, request);
  try {
    const milk0 = await sqty(page, MILK);
    await tapBuy(page, 20); const opA = await page.evaluate(() => (window.AtokoreHousehold.capturePurchases([20]) || []).map(x => x.op));
    await go(page, 'home'); await go(page, 'buy');
    const w = await watchUndo(page, true);
    await undoBtn(page).tap(); await expect.poll(() => w.seen.length).toBe(1);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(undoBtn(page)).toBeDisabled(); await undoBtn(page).tap({ force: true }).catch(() => {});
    w.release(); await expect.poll(() => sqty(page, MILK)).toBe(milk0);
    expect(w.seen).toEqual([opA]);
    expect(page.__errors).toEqual([]);
  } finally { await ctx.close(); }
});

// Browsers without Pointer Events take the touch-event path: the same rules (compatibility mousedown after a touch
// ignored; a press on A never undoes B; a plain tap undoes once). Fired as events, so it runs in both engines.
test('T11 without Pointer Events: touch on A, B bought, late compatibility mouse events: nothing undone; a plain tap undoes once', async ({ page }) => {
  page.__errors = []; page.on('pageerror', e => page.__errors.push(e.message));
  await page.addInitScript(() => { delete window.PointerEvent; });
  await open(page, { [KEY]: purchaseState() }); await go(page, 'buy');
  expect(await page.evaluate(() => typeof window.PointerEvent)).toBe('undefined');
  const fire = (type, id) => page.evaluate(([t, i]) => { const b = document.querySelector('[data-atk-last-undo]'); const o = { bubbles: true, cancelable: true };
    let ev; if (t.startsWith('touch')) { ev = new Event(t, o); Object.defineProperty(ev, 'changedTouches', { value: [{ identifier: i }] }); } else ev = new MouseEvent(t, { ...o, detail: 1 });
    b.dispatchEvent(ev); }, [type, id]);
  await tapBuy(page, 20);
  await fire('touchstart', 1); await buyOther(page, 21); await expect(lastP(page)).toContainText('牛乳');
  await fire('touchend', 1); await fire('mousedown'); await fire('mouseup'); await fire('click');
  await page.waitForTimeout(400); expect(await qtyOf(page, 1)).toBe(2); expect(await qtyOf(page, 2)).toBe(4);
  await fire('touchstart', 2); await fire('touchend', 2); await fire('mousedown'); await fire('mouseup'); await fire('click');
  await expect.poll(() => qtyOf(page, 1)).toBe(1); expect(await qtyOf(page, 2)).toBe(4);
  expect(page.__errors).toEqual([]);
});
