// Several apps share this origin (the production app at the site root and sandboxed trials in
// sub-directories). This worker therefore only touches its own directory and its own caches.
// Refreshed worker for the direct one-tap repeat-list stock-add release.
const CACHE_VERSION = 'atokore-pwa-v51.15';
const SCOPE_PATH = new URL(self.registration ? self.registration.scope : './', self.location.href).pathname;
const CACHE_PREFIX = 'atokore-shell:' + SCOPE_PATH + ':';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
// Receipt-reading models (about 24 MB) are kept in their own cache across app updates: their file names
// change when the models change, so a new release never re-downloads them needlessly.
const MODEL_PREFIX = 'atokore-ocr:' + SCOPE_PATH + ':';
const MODEL_CACHE = MODEL_PREFIX + 'ppocrv6-1';
const APP_SHELL = [
  './',
  './index.html',
  './final.css',
  './receipt-image-v49.js',
  './receipt-ppocr-v49.js',
  './receipt-ocr-lines-v49.js',
  './receipt-structure-v49.js',
  './receipt.js',
  './display.js',
  './zoom-guard-v51.js',
  './bulk.js',
  './history.js',
  './ui.js',
  './stability.js',
  './family.js',
  './baby-visuals.js',
  './atokore-theme.css',
  './atokore-redesign.js',
  './quick-add.css',
  './compact-add.css',
  './edit-after-add.css',
  './edit-after-add.js',
  './product-photos-v30.js',
  './product-photos-v30.css',
  './batch-review-v36.css',
  './household-sync-v37.css',
  './household-config-v37.js',
  './household-core-v37.js',
  './household-google-v40.js',
  './household-sync-v37.js',
  './receipt-v38.css',
  './receipt-match-v38.js',
  './onboarding-v39.js',
  './onboarding-v39.css',
  './polish-v44.js','./common-v45.js','./search-v48.js','./search-v48.css','./search-ui-v48.js','./stock-rules-v48.js','./stock-order-v48.js','./buy-duplicates-v48.js','./stock-v48.css','./insights-v45.js','./muse-v45.css', './polish-v44.css', './home-v43.js',
  './home-v43.css',
  './baby-kit-v17.js',
  './baby-food-catalog-v35.js',
  './baby-flow-v17.js',
  './baby-focus-v17.css',
  './add-clarity-v18.css',
  './p0-fixes-v19.css',
  './routine-catalog-v20.css',
  './routine-catalog-v20.js',
  './packing-checklist-v50.js',
  './units-v51.js',
  './stock-levels-v51.js',
  './stock-levels-ui-v51.js',
  './stock-badges-v51.js',
  './build-info-v51.js',
  './stock-levels-v51.css',
  './packing-shortage-v51.js',
  './family-prep-v51.js',
  './prep-sets-v51.js',
  './entitlements-v51.js',
  './assign-ui-v51.js',
  './notify-policy-v51.js',
  './family-trial-v51.js',
  './packing-checklist-v50.css',
  './storage-bootstrap-v19.js',
  './data-safety-v19.js',
  './local-journal-v51.js',
  './product-icons.js',
  './quick-add.js',
  './pwa.js',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/baby/diaper-bear-v24.webp',
  './icons/baby/wipes-bear-v24.webp',
  './icons/baby/milk-bear-v26.webp'
];

// Only files directly in this directory (plus icons/) belong to this app. Nested directories
// such as preview-*/ or atokore/ are other apps and must never be cached or answered here.
function ownsPath(pathname) {
  if (!pathname.startsWith(SCOPE_PATH)) return false;
  const rest = pathname.slice(SCOPE_PATH.length);
  return !rest.includes('/') || rest.startsWith('icons/') || /^ocr\/[^/]+$/.test(rest);
}

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      // Delete only this app's older shells; other apps' caches on the same origin are left alone.
      .then(keys => Promise.all(keys.filter(key => (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) || (key.startsWith(MODEL_PREFIX) && key !== MODEL_CACHE)).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function remember(request, response) {
  if (response && response.ok && response.type === 'basic') {
    const copy = response.clone();
    caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !ownsPath(url.pathname)) return;

  if (request.mode === 'navigate') {
    // Always try the network first and revalidate the HTTP cache (GitHub Pages sends max-age=600),
    // so a new release never keeps showing an old page.
    event.respondWith(
      fetch(new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' }))
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(SCOPE_PATH, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.open(CACHE_NAME).then(cache => cache.match(SCOPE_PATH).then(hit => hit || cache.match('./index.html'))))
    );
    return;
  }

  // Receipt-reading parts: served from their cache when present, otherwise from the network. The worker does
  // not store them: the page (receipt-ppocr-v49.js) stores each part only after its SHA-256 matched, waits for
  // the result and tells the person when it could not be stored (v49 2nd audit).
  if (/\/ocr\/[^/]+$/.test(url.pathname)) {
    event.respondWith(caches.open(MODEL_CACHE).then(cache => cache.match(request)).then(hit => hit || fetch(request)));
    return;
  }

  // Scripts and styles: network first (the exact URL incl. ?v= is the cache key), cache when offline.
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then(response => remember(request, response))
      .catch(() => caches.open(CACHE_NAME).then(cache => cache.match(request).then(hit => hit || cache.match(request, { ignoreSearch: true }))))
  );
});
