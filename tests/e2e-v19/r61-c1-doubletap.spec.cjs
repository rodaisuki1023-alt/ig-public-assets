// 第61回 Muse C-1: a fast double tap (or a mouse double-click) on 「✓ 買った」 by real coordinates must purchase exactly once — the second tap
// must neither undo the purchase (undo control appearing under the finger) nor buy the next row that slides up.
const { test, expect } = require('@playwright/test');
const { open, go, stored, baseState, KEY } = require('./helpers.cjs');
const WIDTHS = [320, 375, 393, 430], GAPS = [80, 250, 500];
const BUNDLE = !!process.env.E2E_BUNDLE;
function state() { const s = baseState();
  s.buys = [{ id: 20, name: '牛乳', qty: 1, unit: '本', stockId: 1 }, { id: 21, name: 'パンパース さらさらケア おむつ テープ M', qty: 1, unit: '袋', stockId: 2 },
    { id: 22, name: '卵', qty: 1, unit: '個', stockId: 3 }, { id: 23, name: 'おしりふき詰替', qty: 1, unit: 'パック' }]; return s; }
async function snap(page) { const s = await stored(page); return { buys: s.buys.map(b => b.id).sort(), qty: Object.fromEntries(s.items.map(i => [i.id, i.qty])), n: s.items.length }; }
for (const width of WIDTHS) for (const gap of GAPS) for (const mode of ['touch', 'mouse']) for (const zone of ['undo-zone', 'middle'])
  test(`C-1 double ${mode} ${gap}ms at ${width}px (${zone}) buys exactly once`, async ({ browser }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, hasTouch: true, isMobile: true, viewport: { width, height: 700 } });
    const page = await ctx.newPage();
    try {
      await open(page, { [KEY]: state() }); await go(page, 'buy');
      for (const row of [20]) {   // one double tap per page: the bar it leaves would cover a second row in the same zone
        const btn = page.locator(`#buyList [data-buy-id="${row}"] .stableBuyStock`);
        // Place the button where the undo bar appears (bottom, above the nav) or mid-screen; pad the page so either fits.
        await page.evaluate(([sel, zone]) => { const el = document.querySelector(sel); document.body.style.paddingBottom = '900px'; document.body.style.paddingTop = '0';
          const r = el.getBoundingClientRect(); const target = zone === 'middle' ? innerHeight / 2 : innerHeight - 94 - 26; scrollBy(0, r.top + r.height / 2 - target); }, [`#buyList [data-buy-id="${row}"] .stableBuyStock`, zone]);
        await page.waitForTimeout(100);
        const b = await btn.boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
        const before = await snap(page);
        // touch: two separate taps (iOS reports each tap as detail 1). mouse: a real double-click — the operating system
        // counts the second click as the second of a double-click (detail 2); separate slower clicks are deliberate.
        // Record what sits under the finger at each pointerdown inside the page: an evaluate between the taps would
        // add its own latency to the gap and can outrun the 800 ms guard on a loaded machine.
        await page.evaluate(([x, y]) => { window.__c1 = []; addEventListener('pointerdown', ev => { const e = document.elementFromPoint(x, y); window.__c1.push({ t: performance.now(), detail: ev.detail, hit: e ? (e.id || '') + '|' + (e.className || '') + '|' + (e.textContent || '').trim().slice(0, 20) : null }); }, true); }, [x, y]);
        let n = 0;
        const tap = async () => { n++; if (mode === 'touch') await page.touchscreen.tap(x, y); else { await page.mouse.move(x, y); await page.mouse.down({ clickCount: n }); await page.mouse.up({ clickCount: n }); } };
        await tap(); await page.waitForTimeout(gap); await tap();
        await page.waitForTimeout(400);
        const rec = await page.evaluate(() => window.__c1);
        const hit = rec[1]?.hit, interval = rec[1] && rec[0] ? Math.round(rec[1].t - rec[0].t) : null;
        const after = await snap(page);
        const removed = before.buys.filter(id => !after.buys.includes(id));
        const changed = Object.keys(after.qty).filter(k => after.qty[k] !== before.qty[k]).length + (after.n - before.n);
        console.log(JSON.stringify({ width, gap, mode, zone, row, y: Math.round(y), intervalMs: interval, secondTapDetail: rec[1]?.detail ?? null, secondTapHit: hit, removed, stockChanges: changed, bundle: BUNDLE }));
        expect(removed, 'exactly the tapped row is bought (second tap hit ' + hit + ')').toEqual([row]);
        expect(changed).toBe(1);
        // Undo stays available and intuitive after the burst: a deliberate tap on 元に戻す later still works.
        await expect(page.locator('#atkUndoBar')).toBeVisible();
        // A person reads the next product name before buying it: deliberate taps come after the short guard.
        await page.waitForTimeout(1500);
      }
      expect(page.__errors).toEqual([]);
    } finally { await ctx.close(); }
  });

// 第68回 checklist: the exact 393×852 device size, touch double taps in the undo zone.
for (const gap of GAPS)
  test(`C-1 double touch ${gap}ms at 393x852 (undo-zone) buys exactly once`, async ({ browser }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });
    const page = await ctx.newPage();
    try {
     for (let attempt = 0; attempt < 3; attempt++) {
      await open(page, { [KEY]: state() }); await go(page, 'buy');
      const btn = page.locator('#buyList [data-buy-id="20"] .stableBuyStock');
      await page.evaluate(() => { const el = document.querySelector('#buyList [data-buy-id="20"] .stableBuyStock'); document.body.style.paddingBottom = '900px';
        const r = el.getBoundingClientRect(); scrollBy(0, r.top + r.height / 2 - (innerHeight - 94 - 26)); });
      await page.waitForTimeout(100);
      const b = await btn.boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
      const before = await snap(page);
      // Precise in-page touch dispatch: CDP taps add ~1 s of round-trip latency on a loaded machine, which would
      // outrun the 800 ms guard and measure the harness instead of the product. The events hit-test for real
      // (elementFromPoint at dispatch time) and carry the same detail/pointerType a real tap produces.
      const rec = await page.evaluate(async ([x, y, gap]) => {
        const out = [];
        const tap = () => { const e = document.elementFromPoint(x, y); out.push({ t: performance.now(), hit: e ? (e.id || '') + '|' + (e.className || '') + '|' + (e.textContent || '').trim().slice(0, 20) : null });
          e.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
          e.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
          e.dispatchEvent(new MouseEvent('click', { detail: 1, clientX: x, clientY: y, bubbles: true, cancelable: true })); };
        tap(); await new Promise(r => setTimeout(r, gap)); tap();
        return out;
      }, [x, y, gap]);
      await page.waitForTimeout(400);
      const hit = rec[1]?.hit, interval = rec[1] && rec[0] ? Math.round(rec[1].t - rec[0].t) : null;
      const after = await snap(page);
      const removed = before.buys.filter(id => !after.buys.includes(id));
      const changed = Object.keys(after.qty).filter(k => after.qty[k] !== before.qty[k]).length + (after.n - before.n);
      console.log(JSON.stringify({ width: 393, height: 852, gap, mode: 'touch', zone: 'undo-zone', attempt, intervalMs: interval, secondTapHit: hit, removed, stockChanges: changed, bundle: BUNDLE }));
      // A starved main thread can delay the second tap past the guard window; that measures the machine, not a
      // double tap. Retry the scenario; only an in-window interval judges the product.
      if (interval > 780 && attempt < 2) continue;
      expect(interval, 'second tap landed inside the guard window').toBeLessThanOrEqual(780);
      expect(removed, 'exactly the tapped row is bought (second tap hit ' + hit + ')').toEqual([20]);
      expect(changed).toBe(1);
      await expect(page.locator('#atkUndoBar')).toBeVisible();
      // Deliberate undo after the guard still works at this size.
      await page.waitForTimeout(1500);
      const u = await page.getByRole('button', { name: '元に戻す', exact: true }).boundingBox();
      await page.touchscreen.tap(u.x + u.width / 2, u.y + u.height / 2);
      await expect.poll(async () => (await snap(page)).buys.includes(20)).toBe(true);
      expect(page.__errors).toEqual([]);
      break;
     }
    } finally { await ctx.close(); }
  });

// Kept behaviour: deliberate actions right after the guard (a person, not a bounce) still work at the same spot.
for (const width of [320, 393])
  test(`C-1 kept: deliberate undo and next purchase at the same spot after the guard (${width}px)`, async ({ browser }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, hasTouch: true, isMobile: true, viewport: { width, height: 700 } });
    const page = await ctx.newPage();
    try {
      await open(page, { [KEY]: state() }); await go(page, 'buy');
      const btn = page.locator('#buyList [data-buy-id="20"] .stableBuyStock');
      await page.evaluate(() => { document.body.style.paddingBottom = '900px'; const r = document.querySelector('#buyList [data-buy-id="20"] .stableBuyStock').getBoundingClientRect(); scrollBy(0, r.top + r.height / 2 - innerHeight / 2); });
      await page.waitForTimeout(100); const b = await btn.boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
      await page.touchscreen.tap(x, y); await expect(page.locator('#atkUndoBar')).toBeVisible();
      expect((await snap(page)).buys).toEqual([21, 22, 23]);
      await page.waitForTimeout(1000);
      // The next row now under the finger is bought by a deliberate tap.
      // (If the finger now rests on another row's 買った button that tap buys it; otherwise the next row's button is tapped
      // where it now is. Either way it is a deliberate tap after the guard and must buy exactly that row.)
      let under = await page.evaluate(([x, y]) => { const b = document.elementFromPoint(x, y)?.closest('.stableBuyStock'); return b?.closest('[data-buy-id]')?.dataset.buyId || null; }, [x, y]);
      let tx = x, ty = y;
      if (!under) { under = '21'; const n = await page.locator('#buyList [data-buy-id="21"] .stableBuyStock').boundingBox(); tx = n.x + n.width / 2; ty = n.y + n.height / 2; }
      await page.touchscreen.tap(tx, ty);
      await expect.poll(async () => (await snap(page)).buys).toEqual([21, 22, 23].filter(id => String(id) !== under));
      // Undo by tap and by keyboard still act at once.
      await page.waitForTimeout(1000);
      const before = (await snap(page)).buys.length;
      const u = await page.getByRole('button', { name: '元に戻す', exact: true }).boundingBox();
      await page.touchscreen.tap(u.x + u.width / 2, u.y + u.height / 2);
      await expect.poll(async () => (await snap(page)).buys.length).toBe(before + 1);
      await page.locator('#buyList [data-buy-id="23"] .stableBuyStock').focus(); await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: '元に戻す', exact: true })).toBeVisible();
      await page.getByRole('button', { name: '元に戻す', exact: true }).focus(); await page.keyboard.press('Enter');
      await expect.poll(async () => (await snap(page)).buys.includes(23)).toBe(true);
      expect(page.__errors).toEqual([]);
    } finally { await ctx.close(); }
  });

// 第69回: a discrete mouse click (detail 1) 500-800 ms after buying is the tail of a double tap, not a deliberate
// undo. The guard suppresses any pointer activation on the same spot inside its window; after the window a
// deliberate mouse undo still works. Precise in-page dispatch, as in the 393x852 touch case above.
for (const gap of [500, 700])
  test(`C-1 discrete mouse click ${gap}ms at 393x852 (undo-zone) buys exactly once`, async ({ browser }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, viewport: { width: 393, height: 852 } });
    const page = await ctx.newPage();
    try {
     for (let attempt = 0; attempt < 3; attempt++) {
      await open(page, { [KEY]: state() }); await go(page, 'buy');
      await page.evaluate(() => { const el = document.querySelector('#buyList [data-buy-id="20"] .stableBuyStock'); document.body.style.paddingBottom = '900px';
        const r = el.getBoundingClientRect(); scrollBy(0, r.top + r.height / 2 - (innerHeight - 94 - 26)); });
      await page.waitForTimeout(100);
      const b = await page.locator('#buyList [data-buy-id="20"] .stableBuyStock').boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
      const before = await snap(page);
      const rec = await page.evaluate(async ([x, y, gap]) => {
        const out = [];
        const click = () => { const e = document.elementFromPoint(x, y); out.push({ t: performance.now(), detail: 1, hit: e ? (e.id || '') + '|' + (e.className || '') + '|' + (e.textContent || '').trim().slice(0, 20) : null });
          e.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', clientX: x, clientY: y, bubbles: true, cancelable: true }));
          e.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', clientX: x, clientY: y, bubbles: true, cancelable: true }));
          e.dispatchEvent(new MouseEvent('click', { detail: 1, clientX: x, clientY: y, bubbles: true, cancelable: true })); };
        click(); await new Promise(r => setTimeout(r, gap)); click();
        return out;
      }, [x, y, gap]);
      await page.waitForTimeout(400);
      const hit = rec[1]?.hit, interval = rec[1] && rec[0] ? Math.round(rec[1].t - rec[0].t) : null;
      const after = await snap(page);
      const removed = before.buys.filter(id => !after.buys.includes(id));
      const changed = Object.keys(after.qty).filter(k => after.qty[k] !== before.qty[k]).length + (after.n - before.n);
      console.log(JSON.stringify({ width: 393, height: 852, gap, mode: 'mouse-discrete', zone: 'undo-zone', attempt, intervalMs: interval, secondTapDetail: rec[1]?.detail ?? null, secondTapHit: hit, removed, stockChanges: changed, bundle: BUNDLE }));
      if (interval > 780 && attempt < 2) continue;
      expect(interval, 'second click landed inside the guard window').toBeLessThanOrEqual(780);
      expect(removed, 'exactly the clicked row is bought (second click hit ' + hit + ')').toEqual([20]);
      expect(changed).toBe(1);
      await expect(page.locator('#atkUndoBar')).toBeVisible();
      // A deliberate mouse undo after the guard still works.
      await page.waitForTimeout(1500);
      const u = await page.getByRole('button', { name: '元に戻す', exact: true }).boundingBox();
      await page.mouse.click(u.x + u.width / 2, u.y + u.height / 2);
      await expect.poll(async () => (await snap(page)).buys.includes(20)).toBe(true);
      expect(page.__errors).toEqual([]);
      break;
     }
    } finally { await ctx.close(); }
  });
