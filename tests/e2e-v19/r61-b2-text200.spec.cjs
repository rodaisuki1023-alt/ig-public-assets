// 第61回 Muse B-2: text at 200% (every font size doubled, also over !important rules, as the auditor's diagnostic) at
// 320/375/393/430 px. Bottom-nav labels must be readable (not clipped), stock names not cut with an ellipsis, no
// horizontal page scroll, controls at least 44 px tall, and the focus reachable. Colours, cards and layout are kept.
const { test, expect } = require('@playwright/test');
const { open, go, baseState, KEY } = require('./helpers.cjs');
const WIDTHS = [320, 375, 393, 430];
const LONG = 'パンパース さらさらケア おむつ テープ Mサイズ 64枚 ×2パック 増量品';
function state() { const s = baseState(); s.items.push({ id: 4, name: LONG, cat: 'ベビー', qty: 1, unit: '袋', place: '収納', expType: '期限なし', exp: '', usage: 1 });
  s.buys.push({ id: 11, name: LONG, qty: 1, unit: '袋', stockId: 4 }); return s; }
async function double(page) {
  await page.evaluate(() => {
    const all = [...document.querySelectorAll('body, body *')].filter(e => !e.dataset.x2);
    const sizes = all.map(e => parseFloat(getComputedStyle(e).fontSize));
    all.forEach((e, i) => { e.style.setProperty('font-size', (sizes[i] * 2) + 'px', 'important'); e.dataset.x2 = '1'; });
  });
}
async function measure(page) {
  return page.evaluate(() => {
    const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    // Each nav label's text must lie inside its own tab and must not run into the next tab's label.
    const textRect = el => { const r = document.createRange(); const ws = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let box = null, t = '';
      for (let n = ws.nextNode(); n; n = ws.nextNode()) { if (!n.textContent.trim() || n.parentElement.closest('b,svg')) continue; t += n.textContent.trim(); r.selectNodeContents(n); for (const q of r.getClientRects()) box = box ? { l: Math.min(box.l, q.left), r: Math.max(box.r, q.right), t: Math.min(box.t, q.top), b: Math.max(box.b, q.bottom) } : { l: q.left, r: q.right, t: q.top, b: q.bottom }; }
      return { t, box }; };
    const tabs = [...document.querySelectorAll('nav.tabs .tab')].filter(vis);
    const labels = tabs.map(t => ({ tab: t.getBoundingClientRect(), ...textRect(t) }));
    const nav = labels.map((x, i) => { const n = labels[i + 1]; const b = x.box; const clipped = !b || b.l < x.tab.left - 1 || b.r > x.tab.right + 1 || b.b > x.tab.bottom + 1 || b.r > innerWidth + 1 || b.l < -1 || (n && n.box && b.r > n.box.l + 1 && b.t < n.box.b && n.box.t < b.b);
      return { label: x.t, clipped, h: Math.round(x.tab.height) }; });
    // Buttons whose own text runs past them (cut by overflow) — e.g. the view switch.
    const clippedButtons = [...document.querySelectorAll('.page.on button')].filter(vis).filter(e => { const s = getComputedStyle(e); return (s.overflow !== 'visible' || s.overflowX !== 'visible') && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1); }).map(e => e.textContent.trim().slice(0, 12));
    const clamped = [...document.querySelectorAll('.page.on .name, .page.on .atk-nm-head')].filter(vis).filter(e => e.scrollHeight > e.clientHeight + 2 && getComputedStyle(e).overflow !== 'visible').map(e => e.textContent.trim().slice(0, 16));
    const cut = [...document.querySelectorAll('.page.on *, nav.tabs *')].filter(e => vis(e) && getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1).map(e => (e.className || e.tagName) + ':' + e.textContent.trim().slice(0, 16));
    const small = [...document.querySelectorAll('.page.on button, .page.on [role=button], .page.on select, .page.on input:not([type=hidden]), nav.tabs .tab')].filter(vis).filter(e => { const r = e.getBoundingClientRect(); const t = e.closest('label') || e; const lr = t.getBoundingClientRect(); return Math.max(r.height, lr.height) < 44; }).map(e => (e.id || e.className || e.tagName) + ':' + (e.textContent || e.value || '').trim().slice(0, 10));
    return { scroll: document.documentElement.scrollWidth - innerWidth, nav, cut, small, clippedButtons, clamped };
  });
}
for (const width of WIDTHS) test(`B-2 200% text at ${width}px: nav readable, names whole, no h-scroll, 44px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 800 });
  await open(page, { [KEY]: state() }); await page.evaluate(() => AtokoreJournal.ready);
  const out = {};
  for (const p of ['home', 'stock:cards', 'stock:list', 'stock:row', 'buy', 'premium']) {
    const [pg, view] = p.split(':');
    await go(page, pg); await page.waitForTimeout(150);
    if (view) { await page.evaluate(v => document.querySelector('[data-atk-view="' + v + '"]')?.click(), view); await page.waitForTimeout(150); }
    if (pg === 'buy') { const s = page.locator('#atkPrepSets summary').first(); if (await s.count()) await s.click().catch(() => {}); }
    await double(page); await page.waitForTimeout(80);
    out[p] = await measure(page);
    if (process.env.R61_SHOTS) await page.screenshot({ path: `${process.env.R61_SHOTS}/${info.project.name}-${width}-${p.replace(':', '-')}-text200.png`, fullPage: false });
  }
  console.log(JSON.stringify({ width, out }));
  for (const [p, m] of Object.entries(out)) {
    expect(m.scroll, p + ' horizontal scroll').toBeLessThanOrEqual(0);
    expect(m.nav.filter(n => n.clipped).map(n => n.label), p + ' nav labels clipped').toEqual([]);
    expect(m.cut, p + ' text cut with an ellipsis').toEqual([]);
    expect(m.small, p + ' controls under 44px').toEqual([]);
    expect(m.clippedButtons, p + ' button labels cut').toEqual([]);
    expect(m.clamped, p + ' names cut by a line limit').toEqual([]);
  }
});

// The free tool's weekday tabs (a separate page) at 200% text: one row of seven days, 44px, 土曜保育 kept, no h-scroll.
for (const width of WIDTHS) test(`B-2 free tool weekday tabs at 200% text, ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await page.goto('/drafts/atokore-tools-v51/hoikuen-mochimono/');
  await double(page);
  const r = await page.evaluate(() => { const tabs = [...document.querySelectorAll('#dayTabs [role=tab]')]; const rs = tabs.map(t => t.getBoundingClientRect());
    return { n: tabs.length, rows: new Set(rs.map(b => Math.round(b.top))).size, minH: Math.min(...rs.map(b => b.height)), cut: tabs.filter(t => t.scrollWidth > t.clientWidth + 1).map(t => t.textContent), scroll: document.documentElement.scrollWidth - innerWidth, labels: tabs.map(t => t.textContent.trim()) }; });
  console.log(JSON.stringify({ width, tool: r }));
  expect(r.n).toBe(7); expect(r.rows).toBe(1); expect(r.minH).toBeGreaterThanOrEqual(44); expect(r.scroll).toBeLessThanOrEqual(0); expect(r.cut).toEqual([]);
  await page.getByRole('tab', { name: '土', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'この子は土曜も登園する' })).toBeVisible();
});
