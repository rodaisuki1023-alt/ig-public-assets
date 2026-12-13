// v51 第18回 → 第21回: the publish-ready copy of the free tools (built locally; nothing is published).
// 第21回: the s19 strict URL/date/operator checks and local-only marker (統括の統合候補) merged with the s20 cases.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { build } = require('../scripts/atokore/build-tools-public.cjs');
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atk-tools-public-')), 'candidate');   // a new folder each time
const opts = { operator: '検証用運営者', privacyUrl: 'https://example.org/privacy/' };

test('the copy is indexable with canonical, og:url, the operator and a same-origin privacy link; the drafts stay noindex', () => {
  const out = tmp(), base = 'https://example.org/tools/';
  const r = build(base, out, '2026-12-01', opts);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.urls, ['hoikuen-mochimono/', 'omutsu-nokori/', 'odekake-mochimono/', 'milk-nokori/', 'kyoudai-junbi/'].map(p => base + p));   // 第29回 outing; 第32回 milk, siblings
  for (const p of ['hoikuen-mochimono', 'omutsu-nokori', 'odekake-mochimono', 'milk-nokori', 'kyoudai-junbi']) {
    const html = fs.readFileSync(path.join(out, p, 'index.html'), 'utf8');
    assert.match(html, /<meta name="robots" content="index,follow">/);
    assert.match(html, new RegExp('<link rel="canonical" href="' + base + p + '/">'));
    assert.match(html, new RegExp('<meta property="og:url" content="' + base + p + '/">'));
    assert.match(html, /<meta property="og:title" content="[^"]+">/);
    assert.match(html, /<footer><p>運営：検証用運営者<\/p><p><a style="display:inline-block;min-height:44px;line-height:44px" href="https:\/\/example.org\/privacy\/">プライバシーポリシー・お問い合わせ<\/a><\/p><\/footer>\n<\/body>/);
    assert.doesNotMatch(html, /noindex|DRAFT/);
    const draft = fs.readFileSync(path.join(__dirname, '..', 'atokore-tools-v51', p, 'index.html'), 'utf8');
    assert.match(draft, /<meta name="robots" content="noindex,nofollow">/, 'the repository draft is unchanged');
    assert.doesNotMatch(draft, /運営：/);
  }
  assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /noindex,nofollow/, 'the combined older draft stays a noindex hub');
  const sitemap = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8');
  assert.equal((sitemap.match(/<loc>/g) || []).length, 5);
  assert.match(sitemap, /<lastmod>2026-12-01<\/lastmod>/);
  assert.equal(fs.readFileSync(path.join(out, 'robots.txt'), 'utf8'), 'User-agent: *\nAllow: /\nSitemap: ' + base + 'sitemap.xml\n');
  assert.ok(['tools-calc-v51.js', 'tools-list-v51.js', 'tools-outing-v51.js', 'tools-siblings-v51.js', 'tools-store-v51.js'].every(f => fs.existsSync(path.join(out, f))));
  assert.ok(!fs.existsSync(path.join(out, 'junbi')) && !fs.readdirSync(out).some(f => /validation/.test(f)), 'no validation mock is included');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'BUILD-LOCAL-ONLY.json'), 'utf8')).note, 'Local candidate; publication not authorized');
  assert.deepEqual(fs.readdirSync(path.dirname(out)), ['candidate'], 'no work folder is left next to it');
});

test('refuses unsafe URLs, bad dates and missing or placeholder operator details; a refused build leaves nothing', () => {
  for (const [base, date, o] of [
    ['http://example.org/', '2026-12-01', opts], ['https://example.org/tools', '2026-12-01', opts], ['https://example.org/', '12/01', opts],
    ['https://example.org/tools/', '2026-02-30', opts], ['https://user:pass@example.org/tools/', '2026-12-01', opts], ['https://example.org/tools/?x=1', '2026-12-01', opts],
    ['https://example.org/', '2026-12-01', { ...opts, operator: '' }], ['https://example.org/', '2026-12-01', { ...opts, operator: '運営者名（未定）' }],
    ['https://example.org/', '2026-12-01', { ...opts, operator: 'me@example.org' }], ['https://example.org/', '2026-12-01', { ...opts, operator: '運営\n者' }],
    ['https://example.org/', '2026-12-01', { ...opts, privacyUrl: '' }], ['https://example.org/', '2026-12-01', { ...opts, privacyUrl: 'https://other.example.net/privacy' }],
    ['https://example.org/', '2026-12-01', { ...opts, privacyUrl: 'http://example.org/privacy' }], ['https://example.org/', '2026-12-01', undefined],
  ]) {
    const out = tmp();
    assert.ok(build(base, out, date, o).problems.length, JSON.stringify([base, date, o]));
    assert.deepEqual(fs.readdirSync(path.dirname(out)), [], 'a refused build leaves nothing');
  }
});

test('never deletes or overwrites: an existing folder or a folder inside the repository is refused untouched', () => {
  const out = tmp(); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'keep.txt'), 'keep');
  assert.match(build('https://example.org/tools/', out, '2026-12-01', opts).problems.join(), /already exists/);
  assert.equal(fs.readFileSync(path.join(out, 'keep.txt'), 'utf8'), 'keep');
  assert.deepEqual(fs.readdirSync(out), ['keep.txt']);
  const inRepo = path.join(__dirname, '..', 'round21-forbidden-output');
  assert.match(build('https://example.org/tools/', inRepo, '2026-12-01', opts).problems.join(), /outside the repository/);
  assert.equal(fs.existsSync(inRepo), false);
});

// 第30回: ready for Cloudflare Workers static assets (nothing is deployed): security headers, a CSP per page that allows
// only that page's inline script by hash, an assets-only config with no Worker script, and the build files kept out.
test('Cloudflare static assets: _headers with a per-page CSP hash, assets-only wrangler.jsonc, build files ignored', () => {
  const crypto = require('node:crypto');
  const out = tmp(), base = 'https://example.org/tools/';
  assert.deepEqual(build(base, out, '2026-12-01', { ...opts, operator: 'あとこれ運営事務局' }).problems, []);
  const headers = fs.readFileSync(path.join(out, '_headers'), 'utf8');
  assert.match(headers, /^\/\*\n  X-Content-Type-Options: nosniff\n/);
  for (const p of ['hoikuen-mochimono', 'omutsu-nokori', 'odekake-mochimono', 'milk-nokori', 'kyoudai-junbi']) {
    const html = fs.readFileSync(path.join(out, p, 'index.html'), 'utf8');
    assert.match(html, /<p>運営：あとこれ運営事務局<\/p>/);
    // 第32回: one valid JSON-LD block (WebApplication, free, Japanese); not an executed script, so the CSP does not list it.
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
    assert.equal(ld.length, 1, p); assert.equal(ld[0]['@type'], 'WebApplication'); assert.equal(ld[0].offers.price, '0'); assert.equal(ld[0].inLanguage, 'ja'); assert.equal(ld[0].isAccessibleForFree, true);
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => "'sha256-" + crypto.createHash('sha256').update(m[1]).digest('base64') + "'");
    assert.equal(inline.length, 1, p);
    const rule = headers.split('\n').findIndex(l => l === '/' + p + '/');
    assert.ok(rule > 0, p);
    const csp = headers.split('\n')[rule + 1];
    assert.ok(csp.includes(inline[0]), p + ': the CSP allows exactly its own inline script');
    assert.match(csp, /connect-src 'none'/); assert.match(csp, /frame-ancestors 'none'/); assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
  }
  assert.ok(headers.split('\n').filter(l => /^\S/.test(l)).length <= 100, 'within the 100-rule limit');
  const cfg = JSON.parse(fs.readFileSync(path.join(out, 'wrangler.jsonc'), 'utf8'));
  assert.equal(cfg.main, undefined, 'assets only: no Worker script, so no request quota is used');
  assert.deepEqual(cfg.assets, { directory: '.', html_handling: 'auto-trailing-slash', not_found_handling: 'none' });
  assert.equal(cfg.preview_urls, false);
  assert.deepEqual(fs.readFileSync(path.join(out, '.assetsignore'), 'utf8').trim().split('\n'), ['wrangler.jsonc', 'BUILD-LOCAL-ONLY.json', '.assetsignore']);
});


test('the optional app link is present once on each tool and omitted without an approved destination', () => {
  const base = 'https://example.org/tools/', appUrl = 'https://app.example.org/';
  const out = tmp(), defaultOut = tmp();
  assert.deepEqual(build(base, out, '2026-12-01', { ...opts, appUrl }).problems, []);
  assert.deepEqual(build(base, defaultOut, '2026-12-01', opts).problems, []);
  for (const page of ['hoikuen-mochimono','omutsu-nokori','odekake-mochimono','milk-nokori','kyoudai-junbi']) {
    const html = fs.readFileSync(path.join(out, page, 'index.html'), 'utf8');
    assert.equal(html.split('href="' + appUrl + '"').length - 1, 1);
    assert.match(html, /min-width:44px;min-height:44px" href="https:\/\/app\.example\.org\/"/);
    assert.doesNotMatch(fs.readFileSync(path.join(defaultOut, page, 'index.html'), 'utf8'), /あとこれを開く/);
  }
  for (const bad of ['', 'http://app.example.org/', 'https://u:p@app.example.org/', 'https://app.example.org/?draft=1', 'https://app.example.org/#draft']) {
    const rejected = tmp();
    assert.ok(build(base, rejected, '2026-12-01', { ...opts, appUrl:bad }).problems.length);
    assert.equal(fs.existsSync(rejected), false);
  }
});
