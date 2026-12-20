/* عامل الخدمة (service worker) — بيخلي الكاشير يفتح ويشتغل من غير نت بعد أول زيارة.
   أي تعديل في الملفات لازم معاه رفع رقم BUILD تحت عشان المتصفح ينزّل نسخة جديدة. */
var BUILD = "2026-12-20.22";
var CACHE = "style-" + BUILD;
var SCOPE = self.registration.scope;

var PRECACHE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./fonts/fonts.css",
  "./fonts/plex-arabic-400.woff2",
  "./fonts/plex-arabic-500.woff2",
  "./fonts/plex-arabic-600.woff2",
  "./fonts/plex-arabic-700.woff2",
  "./fonts/plex-latin-400.woff2",
  "./fonts/plex-latin-500.woff2",
  "./fonts/plex-latin-600.woff2",
  "./fonts/plex-latin-700.woff2",
  "./js/api.js",
  "./js/auth.js",
  "./js/clothing.js",
  "./js/cloud.js",
  "./js/config.js",
  "./js/db.js",
  "./js/main.js",
  "./js/money.js",
  "./js/print.js",
  "./js/promo.js",
  "./js/receipt.js",
  "./js/router.js",
  "./js/util.js",
  "./js/views/audit.js",
  "./js/views/cart.js",
  "./js/views/cashier.js",
  "./js/views/customers.js",
  "./js/views/import.js",
  "./js/views/instalments.js",
  "./js/views/items.js",
  "./js/views/labels.js",
  "./js/views/promotions.js",
  "./js/views/receive.js",
  "./js/views/reports.js",
  "./js/views/reservations.js",
  "./js/views/roles.js",
  "./js/views/season.js",
  "./js/views/settings.js",
  "./js/views/setup.js",
  "./js/views/shift.js",
  "./js/views/stock.js",
  "./js/views/users.js"
];

self.addEventListener("install", function(e){
  e.waitUntil(
    caches.open(CACHE).then(function(c){
      // كل ملف بيتنزّل من الشبكة مباشرة (cache:reload) عشان كاش المتصفح مايرجّعش نسخة قديمة
      return Promise.all(PRECACHE.map(function(u){
        var href = new URL(u, SCOPE).href;
        return fetch(href, { cache: "reload" }).then(function(res){
          if(res && res.status === 200) return c.put(href, res);
        }).catch(function(){});
      }));
    }).then(function(){ return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.filter(function(k){ return k.indexOf("style-") === 0 && k !== CACHE; })
        .map(function(k){ return caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener("message", function(e){
  if(e.data === "skip-waiting") self.skipWaiting();
});

self.addEventListener("fetch", function(e){
  var req = e.request;
  if(req.method !== "GET") return;
  var url = new URL(req.url);
  if(url.origin !== location.origin) return;          // Supabase وأي خدمة خارجية: الشبكة مباشرة
  if(url.href.indexOf(SCOPE) !== 0) return;           // برّه نطاق الكاشير
  if(url.pathname.indexOf(new URL("./trial/", SCOPE).pathname) === 0) return;  // التجربة مش جزء من الكاشير: لا كاش ولا بديل أوفلاين

  // التنقل: الشبكة الأول (عشان أي نسخة جديدة تظهر فوراً)، ولو مفيش نت نرجع للكاش
  if(req.mode === "navigate"){
    e.respondWith(
      fetch(req).then(function(res){
        var copy = res.clone();
        caches.open(CACHE).then(function(c){ c.put(new URL("./index.html", SCOPE).href, copy); });
        return res;
      }).catch(function(){
        return caches.match(new URL("./index.html", SCOPE).href).then(function(r){
          return r || caches.match(req);
        });
      })
    );
    return;
  }

  // الملفات: الشبكة الأول (عشان أي تحديث يظهر فوراً)، والكاش بديل وقت انقطاع النت
  e.respondWith(
    fetch(req).then(function(res){
      if(res && res.status === 200){
        var copy = res.clone();
        caches.open(CACHE).then(function(c){ c.put(req, copy); });
      }
      return res;
    }).catch(function(){
      return caches.match(req, { ignoreSearch: true });
    })
  );
});
