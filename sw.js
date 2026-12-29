'use strict';

const CACHE_PREFIX = 'gaming-tycoon-';
const CACHE_NAME = `${CACHE_PREFIX}v2`;

const PRECACHE_FILES = [
  './index.html',
  './manifest.json',
  './privacy-policy.html',
  './icon-192.png',
  './icon-512.png'
];

const MIME_ALLOWLIST = {
  '.html': ['text/html'],
  '.json': ['application/json', 'application/manifest+json'],
  '.png': ['image/png']
};

function getScopeInfo() {
  const scopeUrl = new URL(self.registration.scope);
  const indexUrl = new URL('./index.html', scopeUrl).href;
  const privacyUrl = new URL('./privacy-policy.html', scopeUrl).href;
  const allowedPaths = new Map();

  for (const file of PRECACHE_FILES) {
    const resolved = new URL(file, scopeUrl);
    allowedPaths.set(resolved.pathname, resolved.href);
  }
  allowedPaths.set(scopeUrl.pathname, indexUrl);

  return { scopeUrl, indexUrl, privacyUrl, allowedPaths };
}

function getExpectedMimes(pathname) {
  for (const [ext, mimes] of Object.entries(MIME_ALLOWLIST)) {
    if (pathname.endsWith(ext)) return mimes;
  }
  return ['text/html'];
}

function isValidResponse(response, expectedMimes) {
  if (!response) return false;
  if (!response.ok || response.status !== 200) return false;
  if (response.type !== 'basic' || response.redirected) return false;

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  return expectedMimes.some((mime) => contentType.includes(mime));
}

self.addEventListener('install', (event) => {
  const { scopeUrl } = getScopeInfo();

  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        PRECACHE_FILES.map(async (file) => {
          const url = new URL(file, scopeUrl).href;
          const request = new Request(url, { cache: 'reload', credentials: 'same-origin' });
          const response = await fetch(request);
          const expected = getExpectedMimes(new URL(url).pathname);

          if (!isValidResponse(response, expected)) {
            throw new Error(`Invalid precache response for ${file}`);
          }
          await cache.put(url, response);
        })
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const { scopeUrl, indexUrl, privacyUrl, allowedPaths } = getScopeInfo();

  const isLocalhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !isLocalhost) return;

  if (url.origin !== scopeUrl.origin) return;
  if (!url.pathname.startsWith(scopeUrl.pathname)) return;
  if (url.pathname.includes('/.well-known/')) return;

  if (request.mode === 'navigate') {
    const isPrivacy = url.pathname === new URL(privacyUrl).pathname;
    const targetCacheUrl = isPrivacy ? privacyUrl : indexUrl;

    event.respondWith(
      fetch(new Request(targetCacheUrl, { credentials: 'same-origin' }))
        .then((response) => {
          if (isValidResponse(response, ['text/html'])) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(targetCacheUrl, copy));
            return response;
          }
          return caches.match(targetCacheUrl).then((cached) => cached || response);
        })
        .catch(() => caches.match(targetCacheUrl))
    );
    return;
  }

  const canonicalUrl = allowedPaths.get(url.pathname);
  if (!canonicalUrl) return;

  const expectedMimes = getExpectedMimes(new URL(canonicalUrl).pathname);

  event.respondWith(
    caches.match(canonicalUrl).then((cached) => {
      if (cached) return cached;

      return fetch(new Request(canonicalUrl, { credentials: 'same-origin' })).then((response) => {
        if (isValidResponse(response, expectedMimes)) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(canonicalUrl, copy));
        }
        return response;
      });
    })
  );
});
