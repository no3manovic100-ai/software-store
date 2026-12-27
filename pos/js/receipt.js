import { S } from "./config.js";
import { dbAll } from "./db.js";
import { $, dateStr, esc, fmtN, fmtP, fmtPnum, qtyLabel, timeStr, toast, docNo } from "./util.js";
import { todaySales } from "./views/reports.js";
import { payLabel, salePayments } from "./money.js";
import * as PM from "./paymethods.js";
import { printDoc } from "./print.js";
import { shiftTotals } from "./views/shift.js";



/* ===================== الإيصال والطباعة ===================== */

function receiptHTML(sale, items){
  var store = S.store;
  var _show = store.invoice_show || {};
  var show = function(k){ return _show[k] !== false; };
  var pays = salePayments(sale);
  var qrText = (store.qr_payload||"") ? store.qr_payload+" | INV:"+sale.invoice_no+" | "+fmtPnum(sale.total)
    : "INV:"+sale.invoice_no+" | "+sale.created_at.slice(0,10)+" | "+fmtPnum(sale.total)+" EGP";
  var rows = items.map(function(l){
    var qty = (Number(l.milli||0)/1000).toLocaleString("ar-EG-u-nu-latn",{maximumFractionDigits:3});
    return '<tr><td class="nm">'+esc(l.name)
      + (l.discount>0 ? '<div class="small">🎁 '+esc(l.promo||"عرض")+' −'+fmtPnum(l.discount)+'</div>' : '')
      + (l.manual_disc>0 ? '<div class="small">خصم −'+fmtPnum(l.manual_disc)+'</div>' : '')
      + (l.override ? '<div class="small">سعر معدّل بموافقة المدير</div>' : '')
      + '</td><td class="n">'+qty+'</td><td class="n">'+fmtPnum(l.unit_price)+'</td><td class="n b">'+fmtPnum(l.line_total)+'</td></tr>';
  }).join("");
  var itemsCount = items.length;
  return '<div class="receipt-v2">'
    +'<img class="store-logo" src="'+esc(store.logo || 'assets/store-logo.png')+'" alt="" onerror="this.remove()" />'
    +(show("name") ? '<h4>'+esc(store.name)+'</h4>' : '')
    +(show("tax") && store.tax_reg_no ? '<div class="c small">الرقم الضريبي: '+esc(store.tax_reg_no)+'</div>' : '')
    +'<div class="sep"></div>'
    +(sale.void ? '<div class="voidmark">فاتورة ملغاة</div>' : '')
    +(sale.type==="return" ? '<div class="c" style="font-weight:900">إيصال مرتجع</div>' : '')
    +'<div class="r">'+(show("invoice_no") ? '<span>رقم العملية <b>'+(sale.delivery ? 'D-' : '')+docNo(sale.type==='return'?'return':'sale', sale.invoice_no)+'</b></span>' : '<span></span>')
    +(show("pay_method") ? '<span>'+esc(sale.mid ? PM.label(sale.mid) : payLabel(sale.pay_method))+'</span>' : '')+'</div>'
    +'<div class="r">'+(show("date") ? '<span>التاريخ <b>'+dateStr(sale.created_at)+'</b></span>' : '<span></span>')
    +(show("time") ? '<span>'+timeStr(sale.created_at)+'</span>' : '')+'</div>'
    +(show("cashier") && sale.cashier_name ? '<div class="r"><span>الكاشير</span><span>'+esc(sale.cashier_name)+'</span></div>' : '')
     +(sale.customer_name ? '<div class="r"><span>العميل</span><span>'+esc(sale.customer_name)+'</span></div>' : '')
    +(sale.driver_name ? '<div class="r"><span>الطيار</span><span>'+esc(sale.driver_name)+'</span></div>' : '')
    +(show("register") ? '<div class="r"><span>الماكينة</span><span>'+esc(String(sale.register_id||"1"))+'</span></div>' : '')
    +(sale.type==="return" && sale.ref_invoice_id ? '<div class="r"><span>مرجع الفاتورة</span><span>'+esc(String(sale.ref_no||""))+'</span></div>' : '')
    +'<table class="rc-tbl"><thead><tr><th>الصنف</th><th>العدد</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>'
    + rows
    +'</tbody></table>'
    +(show("subtotal") ? '<div class="r"><span>الإجمالي قبل العروض</span><span>'+fmtPnum(sale.subtotal)+'</span></div>' : '')
    +(show("subtotal") ? '<div class="r"><span>قيمة العروض والخصومات</span><span>-'+fmtPnum(sale.discount||0)+'</span></div>' : '')
    +(show("subtotal") ? '<div class="tot r"><span>الإجمالي بعد العروض</span><span>'+fmtPnum((sale.subtotal||0)-(sale.discount||0))+' ج</span></div>' : '')
    +(show("vat") ? '<div class="r vatline"><span>ض.ق.م ('+((sale.vat_bp||0)/100).toLocaleString("ar-EG-u-nu-latn",{maximumFractionDigits:2})+'٪'+(sale.vat_mode==="included"?" مشمولة":"")+')</span><span>'+fmtPnum(sale.vat)+'</span></div>' : '')
    +(sale.delivery_fee ? '<div class="r"><span>سعر الدليفري</span><span>'+fmtPnum(sale.delivery_fee)+'</span></div>' : '')
    +'<div class="r"><span>عدد الأصناف</span><span>'+fmtN(itemsCount)+'</span></div>'
    +'<div class="tot r"><span>'+(sale.type==="return"?"المبلغ المسترد":"المجموع الكلي")+'</span><span>'+fmtPnum(sale.total)+' ج</span></div>'
    +(sale.credit_amount>0 ? '<div class="r"><span>'+(sale.type==="return"?"آجل اتخصم من المستحق":"آجل على العميل")+'</span><span>'+fmtPnum(sale.credit_amount)+'</span></div>' : '')
    +(sale.customer_balance!=null ? '<div class="r"><span>المستحق بعد الفاتورة</span><span>'+fmtPnum(sale.customer_balance)+'</span></div>' : '')
    +(sale.points_used>0 ? '<div class="r"><span>نقاط مستخدمة</span><span>'+fmtN(sale.points_used)+'</span></div>' : '')
    +(sale.points_earned>0 ? '<div class="r"><span>نقاط مكتسبة</span><span>'+fmtN(sale.points_earned)+'</span></div>' : '')
    +(pays.list.length>1 ? pays.list.map(function(x){
        return '<div class="r"><span>'+esc(PM.label(x.method))+'</span><span>'+fmtPnum(x.amount)+'</span></div>';
      }).join("") : '')
    +(pays.cash>0 && sale.type!=="return" ? '<div class="r"><span>المطلوب نقدي</span><span>'+fmtPnum(sale.total)+'</span></div><div class="r"><span>نقدي مدفوع</span><span>'+fmtPnum(sale.paid)+'</span></div><div class="r"><span>المستحق نقدي</span><span>'+fmtPnum(sale.change||0)+'</span></div>' : '')
    +(sale.reason ? '<div class="sep"></div><div class="small">السبب: '+esc(sale.reason)+'</div>' : '')
    +'<div class="sep"></div>'
    +(show("qr") ? '<div class="qrbox">QR<br>'+esc(qrText).slice(0,60)+'</div><div class="c small">امسح الكود للتحقق من الفاتورة</div>' : '')
    +'<div class="sep"></div>'
    +(show("phone") && store.phone ? '<div class="c b" dir="ltr">'+esc(store.phone)+'</div>' : '')
    +(show("address") && store.address ? '<div class="c small">العنوان: '+esc(store.address)+'</div>' : '')
    +(show("thanks") ? '<div class="c small">شكراً لزيارتكم — نسعد بخدمتكم دائماً</div>' : '')
    +'</div>';
}

var pendingPrint = null;


function openPrintPreview(title, html, kind){
  pendingPrint = { html:html, kind:kind||"receipt" };
  $("printModalTitle").textContent = title;
  $("printPreview").innerHTML = '<div class="preview-doc">'+html+'</div>';
  var a4=$("doPrintA4Btn"); if(a4) a4.classList.toggle("hidden", kind!=="report");
  $("printModal").classList.remove("hidden");
}

$("printCancelBtn").addEventListener("click", function(){ $("printModal").classList.add("hidden"); });


$("doPrintA4Btn").addEventListener("click", function(){
  if(!pendingPrint) return;
  $("printModal").classList.add("hidden");
  var htmlA4 = pendingPrint.html;
  if(($("printModalTitle").textContent||"").indexOf("الجرد")>=0){
    var cv=0,sv=0;
    var rows=S.products.map(function(p){var q=(p.stock_milli||0)/1000;cv+=Math.round(p.buy_price*q);sv+=Math.round(p.sell_price*q);
      return '<tr><td>'+esc(p.name)+'</td><td>'+qtyLabel(p.stock_milli||0,p.unit)+'</td><td>'+fmtP(p.buy_price)+'</td><td>'+fmtP(Math.round(p.buy_price*q))+'</td><td>'+fmtP(p.sell_price)+'</td><td>'+fmtP(Math.round(p.sell_price*q))+'</td></tr>';}).join("");
    htmlA4='<div dir="rtl" style="font-family:inherit;color:#000"><h2 style="text-align:center;margin:0">'+esc(S.store.name)+' — تقرير الجرد</h2>'
      +'<p style="text-align:center">'+dateStr(new Date())+' — '+timeStr(new Date())+' — '+esc(S.user.name)+'</p>'
      +'<table style="width:100%;border-collapse:collapse" border="1" cellpadding="6"><thead><tr><th>الصنف</th><th>الكمية الحالية</th><th>سعر الشراء</th><th>قيمة المخزون (شراء)</th><th>سعر البيع</th><th>القيمة المتوقعة (بيع)</th></tr></thead><tbody>'+rows+'</tbody>'
      +'<tfoot><tr><td colspan="3"><b>الإجمالي</b></td><td><b>'+fmtP(cv)+'</b></td><td></td><td><b>'+fmtP(sv)+'</b></td></tr></tfoot></table>'
      +'<p>هامش متوقع: <b>'+fmtP(sv-cv)+'</b></p></div>';
  }
  printDoc(htmlA4, "a4", {forceBrowser:true}).catch(function(err){ toast("فشلت الطباعة: "+(err.message||err)); });
});
$("doPrintBtn").addEventListener("click", function(){
  if(!pendingPrint) return;
  $("printModal").classList.add("hidden");
  printDoc(pendingPrint.html, pendingPrint.kind).catch(function(err){
    toast("فشلت الطباعة: "+(err.message||err));
  });
});


var prBtns = document.querySelectorAll("[data-print-report]");


for(var pi=0;pi<prBtns.length;pi++){
  prBtns[pi].addEventListener("click", async function(){
    var kind = this.getAttribute("data-print-report");
    var html = await reportHTML(kind);
    var titles = { today:"تقرير مبيعات اليوم", top:"أكثر الأصناف مبيعاً", stock:"تقرير الجرد" };
    openPrintPreview(titles[kind], html, "report");
  });
}

async function reportHTML(kind){
  var store = S.store, ts = (await todaySales()).filter(function(s){ return !s.void; });
  var head = '<div class="receipt-v2">'+'<img class="store-logo" src="'+esc(store.logo || 'assets/store-logo.png')+'" alt="" onerror="this.remove()" />'+'<h4>'+esc(store.name)+'</h4><div class="c small">'+dateStr(new Date())+' — '+timeStr(new Date())+' — '+esc(S.user.name)+'</div><div class="sep"></div>';
  if(kind==="today"){
    var t = shiftTotals(ts);
    return head+'<div class="c" style="font-weight:900">تقرير مبيعات اليوم</div><div class="sep"></div>'
      +'<div class="r"><span>عدد الفواتير</span><span>'+fmtN(t.count)+'</span></div>'
      +'<div class="r"><span>فواتير بيع</span><span>'+fmtN(t.salesCount)+'</span></div>'
      +'<div class="r"><span>مرتجعات</span><span>'+fmtN(t.retCount)+'</span></div>'
      +'<div class="r"><span>نقدي</span><span>'+fmtP(t.cash)+'</span></div>'
      +'<div class="r"><span>شبكة</span><span>'+fmtP(t.card)+'</span></div>'
      +'<div class="r"><span>فيزا</span><span>'+fmtP(t.visa)+'</span></div>'
      +'<div class="r"><span>محفظة</span><span>'+fmtP(t.wallet)+'</span></div>'
      +'<div class="r"><span>الضريبة</span><span>'+fmtP(t.vat)+'</span></div>'
      +'<div class="tot r"><span>الصافي</span><span>'+fmtP(t.net)+'</span></div></div>';
  }
  if(kind==="top"){
    var allItems = await dbAll("sale_items"), agg = {};
    ts.filter(function(s){ return s.type==="sale"; }).forEach(function(s){
      allItems.filter(function(i){ return i.sale_id===s.id; }).forEach(function(l){ agg[l.name]=(agg[l.name]||0)+l.milli; });
    });
    var top = Object.keys(agg).map(function(k){ return {name:k, milli:agg[k]}; }).sort(function(a,b){ return b.milli-a.milli; }).slice(0,10);
    return head+'<div class="c" style="font-weight:900">أكثر الأصناف مبيعاً</div><div class="sep"></div>'
      + top.map(function(x,i){ return '<div class="r"><span>'+fmtN(i+1)+'. '+esc(x.name)+'</span><span>'+fmtN(x.milli/1000)+'</span></div>'; }).join("")
      +'</div>';
  }
  var cv=0, sv=0;
  var rows = S.products.map(function(p){
    var q = (p.stock_milli||0)/1000;
    cv += Math.round(p.buy_price*q); sv += Math.round(p.sell_price*q);
    return '<div class="r"><span>'+esc(p.name)+' ('+qtyLabel(p.stock_milli||0,p.unit)+')</span><span>'+fmtP(Math.round(p.sell_price*q))+'</span></div>';
  }).join("");
  return head+'<div class="c" style="font-weight:900">تقرير الجرد</div><div class="sep"></div>'+rows
    +'<div class="sep"></div><div class="r"><span>قيمة المخزون (شراء)</span><span>'+fmtP(cv)+'</span></div>'
    +'<div class="r"><span>القيمة المتوقعة (بيع)</span><span>'+fmtP(sv)+'</span></div></div>';
}

export { receiptHTML, pendingPrint, openPrintPreview, prBtns, reportHTML };
