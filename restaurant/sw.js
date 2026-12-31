'use strict';
/* كاشير المطاعم — Service Worker v2026-12-31.10
   الهدف: فتح فوري أوفلاين لصفحة الكاشير وصفحة العميل كل واحدة لوحدها،
   من غير ما نكاش أي API أبدًا (بيانات Supabase دايمًا من الشبكة). */
const BUILD = '2026-12-31.10';
const CACHE = 'restaurant-' + BUILD;
const PRECACHE = [
  './',
  './index.html',
  './order/',
  './order/index.html',
  './css/app.css?v=' + BUILD,
  './js/config.js?v=' + BUILD,
  './js/app.js?v=' + BUILD,
  './manifest.webmanifest'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.allSettled(PRECACHE.map(url => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k.startsWith('restaurant-') && k !== CACHE)
            .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function networkWithTimeout(request, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(request).then(
      res => { clearTimeout(timer); resolve(res); },
      err => { clearTimeout(timer); reject(err); }
    );
  });
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; /* Supabase وأي API خارجي: شبكة بس */
  const scopePath = new URL('./', self.location.href).pathname;
  if (!url.pathname.startsWith(scopePath)) return; /* بره restaurant/ ما نلمسوش */
  if (url.pathname.includes('/rest/v1/')) return; /* لا كاش API أبدًا */

  /* تنقل الصفحات: شبكة أولًا بمهلة قصيرة، وبعدين كاش حسب المسار
     عشان order/ ما تفتحش الكاشير أوفلاين والعكس */
  if (request.mode === 'navigate') {
    const isOrder = url.pathname.includes('/order/') || url.pathname.endsWith('/order');
    const fallback = isOrder ? './order/index.html' : './index.html';
    event.respondWith(
      networkWithTimeout(request, 3500)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(fallback, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(fallback, { ignoreSearch: true })
          .then(hit => hit || caches.match(isOrder ? './order/' : './', { ignoreSearch: true })))
    );
    return;
  }

  /* ملفات مرقمة بالإصدار (?v=): كاش أولًا لأنها ما بتتغيرش */
  if (url.searchParams.has('v')) {
    event.respondWith(
      caches.match(request).then(hit => hit || fetch(request).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
        return res;
      }))
    );
    return;
  }

  /* باقي الملفات الثابتة: كاش مع تحديث في الخلفية */
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then(hit => {
      const network = fetch(request).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || network;
    })
  );
});
