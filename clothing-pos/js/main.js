import { flushOutbox, loadProducts } from "./api.js";
import { startAutoSync, pull, flush as cloudFlush } from "./cloud.js";
import { APP_VERSION, DEFAULT_CFG, S } from "./config.js";
import { dbAll, dbGet, dbPut, metaGet, openDB } from "./db.js";
import { calcTotals } from "./money.js";
import { renderAll, switchView } from "./router.js";
import { $, esc } from "./util.js";
import { addToCart } from "./views/cashier.js";
import { restoreRemember, startSession } from "./auth.js";
import { showSetup, showStoreLogin } from "./views/setup.js";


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
    if($("buildStamp")){
      $("buildStamp").textContent = "build " + APP_VERSION;
      $("buildStamp").title = "إصدار الكاشير " + APP_VERSION;
    }
    bootMark("فتح قاعدة البيانات");
    await openDB();
    bootMark("قراءة الإعدادات");
    S.mode = "local";   /* وضع Supabase القديم (pos_) بتاع السوبر ماركت وبيكسر دخول الملابس؛
       المزامنة هنا cl_ من cloud.js دايماً، فبنرجّع أي جهاز اتبدّل لـ supabase للمحلي */
    try{ await metaSet("mode", "local"); }catch(e){}
    S.cfg = Object.assign({}, DEFAULT_CFG, await metaGet("cfg",{}) || {});
    /* نقل 2026-12-21: أي جهاز لسه مربوط بمشروع جاهز القديم يتحول لمشروع الملابس المستقل */
    if(String(S.cfg.sb_url||"").indexOf("usvjempuolhcfqokssby") !== -1){
      S.cfg.sb_url = DEFAULT_CFG.sb_url; S.cfg.sb_key = DEFAULT_CFG.sb_key;
      try{ await metaSet("cfg", S.cfg); }catch(e){}
    }
    bootMark("قراءة المحلات المحفوظة");
    var stores = await dbAll("stores");
    var cloud = false;   /* وضع السوبر ماركت السحابي مش مستخدم هنا؛ المزامنة في cloud.js */
    if(!stores.length && !cloud){ bootMark("شاشة التهيئة"); bootFinish(); showSetup(); try{ startAutoSync(); }catch(e){} return; }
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
    if(restored){ bootCloudSync(); return; }
    showStoreLogin();
    try{ startAutoSync(); }catch(e){}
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
    navigator.serviceWorker.register(new URL("sw.js", document.baseURI).href).catch(function(){ /* مش مشكلة: التطبيق شغال عادي */ });
    // نسخة جديدة من عامل الخدمة مسكت الصفحة: تحديث واحد عشان الملفات تبقى كلها من نفس الإصدار
    var hadCtl = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", function(){
      if(!hadCtl){ hadCtl = true; return; }
      try{
        if(sessionStorage.getItem("pos_sw_reloaded")==="1") return;
        sessionStorage.setItem("pos_sw_reloaded","1");
      }catch(e){}
      location.reload();
    });
    // بنفكّ العلامة بعد شوية عشان تحديث جاي في نفس الجلسة يقدر يعمل reload تاني
    setTimeout(function(){ try{ sessionStorage.removeItem("pos_sw_reloaded"); }catch(e){} }, 8000);
  });
}

/* زر السلة العائم على الموبايل */
window.__cartFabUpdate = function(){
  var fab = document.getElementById("cartFab"); if(!fab) return;
  var n = 0;
  (S.cart||[]).forEach(function(l){ n += (l.milli||0)/1000; });
  var tot = S.lastTotals ? S.lastTotals.total : 0;
  var c = document.getElementById("cartFabCount");
  var t = document.getElementById("cartFabTotal");
  if(c) c.textContent = "السلة (" + n.toLocaleString("en-US") + ")";
  if(t) t.textContent = ((tot||0)/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}) + " ج";
  fab.style.display = (n>0) ? "flex" : "none";
};
(function(){
  var fab = document.getElementById("cartFab");
  if(fab) fab.addEventListener("click", function(){
    var card = document.querySelector(".cart-card");
    if(card) card.scrollIntoView({behavior:"smooth", block:"start"});
  });
})();

/* مزامنة Supabase: تبدأ بعد الدخول */
function bootCloudSync(){
  try{
    startAutoSync();
    setTimeout(function(){ cloudFlush().then(function(){ return pull(); }).catch(function(){}); }, 1500);
  }catch(e){}
}
window.addEventListener("online", bootCloudSync);

// خطاف تشخيص: الكود القديم كان كله على window، وده بيخلي أدوات الفحص تقرا الحالة
window.POS = { S, dbAll, dbGet, dbPut, addToCart, switchView, renderAll, flushOutbox, loadProducts, calcTotals };

boot();


export { boot };

/* ===== تنظيم السوبر ماركت: شريط سفلي للموبايل + درج قائمة + زر إخفاء القائمة ===== */
(function(){
  var side = document.querySelector(".sidebar");
  var bar  = document.getElementById("mobileBar");
  var bd   = document.getElementById("drawerBackdrop");
  if(!side || !bar || !bd) return;
  var MQ = window.matchMedia("(max-width:760px)");
  function isPhone(){ return MQ.matches; }
  var appEl = document.getElementById("app");
  function syncNav(){
    var authed = appEl && !appEl.classList.contains("hidden");
    bar.style.display = (authed && isPhone()) ? "flex" : "none";
    document.body.classList.toggle("no-app-chrome", !authed);
    if(!authed && side.classList.contains("open")){ side.classList.remove("open"); bd.classList.add("hidden"); }
  }
  if(MQ.addEventListener) MQ.addEventListener("change", syncNav);
  else if(MQ.addListener) MQ.addListener(syncNav);
  setInterval(syncNav, 400);
  syncNav();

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

  /* زر الهامبرجر: على اللاب يخفي/يظهر القائمة، وعلى الموبايل يفتح الدرج */
  function applyNavHidden(){
    if(MQ.matches){
      side.style.display = "";
      document.body.classList.remove("nav-hidden");
      return;
    }
    var hidden = false;
    try{ hidden = localStorage.getItem("cl_nav_hidden") === "1"; }catch(e){}
    side.style.display = hidden ? "none" : "";
    document.body.classList.toggle("nav-hidden", hidden);
    var tg = document.getElementById("navToggle");
    if(tg) tg.setAttribute("aria-expanded", hidden ? "false" : "true");
  }
  applyNavHidden();
  if(MQ.addEventListener) MQ.addEventListener("change", applyNavHidden);
  document.addEventListener("click", function(e){
    var btn = e.target && e.target.closest ? e.target.closest("#navToggle") : null;
    if(!btn) return;
    e.preventDefault();
    if(MQ.matches){ openDrawer(!side.classList.contains("open")); return; }
    var hidden = false;
    try{ hidden = localStorage.getItem("cl_nav_hidden") === "1"; }catch(e2){}
    try{ localStorage.setItem("cl_nav_hidden", hidden ? "0" : "1"); }catch(e3){}
    applyNavHidden();
  });
})();

/* على الموبايل الجداول بتتعرض كروت: عنوان العمود بيتنسخ لكل خلية في data-label */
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

/* ===== تابات داخلية جوه كل شاشة =====
   أي عنصر عليه data-subtab بيبقى بانل في تاب اسمه قيمة الـ attribute،
   والعناصر اللي بنفس الاسم بتظهر مع بعض. الترتيب بـ data-subtab-order.
   الشاشات اللي فيها بانلين أو أكتر بس هي اللي بيظهر لها شريط تابات،
   فالصفحة ما تطولش والحاجات ما تبقاش ورا بعض في سكرول طويل. */
(function(){
  function panelsOf(sec){
    return Array.prototype.slice.call(sec.querySelectorAll("[data-subtab]"))
      .filter(function(el){ return !el.parentElement.closest("[data-subtab]"); });
  }
  function build(sec){
    var panels = panelsOf(sec);
    var labels = [];
    panels.forEach(function(el){
      var l = el.getAttribute("data-subtab");
      if(labels.indexOf(l) < 0) labels.push(l);
    });
    if(labels.length < 2) return;
    labels.sort(function(a,b){
      function ord(l){
        var el = panels.filter(function(x){ return x.getAttribute("data-subtab")===l; })[0];
        return Number(el.getAttribute("data-subtab-order") || 99);
      }
      return ord(a) - ord(b);
    });
    var bar = sec.querySelector(":scope > .subtabs");
    if(!bar){
      bar = document.createElement("div");
      bar.className = "subtabs";
      bar.setAttribute("role","tablist");
      sec.insertBefore(bar, sec.firstChild);
    }
    var key = "cl_subtab_" + sec.id;
    var active = null;
    try{ active = localStorage.getItem(key); }catch(e){}
    if(labels.indexOf(active) < 0) active = labels[0];
    function show(label){
      active = label;
      try{ localStorage.setItem(key, label); }catch(e){}
      panelsOf(sec).forEach(function(el){
        el.classList.toggle("subtab-off", el.getAttribute("data-subtab") !== label);
      });
      Array.prototype.forEach.call(bar.children, function(b){
        b.classList.toggle("active", b.getAttribute("data-subtab-btn") === label);
      });
    }
    bar.innerHTML = "";
    labels.forEach(function(l){
      var b = document.createElement("button");
      b.type = "button";
      b.className = "subtab-btn";
      b.textContent = l;
      b.setAttribute("data-subtab-btn", l);
      b.addEventListener("click", function(){ show(l); });
      bar.appendChild(b);
    });
    sec.__showSubtab = show;
    show(active);
  }
  function buildAll(){
    document.querySelectorAll("section[id^='view-']").forEach(build);
  }
  window.__openSubtab = function(viewId, label){
    var sec = document.getElementById(viewId);
    if(sec && sec.__showSubtab) sec.__showSubtab(label);
  };
  buildAll();
  /* بانلز بتتولد بعدين (طباعة/نسخ/ماكينات في الإعدادات): إعادة بناء عند تغيّر الشاشة */
  var timer = null;
  var obs = new MutationObserver(function(muts){
    var need = muts.some(function(m){
      return Array.prototype.some.call(m.addedNodes, function(n){
        return n.nodeType === 1 && (n.hasAttribute && n.hasAttribute("data-subtab") ||
          (n.querySelector && n.querySelector("[data-subtab]")));
      });
    });
    if(!need) return;
    clearTimeout(timer);
    timer = setTimeout(buildAll, 60);
  });
  document.querySelectorAll("section[id^='view-']").forEach(function(sec){
    obs.observe(sec, { childList:true, subtree:false });
  });
  /* تعديل مستخدم من القائمة يفتح تاب الفورم على طول */
  document.addEventListener("click", function(e){
    if(e.target && e.target.closest && e.target.closest("[data-uedit]")){
      setTimeout(function(){ window.__openSubtab("view-users", "إضافة / تعديل مستخدم"); }, 0);
    }
  });
})();
