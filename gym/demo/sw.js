/* عامل الخدمة — بيخلي السيستم يفتح من غير نت بعد أول زيارة.
   أي تعديل في الملفات لازم معاه رفع رقم BUILD. */
var BUILD = "2026-12-24.2-demo";
var CACHE = "gym-demo-" + BUILD;
var PRECACHE = ["./", "./index.html", "./manifest.webmanifest", "./css/app.css", "./js/config.js", "./js/screens.js", "./js/app.js"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(PRECACHE); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET") return;
  e.respondWith(fetch(e.request).then(function (res) {
    var copy = res.clone();
    caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    return res;
  }).catch(function () { return caches.match(e.request); }));
});
