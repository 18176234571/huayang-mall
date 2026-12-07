/* 华阳自营商城 Service Worker：页面/脚本网络优先（保证更新即时生效），图片缓存优先，接口不缓存 */
const VER = 'hy-v4';
const SHELL = [
  '/',
  '/css/store.css',
  '/js/store.js',
  '/js/vendor/qrcode.js',
  '/manifest.webmanifest',
  '/images/icon-192.png',
  '/images/icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VER).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin') || url.pathname.startsWith('/sales') || url.pathname.startsWith('/driver')) return;

  const networkFirst = req.mode === 'navigate' || ['script', 'style', 'document'].includes(req.destination);

  if (networkFirst) {
    // 先取网络，成功就顺手更新缓存；断网才用缓存兜底
    e.respondWith(
      fetch(req).then(res => {
        if (res && res.ok) caches.open(VER).then(c => c.put(req, res.clone()));
        return res;
      }).catch(() => caches.match(req).then(hit => hit || caches.match('/')))
    );
    return;
  }

  // 图片等资源：缓存优先，后台静默更新
  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if (res && res.ok) caches.open(VER).then(c => c.put(req, res.clone()));
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});