// Builds the v19 trial exactly like the Pages workflow, then serves it with no-cache headers.
// Layout mirrors GitHub Pages: /ig-public-assets/ (a production stand-in) and
// /ig-public-assets/preview-baby-v19/ (the sandboxed trial) share one origin.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const repo = path.resolve(__dirname, '../..');
const root = process.env.E2E_SITE_ROOT;
const port = Number(process.env.E2E_PORT || 4719);
if (!root) throw new Error('E2E_SITE_ROOT is required');

const site = path.join(root, 'ig-public-assets');
fs.rmSync(root, { recursive: true, force: true });
// Production stand-in: same app with production storage keys and no family sync network calls.
fs.mkdirSync(site, { recursive: true });
fs.cpSync(path.join(repo, 'atokore-live-v125'), site, { recursive: true });
fs.writeFileSync(path.join(site, 'family.js'), '/* e2e production stand-in: family sync disabled */\n');
// The actual production build does not load the trial's new sharing backend.
fs.writeFileSync(path.join(site, 'household-config-v37.js'), 'window.ATOKORE_HOUSEHOLD_CONFIG = null;\n');
execFileSync('python3', ['-B', '-I', path.join(repo, 'scripts/atokore/build-preview.py'), path.join(repo, 'atokore-live-v125'), path.join(site, 'preview-baby-v19'), '19'], { stdio: 'inherit' });
// v51 第12回 (local trial only): E2E_BUNDLE=chunks|single|inline serves the preview as the bundle prototype
// (scripts/atokore/bundle-proto.cjs) so the same tests run against it. Unset (the default, and CI): unchanged.
if (process.env.E2E_BUNDLE) {
  const preview = path.join(site, 'preview-baby-v19'), tmp = preview + '.bundle';
  execFileSync(process.execPath, [path.join(repo, 'scripts/atokore/bundle-proto.cjs'), preview, tmp, '--mode=' + process.env.E2E_BUNDLE, ...(process.env.E2E_BUNDLE_CSS === '1' ? ['--css=1'] : []), ...(process.env.E2E_ACORN ? ['--acorn=' + process.env.E2E_ACORN] : [])], { stdio: 'inherit' });
  fs.rmSync(preview, { recursive: true, force: true }); fs.renameSync(tmp, preview);
}

// Optional pinned old builds for migration tests on the same origin. They remain in their own SW scopes.
if (process.env.E2E_LEGACY_ROOT) {
  fs.cpSync(process.env.E2E_LEGACY_ROOT, path.join(root, 'legacy-r68'), { recursive: true });
}

// v51 第14回: the isolated drafts (free tools, demand validation mocks) at /drafts/, laid out like the
// repository so their relative links (e.g. the mock's ../../atokore-live-v125/family-prep-v51.js) work.
const drafts = path.join(root, 'drafts');
for (const dir of ['atokore-tools-v51', 'atokore-validation-v51']) fs.cpSync(path.join(repo, dir), path.join(drafts, dir), { recursive: true });
fs.mkdirSync(path.join(drafts, 'atokore-live-v125'), { recursive: true });
fs.copyFileSync(path.join(repo, 'atokore-live-v125/family-prep-v51.js'), path.join(drafts, 'atokore-live-v125/family-prep-v51.js'));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
// 第59回: a test can hold one script at the server, so the browser meets a really slow network (no request
// interception, which WebKit handled differently and left the load-delay tests unproven there).
// /__e2e/hold?file=NAME arms a hold for the next request whose path ends in /NAME; /__e2e/held?file=NAME answers 1
// once that request is waiting; /__e2e/release?file=NAME lets it (and the arming) go. Only this test server has it.
const holds = new Map();
function control(url, res) {
  const name = url.searchParams.get('file') || '';
  if (!/^[\w.-]+\.js$/.test(name)) { res.writeHead(400).end('bad file'); return; }
  const hold = holds.get(name);
  if (url.pathname === '/__e2e/hold') holds.set(name, { waiting: [] });
  else if (url.pathname === '/__e2e/held') { res.writeHead(200, { 'Cache-Control': 'no-store' }).end(hold && hold.waiting.length ? '1' : '0'); return; }
  else if (url.pathname === '/__e2e/release') { holds.delete(name); for (const go of hold ? hold.waiting : []) go(); }
  else { res.writeHead(404).end('not found'); return; }
  res.writeHead(200, { 'Cache-Control': 'no-store' }).end('ok');
}
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/__e2e/')) { control(url, res); return; }
  const hold = holds.get(url.pathname.split('/').pop());
  if (hold) { hold.waiting.push(() => { if (!res.destroyed) serve(req, res, url); }); return; }
  serve(req, res, url);
}).listen(port, '127.0.0.1', () => console.log(`e2e site on http://127.0.0.1:${port}/ig-public-assets/`));
function serve(req, res, url) {
  let file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404).end('not found'); return; }
  res.writeHead(200, { 'Content-Type': path.extname(file) === '.webp' ? 'image/webp' : types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}
