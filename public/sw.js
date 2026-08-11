// 工作台 Service Worker：缓存应用外壳，接口走网络
const CACHE = 'wb-cache-v1';
const ASSETS = [
  '/', '/index.html', '/app.js', '/styles.css',
  '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS).catch(() => {})).then(() => {})
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) =>
      Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;       // 跨域不处理
  if (e.request.method !== 'GET') return;                 // 仅缓存 GET
  if (url.pathname.startsWith('/api/')) return;            // 接口：始终走网络，保证数据实时

  if (e.request.mode === 'navigate') {
    // 导航：网络优先，离线时回退到缓存的壳
    e.respondWith(fetch(e.request).catch(() => caches.match('/index.html')));
    return;
  }
  // 静态资源：缓存优先，后台更新
  e.respondWith(
    caches.match(e.request).then((cached) => {
      const net = fetch(e.request).then((resp) => {
        const cp = resp.clone();
        caches.open(CACHE).then((c) => c.put(e.request, cp));
        return resp;
      }).catch(() => cached);
      return cached || net;
    })
  );
});
