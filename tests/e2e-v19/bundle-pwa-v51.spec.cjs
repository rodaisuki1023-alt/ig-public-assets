// v51 isolated bundle ordinary UI and PWA acceptance. No live services or real household data.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { APP, KEY, baseState, go } = require('./helpers.cjs');
const SITE = () => path.join(process.env.E2E_SITE_ROOT || '', 'ig-public-assets', 'preview-baby-v19');
const ready = page => page.waitForFunction(() => !!document.getElementById('bfNavAdd'), null, { timeout: 30000 });
async function waitForWorker(page) {
  return page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
    return reg.scope;
  });
}
// The stock card shows the kind (おむつ) as its own label and the rest of the name beside it, so the visible text is
// never the stored name in one piece. Judge the card by its accessible name, visibility and quantity instead.
async function expectStockCard(page, qty) {
  const card = page.locator('#stockList [data-stock-id="501"]');
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('aria-label', 'バンドル試験のおむつの詳細');
  await expect(card).toContainText(qty + '袋');
  return card;
}
const plusOn = card => card.locator('button.icon', { hasText: '＋' });
const savedQty = page => page.evaluate(k => (JSON.parse(localStorage.getItem(k) || '{}').items || []).find(x => x.id === 501)?.qty, KEY);
const seeded = () => baseState({ items: [{ id: 501, name: 'バンドル試験のおむつ', cat: 'ベビー', qty: 3, unit: '袋', place: '収納', expType: '期限なし', exp: '', usage: 0 }] });
test.describe('bundle (E2E_BUNDLE) PWA acceptance', () => {
  test.skip(!process.env.E2E_BUNDLE, 'runs only against the bundle prototype (E2E_BUNDLE=chunks)');
  test('missing chunk: fallback once, data retained, no loop, recovery after the chunk returns', async ({ browser }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, serviceWorkers: 'block' });
    try {
      const page = await ctx.newPage();
      await page.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, [KEY, JSON.stringify(seeded())]);
      const broken = /atk-chunk-3\.[0-9a-f]+\.js/;
      await page.route(broken, r => r.fulfill({ status: 404, body: 'gone' }));
      const navigations = [];
      page.on('framenavigated', f => { if (f === page.mainFrame()) navigations.push(new URL(f.url()).pathname); });
      await page.goto(APP + 'index.html');
      await page.waitForURL(/index-src\.html/);
      await ready(page);
      expect(await page.evaluate(() => items.map(x => x.name))).toEqual(['バンドル試験のおむつ']);
      await go(page, 'stock');
      // The fallback copy is usable, not only shown: one tap on ＋ is saved.
      await plusOn(await expectStockCard(page, 3)).click();
      await expectStockCard(page, 4);
      await expect.poll(() => savedQty(page)).toBe(4);
      expect(await page.evaluate(() => sessionStorage.getItem('atkBundleFallback'))).toBe('1');
      // A second explicit visit while the failure persists must not loop, and must not leave a half-built page
      // with no way out: it says so, keeps the data, and the way it offers leads to a usable stock screen.
      await page.goto(APP + 'index.html');
      const notice = page.locator('#atkBundleRecover');
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('端末内のデータはそのままです');
      expect(new URL(page.url()).pathname).toBe(APP + 'index.html');
      expect(navigations.filter(p => p.endsWith('index-src.html')).length).toBe(1);
      expect(await savedQty(page)).toBe(4);
      for (const control of [notice.getByRole('link', { name: '予備の画面で開く' }), notice.getByRole('button', { name: 'もう一度読み込む' })]) {
        const box = await control.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      await notice.getByRole('link', { name: '予備の画面で開く' }).click();
      await page.waitForURL(/index-src\.html/);
      await ready(page);
      await go(page, 'stock');
      await expectStockCard(page, 4);
      // Once the file is available again, the bundled app must recover with the same data.
      await page.unroute(broken);
      await page.goto(APP + 'index.html');
      await ready(page);
      await go(page, 'stock');
      await expectStockCard(page, 4);
      expect(await page.evaluate(() => items.map(x => [x.name, x.qty]))).toEqual([['バンドル試験のおむつ', 4]]);
    } finally { await ctx.close(); }
  });
  test('an update replaces worker, cache and chunk together; the app then starts offline from the new shell', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'cache inspection and offline service-worker start are checked in Chromium (WebKit: unverified)');
    const dir = SITE(), files = ['index.html', 'service-worker.js'];
    const backup = Object.fromEntries(files.map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
    const oldChunk = backup['index.html'].match(/atk-chunk-4\.[0-9a-f]+\.js/)[0], newChunk = 'atk-chunk-4.0123456789.js';
    const oldVersion = backup['service-worker.js'].match(/const CACHE_VERSION = '([^']+)'/)[1], newVersion = oldVersion + '-r18update';
    try {
      await page.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, [KEY, JSON.stringify(seeded())]);
      await page.goto(APP);
      await ready(page);
      await waitForWorker(page);
      const before = await page.evaluate(() => caches.keys());
      expect(before.some(k => k.endsWith(':' + oldVersion))).toBe(true);
      fs.writeFileSync(path.join(dir, newChunk), fs.readFileSync(path.join(dir, oldChunk), 'utf8') + '\n;window.__atkBuildMark="new";\n');
      fs.writeFileSync(path.join(dir, 'index.html'), backup['index.html'].split(oldChunk).join(newChunk));
      fs.writeFileSync(path.join(dir, 'service-worker.js'), backup['service-worker.js'].split(oldChunk).join(newChunk).replace("'" + oldVersion + "'", "'" + newVersion + "'"));
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
      await expect.poll(() => page.evaluate(v => caches.keys().then(keys => keys.some(k => k.endsWith(':' + v))), newVersion), { timeout: 20000 }).toBe(true);
      await expect.poll(() => page.evaluate(v => caches.keys().then(keys => keys.some(k => k.endsWith(':' + v))), oldVersion), { timeout: 20000 }).toBe(false);
      const requested = [];
      page.on('request', r => { if (/atk-chunk-4\./.test(r.url())) requested.push(new URL(r.url()).pathname.split('/').pop()); });
      await page.reload();
      await ready(page);
      expect(await page.evaluate(() => window.__atkBuildMark)).toBe('new');
      const scripts = await page.evaluate(() => [...document.scripts].map(s => s.getAttribute('src') || '').filter(s => /atk-chunk-/.test(s)));
      expect(scripts.some(s => s.includes(newChunk))).toBe(true);
      expect(scripts.some(s => s.includes(oldChunk))).toBe(false);
      expect(requested).not.toContain(oldChunk);
      const shell = await page.evaluate(async v => { const n = (await caches.keys()).find(k => k.endsWith(':' + v)); return (await (await caches.open(n)).keys()).map(r => new URL(r.url).pathname.split('/').pop()); }, newVersion);
      expect(shell).toContain(newChunk);
      expect(shell).not.toContain(oldChunk);
      expect(await page.evaluate(() => items.map(x => x.name))).toEqual(['バンドル試験のおむつ']);
      await context.setOffline(true);
      await page.reload();
      await ready(page);
      expect(await page.evaluate(() => window.__atkBuildMark)).toBe('new');
      expect(await page.evaluate(() => items.map(x => x.name))).toEqual(['バンドル試験のおむつ']);
    } finally {
      await context.setOffline(false);
      for (const f of files) fs.writeFileSync(path.join(dir, f), backup[f]);
      fs.rmSync(path.join(dir, newChunk), { force: true });
    }
  });
});
