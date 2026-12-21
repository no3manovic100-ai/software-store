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
