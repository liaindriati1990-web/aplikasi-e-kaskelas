/**
 * E-KasKelas Service Worker — cache aplikasi (app shell) agar tetap terbuka
 * saat sinyal kelas buruk. Panggilan ke Google Apps Script TIDAK pernah di-cache.
 * Naikkan CACHE_VERSION setiap kali ada pembaruan file frontend.
 */
const CACHE_VERSION = 'ekaskelas-shell-v4';
const SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './assets/icon.svg',
  './css/style.css',
  './js/config.js',
  './js/calculator.js',
  './js/api-error.js',
  './js/demo-engine.js',
  './js/api.js',
  './js/extra-tabs.js',
  './js/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(SHELL_FILES).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.hostname === 'script.google.com' || url.hostname.endsWith('googleusercontent.com')) return;

  const isSameOrigin = url.origin === self.location.origin;
  const isCdn = /(?:cdn\.tailwindcss\.com|unpkg\.com|cdn\.jsdelivr\.net|cdn\.sheetjs\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(
    url.hostname
  );
  if (!isSameOrigin && !isCdn) return;

  // Network-first untuk file aplikasi sendiri (selalu terbaru jika online), cache-first untuk CDN
  if (isSameOrigin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(req, copy)).catch(() => undefined);
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(req, copy)).catch(() => undefined);
          return res;
        })
    )
  );
});
