// 第78回 (Muse R77 B1/B2/P3, Work R77 Low): the undo bar after a purchase and the stock names that start alike.
// B1  a press on 元に戻す inside the double-tap guard (≤ 20 px from the purchase, < 0.8 s) is still stopped, but the bar
//     now says so in its status line; nothing else changes (no undo, no longer deadline, later tails stopped too), and
//     the shopping-page undo, a press elsewhere on the button and the keyboard act at once.
// ×   44 px wide and closed by a pointer only after the window; the keyboard closes it at once.
// Low a mouse that moves away and comes back to the purchase spot inside the window is still a tail.
// Qty the 数量を変更しました bar under a double tap on −: the tail never undoes the first change.
// B2  names that share their first words keep the words that differ visible in 1行表示 and 写真3列.
// Taps are dispatched inside the page at real coordinates (elementFromPoint at dispatch time): CDP round trips add up to
// a second on a loaded machine and would measure the harness instead of the 0.8 s window (as in r61-c1-doubletap).
const { test, expect } = require('@playwright/test');
const { open, go, stored, baseState, historyEntries, KEY, shot } = require('./helpers.cjs');
const HINT = '二度押しを防ぐため、いまの押下は止めました。取り消すときは、もう一度「元に戻す」を押してください。';
const BUNDLE = !!process.env.E2E_BUNDLE;
const PREF = 'atokorePreviewDisplayPrefsV19';
async function double(page) {
  await page.evaluate(() => {
    const all = [...document.querySelectorAll('body, body *')].filter(e => !e.dataset.x2);
    const sizes = all.map(e => parseFloat(getComputedStyle(e).fontSize));
    all.forEach((e, i) => { e.style.setProperty('font-size', (sizes[i] * 2) + 'px', 'important'); e.dataset.x2 = '1'; });
  });
}
function state() { const s = baseState();
  s.buys = [{ id: 20, name: '牛乳', qty: 1, unit: '本', stockId: 1 }, { id: 21, name: 'パンパース さらさらケア おむつ テープ M', qty: 1, unit: '袋', stockId: 2 },
    { id: 22, name: '卵', qty: 1, unit: '個', stockId: 3 }, { id: 23, name: 'おしりふき詰替', qty: 1, unit: 'パック' }]; return s; }
const buysOf = async page => (await stored(page)).buys.map(b => b.id).sort();
async function newPage(browser, info, width, opts = {}) {
  const ctx = await browser.newContext({ ...info.project.use, hasTouch: opts.touch !== false, isMobile: opts.touch !== false, viewport: { width, height: opts.height || 844 } });
  const page = await ctx.newPage(); return { ctx, page };
}
// Places the 買った button of row 20 where the bar's 元に戻す appears, measured from a keyboard purchase that is undone
// again (the keyboard is not guarded). Returns P (the purchase press) and Q (the press on 元に戻す nearest to P).
async function alignBuyUnderUndo(page) {
  await page.evaluate(() => { document.body.style.paddingBottom = '900px'; });
  await page.locator('#buyList [data-buy-id="23"] .stableBuyStock').focus(); await page.keyboard.press('Enter');
  const u = await page.locator('#atkUndoBar [data-atk-undo-run]').boundingBox();
  await page.locator('#atkUndoBar [data-atk-undo-run]').focus(); await page.keyboard.press('Enter');
  await expect.poll(() => buysOf(page)).toEqual([20, 21, 22, 23]);
  await expect(page.locator('#atkUndoBar')).toHaveCount(0);
  await page.evaluate(y => { const r = document.querySelector('#buyList [data-buy-id="20"] .stableBuyStock').getBoundingClientRect(); scrollBy(0, r.top + r.height / 2 - y); }, u.y + u.height / 2);
  const b = await settledBox(page.locator('#buyList [data-buy-id="20"] .stableBuyStock'));
  const clamp = (v, lo, hi) => Math.min(hi - 2, Math.max(lo + 2, v));
  const P0 = { x: clamp(u.x + u.width / 2, b.x, b.x + b.width), y: clamp(u.y + u.height / 2, b.y, b.y + b.height) };
  // A point on the box edge can miss the (rounded) button itself; step toward its centre until the press lands on it.
  const P = await page.evaluate(([p, c]) => { const n = Math.ceil(Math.hypot(c.x - p.x, c.y - p.y));
    for (let i = 0; i <= n; i++) { const x = p.x + (c.x - p.x) * i / Math.max(n, 1), y = p.y + (c.y - p.y) * i / Math.max(n, 1);
      if (document.elementFromPoint(x, y)?.closest('#buyList [data-buy-id="20"] .stableBuyStock')) return { x, y }; } return p; },
    [P0, { x: b.x + b.width / 2, y: b.y + b.height / 2 }]);
  const Q = { x: clamp(P.x, u.x, u.x + u.width), y: clamp(P.y, u.y, u.y + u.height) };
  return { P, Q, undoBox: u, dist: Math.hypot(P.x - Q.x, P.y - Q.y) };
}
// A box read twice in a row with the same result (scroll handlers and layout have settled), instead of a fixed wait.
async function settledBox(locator) {
  let last = null, box = null;
  await expect.poll(async () => { box = await locator.boundingBox(); const same = !!box && JSON.stringify(box) === JSON.stringify(last); last = box; return same; }, { intervals: [50, 50, 100, 100, 200] }).toBe(true);
  return box;
}
// In-page presses: each one hit-tests at dispatch time and records what was under the pointer, then waits.
const presses = (page, seq, type = 'touch') => page.evaluate(async ([seq, type]) => {
  const out = [], t0 = performance.now();
  for (const s of seq) {
    if (s.wait) await new Promise(r => setTimeout(r, s.wait));
    if (s.move) { for (const [x, y] of s.move) { document.elementFromPoint(x, y)?.dispatchEvent(new PointerEvent('pointermove', { pointerType: type, clientX: x, clientY: y, bubbles: true }));
      document.elementFromPoint(x, y)?.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true })); } continue; }
    if (s.snap) { out.push({ t: Math.round(performance.now() - t0), notices: [...document.querySelectorAll('#qaNotice,#stableToastV125h')].map(n => n.className + '|' + n.textContent + '|' + n.style.bottom) }); continue; }
    if (!s.at) continue;
    const [x, y] = s.at, e = document.elementFromPoint(x, y);
    out.push({ t: Math.round(performance.now() - t0), hit: e ? (e.closest('[data-atk-undo-run]') ? 'undo' : e.closest('[data-atk-undo-close]') ? 'close' : e.closest('.stableBuyStock') ? 'buy:' + e.closest('[data-buy-id]')?.dataset.buyId : e.closest('[data-atk-last-undo]') ? 'last-undo' : (e.className || e.tagName) + '') : null });
    if (type === 'touch') e.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true })); // (no touch lists: WebKit refuses empty ones; they are empty either way)
    e.dispatchEvent(new PointerEvent('pointerdown', { pointerType: type, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    e.dispatchEvent(new PointerEvent('pointerup', { pointerType: type, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    e.dispatchEvent(new MouseEvent('click', { detail: 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  }
  return out;
}, [seq, type]);
const hintOf = page => page.locator('#atkUndoBar [role="status"] .atk-undo-hint');

test.describe('B1: a press on 元に戻す stopped by the double-tap guard is announced, and changes nothing else', () => {
  for (const width of [320, 393, 430])
    test(`B1 ${width}px: tails at 300 and 600 ms on 元に戻す are stopped with a status hint; a later deliberate tap undoes`, async ({ browser }, info) => {
      // A fresh context per attempt: the seed is written once per tab (helpers.seed), so a retry starts from the same data.
      for (let attempt = 0; attempt < 3; attempt++) {
        const { ctx, page } = await newPage(browser, info, width);
        try {
          await open(page, { [KEY]: state() }); await go(page, 'buy');
          const { P, Q, dist } = await alignBuyUnderUndo(page);
          expect(dist, 'the press on 元に戻す is inside the 20 px ambiguous zone').toBeLessThanOrEqual(20);
          // The notices right after the purchase (the purchase itself hides older ones) are compared with those after the tails.
          const all = await presses(page, [{ at: [P.x, P.y] }, { snap: true }, { wait: 300, at: [Q.x, Q.y] }, { wait: 300, at: [Q.x, Q.y] }]);
          const notices = all.find(r => r.notices).notices, rec = all.filter(r => !r.notices);
          console.log(JSON.stringify({ test: 'B1', width, attempt, P, Q, dist: Math.round(dist), rec, bundle: BUNDLE }));
          if (rec[2].t > 780 && attempt < 2) continue;   // the machine stalled past the window: the tails were not tails
          expect(rec[2].t, 'both tails landed inside the 0.8 s window').toBeLessThanOrEqual(780);
          expect(rec[0].hit, 'the first press lands on 買った of row 20').toBe('buy:20');
          expect(rec[1].hit).toBe('undo'); expect(rec[2].hit).toBe('undo');
          expect(await buysOf(page), 'bought once, not undone').toEqual([21, 22, 23]);
          await expect(hintOf(page)).toHaveText(HINT);
          await expect(page.locator('#atkUndoBar [role="status"]')).toContainText('1商品を「買った」にしました');
          // The notices are not replaced or covered.
          expect(await page.evaluate(() => [...document.querySelectorAll('#qaNotice,#stableToastV125h')].map(n => n.className + '|' + n.textContent + '|' + n.style.bottom))).toEqual(notices);
          // A notice shown now is placed above the hint (it does not cover it or the bar).
          await page.evaluate(() => window.notifyAtokoreV125H?.('合成のお知らせ'));
          const geo = await page.evaluate(() => { const r = e => e && e.getBoundingClientRect(); const n = [...document.querySelectorAll('#qaNotice.on,#stableToastV125h.on')].map(r)[0]; const h = r(document.querySelector('#atkUndoBar .atk-undo-hint')); return n && h ? { noticeBottom: n.bottom, hintTop: h.top } : null; });
          console.log(JSON.stringify({ test: 'B1-notice', width, geo }));
          if (geo) expect(geo.noticeBottom).toBeLessThanOrEqual(geo.hintTop + 1);
          // Accessibility: the hint is inside the live status region, and the bar's controls stay 44 px.
          const box = await page.locator('#atkUndoBar [data-atk-undo-run]').boundingBox(); expect(box.height).toBeGreaterThanOrEqual(44);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          await shot(page, info, `r78-b1-hint-${width}`);
          // After the window, a deliberate tap on the same spot undoes at once.
          await page.waitForTimeout(500);
          const later = await presses(page, [{ at: [Q.x, Q.y] }]); expect(later[0].hit).toBe('undo');
          await expect.poll(() => buysOf(page)).toEqual([20, 21, 22, 23]);
          expect((await stored(page)).items.find(i => i.id === 1).qty).toBe(1);
          break;
        } finally { await ctx.close(); }
      }
    });

  test('B1 393px: the blocked press does not extend the bar (20 s from the purchase) nor the purchase undo', async ({ browser }, info) => {
    const { ctx, page } = await newPage(browser, info, 393);
    try {
      await open(page, { [KEY]: state() }); await go(page, 'buy');
      const { P, Q } = await alignBuyUnderUndo(page);
      await page.evaluate(() => { window.__bar = {}; new MutationObserver(() => { const on = !!document.getElementById('atkUndoBar'); if (on && !window.__bar.on) window.__bar.on = performance.now(); if (!on && window.__bar.on && !window.__bar.off) window.__bar.off = performance.now(); }).observe(document.body, { childList: true }); });
      const rec = await presses(page, [{ at: [P.x, P.y] }, { wait: 300, at: [Q.x, Q.y] }]);
      expect(rec[1].hit).toBe('undo'); expect(rec[1].t).toBeLessThanOrEqual(780);
      await expect(hintOf(page)).toHaveText(HINT);
      await expect(page.locator('#atkUndoBar')).toHaveCount(0, { timeout: 25000 });
      const bar = await page.evaluate(() => window.__bar);
      const shown = bar.off - bar.on;
      console.log(JSON.stringify({ test: 'B1-deadline', shownMs: Math.round(shown) }));
      expect(shown).toBeGreaterThanOrEqual(19500); expect(shown).toBeLessThanOrEqual(20800);
      expect(await buysOf(page)).toEqual([21, 22, 23]);
    } finally { await ctx.close(); }
  });

  test('B1 393px: inside the window the shopping-page undo, a press away from the purchase spot and the keyboard undo at once', async ({ browser }, info) => {
    let { ctx, page } = await newPage(browser, info, 393);
    const next = async () => { await ctx.close(); ({ ctx, page } = await newPage(browser, info, 393)); };
    try {
      // (a) the shopping-page button
      await open(page, { [KEY]: state() }); await go(page, 'buy');
      let { P } = await alignBuyUnderUndo(page);
      let rec = await presses(page, [{ at: [P.x, P.y] }]);
      const last = await page.locator('#atkLastPurchaseUndo [data-atk-last-undo]').boundingBox();
      rec = rec.concat(await presses(page, [{ at: [last.x + last.width / 2, last.y + last.height / 2] }]));
      expect(rec[1].hit).toBe('last-undo');
      await expect.poll(() => buysOf(page)).toEqual([20, 21, 22, 23]);
      // (b) 元に戻す pressed more than 20 px from the purchase spot
      await next(); await open(page, { [KEY]: state() }); await go(page, 'buy');
      const a = await alignBuyUnderUndo(page); P = a.P;
      const u = a.undoBox, far = [[u.x + 3, u.y + 3], [u.x + u.width - 3, u.y + 3], [u.x + 3, u.y + u.height - 3], [u.x + u.width - 3, u.y + u.height - 3]].sort((m, n) => Math.hypot(n[0] - P.x, n[1] - P.y) - Math.hypot(m[0] - P.x, m[1] - P.y))[0];
      expect(Math.hypot(far[0] - P.x, far[1] - P.y)).toBeGreaterThan(20);
      rec = await presses(page, [{ at: [P.x, P.y] }, { wait: 250, at: far }]);
      expect(rec[1].hit).toBe('undo'); expect(rec[1].t).toBeLessThanOrEqual(780);
      await expect.poll(() => buysOf(page)).toEqual([20, 21, 22, 23]);
      // (c) the keyboard
      await next(); await open(page, { [KEY]: state() }); await go(page, 'buy');
      ({ P } = await alignBuyUnderUndo(page));
      await presses(page, [{ at: [P.x, P.y] }]);
      await page.locator('#atkUndoBar [data-atk-undo-run]').focus(); await page.keyboard.press('Enter');
      await expect.poll(() => buysOf(page)).toEqual([20, 21, 22, 23]);
      await expect(page.locator('.atk-undo-hint')).toHaveCount(0);
    } finally { await ctx.close(); }
  });
});

test.describe('× on the bar: 44 px, and not closed by a double tap tail', () => {
  for (const width of [320, 393])
    test(`× ${width}px: 44 px; a tail on × inside the window keeps the bar; after the window it closes; the keyboard closes at once`, async ({ browser }, info) => {
      const { ctx, page } = await newPage(browser, info, width);
      try {
        await open(page, { [KEY]: state() }); await go(page, 'buy');
        const { P } = await alignBuyUnderUndo(page);
        await presses(page, [{ at: [P.x, P.y] }]);
        const x = await page.locator('#atkUndoBar [data-atk-undo-close]').boundingBox();
        expect(x.width).toBeGreaterThanOrEqual(44); expect(x.height).toBeGreaterThanOrEqual(44);
        await expect(page.locator('#atkUndoBar [data-atk-undo-close]')).toHaveAccessibleName('取り消し案内を閉じる');
        // the Muse case: the tail lands 22 px off the purchase spot, on ×
        const c = [x.x + x.width / 2, x.y + x.height / 2];
        const rec = await presses(page, [{ wait: 150, at: c }, { wait: 250, at: c }]);
        console.log(JSON.stringify({ test: 'close-tail', width, P, close: c, dist: Math.round(Math.hypot(c[0] - P.x, c[1] - P.y)), rec }));
        expect(rec.map(r => r.hit)).toEqual(['close', 'close']);
        await expect(page.locator('#atkUndoBar')).toBeVisible(); await expect(hintOf(page)).toHaveText(HINT);
        expect(await buysOf(page)).toEqual([21, 22, 23]);
        await page.waitForTimeout(700);
        await presses(page, [{ at: c }]);
        await expect(page.locator('#atkUndoBar')).toHaveCount(0);
        expect(await buysOf(page), 'closing does not undo').toEqual([21, 22, 23]);
        // keyboard inside the window
        await page.locator('#buyList [data-buy-id="21"] .stableBuyStock').focus(); await page.keyboard.press('Enter');
        await page.locator('#atkUndoBar [data-atk-undo-close]').focus(); await page.keyboard.press('Enter');
        await expect(page.locator('#atkUndoBar')).toHaveCount(0);
      } finally { await ctx.close(); }
    });
});

test.describe('Work R77 Low: a mouse that goes away and comes back inside the window', () => {
  for (const back of [235, 389])
    test(`mouse round trip 21 px, back at ${back} ms: the click on 元に戻す at the purchase spot is a tail`, async ({ browser }, info) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const { ctx, page } = await newPage(browser, info, 393, { touch: false });
        try {
          await open(page, { [KEY]: state() }); await go(page, 'buy');
          const { P, Q } = await alignBuyUnderUndo(page);
          expect(Math.hypot(P.x - Q.x, P.y - Q.y), 'the bar button is under the purchase spot (≤ 12 px)').toBeLessThanOrEqual(12);
          const rec = await presses(page, [{ at: [P.x, P.y] }, { wait: 40, move: [[P.x + 7, P.y], [P.x + 14, P.y], [P.x + 21, P.y]] }, { wait: 60, move: [[P.x + 10, P.y], [Q.x, Q.y]] }, { wait: back - 100, at: [Q.x, Q.y] }], 'mouse');
          console.log(JSON.stringify({ test: 'mouse-roundtrip', back, attempt, rec, bundle: BUNDLE }));
          if (rec[1].t > 780 && attempt < 2) continue;
          expect(rec[1].t).toBeLessThanOrEqual(780); expect(rec[1].hit).toBe('undo');
          expect(await buysOf(page), 'not undone').toEqual([21, 22, 23]);
          await expect(hintOf(page)).toHaveText(HINT);
          await page.waitForTimeout(900);
          await presses(page, [{ at: [Q.x, Q.y] }], 'mouse');
          await expect.poll(() => buysOf(page)).toEqual([20, 21, 22, 23]);
          break;
        } finally { await ctx.close(); }
      }
    });
});

test.describe('数量を変更しました bar under a double tap on −', () => {
  for (const width of [320, 393]) for (const gap of [80, 250, 500])
    test(`qty ${width}px ${gap}ms: − placed where 元に戻す appears; the second tap never undoes the first change`, async ({ browser }, info) => {
      const { ctx, page } = await newPage(browser, info, width);
      try {
        const s = baseState(); s.items[2].qty = 6;   // 卵 6個
        await open(page, { [KEY]: s, [PREF]: { stockView: 'list' } }); await go(page, 'stock');
        await page.evaluate(() => { document.body.style.paddingBottom = '900px'; });
        const minus = page.locator('#stockList [data-stock-id="3"] .qty button').first();
        // where the bar's 元に戻す appears: measure with a keyboard change undone again
        await minus.focus(); await page.keyboard.press('Enter');
        const u = await page.locator('#atkUndoBar [data-atk-undo-run]').boundingBox();
        await page.locator('#atkUndoBar [data-atk-undo-run]').focus(); await page.keyboard.press('Enter');
        await expect.poll(async () => (await stored(page)).items.find(i => i.id === 3).qty).toBe(6);
        await expect(page.locator('#atkUndoBar')).toHaveCount(0);
        const before = (await historyEntries(page)).length;
        await page.evaluate(y => { const r = document.querySelector('#stockList [data-stock-id="3"] .qty button').getBoundingClientRect(); scrollBy(0, r.top + r.height / 2 - y); }, u.y + u.height / 2);
        const b = await settledBox(minus); const P = [b.x + b.width / 2, b.y + b.height / 2];
        const rec = await presses(page, [{ at: P }, { wait: gap, at: P }]);
        await page.waitForTimeout(300);
        const qty = (await stored(page)).items.find(i => i.id === 3).qty;
        const hint = await hintOf(page).count();
        console.log(JSON.stringify({ test: 'qty-double', width, gap, P, undo: u, rec, qty, hint, bundle: BUNDLE }));
        // the second tap either decremented again (it landed on −) or was stopped on the bar; it never undid the first
        expect(rec[0].hit).not.toBe('undo');
        if (rec[1].hit === 'undo' || rec[1].hit === 'close') { if (rec[1].t <= 780) { expect(qty).toBe(5); expect(hint).toBe(1); } }
        else expect(qty).toBe(4);
        expect(qty).not.toBe(6);
        // the intended undo after the window reverts the last change exactly once, and the history agrees
        await page.waitForTimeout(900);
        const shown = await page.locator('#atkUndoBar [data-atk-undo-run]').boundingBox();
        await presses(page, [{ at: [shown.x + shown.width / 2, shown.y + shown.height / 2] }]);
        await expect.poll(async () => (await stored(page)).items.find(i => i.id === 3).qty).toBe(qty + 1);
        const hist = (await historyEntries(page)).slice(0, (await historyEntries(page)).length - before);
        console.log(JSON.stringify({ test: 'qty-history', width, gap, added: hist.map(h => h.title || h.action || h.kind) }));
        expect((await historyEntries(page)).length).toBeGreaterThan(before);
      } finally { await ctx.close(); }
    });
});

test.describe('B2: names that start alike keep the words that tell them apart', () => {
  const NAMES = ['パンパース さらさらケア テープ 新生児 90枚', 'パンパース さらさらケア テープ 新生児 増量 114枚', 'パンパース さらさらケア テープ S 82枚', 'パンパース さらさらケア テープ S 増量 102枚',
    'メリーズ さらさらエアスルー パンツ Mサイズ 58枚', 'メリーズ さらさらエアスルー パンツ Mサイズ 増量 64枚', 'メリーズ さらさらエアスルー パンツ Mサイズ 52枚'];
  function b2State() { const s = baseState(); s.items = NAMES.map((name, i) => ({ id: 100 + i, name, cat: 'ベビー', qty: 1, unit: '袋', place: '収納', expType: '期限なし', exp: '', usage: 1 })); return s; }
  // The words that differ from every other name that shares the start (what a person compares).
  const diffWords = { 0: '新生児 90枚', 1: '新生児 増量 114枚', 2: 'S 82枚', 3: 'S 増量 102枚', 4: '58枚', 5: '増量 64枚', 6: '52枚' };
  for (const view of ['row', 'cards']) for (const width of [320, 375, 393, 430]) for (const scale of [1, 2])
    test(`B2 ${view} ${width}px text ${scale * 100}%: the differing words are visible for every product`, async ({ browser }, info) => {
      const { ctx, page } = await newPage(browser, info, width, { height: 900 });
      try {
        await open(page, { [KEY]: b2State(), [PREF]: { stockView: view } }); await go(page, 'stock');
        // 200%: the auditor's diagnostic from r61-b2-text200 (every font size doubled, over !important rules too).
        if (scale === 2) await double(page);
        await settledBox(page.locator('#stockList'));
        const rows = await page.evaluate(() => [...document.querySelectorAll('#stockList [data-stock-id]')].map(r => {
          const n = r.querySelector('.name'), cs = getComputedStyle(n);
          // Which characters of the name are painted inside the name box (not clipped by line clamp or ellipsis).
          const box = n.getBoundingClientRect(), range = document.createRange(), seen = [];
          const walker = document.createTreeWalker(n, NodeFilter.SHOW_TEXT); let t;
          const clipBox = el => { let e = el; let rect = box; while (e && e !== n.parentElement) { const s = getComputedStyle(e); if (s.overflow !== 'visible' || s.webkitLineClamp !== 'none') { const b = e.getBoundingClientRect(); rect = { left: Math.max(rect.left, b.left), right: Math.min(rect.right, b.right), top: Math.max(rect.top, b.top), bottom: Math.min(rect.bottom, b.bottom) }; } e = e.parentElement; } return rect; };
          while ((t = walker.nextNode())) { const clip = clipBox(t.parentElement); const ell = getComputedStyle(t.parentElement).textOverflow === 'ellipsis';
            for (let i = 0; i < t.length; i++) { range.setStart(t, i); range.setEnd(t, i + 1); const rs = [...range.getClientRects()];
              const vis = rs.length && rs.every(q => q.right <= clip.right + 0.5 && q.left >= clip.left - 0.5 && q.bottom <= clip.bottom + 0.5 && q.top >= clip.top - 0.5);
              seen.push({ ch: t.data[i], vis, ell }); } }
          const m = r.querySelector('.meta'), mb = m && m.getBoundingClientRect(), mr = document.createRange(), mseen = [];
          if (m && !m.hidden && mb.height) { const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT); let u; while ((u = w.nextNode())) for (let i = 0; i < u.length; i++) { mr.setStart(u, i); mr.setEnd(u, i + 1); const q = [...mr.getClientRects()]; if (q.length && q.every(z => z.bottom <= mb.bottom + 0.5 && z.right <= mb.right + 0.5)) mseen.push(u.data[i]); } }
          return { id: r.dataset.stockId, text: n.textContent, meta: mseen.join(''), split: n.classList.contains('atk-nm-distinct'), visible: seen.filter(c => c.vis).map(c => c.ch).join(''), tail: n.querySelector('.atk-nm-tail')?.textContent || null, fontSize: parseFloat(cs.fontSize), title: n.title || r.getAttribute('aria-label') };
        }));
        const metrics = await page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, innerW: innerWidth,
          small: [...document.querySelectorAll('#stockList button, #stockList [role=button], #atkStockView button')].filter(b => { const r = b.getBoundingClientRect(); return r.width && r.height && (r.width < 44 || r.height < 44); }).map(b => b.textContent.trim() + ':' + Math.round(b.getBoundingClientRect().width) + 'x' + Math.round(b.getBoundingClientRect().height)) }));
        console.log(JSON.stringify({ test: 'B2', view, width, scale, rows, metrics, bundle: BUNDLE }));
        await shot(page, info, `r78-b2-${view}-${width}-${scale * 100}`);
        expect(metrics.scrollW, 'no horizontal scroll').toBeLessThanOrEqual(metrics.innerW);
        expect(metrics.small, '44 px targets').toEqual([]);
        for (const r of rows) {
          const i = Number(r.id) - 100;
          if (view === 'row') {
            // 1行表示 writes the whole name, and the words that differ from the names starting alike are visible
            expect(r.text.replace(/\s+/g, ' ').trim(), 'the whole name, unchanged').toBe(NAMES[i]);
            expect(r.visible.replace(/\s+/g, ''), `${NAMES[i]}: the words that differ are visible`).toContain(diffWords[i].replace(/\s+/g, ''));
          } else {
            // 写真3列 keeps its own short label (series) with type and size on the line under it; the whole name is the title
            expect(r.title).toBe(NAMES[i]);
          }
        }
        // What a person sees of each product (its name, and in 写真3列 the line under it) is different for every product.
        const vis = rows.map(r => (r.visible + '|' + (view === 'cards' ? r.meta : '')).replace(/\s+/g, '').replace(/…/g, ''));
        console.log(JSON.stringify({ test: 'B2-seen', view, width, scale, seen: rows.map((r, k) => r.id + ':' + vis[k]) }));
        expect(new Set(vis).size, 'no two products look the same').toBe(rows.length);
        // the font is not shrunk below the view's own size (写真3列 12 px, 1行表示 14 px)
        for (const r of rows) expect(r.fontSize).toBeGreaterThanOrEqual((view === 'cards' ? 12 : 14) * scale);
      } finally { await ctx.close(); }
    });

  test('B2 kept: a name no other product shares is written exactly as before (no split)', async ({ page }) => {
    const s = baseState(); await open(page, { [KEY]: s, [PREF]: { stockView: 'row' } }); await go(page, 'stock');
    const r = await page.evaluate(() => [...document.querySelectorAll('#stockList .name')].map(n => ({ t: n.textContent, d: n.classList.contains('atk-nm-distinct'), c: n.children.length })));
    for (const x of r) { expect(x.d).toBe(false); }
  });
});

// 第82回 (Muse R81 P2): in 写真3列 two packs of one series (64枚 ×2パック 増量品 / 58枚 ×2パック) looked the same, and the
// detail sheet had no count. What tells them apart is taken from the name only (count, pack, 増量, unit, ケース): each of
// those words must be painted whole on the card at every width and at 200 % text, in the card's own font size, and the
// detail sheet shows the registered name in full. Nothing in the stored data changes.
test.describe('R82 P2: 写真3列 and the detail sheet show the words of the name that tell similar products apart', () => {
  const zlib = require('node:zlib');
  const NAMES = ['パンパース さらさらケア テープ Mサイズ 64枚 ×2パック 増量品', 'パンパース さらさらケア テープ Mサイズ 58枚 ×2パック',
    'メリーズ さらさらエアスルー パンツ L 44枚', 'メリーズ さらさらエアスルー パンツ L 44枚×3', '明治 ほほえみ 800g', '明治 ほほえみ 400g',
    'おしりふき 80枚×3個', 'おしりふき 80枚×12個 ケース', 'パンパース 肌へのいちばん テープ 新生児 小さめ 66枚 ×4パック ケース販売品',
    'パンパース 肌へのいちばん テープ 新生児 小さめ 60枚 ×4パック ケース販売品', 'グーン まっさらさら通気 パンツ ビッグより大きい 26枚 夜用 限定デザイン'];
  // Words of each name that tell it from the products that start like it (from the name only); every one of them must be
  // visible on its card (or on the line under the name).
  const WORDS = [['64枚', '×2パック', '増量品', 'M'], ['58枚', '×2パック', 'M'], ['44枚', 'L'], ['44枚×3', 'L'], ['800g'], ['400g'],
    ['80枚×3個'], ['80枚×12個', 'ケース'], ['66枚', '×4パック', 'ケース販売品'], ['60枚', '×4パック', 'ケース販売品'],
    // A long name no other product starts like keeps the card's two lines (its first words tell it apart); the rest of
    // it is in the title and the detail sheet.
    ['まっさらさら通気']];
  const p2State = () => { const s = baseState(); s.items = NAMES.map((name, i) => ({ id: 300 + i, name, cat: 'ベビー', qty: 2, unit: '袋', place: '収納', expType: '期限なし', exp: '', usage: 1 })); return s; };
  function png() {
    const crc32 = d => { let c = 0xffffffff; for (const b of d) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0); } return (c ^ 0xffffffff) >>> 0; };
    const chunk = (t, d) => { const l = Buffer.from(t), s = Buffer.alloc(4), c = Buffer.alloc(4); s.writeUInt32BE(d.length); c.writeUInt32BE(crc32(Buffer.concat([l, d]))); return Buffer.concat([s, l, d, c]); };
    const h = Buffer.alloc(13); h.writeUInt32BE(60, 0); h.writeUInt32BE(40, 4); h[8] = 8; h[9] = 2;
    const px = Buffer.alloc(40 * (1 + 60 * 3)); for (let y = 0; y < 40; y++) for (let x = 0; x < 60; x++) { const i = y * 181 + 1 + x * 3; px[i] = 200; px[i + 1] = 120; px[i + 2] = 90; }
    return { name: 'r82.png', mimeType: 'image/png', buffer: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', zlib.deflateSync(px)), chunk('IEND', Buffer.alloc(0))]) };
  }
  // The characters of each card's name and of the line under it that are painted inside their boxes (not clipped by a
  // line clamp, an ellipsis or the card), as in B2.
  const seenOnCards = page => page.evaluate(() => [...document.querySelectorAll('#stockList [data-stock-id]')].map(r => {
    const painted = el => { if (!el || el.hidden) return ''; const out = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange(); let t;
      while ((t = w.nextNode())) { let clip = { left: -1e9, right: 1e9, top: -1e9, bottom: 1e9 };
        for (let e = t.parentElement; e && e !== r.parentElement; e = e.parentElement) { const s = getComputedStyle(e); if (s.overflow !== 'visible' || s.webkitLineClamp !== 'none' || e === r) { const b = e.getBoundingClientRect(); clip = { left: Math.max(clip.left, b.left), right: Math.min(clip.right, b.right), top: Math.max(clip.top, b.top), bottom: Math.min(clip.bottom, b.bottom) }; } }
        const ell = getComputedStyle(t.parentElement).textOverflow === 'ellipsis' && t.parentElement.scrollWidth > t.parentElement.clientWidth + 1;
        for (let i = 0; i < t.length; i++) { range.setStart(t, i); range.setEnd(t, i + 1); const q = [...range.getClientRects()];
          if (!ell && q.length && q.every(z => z.right <= clip.right + 0.5 && z.left >= clip.left - 0.5 && z.bottom <= clip.bottom + 0.5 && z.top >= clip.top - 0.5)) out.push(t.data[i]); } }
      return out.join(''); };
    const n = r.querySelector('.name');
    return { id: Number(r.dataset.stockId), seen: painted(n) + '|' + painted(r.querySelector('.meta')), title: n.title, fontSize: parseFloat(getComputedStyle(n).fontSize), photo: !!r.querySelector('.atk-user-photo') };
  }));
  async function check(page, scale, label) {
    const rows = await seenOnCards(page);
    const metrics = await page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, innerW: innerWidth,
      small: [...document.querySelectorAll('#stockList button, #atkStockView button')].filter(b => { const r = b.getBoundingClientRect(); return r.width && r.height && (r.width < 44 || r.height < 44); }).length }));
    console.log(JSON.stringify({ test: 'R82-P2', label, scale, rows, metrics, bundle: BUNDLE }));
    expect(rows.length).toBe(NAMES.length);
    for (const r of rows) {
      const i = r.id - 300, seen = r.seen.replace(/\s+/g, '');
      for (const w of WORDS[i]) expect(seen, `${NAMES[i]}: 「${w}」 is visible on the card`).toContain(w);
      expect(r.title, 'the whole name stays the title').toBe(NAMES[i]);
      expect(r.fontSize, 'not shrunk').toBeGreaterThanOrEqual(12 * scale);
    }
    expect(new Set(rows.map(r => r.seen.replace(/\s+/g, ''))).size, 'no two cards look the same').toBe(rows.length);
    expect(metrics.scrollW, 'no horizontal scroll').toBeLessThanOrEqual(metrics.innerW);
    expect(metrics.small, '44 px targets').toBe(0);
    return rows;
  }
  for (const width of [320, 375, 393, 430]) for (const scale of [1, 2])
    test(`R82 P2 cards ${width}px text ${scale * 100}%: count, pack, 増量 and unit are visible for every product; data unchanged`, async ({ browser }, info) => {
      const { ctx, page } = await newPage(browser, info, width, { height: 900 });
      try {
        const initial = p2State();
        await open(page, { [KEY]: initial, [PREF]: { stockView: 'cards' } }); await go(page, 'stock');
        if (scale === 2) await double(page);
        await settledBox(page.locator('#stockList'));
        await check(page, scale, `${width}`);
        await shot(page, info, `r82-p2-cards-${width}-${scale * 100}`);
        expect(await stored(page)).toEqual(initial);
      } finally { await ctx.close(); }
    });
  test('R82 P2: with a photo on one card, and in the detail sheet, the registered name is shown whole (320px, 200%)', async ({ browser }, info) => {
    const { ctx, page } = await newPage(browser, info, 320, { height: 900 });
    try {
      const initial = p2State();
      await open(page, { [KEY]: initial, [PREF]: { stockView: 'cards' } }); await go(page, 'stock');
      const card = page.locator('#stockList [data-stock-id="300"]');
      await card.locator('.name').click(); await page.click('.atk-photo-open');
      await page.locator('#atkPhotoEditor input[type=file]').setInputFiles(png());
      await expect(page.locator('.atk-photo-save')).toBeEnabled(); await page.click('.atk-photo-save');
      await expect(page.locator('.atk-detail-photo')).toBeVisible(); await page.click('#sheet .close');
      await expect(card.locator('.atk-user-photo')).toBeVisible();
      await double(page); await settledBox(page.locator('#stockList'));
      const rows = await check(page, 2, '320-photo');
      expect(rows.find(r => r.id === 300).photo).toBe(true);
      // The detail sheet: short heading, then the registered name exactly as stored, whole and wrapping.
      await card.locator('.name').click(); await expect(page.locator('#modal')).toHaveClass(/on/);
      await double(page);
      const full = page.locator('#sheet .atk-detail-fullname');
      await expect(full).toBeVisible();
      await expect(full).toContainText(NAMES[0]);
      const box = await full.evaluate(el => { const r = el.getBoundingClientRect(), s = el.closest('#sheet').getBoundingClientRect(); return { fits: r.left >= s.left - 0.5 && r.right <= s.right + 0.5, clipped: el.scrollWidth > el.clientWidth + 1, font: parseFloat(getComputedStyle(el).fontSize) }; });
      expect(box).toMatchObject({ fits: true, clipped: false });
      await shot(page, info, 'r82-p2-detail-320-200');
      await page.click('#sheet .close');
      // A product whose name the heading already shows (no type or size) keeps its sheet as before: no second name.
      await page.locator('#stockList [data-stock-id="306"] .name').click();
      await expect(page.locator('#sheet .atk-detail-fullname')).toHaveCount(0);
      await expect(page.locator('#sheet .atk-detail-head')).toContainText(NAMES[6]);
      await page.click('#sheet .close');
      const after = await stored(page); expect(after).toEqual(initial);
    } finally { await ctx.close(); }
  });
});
