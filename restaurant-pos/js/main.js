import { flushOutbox, loadProducts } from "./api.js";
import { APP_VERSION, DEFAULT_CFG, S } from "./config.js";
import { dbAll, dbGet, dbPut, metaGet, openDB } from "./db.js";
import { calcTotals } from "./money.js";
import { renderAll, switchView } from "./router.js";
import { $, esc } from "./util.js";
import { addToCart } from "./views/cashier.js";
import { restoreRemember, startSession } from "./auth.js";

/* Escape يقفل أي شاشة فوق الكاشير (خصم/كمية/عميل/دفع/بحث/إضافة سريعة...)
   من غير ما يحتاج يدوس إلغاء. بنقفل اللي فوق بس، وبنرجع التركيز للباركود. */
document.addEventListener("keydown", function(e){
  if(e.key !== "Escape") return;
  var open = Array.prototype.slice.call(document.querySelectorAll(".modal-bg:not(.hidden)"));
  if(!open.length) return;
  e.preventDefault(); e.stopPropagation();
  var top = open[open.length - 1];
  top.classList.add("hidden");
  top.querySelectorAll(".panel-modal-card").forEach(function(c){ c.classList.add("hidden"); });
  document.querySelectorAll(".toggle-btn.open").forEach(function(b){ b.classList.remove("open"); });
  var si = document.getElementById("searchInput");
  if(si && document.body.classList.contains("view-pos-active")){ try{ si.focus(); }catch(err){} }
}, true);
import { showSetup, showStoreLogin } from "./views/setup.js";

/* ساعة الشريط العلوي: شغالة وبتعد بالثواني في كل التابات */
(function(){
  function tick(){
    var el = document.getElementById("topClock"); if(!el) return;
    el.textContent = "🕐 " + new Date().toLocaleTimeString("ar-EG-u-nu-latn", { hour:"2-digit", minute:"2-digit", second:"2-digit" });
  }
  tick(); setInterval(tick, 1000);
})();

/* ===== منع كارت «حفظ كلمة السر» / اقتراحات الدخول من كروم =====
   كروم كان بيطلّع قائمة بيانات الدخول المحفوظة (Manage passwords)
   عند التركيز في خانات البحث، لأنه بيخمّن إنها خانة اسم مستخدم.
   الحارس ده بيعلّم كل خانة بره فورم دخول المحل الحقيقي (#storeForm):
   autocomplete=off، وخانات كلمة السر/PIN بره الدخول one-time-code
   (كروم بيتجاهل off على خانات كلمة السر، وone-time-code بيمنع كارت الحفظ)،
   وخانات البحث type=search + name=q-… + علامات تجاهل مديري كلمات السر،
   وreadonly لحد أول تركيز/ضغطة عشان الاقتراح مايطلعش أصلاً — وبيتشال
   في نفس لحظة التركيز فالكتابة وقارئ الباركود مايتأثروش (خانة الباركود
   نفسها مش readonly). القيم المقصودة current/new-password وone-time-code
   بتفضل زي ما هي (تهيئة/استرجاع كلمة سر المحل). */
(function(){
  var KEEP = { "current-password": 1, "new-password": 1, "one-time-code": 1 };
  var SKIP = { hidden: 1, checkbox: 1, radio: 1, file: 1, submit: 1, button: 1, image: 1, reset: 1 };

  function armReadonly(el){
    if(el._acGuard) return;
    el._acGuard = true;
    if(document.activeElement !== el && !el.value) el.readOnly = true;
    el.addEventListener("pointerdown", function(){ el.readOnly = false; });
    el.addEventListener("focus", function(){ el.readOnly = false; });
    el.addEventListener("blur", function(){ if(!el.value) el.readOnly = true; });
  }

  function fix(el){
    if(!el || el.nodeType !== 1) return;
    var tag = el.tagName;
    if(tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") return;
    if(el.closest && el.closest("#storeForm")) return; /* دخول المحل الحقيقي: مايتلمسش */
    var type = (el.getAttribute("type") || (tag === "INPUT" ? "text" : tag)).toLowerCase();
    if(tag === "INPUT" && SKIP[type]) return;
    var name = el.getAttribute("name") || "";
    var isSearch = type === "search" || /search/i.test(el.id || "") || /search/i.test(name);
    if(isSearch && type === "text"){
      try{ el.setAttribute("type", "search"); type = "search"; }catch(e){}
    }
    var ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    if(!KEEP[ac]) el.setAttribute("autocomplete", type === "password" ? "one-time-code" : "off");
    if(type === "text" || type === "search" || tag === "TEXTAREA"){
      el.setAttribute("autocorrect", "off");
      el.setAttribute("autocapitalize", "off");
      el.setAttribute("spellcheck", "false");
    }
    if(isSearch || el.id === "searchInput"){
      el.setAttribute("data-lpignore", "true");
      el.setAttribute("data-1p-ignore", "");
      el.setAttribute("data-form-type", "other");
      if(!name || /user|email|pass|login/i.test(name)){
        el.setAttribute("name", "q-" + (el.id || "search").toLowerCase());
      }
      if(isSearch) armReadonly(el);
    }
  }

  function fixAll(root){
    if(!root || root.nodeType !== 1 && root !== document) return;
    if(root !== document) fix(root);
    if(root.querySelectorAll){
      var els = root.querySelectorAll("input,textarea,select");
      for(var i = 0; i < els.length; i++) fix(els[i]);
      var forms = root.querySelectorAll("form");
      for(var j = 0; j < forms.length; j++){
        if(forms[j].id !== "storeForm") forms[j].setAttribute("autocomplete", "off");
      }
    }
  }

  fixAll(document);
  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", function(){ fixAll(document); });
  }
  /* خانات بتترسم بعدين من الـ views: بنعلّمها أول ما تدخل الصفحة.
     بنراقب إضافة عناصر بس (مش attributes) فمفيش لوب من تعديلاتنا. */
  if(window.MutationObserver && document.documentElement){
    new MutationObserver(function(muts){
      for(var i = 0; i < muts.length; i++){
        var added = muts[i].addedNodes;
        for(var k = 0; k < added.length; k++) fixAll(added[k]);
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
})();


/* سقف زمني محلي — عشان الملف ده مايعتمدش على تصدير جديد في api.js */
function withTimeout(p, ms){
  return new Promise(function(resolve, reject){
    var done = false;
    var t = setTimeout(function(){ if(!done){ done = true; reject(new Error("انتهت مهلة الاتصال بالسيرفر")); } }, ms || 8000);
    Promise.resolve(p).then(
      function(v){ if(!done){ done = true; clearTimeout(t); resolve(v); } },
      function(e){ if(!done){ done = true; clearTimeout(t); reject(e); } }
    );
  });
}


/* ===================== بدء التشغيل ===================== */

var bootStep = "البداية";
var bootDone = false;

function bootMark(step){
  bootStep = step;
  try{ console.log("[boot] " + step); }catch(e){}
}

function bootFinish(){ bootDone = true; }

/* شاشة النجاة: لو التحميل عدّى ٤ ثواني، بنطلّع زر إعادة المحاولة — مفيش شاشة ميتة */
function bootWatchdog(){
  setTimeout(async function(){
    if(bootDone) return;
    var b = $("bootScreen");
    if(!b || b.classList.contains("hidden")) return;
    try{ console.log("[boot] واقف عند: " + bootStep); }catch(e){}
    // محاولة نجاة: نفتح بالبيانات المحفوظة على الجهاز بدل ما الشاشة تفضل واقفة
    try{
      await dbAll("stores");
      if(S.store && S.user){ await startSession(); bootFinish(); return; }
      bootFinish(); showStoreLogin(); return;
    }catch(e){}
    var slow = $("bootSlow");
    if(slow) slow.classList.remove("hidden");
  }, 4000);
}

async function boot(){
  bootWatchdog();
  try {
    if($("buildStamp")) $("buildStamp").innerHTML = 'إصدار <span dir="ltr">' + APP_VERSION + "</span>";
    if($("topVersion")) $("topVersion").innerHTML = 'إصدار <span dir="ltr">' + APP_VERSION + "</span>";
    bootMark("فتح قاعدة البيانات");
    await openDB();
    bootMark("قراءة الإعدادات");
    S.mode = await metaGet("mode", (DEFAULT_CFG.sb_url && DEFAULT_CFG.sb_key) ? "supabase" : "local");
    S.cfg = Object.assign({}, DEFAULT_CFG, await metaGet("cfg",{}) || {});
    bootMark("قراءة المحلات المحفوظة");
    var stores = await dbAll("stores");
    var cloud = !!(S.cfg.sb_url && S.cfg.sb_key);
    if(!stores.length && !cloud){ bootMark("شاشة التهيئة"); bootFinish(); showSetup(); return; }
    bootMark("استرجاع الجلسة");
    // «تذكرني»: بنفتح من البيانات المحفوظة بسقف زمني — أي تعليق في الشبكة مايقفلش الشاشة
    var restored = false;
    try { restored = await withTimeout(restoreRemember(), 5000); }
    catch(e){
      restored = false;
      if(S.store && S.user){ try{ await startSession(); restored = true; }catch(_){} }
    }
    bootMark(restored ? "التطبيق جاهز" : "شاشة دخول المحل");
    bootFinish();
    if(restored) return;
    showStoreLogin();
  } catch(e){
    bootFinish();
    $("bootScreen").innerHTML = '<div class="auth-card"><h2 style="color:var(--red)">تعذّر فتح قاعدة البيانات</h2><p class="auth-sub">'
      + esc(e.message||e) + '</p><button class="btn-green" id="bootRetryBtn2" style="width:100%;margin-top:12px">إعادة المحاولة</button></div>';
    var r2 = $("bootRetryBtn2"); if(r2) r2.addEventListener("click", hardReload);
  }
}

/* إعادة تحميل حقيقية: نفكّ الكاش وعامل الخدمة، عشان أي نسخة قديمة عالقة ماتفضلش تتحمّل */
async function hardReload(){
  try{ if(navigator.serviceWorker){ var rs = await navigator.serviceWorker.getRegistrations(); for(var i=0;i<rs.length;i++){ try{ await rs[i].unregister(); }catch(e){} } } }catch(e){}
  try{ if(window.caches){ var ks = await caches.keys(); for(var j=0;j<ks.length;j++){ try{ await caches.delete(ks[j]); }catch(e){} } } }catch(e){}
  location.replace(location.pathname + "?fresh=" + Date.now());
}

var _br = $("bootRetryBtn");
if(_br) _br.addEventListener("click", hardReload);

/* تسجيل عامل الخدمة: بيخلي الكاشير يفتح من غير نت بعد أول زيارة.
   في نسخة الملف الواحد (file://) بنسيبها — مفيش service worker من غير سيرفر. */
if("serviceWorker" in navigator && location.protocol.indexOf("http") === 0 && !document.documentElement.hasAttribute("data-offline-build")){
  window.addEventListener("load", function(){
    navigator.serviceWorker.register(new URL("sw.js", document.baseURI).href, { updateViaCache: "none" }).then(function(r){ try{ r.update(); }catch(e){} }).catch(function(){ /* مش مشكلة: التطبيق شغال عادي */ });
    // نسخة جديدة من عامل الخدمة مسكت الصفحة: تحديث واحد عشان الملفات تبقى كلها من نفس الإصدار
    var hadCtl = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", function(){
      if(!hadCtl){ hadCtl = true; return; }
      try{
        if(sessionStorage.getItem("rpos_sw_reloaded")==="1") return;
        sessionStorage.setItem("rpos_sw_reloaded","1");
      }catch(e){}
      location.reload();
    });
  });
}

// خطاف تشخيص: الكود القديم كان كله على window، وده بيخلي أدوات الفحص تقرا الحالة
window.POS = { S, dbAll, dbGet, dbPut, addToCart, switchView, renderAll, flushOutbox, loadProducts, calcTotals };

var _nb=$("notifyBtn"); if(_nb) _nb.addEventListener("click",function(){ import("./views/notifications.js").then(function(m){ m.toggleBellPanel(); }); });
boot().then(function(){ import("./views/notifications.js").then(function(m){ m.pollNotifications(); setInterval(function(){ m.pollNotifications(); },30000); }); });


export { boot };


/* ===== تحسينات الهاتف: الشريط السفلي، الدرج، شريط السلة ===== */
(function(){
  var side = document.querySelector(".sidebar");
  var bar  = document.getElementById("mobileBar");
  var bd   = document.getElementById("drawerBackdrop");
  var cb   = document.getElementById("cartBar");
  if(!side || !bar || !bd) return;

  var MQ = window.matchMedia("(max-width:760px)");
  function isPhone(){ return MQ.matches; }
  var appEl = document.getElementById("app");
  function syncNav(){
    var authed = appEl && !appEl.classList.contains("hidden");
    bar.style.display = (authed && isPhone()) ? "flex" : "none";
  }
  if(MQ.addEventListener) MQ.addEventListener("change", syncNav);
  else if(MQ.addListener) MQ.addListener(syncNav);
  setInterval(syncNav, 400);
  syncNav();

  /* فتح/قفل القائمة الجانبية، وبنحط خطوة في الهيستوري عشان زرار الرجوع
     في الموبايل يقفل القائمة بدل ما يخرج من الصفحة. */
  var _drawerHist = false;
  function openDrawer(on){
    var wasOpen = side.classList.contains("open");
    side.classList.toggle("open", on);
    bd.classList.toggle("hidden", !on);
    document.body.classList.toggle("drawer-open", on);
    if(on && !wasOpen && isPhone() && !_drawerHist){
      try{ history.pushState({ posDrawer: 1 }, ""); _drawerHist = true; }catch(e){}
    }
    if(!on && wasOpen && _drawerHist){
      _drawerHist = false;
      try{ history.back(); }catch(e){}
    }
  }
  window.addEventListener("popstate", function(){
    if(side.classList.contains("open")){ _drawerHist = false; openDrawer(false); }
  });
  if(window.POS) window.POS.closeDrawer = function(){ openDrawer(false); };
  /* أي ضغطة على أي زرار جوه القائمة (تاب، خروج، تبديل مستخدم) تقفل القائمة */
  document.addEventListener("click", function(e){
    var t = e.target;
    if(!t || !t.closest) return;
    if(t.closest(".sidebar .nav-btn")){ setTimeout(function(){ openDrawer(false); }, 0); }
  }, true);
  function setActive(v){
    var bs = bar.querySelectorAll(".mb-btn");
    for(var i=0;i<bs.length;i++) bs[i].classList.toggle("active", bs[i].getAttribute("data-target")===v);
  }
  bar.addEventListener("click", function(e){
    var b = e.target.closest(".mb-btn");
    if(!b) return;
    if(b.id==="mbMore"){ openDrawer(!side.classList.contains("open")); return; }
    var v = b.getAttribute("data-target");
    var src = document.querySelector('#mainNav .nav-btn[data-view="'+v+'"]');
    if(src) src.click();
    openDrawer(false);
    setActive(v);
  });
  bd.addEventListener("click", function(){ openDrawer(false); });

  if(!cb) return;
  cb.addEventListener("click", function(){
    var card = document.querySelector(".cart-card");
    if(card) card.scrollIntoView({behavior:"smooth", block:"start"});
  });
  var cnt = cb.querySelector(".cb-count"), tot = cb.querySelector(".cb-total");
  setInterval(function(){
    var pos = document.getElementById("view-pos");
    var onPos = pos && !pos.classList.contains("hidden");
    var n = (S && S.cart) ? S.cart.length : 0;
    if(!onPos || !n || !isPhone()){ cb.classList.add("hidden"); cb.style.display = "none"; return; }
    cb.classList.remove("hidden");
    cb.style.display = "flex";
    cnt.textContent = n;
    var g = document.getElementById("tGrand");
    tot.textContent = g ? g.textContent : "";
  }, 400);
})();

/* على الهاتف الجداول بتتعرض كروت مكدسة (CSS)، وكل خلية محتاجة عنوان
   عمودها في data-label عشان يظهر فوق القيمة. بننسخ نص الـ th لكل td
   في نفس العمود، وبنعيد التعليم دوريًا عشان الصفوف اللي بتترسم بعدين. */
(function(){
  function label(){
    var tables = document.querySelectorAll("table");
    for(var i=0;i<tables.length;i++){
      var t = tables[i];
      if(t.closest("#printArea,.preview-doc")) continue;
      var heads = t.querySelectorAll("thead th");
      if(!heads.length) continue;
      var rows = t.querySelectorAll("tbody tr");
      for(var r=0;r<rows.length;r++){
        var cells = rows[r].children;
        for(var c=0;c<cells.length;c++){
          var td = cells[c];
          if(td.tagName !== "TD") continue;
          var txt = heads[c] ? heads[c].textContent.trim() : "";
          if(td.getAttribute("data-label") !== txt) td.setAttribute("data-label", txt);
        }
      }
    }
  }
  label();
  setInterval(label, 1200);
})();

/* إخفاء شريط التنقل قبل تسجيل الدخول (شاشات الدخول/التهيئة) */
(function(){
  var appEl = document.getElementById("app");
  function sync(){
    if(!appEl) return;
    var authed = !appEl.classList.contains("hidden");
    document.body.classList.toggle("no-app-chrome", !authed);
    if(!authed){
      var nb = document.getElementById("mobileBar"); if(nb) nb.style.display = "none";
      var side = document.querySelector(".sidebar");
      if(side && side.classList.contains("open")){ side.classList.remove("open"); }
      var bd = document.getElementById("drawerBackdrop");
      if(bd) bd.classList.add("hidden");
    }
  }
  sync();
  setInterval(sync, 300);
})();

/* تحميل طرق الدفع المحفوظة قبل أول رسم لأزرار الدفع */
import("./paymethods.js").then(function(PM){
  return PM.loadMethods().then(function(){ return import("./views/cashier.js"); })
    .then(function(C){ if(C && C.renderPayButtons) C.renderPayButtons(); });
}).catch(function(){});

/* ===== إظهار/إخفاء القائمة الجانبية بزر الهامبرجر =====
   بنغيّر عرض الشريط نفسه (inline) مش بالكود بس، عشان يشتغل حتى لو نسخة
   قديمة من الـ CSS لسه في الكاش، والضغط بيتفهم بالتفويض على المستند. */
(function(){
  var MQ = window.matchMedia("(max-width:760px)");
  function side(){ return document.querySelector(".sidebar"); }
  function apply(){
    var el = side();
    if(!el) return;
    if(MQ.matches){
      el.style.display = "";
      document.body.classList.remove("nav-hidden");
      return;
    }
    el.style.display = "";
    document.body.classList.remove("nav-hidden");
    var tg = document.getElementById("navToggle");
    if(tg) tg.setAttribute("aria-expanded", el.classList.contains("open") ? "true" : "false");
  }
  apply();
  if(MQ.addEventListener) MQ.addEventListener("change", apply); else if(MQ.addListener) MQ.addListener(apply);
  document.addEventListener("click", function(e){
    var btn = e.target && e.target.closest ? e.target.closest("#navToggle") : null;
    if(!btn) return;
    e.preventDefault();
    if(MQ.matches){
      var more = document.getElementById("mbMore");
      if(more){ more.click(); return; }
      var el = side(), bd = document.getElementById("drawerBackdrop");
      if(el){ el.classList.toggle("open"); if(bd) bd.classList.toggle("hidden", !el.classList.contains("open")); }
      return;
    }
    var el2 = side(), bd2 = document.getElementById("drawerBackdrop");
    if(el2){
      var open = !el2.classList.contains("open");
      el2.classList.toggle("open", open);
      if(bd2) bd2.classList.toggle("hidden", !open);
      document.body.classList.toggle("drawer-open", open);
    }
    apply();
  });
  document.addEventListener("keydown", function(e){
    if(e.key !== "Escape") return;
    var el3 = side(); if(!el3 || !el3.classList.contains("open")) return;
    el3.classList.remove("open");
    var bd3 = document.getElementById("drawerBackdrop"); if(bd3) bd3.classList.add("hidden");
    document.body.classList.remove("drawer-open"); apply();
  });
  setInterval(apply, 1500);
})();

/* ===== تثبيت القائمة الجانبية (Pin) =====
   مثبّتة: ظاهرة في كل الشاشات وباقي الشاشة يتضغط على قدها.
   مش مثبّتة: درج بيفتح ويقفل بزر القائمة زي ما كان. الاختيار بيتفتكر. */
(function(){
  var KEY = "rpos_nav_pinned_v1";
  function pinned(){ try{ return localStorage.getItem(KEY) === "1"; }catch(e){ return false; } }
  function apply(){
    var on = pinned();
    document.body.classList.toggle("nav-pinned", on);
    var btn = document.getElementById("navPinBtn");
    if(btn){ btn.classList.toggle("on", on); btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.title = on ? "إلغاء تثبيت القائمة الجانبية" : "تثبيت القائمة الجانبية"; }
    if(on){
      var side = document.querySelector(".sidebar");
      if(side) side.classList.remove("open");
      var bd = document.getElementById("drawerBackdrop");
      if(bd) bd.classList.add("hidden");
      document.body.classList.remove("drawer-open");
    }
  }
  document.addEventListener("click", function(e){
    var btn = e.target && e.target.closest ? e.target.closest("#navPinBtn") : null;
    if(!btn) return;
    e.preventDefault(); e.stopPropagation();
    try{ localStorage.setItem(KEY, pinned() ? "0" : "1"); }catch(err){}
    apply();
    if(!pinned()){
      var side = document.querySelector(".sidebar");
      if(side) side.classList.remove("open");
      var bd = document.getElementById("drawerBackdrop");
      if(bd) bd.classList.add("hidden");
      document.body.classList.remove("drawer-open");
    }
  }, true);
  apply();
})();

/* ===== الهبوط على الكاشير دايماً =====
   بنمسح أي صفحة محفوظة من «تذكرني»، وبنجبر الشاشة على الكاشير بعد التحميل
   وبعد الرجوع للتطبيق، مهما كانت آخر صفحة. */
(function(){
  function forceCashier(){
    try{
      var rm = JSON.parse(localStorage.getItem("rpos_remember_v1") || "null");
      if(rm && rm.view){ delete rm.view; localStorage.setItem("rpos_remember_v1", JSON.stringify(rm)); }
    }catch(e){}
    var app = document.getElementById("app");
    if(app && !app.classList.contains("hidden")){
      try{ switchView("pos"); }catch(e){}
    }
  }
  window.addEventListener("load", function(){ setTimeout(forceCashier, 700); });
})();


/* ===================== الثيم: فاتح بس ===================== */
function currentTheme(){ return "light"; }
function paintThemeBtn(){}
function applyTheme(){ document.documentElement.setAttribute("data-theme", "light"); }
applyTheme();
