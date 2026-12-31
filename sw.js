// sw.js: keeps a full copy of the app on the device. Raise VERSION whenever any file changes.
const VERSION = '1.0.0';
const CACHE = `eyeline-${VERSION}`;
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'db.js', 'camera.js', 'prompter.js', 'manifest.json', 'fonts/lexend.woff2',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith('eyeline-') && key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', (event) => { if (event.data === 'activate') self.skipWaiting(); });

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const saved = await cache.match(request, { ignoreSearch: true });
    if (saved) return saved;
    try {
      return await fetch(request);
    } catch (error) {
      if (request.mode === 'navigate') return cache.match('index.html');
      throw error;
    }
  }));
});
