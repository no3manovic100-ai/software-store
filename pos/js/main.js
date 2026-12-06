import { flushOutbox, loadProducts } from "./api.js";
import { DEFAULT_CFG, S } from "./config.js";
import { dbAll, dbGet, dbPut, metaGet, openDB } from "./db.js";
import { calcTotals } from "./money.js";
import { renderAll, switchView } from "./router.js";
import { $, esc } from "./util.js";
import { addToCart } from "./views/cashier.js";
import { showSetup, showStoreLogin } from "./views/setup.js";


/* ===================== بدء التشغيل ===================== */

async function boot(){
  try {
    await openDB();
    S.mode = await metaGet("mode", (DEFAULT_CFG.sb_url && DEFAULT_CFG.sb_key) ? "supabase" : "local");
    S.cfg = Object.assign({}, DEFAULT_CFG, await metaGet("cfg",{}) || {});
    var stores = await dbAll("stores");
    if(!stores.length){ showSetup(); return; }
    showStoreLogin();
  } catch(e){
    $("bootScreen").innerHTML = '<div class="auth-card"><h2 style="color:var(--red)">تعذّر فتح قاعدة البيانات</h2><p class="auth-sub">'
      + esc(e.message||e) + '<br>لو بتفتح الملف من داخل التطبيق مباشرة، جرّب تفتحه من السيرفر أو من Chrome مباشرة. تأكد إن المتصفح مش في وضع التصفح المتخفي (incognito).</p></div>';
  }
}

// خطاف تشخيص: الكود القديم كان كله على window، وده بيخلي أدوات الفحص تقرا الحالة
window.POS = { S, dbAll, dbGet, dbPut, addToCart, switchView, renderAll, flushOutbox, loadProducts, calcTotals };

boot();


export { boot };
