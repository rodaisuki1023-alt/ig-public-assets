#!/usr/bin/env node
/* v51 第18回 (local, nothing is published): turns the two free SEO tool drafts into a publish-ready copy for one
 * base URL, once publishing is approved. The drafts stay noindex in the repository; only the copy is indexable.
 *
 * Usage: node scripts/atokore/build-tools-public.cjs <https base URL ending with /> <out-dir> [--date=YYYY-MM-DD] [--app-url=https://app.example.org/]
 *
 * Output: hoikuen-mochimono/, omutsu-nokori/ and (第29回) odekake-mochimono/ (index, follow; canonical; og:*), the
 * shared scripts, sitemap.xml with those URLs, robots.txt pointing at it. The older combined draft (index.html: diaper, milk
 * and checklist on one page) is copied as a noindex hub so the milk link keeps working without competing pages.
 * The demand validation mocks are never included. Refuses (exit 1) on http, a missing trailing slash, an external
 * script or stylesheet, or a page whose draft markers are not found.
 */
const fs = require('node:fs');
const path = require('node:path');

const { freshOut } = require('./out-guard.cjs');
const SRC = path.join(__dirname, '..', '..', 'atokore-tools-v51');
const PAGES = ['hoikuen-mochimono/', 'omutsu-nokori/', 'odekake-mochimono/', 'milk-nokori/', 'kyoudai-junbi/'];   // 第29回 outing; 第32回 milk, siblings
const SHARED = ['tools-calc-v51.js', 'tools-list-v51.js', 'tools-outing-v51.js', 'tools-siblings-v51.js', 'tools-store-v51.js'];   // 第35回: + input storage
const crypto = require('node:crypto');
// Security headers for every file (Cloudflare _headers); the CSP is set per page with the hashes of its inline script.
const SECURITY = ['X-Content-Type-Options: nosniff', 'Referrer-Policy: strict-origin-when-cross-origin', 'X-Frame-Options: DENY',
  'Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()'];
const CSP = hashes => ["default-src 'self'", "script-src 'self' " + hashes.join(' '), "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
  "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src 'none'"].join('; ');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function build(base, out, date, {operator, privacyUrl, appUrl} = {}) {
  const problems = [];
  let url, privacy;
  try { url = new URL(base); } catch (_) {}
  try { privacy = new URL(privacyUrl); } catch (_) {}
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !base.endsWith('/')) problems.push('base URL must be an HTTPS directory URL without credentials, query or fragment');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date) problems.push('date must be a valid YYYY-MM-DD');
  if (typeof operator !== 'string' || !operator.trim() || operator.trim().length > 60 || /[\r\n]|https?:|@|未定|TODO|example|サンプル/i.test(operator)) problems.push('confirmed operator display is required');
  if (!privacy || privacy.protocol !== 'https:' || privacy.username || privacy.password || privacy.search || privacy.hash || !url || privacy.origin !== url.origin) problems.push('confirmed same-origin HTTPS privacy policy URL is required');
  let app;
  if (appUrl !== undefined) {
    try { app = new URL(appUrl); } catch (_) {}
    if (!app || app.protocol !== 'https:' || app.username || app.password || app.search || app.hash) problems.push('app URL must be HTTPS without credentials, query or fragment');
  }
  if (problems.length) return { problems };
  const staged = new Map();
  for (const f of SHARED) staged.set(f, fs.readFileSync(path.join(SRC, f)));
  const urls = [];
  for (const p of PAGES) {
    let html = fs.readFileSync(path.join(SRC, p, 'index.html'), 'utf8');
    if (/<script[^>]+src=["']https?:|<link[^>]+href=["']https?:/i.test(html)) problems.push(p + ': external script or stylesheet');
    const robots = '<meta name="robots" content="noindex,nofollow">';
    if (!html.includes(robots)) problems.push(p + ': draft robots meta not found');
    const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1], desc = (html.match(/<meta name="description" content="([^"]*)">/) || [])[1];
    if (!title || !desc) problems.push(p + ': title or description missing');
    const url = base + p;
    html = html.replace(/<!-- DRAFT[\s\S]*?-->\n?/, '')
      .replace(robots, '<meta name="robots" content="index,follow">\n<link rel="canonical" href="' + esc(url) + '">\n' +
        '<meta property="og:type" content="website">\n<meta property="og:url" content="' + esc(url) + '">\n' +
        '<meta property="og:title" content="' + esc(title || '') + '">\n<meta property="og:description" content="' + esc(desc || '') + '">');
    // The drafts stay link-free; only the local build with an explicit destination adds a link.
    if (app) {
      const section = /<section[^>]*aria-labelledby="sApp">[\s\S]*?<\/section>/g;
      if ([...html.matchAll(section)].length !== 1) problems.push(p + ': app section missing or ambiguous');
      else html = html.replace(section, block => block.replace('（公開準備中）', '')
        .replace('</section>', '<p><a style="display:inline-flex;align-items:center;min-width:44px;min-height:44px" href="' + esc(app.href) + '">あとこれを開く</a></p>\n</section>'));
    }
    if (!html.includes('</body>')) problems.push(p + ': closing body missing');
    html = html.replace('</body>', '<footer><p>運営：' + esc(operator.trim()) + '</p><p><a style="display:inline-block;min-height:44px;line-height:44px" href="' + esc(privacy.href) + '">プライバシーポリシー・お問い合わせ</a></p></footer>\n</body>');
    staged.set(p + 'index.html', html);
    urls.push(url);
  }
  // The combined older draft stays a noindex hub (its milk calculator is linked from the diaper page).
  staged.set('index.html', fs.readFileSync(path.join(SRC, 'index.html')));
  staged.set('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(u => '  <url><loc>' + esc(u) + '</loc><lastmod>' + date + '</lastmod></url>').join('\n') + '\n</urlset>\n');
  staged.set('robots.txt', 'User-agent: *\nAllow: /\nSitemap: ' + base + 'sitemap.xml\n');
  // 第30回: ready for Cloudflare Workers static assets (free, unlimited static requests; no Worker script runs, so no
  // request quota is used). Nothing is deployed by this builder. Each page gets a CSP that allows only its own inline
  // script (by hash) and same-origin files, sends nothing anywhere (connect-src 'none') and cannot be framed.
  const hash = t => "'sha256-" + crypto.createHash('sha256').update(t, 'utf8').digest('base64') + "'";
  const rules = [];
  for (const [name, value] of staged) {
    if (!name.endsWith('index.html')) continue;
    const scripts = [...String(value).matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => hash(m[1]));
    const route = '/' + (name === 'index.html' ? '' : name.slice(0, -'index.html'.length));
    rules.push(route + '\n  Content-Security-Policy: ' + CSP(scripts));
  }
  staged.set('_headers', '/*\n' + SECURITY.map(h => '  ' + h).join('\n') + '\n' + rules.join('\n') + '\n/*.js\n  Cache-Control: public, max-age=3600\n');
  staged.set('.assetsignore', 'wrangler.jsonc\nBUILD-LOCAL-ONLY.json\n.assetsignore\n');
  staged.set('wrangler.jsonc', JSON.stringify({ name: 'atokore-tools', compatibility_date: '2026-11-01', workers_dev: true, preview_urls: false,
    assets: { directory: '.', html_handling: 'auto-trailing-slash', not_found_handling: 'none' }, observability: { enabled: false } }, null, 2) + '\n');
  if (problems.length) return { problems };
  // S20 fresh output guard, S19 full prevalidation and local-only marker.
  let target;
  try {
    target = freshOut(out, [SRC]);
    if (target.problems.length) return {problems:target.problems};
    for (const [name, value] of staged) {
      const p = path.join(target.work, name);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, value, { flag: 'wx' });
    }
    fs.writeFileSync(path.join(target.work, 'BUILD-LOCAL-ONLY.json'), JSON.stringify({ base, date, operator, privacyUrl: privacy.href, ...(app ? {appUrl:app.href} : {}), note: 'Local candidate; publication not authorized' }), {flag:'wx'});
    // Recheck before final rename; no existing directory may be overwritten.
    try { fs.lstatSync(out); throw Error('output already exists'); } catch(e) { if(e.code !== 'ENOENT') throw e; }
    target.commit();
  } catch (e) { if(target?.abort) target.abort(); return { problems: ['output failed; do not deploy: ' + e.message] }; }
  return { problems, urls };
}

if (require.main === module) {
  const args = process.argv.slice(2), date = (args.find(a => a.startsWith('--date=')) || '').slice(7) || new Date().toISOString().slice(0, 10);
  const [base, out] = args.filter(a => !a.startsWith('--'));
  if (!base || !out) { console.error('usage: build-tools-public.cjs <https base URL/> <out-dir> [--date=YYYY-MM-DD] [--app-url=https://app.example.org/]'); process.exit(2); }
  const option = name => (args.find(a => a.startsWith('--'+name+'=')) || '').slice(name.length+3);
  const appUrl = args.some(a => a.startsWith('--app-url=')) ? option('app-url') : undefined;
  const r = build(base, out, date, {operator:option('operator'), privacyUrl:option('privacy-url'), appUrl});
  console.log(JSON.stringify(r, null, 1));
  if (r.problems.length) process.exit(1);
}
module.exports = { build, PAGES };
