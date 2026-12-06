import { auditRecord, flushOutbox, isCloud, loadProducts, outboxPut, refreshPending } from "../api.js";
import { requireManager } from "../auth.js";
import { S } from "../config.js";
import { dbAll, dbGet, idbReq, idbTx } from "../db.js";
import { openPrintPreview, receiptHTML } from "../receipt.js";
import { $, esc, fmtN, fmtP, fmtPnum, isoDay, qtyLabel, timeStr, toast } from "../util.js";
import { renderProducts } from "./cashier.js";
import { renderShiftChip } from "./shift.js";



/* ===================== التقارير ===================== */

async function todaySales(){
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id===S.store.id; });
  var today = isoDay(new Date());
  return sales.filter(function(s){ return isoDay(s.created_at)===today; });
}

async function renderReports(){
  var ts = await todaySales();
  var live = ts.filter(function(s){ return !s.void; });
  var salesOnly = live.filter(function(s){ return s.type==="sale"; });
  var returns = live.filter(function(s){ return s.type==="return"; });
  var sum = function(arr){ return arr.reduce(function(a,s){ return a+s.total; },0); };
  var cash = sum(live.filter(function(s){ return s.pay_method==="cash" && s.type==="sale"; })) - sum(returns.filter(function(s){ return s.pay_method==="cash"; }));
  var card = sum(live.filter(function(s){ return s.pay_method==="card"; }));
  var net = sum(live.filter(function(s){ return s.type==="sale"; })) - sum(returns);
  var vatTotal = live.reduce(function(a,s){ return a + (s.type==="return" ? -s.vat : s.vat); },0);
  $("reportKpis").innerHTML =
    '<div class="card kpi"><div class="num">'+fmtP(net)+'</div><div class="lbl">صافي مبيعات اليوم</div></div>'
    +'<div class="card kpi"><div class="num">'+fmtN(salesOnly.length)+'</div><div class="lbl">فواتير بيع اليوم</div></div>'
    +'<div class="card kpi orange"><div class="num">'+fmtP(cash)+'</div><div class="lbl">نقدي (بعد المرتجعات)</div></div>'
    +'<div class="card kpi orange"><div class="num">'+fmtP(card)+'</div><div class="lbl">شبكة / كارت</div></div>'
    +'<div class="card kpi"><div class="num">'+fmtP(vatTotal)+'</div><div class="lbl">ضريبة اليوم</div></div>';
  $("todayReport").innerHTML = '<div class="totals" style="border:none;padding:0">'
    +'<div class="row"><span>عدد فواتير البيع</span><b>'+fmtN(salesOnly.length)+'</b></div>'
    +'<div class="row"><span>عدد المرتجعات</span><b>'+fmtN(returns.length)+'</b></div>'
    +'<div class="row"><span>إجمالي الخصومات</span><b>'+fmtP(live.reduce(function(a,s){ return a+(s.discount||0); },0))+'</b></div>'
    +'<div class="row"><span>الضريبة المحتسبة</span><b>'+fmtP(vatTotal)+'</b></div>'
    +'<div class="row"><span>مبيعات نقدي</span><b>'+fmtP(cash)+'</b></div>'
    +'<div class="row"><span>مبيعات شبكة</span><b>'+fmtP(card)+'</b></div>'
    +'<div class="row grand"><span>الصافي</span><span>'+fmtP(net)+'</span></div></div>';
  var agg = {};
  var allItems = await dbAll("sale_items");
  salesOnly.forEach(function(s){
    allItems.filter(function(i){ return i.sale_id===s.id; }).forEach(function(l){
      agg[l.name] = (agg[l.name]||0) + l.milli;
    });
  });
  var top = Object.keys(agg).map(function(k){ return { name:k, milli:agg[k] }; }).sort(function(a,b){ return b.milli-a.milli; }).slice(0,6);
  var max = top.length ? top[0].milli : 1;
  $("topReport").innerHTML = top.length ? top.map(function(t){
    return '<div class="bar-row"><span class="nm">'+esc(t.name)+'</span><span class="track"><span class="fill" style="display:block;width:'
      + Math.round(t.milli/max*100)+'%"></span></span><span class="val">'+fmtN(t.milli/1000)+'</span></div>';
  }).join("") : '<div class="empty-note">لسه مفيش مبيعات النهاردة.</div>';
  var costVal=0, sellVal=0;
  $("stockBody").innerHTML = S.products.map(function(p){
    var q = (p.stock_milli||0)/1000;
    costVal += Math.round(p.buy_price*q); sellVal += Math.round(p.sell_price*q);
    return '<tr><td><b>'+esc(p.name)+'</b></td><td>'+qtyLabel(p.stock_milli||0,p.unit)+'</td><td>'+fmtP(p.buy_price)+'</td><td>'
      + fmtP(Math.round(p.buy_price*q))+'</td><td>'+fmtP(p.sell_price)+'</td><td>'+fmtP(Math.round(p.sell_price*q))+'</td></tr>';
  }).join("");
  $("stockSummary").innerHTML = 'إجمالي قيمة المخزون بسعر الشراء: <b style="color:var(--green)">'+fmtP(costVal)
    +'</b> · القيمة المتوقعة بسعر البيع: <b style="color:var(--orange)">'+fmtP(sellVal)+'</b> · هامش متوقع: <b>'+fmtP(sellVal-costVal)+'</b>';
  $("salesBody").innerHTML = ts.slice().sort(function(a,b){ return a.created_at<b.created_at?1:-1; }).map(function(s){
    var badge = s.void ? '<span class="badge low">ملغاة</span>' : (s.type==="return" ? '<span class="badge warn">مرتجع</span>' : '<span class="badge ok">بيع</span>');
    return '<tr><td>'+fmtN(s.invoice_no)+'</td><td>'+timeStr(s.created_at)+'</td><td>'+esc(s.cashier_name)+'</td>'
      +'<td>'+badge+'</td><td>'+(s.pay_method==="cash"?"نقدي":"شبكة")+'</td><td><b>'+fmtP(s.total)+'</b></td>'
      +'<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-reprint="'+esc(s.id)+'">🖨 إعادة طباعة</button>'
      +(s.type==="sale" && !s.void ? ' <button class="btn-ghost btn-sm" data-void="'+esc(s.id)+'">إلغاء</button>' : '')
      +'</td></tr>';
  }).join("") || '<tr><td colspan="7" class="empty-note">مفيش فواتير النهاردة لسه.</td></tr>';
  var rb = document.querySelectorAll("[data-reprint]");
  for(var i=0;i<rb.length;i++){
    rb[i].addEventListener("click", async function(){
      var id = this.getAttribute("data-reprint");
      var s = await dbGet("sales", id);
      if(!s) return;
      var items = (await dbAll("sale_items")).filter(function(x){ return x.sale_id===s.id; });
      openPrintPreview("فاتورة "+fmtN(s.invoice_no), receiptHTML(s, items), "receipt");
    });
  }
  var vb = document.querySelectorAll("[data-void]");
  for(var v=0;v<vb.length;v++){
    vb[v].addEventListener("click", function(){
      var id = this.getAttribute("data-void");
      requireManager("إلغاء فاتورة — محتاج رقم سر المدير", function(){ voidSale(id); }, true);
    });
  }
}

async function voidSale(id){
  var s = await dbGet("sales", id);
  if(!s || s.void) return;
  var items = (await dbAll("sale_items")).filter(function(x){ return x.sale_id===s.id; });
  try {
    await idbTx(["products","sales","audit","outbox"],"readwrite", async function(t){
      for(var i=0;i<items.length;i++){
        var it = items[i];
        var p = await idbReq(t.objectStore("products").get(it.product_id));
        if(p){ p.stock_milli = (p.stock_milli||0) + it.milli*it.factor; t.objectStore("products").put(p); }
      }
      s.void = true; s.voided_at = new Date().toISOString(); s.voided_by = S.user.name;
      t.objectStore("sales").put(s);
      auditRecord(t, "void", "إلغاء فاتورة رقم "+s.invoice_no+" بقيمة "+fmtPnum(s.total), "invoice:"+s.invoice_no);
      if(isCloud()) outboxPut(t, "void", { id:s.id, voided_by:S.user.name, approval:S.approval||null }, s.id);
    });
  } catch(err){ toast(err.message||"فشل إلغاء الفاتورة"); return; }
  await loadProducts();
  renderReports(); renderProducts(); renderShiftChip();
  await refreshPending(); flushOutbox(true);
  toast("اتلغت الفاتورة رقم "+fmtN(s.invoice_no)+" ورجع المخزون.");
}

export { todaySales, renderReports, voidSale };
