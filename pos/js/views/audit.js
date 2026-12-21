import { S } from "../config.js";
import { dbAll } from "../db.js";
import { isCloud, sbRpc } from "../api.js";
import { $, PAGE_SIZE, dateTimeStr, esc, pageState, paintPaged } from "../util.js";



/* ===================== سجل التعديلات ===================== */

var AUDIT_LABELS = { discount:"خصم", return:"مرتجع", exchange:"استبدال", void:"إلغاء فاتورة", delete_sale:"حذف فاتورة", restore_sale:"استرجاع فاتورة", price_edit:"تعديل سعر", shift:"وردية", login:"دخول", approval:"موافقة مدير", user_save:"حفظ مستخدم", user_disable:"إيقاف مستخدم", user_enable:"تفعيل مستخدم", user_reset_pin:"تصفير رقم سري", price_override:"تخفيض سعر", approval_used:"استخدام موافقة مدير", customer_return:"مرتجع عميل", product_archive:"أرشفة صنف", product_restore:"استرجاع صنف من الأرشيف" };

/* تفاصيل السجل اللي جاية من السيرفر مبالغها مكتوبة بالقروش
   («أمر شراء 135000 قرش») — العرض بالجنيه زي باقي السيستم
   («1350.00 جنيه»)، وده بيغطي السجلات القديمة كمان. */
function auditDetailsEgp(details){
  return String(details||"").replace(/(-?[\d٠-٩][\d٠-٩,٬]*)\s*قرش/g, function(m, num){
    var western = num.replace(/[٠-٩]/g, function(d){ return "٠١٢٣٤٥٦٧٨٩".indexOf(d); }).replace(/[,٬]/g, "");
    var pi = parseInt(western, 10);
    if(!isFinite(pi)) return m;
    return (pi/100).toLocaleString("ar-EG-u-nu-latn", { minimumFractionDigits:2, maximumFractionDigits:2 }) + " جنيه";
  }).replace(/(-?[\d٠-٩][\d٠-٩,٬]*)\s*(->|←)\s*([\d٠-٩][\d٠-٩,٬]*(?:[٫.][\d٠-٩]+)?)\s*جنيه/g, function(m, a, arrow, b){
    /* «25000 -> 1350.00 جنيه»: الرقم الأول كمان كان قرش قبل التحويل */
    var western = a.replace(/[٠-٩]/g, function(d){ return "٠١٢٣٤٥٦٧٨٩".indexOf(d); }).replace(/[,٬]/g, "");
    var pi = parseInt(western, 10);
    if(!isFinite(pi)) return m;
    return (pi/100).toLocaleString("ar-EG-u-nu-latn", { minimumFractionDigits:2, maximumFractionDigits:2 }) + " " + arrow + " " + b + " جنيه";
  });
}

/* آخر سجلات اتجابت (بعد الفلتر والترتيب) — «عرض المزيد» بيرسم منها
   على طول من غير ما يجيب من الجهاز/السيرفر تاني. */
var AUDIT_ROWS = [];
var auditPage = pageState();

function paintAudit(){
  paintPaged($("auditBody"), AUDIT_ROWS, function(a){
    return '<tr class="audit-row"><td>'+dateTimeStr(a.at)+'</td><td>'+esc(a.user_name||"—")+'</td>'
      +'<td>'+(AUDIT_LABELS[a.action]||esc(a.action))+'</td><td>'+esc(auditDetailsEgp(a.details))+'</td><td style="direction:ltr">'+esc(a.ref||"")+'</td></tr>';
  }, { state:auditPage, colspan:5, unit:"سجل", repaint:paintAudit,
       empty:'<tr><td colspan="5" class="empty-note">مفيش عمليات مسجلة.</td></tr>' });
}

async function renderAudit(){
  auditPage.shown = PAGE_SIZE;
  var filter = $("auditFilter").value;
  var rows = (await dbAll("audit")).filter(function(a){ return a.store_id===S.store.id; });
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      var srv = await sbRpc("pos_audit_list", { p_token:S.sbToken, p_limit:300 });
      if(Array.isArray(srv)){
        var seen = {};
        rows.forEach(function(a){ seen[(a.at||"")+"|"+a.action+"|"+(a.ref||"")] = 1; });
        srv.forEach(function(a){ if(!seen[(a.at||"")+"|"+a.action+"|"+(a.ref||"")]) rows.push(a); });
      }
    }catch(e){ /* السجل المحلي شغال لو السيرفر مش متاح أو لسة ما اتحدّثش */ }
  }
  rows = rows.filter(function(a){ return !filter || a.action===filter; });
  rows.sort(function(a,b){ return a.at<b.at?1:-1; });
  AUDIT_ROWS = rows;
  paintAudit();
}

$("auditFilter").addEventListener("change", renderAudit);

export { AUDIT_LABELS, renderAudit };
