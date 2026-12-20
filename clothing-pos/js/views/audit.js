import { S } from "../config.js";
import { dbAll } from "../db.js";
import { $, dateTimeStr, esc } from "../util.js";



/* ===================== سجل التعديلات ===================== */

var AUDIT_LABELS = { discount:"خصم", return:"مرتجع", exchange:"استبدال", void:"إلغاء فاتورة", delete_sale:"حذف فاتورة", restore_sale:"استرجاع فاتورة", price_edit:"تعديل سعر", shift:"وردية", login:"دخول", approval:"موافقة مدير", user_save:"حفظ مستخدم" };


async function renderAudit(){
  var filter = $("auditFilter").value;
  var rows = (await dbAll("audit")).filter(function(a){ return a.store_id===S.store.id && (!filter || a.action===filter); });
  rows.sort(function(a,b){ return a.at<b.at?1:-1; });
  $("auditBody").innerHTML = rows.slice(0,300).map(function(a){
    return '<tr class="audit-row"><td>'+dateTimeStr(a.at)+'</td><td>'+esc(a.user_name||"—")+'</td>'
      +'<td>'+(AUDIT_LABELS[a.action]||esc(a.action))+'</td><td>'+esc(a.details||"")+'</td><td style="direction:ltr">'+esc(a.ref||"")+'</td></tr>';
  }).join("") || '<tr><td colspan="5" class="empty-note">مفيش عمليات مسجلة.</td></tr>';
}

$("auditFilter").addEventListener("change", renderAudit);

export { AUDIT_LABELS, renderAudit };
