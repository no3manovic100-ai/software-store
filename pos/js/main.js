import { flushOutbox, loadProducts } from "./api.js";
import { APP_VERSION, DEFAULT_CFG, S } from "./config.js";
import { dbAll, dbGet, dbPut, metaGet, openDB } from "./db.js";
import { calcTotals } from "./money.js";
import { renderAll, switchView } from "./router.js";
import { $, esc } from "./util.js";
import { addToCart } from "./views/cashier.js";
import { restoreRemember } from "./auth.js";
import { showSetup, showStoreLogin } from "./views/setup.js";


/* ===================== بدء التشغيل ===================== */

async function boot(){
  try {
    if($("buildStamp")) $("buildStamp").textContent = "إصدار " + APP_VERSION;
    await openDB();
    S.mode = await metaGet("mode", (DEFAULT_CFG.sb_url && DEFAULT_CFG.sb_key) ? "supabase" : "local");
    S.cfg = Object.assign({}, DEFAULT_CFG, await metaGet("cfg",{}) || {});
    var stores = await dbAll("stores");
    // على السيرفر المحل موجود مهما كان الجهاز جديد: نفتح على تسجيل الدخول
    var cloud = !!(S.cfg.sb_url && S.cfg.sb_key);
    if(!stores.length && !cloud){ showSetup(); return; }
    // «تذكرني»: لو فيه جلسة محفوظة، نرجع على طول لنفس الشاشة
    if(await restoreRemember()) return;
    showStoreLogin();
  } catch(e){
    $("bootScreen").innerHTML = '<div class="auth-card"><h2 style="color:var(--red)">تعذّر فتح قاعدة البيانات</h2><p class="auth-sub">'
      + esc(e.message||e) + '<br>لو بتفتح الملف من داخل التطبيق مباشرة، جرّب تفتحه من السيرفر أو من Chrome مباشرة. تأكد إن المتصفح مش في وضع التصفح المتخفي (incognito).</p></div>';
  }
}

/* تسجيل عامل الخدمة: بيخلي الكاشير يفتح من غير نت بعد أول زيارة.
   في نسخة الملف الواحد (file://) بنسيبها — مفيش service worker من غير سيرفر. */
if("serviceWorker" in navigator && location.protocol.indexOf("http") === 0 && !document.documentElement.hasAttribute("data-offline-build")){
  window.addEventListener("load", function(){
    navigator.serviceWorker.register(new URL("sw.js", document.baseURI).href).catch(function(){ /* مش مشكلة: التطبيق شغال عادي */ });
  });
}

// خطاف تشخيص: الكود القديم كان كله على window، وده بيخلي أدوات الفحص تقرا الحالة
window.POS = { S, dbAll, dbGet, dbPut, addToCart, switchView, renderAll, flushOutbox, loadProducts, calcTotals };

boot();


export { boot };
