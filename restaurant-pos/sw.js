/* عامل الخدمة (service worker) — بيخلي الكاشير يفتح ويشتغل من غير نت بعد أول زيارة.
   أي تعديل في الملفات لازم معاه رفع رقم BUILD تحت عشان المتصفح ينزّل نسخة جديدة. */
var BUILD = "2026-12-29.1";
var CACHE = "restaurant-pos-" + BUILD;
var SCOPE = self.registration.scope;

var PRECACHE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./js/config.js",
  "./js/util.js",
  "./js/money.js",
  "./js/paymethods.js",
  "./js/supplierpaymethods.js",
  "./js/db.js",
  "./js/api.js",
  "./js/auth.js",
  "./js/router.js",
  "./js/receipt.js",
  "./js/print.js",
  "./js/main.js",
  "./js/views/setup.js",
  "./js/views/cashier.js",
  "./js/views/cart.js",
  "./js/views/inventory.js",
  "./js/views/reports.js",
  "./js/views/shift.js",
  "./js/views/audit.js",
  "./js/views/users.js",
  "./js/views/suppliers.js",
  "./js/views/customers.js",
  "./js/views/purchases.js",
  "./js/views/stock.js",
  "./js/views/settings.js",
  "./js/views/roles.js",
  "./js/views/promotions.js",
  "./js/views/extras.js",
  "./js/views/delivery.js",
  "./js/views/notifications.js",
  "./js/promo.js"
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
      return Promise.all(keys.filter(function(k){ return k.indexOf("pos-") === 0 && k !== CACHE; })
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

  // التنقل: الشبكة الأول (عشان أي نسخة جديدة تظهر فوراً)، ولو مفيش نت نرجع للكاش
  if(req.mode === "navigate"){
    e.respondWith(
      fetch(req, { cache: "no-cache" }).then(function(res){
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

  // الملفات: الشبكة الأول (عشان أي تعديل يظهر من أول تحديث للصفحة)،
  // ولو النت بطيء أكتر من ٣٫٥ ثانية أو مقطوع بنرجع للكاش.
  var cached = caches.match(req, { ignoreSearch: true });
  var net = fetch(req, { cache: "no-cache" }).then(function(res){
    if(res && res.status === 200){
      var copy = res.clone();
      caches.open(CACHE).then(function(c){ c.put(req, copy); });
    }
    return res;
  }).catch(function(){ return null; });
  var slow = new Promise(function(resolve){ setTimeout(function(){ resolve(null); }, 3500); });
  e.respondWith(
    Promise.race([net, slow]).then(function(res){
      if(res) return res;
      return cached.then(function(hit){ return hit || net; });
    })
  );
});
