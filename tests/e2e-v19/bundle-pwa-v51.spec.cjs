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
      await expect(page.locator('#stockList [data-stock-id="501"]')).toContainText('バンドル試験のおむつ');
      expect(await page.evaluate(() => sessionStorage.getItem('atkBundleFallback'))).toBe('1');
      // A second explicit visit while the failure persists must not loop.
      // Check actual stock-screen usability, not merely the final URL.
      await page.goto(APP + 'index.html');
      await page.waitForTimeout(1500);
      expect(new URL(page.url()).pathname).toBe(APP + 'index.html');
      expect(navigations.filter(p => p.endsWith('index-src.html')).length).toBe(1);
      await ready(page);
      await go(page, 'stock');
      await expect(page.locator('#stockList [data-stock-id="501"]')).toContainText('バンドル試験のおむつ');
      // Once the file is available again, the bundled app must recover with the same data.
      await page.unroute(broken);
      await page.goto(APP + 'index.html');
      await ready(page);
      await go(page, 'stock');
      await expect(page.locator('#stockList [data-stock-id="501"]')).toContainText('バンドル試験のおむつ');
      expect(await page.evaluate(() => items.map(x => x.name))).toEqual(['バンドル試験のおむつ']);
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
      const shell = await page.evaluate(async v => { const n = (await caches.keys()).find(k => k.endsWith(':' + v)); return (await (await caches.open(n)).keys()).map(r => new URL(r.url()).pathname.split('/').pop()); }, newVersion);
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
