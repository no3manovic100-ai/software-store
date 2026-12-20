import { auditRecord, flushOutbox, isCloud, loadShift, outboxPut, refreshPending } from "../api.js";
import { S } from "../config.js";
import { dbAll, idbTx } from "../db.js";
import { PAY_METHODS, salePayments } from "../money.js";
import { openPrintPreview } from "../receipt.js";
import { switchView } from "../router.js";
import { $, dateStr, dateTimeStr, esc, fmtN, fmtP, fmtPnum, isoDay, parseMoney, timeStr, toast, uid } from "../util.js";


/* ===================== الوردية ===================== */

function renderShiftChip(){
  var chip = $("shiftChip");
  if(S.shift){ chip.textContent = "الوردية: مفتوحة من "+timeStr(S.shift.opened_at); chip.className="chip"; }
  else { chip.textContent = "الوردية: مقفولة"; chip.className="chip pending bad"; }
}

function renderShiftBanner(){
  var b = $("shiftBanner");
  if(!S.shift){
    b.classList.remove("hidden");
    b.innerHTML = '<div class="notice">مفيش وردية مفتوحة — لازم تفتح وردية وتسجل العُهدة قبل أول عملية بيع. <button class="btn-orange btn-sm" id="bannerOpenShift" style="margin-inline-start:8px">افتح وردية</button></div>';
    var btn = $("bannerOpenShift");
    if(btn) btn.addEventListener("click", function(){ switchView("shift"); });
  } else b.classList.add("hidden");
}

async function shiftSales(){
  if(!S.shift) return [];
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id===S.store.id && s.shift_id===S.shift.id && !s.void; });
  return sales;
}

/* تحصيلات العملاء المسجلة على الوردية دي — النقدي بس هو اللي بيزوّد الدرج */
async function shiftCollections(){
  if(!S.shift) return { cash:0, card:0, wallet:0, total:0, count:0, refund:0 };
  var rows = (await dbAll("customer_ledger")).filter(function(r){
    return r.store_id===S.store.id && r.shift_id===S.shift.id && (r.kind==="payment" || r.kind==="refund");
  });
  var out = { cash:0, card:0, wallet:0, total:0, count:0, refund:0 };
  rows.forEach(function(r){
    var m = r.method||"cash"; var amt = Math.abs(r.amount||0);
    if(r.kind === "refund"){ out.refund += amt; return; }
    out[m] = (out[m]||0) + amt; out.total += amt; out.count++;
  });
  return out;
}

/* النقدية المتوقعة في الدرج: العهدة + نقدي المبيعات + تحصيلات العملاء − رد العربون */
function shiftExpected(t, col){
  return (S.shift ? (S.shift.opening_float||0) : 0) + (t ? t.cash : 0) + (col ? col.cash : 0) - (col ? (col.refund||0) : 0);
}

/* الوردية بتتحسب لكل طريقة دفع على حدة: نقدي / شبكة / فيزا / محفظة.
   صافي كل طريقة = مبيعاتها ناقص مرتجعاتها، ومجموعهم = صافي الوردية. */
function shiftTotals(list){
  var sum = function(arr){ return arr.reduce(function(a,s){ return a+s.total; },0); };
  var sales = list.filter(function(s){ return s.type==="sale"; });
  var rets = list.filter(function(s){ return s.type==="return"; });
  var gross = {}, back = {};
  PAY_METHODS.forEach(function(m){ gross[m] = 0; back[m] = 0; });
  sales.forEach(function(s){
    var p = salePayments(s);
    PAY_METHODS.forEach(function(m){ gross[m] += (p[m]||0); });
  });
  rets.forEach(function(s){
    var p = salePayments(s);
    PAY_METHODS.forEach(function(m){ back[m] += (p[m]||0); });
  });
  var netBy = {}, sumNet = 0;
  PAY_METHODS.forEach(function(m){ netBy[m] = gross[m] - back[m]; sumNet += netBy[m]; });
  return { count:list.length, salesCount:sales.length, retCount:rets.length,
    salesTotal:sum(sales), retTotal:sum(rets), net:sum(sales)-sum(rets),
    cash:netBy.cash, card:netBy.card, visa:netBy.visa, wallet:netBy.wallet, credit:netBy.credit,
    cashGross:gross.cash, cardGross:gross.card, visaGross:gross.visa, walletGross:gross.wallet,
    cashReturns:back.cash, cardReturns:back.card, visaReturns:back.visa, walletReturns:back.wallet,
    creditGross:gross.credit, creditReturns:back.credit,
    byMethodTotal:sumNet,
    discount:list.reduce(function(a,s){ return a+(s.discount||0); },0),
    vat:list.reduce(function(a,s){ return a+(s.type==="return"?-s.vat:s.vat); },0) };
}

async function renderShift(){
  var open = !!S.shift;
  $("shiftOpenBox").classList.toggle("hidden", open);
  var list = await shiftSales();
  var t = shiftTotals(list);
  $("shiftInvoices").textContent = fmtN(t.count);
  $("shiftTotal").textContent = fmtP(t.net);
  $("shiftCashCard").textContent = fmtP(t.cash)+" · "+fmtP(t.card)+" · "+fmtP(t.visa)+" · "+fmtP(t.wallet)+" · آجل "+fmtP(t.credit);
  $("shiftFloat").textContent = open ? fmtP(S.shift.opening_float||0) : "—";
  var shifts = (await dbAll("shifts")).filter(function(sh){ return sh.store_id===S.store.id && sh.status==="closed"; });
  shifts.sort(function(a,b){ return a.closed_at<b.closed_at?1:-1; });
  $("closedShifts").innerHTML = shifts.length ? '<div class="table-wrap"><table><thead><tr><th>الإغلاق</th><th>الكاشير</th><th>الفواتير</th><th>الصافي</th><th>العُهدة</th><th>المتوقع</th><th>المعدود</th><th>الفرق</th></tr></thead><tbody>'
    + shifts.slice(0,20).map(function(z){
        var diff = (z.counted_cash||0) - (z.expected_cash||0);
        return '<tr><td>'+dateTimeStr(z.closed_at)+'</td><td>'+esc(z.cashier_name)+'</td><td>'+fmtN(z.invoice_count||0)+'</td><td>'+fmtP(z.net_total||0)
          +'</td><td>'+fmtP(z.opening_float||0)+'</td><td>'+fmtP(z.expected_cash||0)+'</td><td>'+fmtP(z.counted_cash||0)+'</td>'
          +'<td class="over-short '+(diff>=0?"pos":"neg")+'">'+(diff>=0?"+":"")+fmtP(diff)+'</td></tr>';
      }).join("") + '</tbody></table></div>'
    : '<div class="empty-note">لسه مفيش ورديات اتقفلت.</div>';
  await renderOrphanCard();
}

/* فواتير من غير وردية: بنوريهم بدل ما نستخبيهم — دول مش داخلين في أي تقرير وردية */
async function renderOrphanCard(){
  var card = $("orphanCard");
  if(!card){
    var host = $("closedShifts");
    if(!host || !host.parentNode) return;
    card = document.createElement("div");
    card.id = "orphanCard"; card.className = "card"; card.style.marginTop = "16px";
    host.parentNode.insertBefore(card, host.previousSibling || host);
  }
  var today = isoDay(new Date());
  var all = (await dbAll("sales")).filter(function(s){
    return s.store_id===S.store.id && !s.void && !s.deleted_at && isoDay(s.created_at)===today;
  });
  var orphan = all.filter(function(s){ return !s.shift_id; });
  var sum = orphan.reduce(function(a,s){ return a + (s.type==="return" ? -s.total : s.total); },0);
  card.innerHTML = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><b>فواتير بدون وردية</b>'
    + '<span class="chip">'+fmtN(orphan.length)+'</span><span class="chip">'+fmtP(sum)+'</span></div>'
    + (orphan.length
      ? '<div class="mini">الفواتير دي محفوظة على الجهاز ومش مربوطة بوردية، فمش هتظهر في تقرير وردية. لو دي فواتير قديمة اتحفظت قبل ما الوردية توصل للسيرفر، سيبها زي ما هي.</div>'
        + '<div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>الفاتورة</th><th>الوقت</th><th>النوع</th><th>القيمة</th></tr></thead><tbody>'
        + orphan.slice().sort(function(a,b){ return a.created_at<b.created_at?1:-1; }).map(function(s){
            return '<tr><td>'+fmtN(s.invoice_no)+'</td><td>'+timeStr(s.created_at)+'</td><td>'+(s.type==="return"?"مرتجع":"بيع")+'</td><td>'+fmtP(s.total)+'</td></tr>';
          }).join("")
        + '</tbody></table></div>'
      : '<div class="empty-note">كل فواتير النهاردة مربوطة بوردية.</div>');
}

$("openShiftBtn").addEventListener("click", async function(){
  if(S.shift){ toast("فيه وردية مفتوحة بالفعل."); return; }
  var fl = parseMoney($("openFloat").value);
  var shift = { id:uid(), store_id:S.store.id, register_id:String(S.store.register_id||"1"),
    cashier_id:S.user.id, cashier_name:S.user.name, opened_at:new Date().toISOString(),
    opening_float:fl, status:"open", closed_at:null, counted_cash:null, expected_cash:null, over_short:null, x_count:0 };
  await idbTx(["shifts","audit","outbox"],"readwrite", function(t){
    t.objectStore("shifts").put(shift);
    auditRecord(t, "shift", "فتح وردية بعُهدة "+fmtPnum(fl), "shift:"+shift.id);
    if(isCloud()) outboxPut(t, "shift_open", shift, shift.id);
  });
  S.shift = shift;
  renderShiftChip(); renderShiftBanner(); renderShift();
  await refreshPending(); flushOutbox(true);
  toast("اتفتحت الوردية بعُهدة "+fmtP(fl));
});



async function shiftReportHTML(kind, extra){
  var list = await shiftSales();
  var t = shiftTotals(list);
  var col = await shiftCollections();
  var store = S.store, sh = S.shift || {};
  var _allSales = await dbAll("sales"); var _byId = {}; _allSales.forEach(function(x){ _byId[x.id] = x; });
  var _cross = list.filter(function(s){ if(s.type!=="return") return false; var o = s.ref_invoice_id ? _byId[s.ref_invoice_id] : null; return !o || o.shift_id !== sh.id; });
  var crossLine = _cross.length ? '<div class="sep"></div><div class="r"><span>مرتجع فاتورة من جهاز أو وردية تانية</span><span>'+fmtP(_cross.reduce(function(a,s){ return a + s.total; },0))+'</span></div><div class="mini">المرتجع ده اتصرف من الدرج وفاتورته الأصلية اتعملت على جهاز أو وردية تانية، فالنقدية المتوقعة أقل بالمبلغ ده. مش خطأ من الكاشير.</div>' : '';
  var body = '<div class="receipt-v2"><h4>'+esc(store.name)+'</h4>'
    +'<div class="c small">'+esc(store.address||"")+'</div>'
    +'<div class="c small">'+(store.tax_reg_no?('الرقم الضريبي: '+esc(store.tax_reg_no)):'')+'</div>'
    +'<div class="sep"></div>'
    +'<div class="c" style="font-weight:900;font-size:14px">تقرير '+kind+' — '+(kind==="X"?"قراءة وردية":"إغلاق وردية")+'</div>'
    +'<div class="sep"></div>'
    +'<div class="r"><span>الكاشير</span><span>'+esc(sh.cashier_name||S.user.name)+'</span></div>'
    +'<div class="r"><span>الكاشير/ماكينة</span><span>'+esc(String(sh.register_id||store.register_id||"1"))+'</span></div>'
    +'<div class="r"><span>بداية الوردية</span><span>'+dateTimeStr(sh.opened_at||new Date())+'</span></div>'
    +'<div class="r"><span>وقت التقرير</span><span>'+dateTimeStr(new Date())+'</span></div>'
    +'<div class="sep"></div>'
    +'<div class="r"><span>عدد الفواتير</span><span>'+fmtN(t.count)+'</span></div>'
    +'<div class="r"><span>فواتير بيع</span><span>'+fmtN(t.salesCount)+'</span></div>'
    +'<div class="r"><span>مرتجعات</span><span>'+fmtN(t.retCount)+'</span></div>'
    +'<div class="r"><span>إجمالي البيع</span><span>'+fmtP(t.salesTotal)+'</span></div>'
    +'<div class="r"><span>إجمالي المرتجعات</span><span>'+fmtP(t.retTotal)+'</span></div>'
    +'<div class="r"><span>الخصومات</span><span>'+fmtP(t.discount)+'</span></div>'
    +'<div class="r"><span>الضريبة</span><span>'+fmtP(t.vat)+'</span></div>'
    +'<div class="sep"></div>'
    +'<div class="r"><span>مبيعات نقدي</span><span>'+fmtP(t.cashGross)+'</span></div>'
    +'<div class="r"><span>مرتجعات نقدي</span><span>'+fmtP(t.cashReturns)+'</span></div>'
    +'<div class="r"><span>مبيعات شبكة</span><span>'+fmtP(t.cardGross)+'</span></div>'
    +'<div class="r"><span>مرتجعات شبكة</span><span>'+fmtP(t.cardReturns)+'</span></div>'
    +'<div class="r"><span>مبيعات فيزا</span><span>'+fmtP(t.visaGross)+'</span></div>'
    +'<div class="r"><span>مرتجعات فيزا</span><span>'+fmtP(t.visaReturns)+'</span></div>'
    +'<div class="r"><span>مبيعات محفظة</span><span>'+fmtP(t.walletGross)+'</span></div>'
    +'<div class="r"><span>مرتجعات محفظة</span><span>'+fmtP(t.walletReturns)+'</span></div>'
    +'<div class="sep"></div>'
    +'<div class="r"><span>صافي نقدي</span><span>'+fmtP(t.cash)+'</span></div>'
    +'<div class="r"><span>صافي شبكة</span><span>'+fmtP(t.card)+'</span></div>'
    +'<div class="r"><span>صافي فيزا</span><span>'+fmtP(t.visa)+'</span></div>'
    +'<div class="r"><span>صافي محفظة</span><span>'+fmtP(t.wallet)+'</span></div>'
    +'<div class="r"><span>مبيعات آجل</span><span>'+fmtP(t.creditGross)+'</span></div>'
    +'<div class="r"><span>مرتجعات آجل</span><span>'+fmtP(t.creditReturns)+'</span></div>'
    +'<div class="tot r"><span>صافي الوردية</span><span>'+fmtP(t.net)+'</span></div>'
    +'<div class="sep"></div>'
    +'<div class="r"><span>تحصيلات نقدية من العملاء</span><span>'+fmtP(col.cash)+'</span></div>'
    +'<div class="r"><span>تحصيلات شبكة من العملاء</span><span>'+fmtP(col.card)+'</span></div>'
    +'<div class="r"><span>تحصيلات محفظة من العملاء</span><span>'+fmtP(col.wallet)+'</span></div>'
    +'<div class="r"><span>رد عربون حجوزات</span><span>'+fmtP(col.refund||0)+'</span></div>';
  if(kind==="Z"){
    body += '<div class="r"><span>العُهدة الافتتاحية</span><span>'+fmtP(sh.opening_float||0)+'</span></div>'
      +'<div class="r"><span>النقدية المتوقعة</span><span>'+fmtP(extra.expected)+'</span></div>'
      +'<div class="r"><span>النقدية المعدودة</span><span>'+fmtP(extra.counted)+'</span></div>'
      +'<div class="tot r"><span>'+(extra.diff>=0?"زيادة":"عجز")+'</span><span>'+(extra.diff>=0?"+":"")+fmtP(extra.diff)+'</span></div>'
      + (crossLine || '')
      +'<div class="c small">تم إغلاق الوردية — التقرير نهائي</div>';
  } else {
    body += '<div class="r"><span>النقدية المتوقعة حتى الآن</span><span>'+fmtP((sh.opening_float||0)+t.cash+col.cash)+'</span></div>'
      +'<div class="c small">تقرير X — الوردية لسه مفتوحة</div>';
  }
  body += '<div class="sep"></div><div class="c small">'+esc(store.name)+' — '+dateStr(new Date())+'</div></div>';
  return body;
}

$("printXBtn").addEventListener("click", async function(){
  if(!S.shift){ toast("مفيش وردية مفتوحة."); return; }
  var html = await shiftReportHTML("X", null);
  openPrintPreview("تقرير X — قراءة الوردية", html, "receipt");
});


$("printZBtn").addEventListener("click", async function(){
  if(!S.shift){ toast("مفيش وردية مفتوحة."); return; }
  var list = await shiftSales();
  var t = shiftTotals(list);
  var col = await shiftCollections();
  var expected = shiftExpected(t, col);
  $("zSummary").innerHTML = '<div class="stat-line"><span>صافي مبيعات الوردية</span><b>'+fmtP(t.net)+'</b></div>'
    +'<div class="stat-line"><span>صافي نقدي</span><b>'+fmtP(t.cash)+'</b></div>'
    +'<div class="stat-line"><span>صافي شبكة</span><b>'+fmtP(t.card)+'</b></div>'
    +'<div class="stat-line"><span>صافي فيزا</span><b>'+fmtP(t.visa)+'</b></div>'
    +'<div class="stat-line"><span>صافي محفظة</span><b>'+fmtP(t.wallet)+'</b></div>'
    +'<div class="stat-line"><span>آجل على العملاء</span><b>'+fmtP(t.credit)+'</b></div>'
    +'<div class="stat-line"><span>مرتجعات نقدي</span><b>'+fmtP(t.cashReturns)+'</b></div>'
    +'<div class="stat-line"><span>تحصيلات نقدية من العملاء (أقساط ودفعات)</span><b>'+fmtP(col.cash)+'</b></div>'
    +'<div class="stat-line"><span>رد عربون حجوزات (خارج من الدرج)</span><b>'+fmtP(col.refund||0)+'</b></div>'
    +'<div class="stat-line"><span>العُهدة الافتتاحية</span><b>'+fmtP(S.shift.opening_float||0)+'</b></div>'
    +'<div class="stat-line"><span>النقدية المتوقعة في الدرج</span><b>'+fmtP(expected)+'</b></div>';
  $("zCounted").value = "";
  $("zCalc").innerHTML = "";
  $("zModal").classList.remove("hidden");
  setTimeout(function(){ $("zCounted").focus(); },50);
});


$("zCounted").addEventListener("input", async function(){
  var list = await shiftSales();
  var t = shiftTotals(list);
  var col = await shiftCollections();
  var expected = shiftExpected(t, col);
  var counted = parseMoney(this.value);
  if(!this.value){ $("zCalc").innerHTML=""; return; }
  var diff = counted - expected;
  $("zCalc").innerHTML = '<div class="stat-line"><span>الفرق (زيادة / عجز)</span><b class="over-short '+(diff>=0?"pos":"neg")+'">'+(diff>=0?"+":"")+fmtP(diff)+'</b></div>';
});


$("zCancelBtn").addEventListener("click", function(){ $("zModal").classList.add("hidden"); });


$("zConfirmBtn").addEventListener("click", async function(){
  if(!S.shift){ return; }
  /* تقرير Z نهائي: مينفعش يتقفل وفيه استبدال لسه ما اتزامنش — الصفوف المحلية وقتها تقديرية */
  if(isCloud()){
    var pendEx = (await dbAll("outbox")).filter(function(r){ return r.kind==="exchange"; });
    if(pendEx.length){ toast("فيه استبدال لسه ما اتزامنش مع السيرفر. خلّي النت يرجع واستنى المزامنة تخلص، وبعدها اقفل الوردية — عشان تقرير Z يطلع بأرقامه الصح."); return; }
  }
  if(!$("zCounted").value){ toast("ادخل النقدية المعدودة."); return; }
  var list = await shiftSales();
  var t = shiftTotals(list);
  var col = await shiftCollections();
  var expected = shiftExpected(t, col);
  var counted = parseMoney($("zCounted").value);
  var diff = counted - expected;
  var sh = Object.assign({}, S.shift, {
    status:"closed", closed_at:new Date().toISOString(), counted_cash:counted, expected_cash:expected,
    over_short:diff, invoice_count:t.count, net_total:t.net, sales_total:t.salesTotal, ret_total:t.retTotal,
    collections_cash:col.cash, collections_card:col.card, collections_wallet:col.wallet, collections_refund:col.refund||0, cash_total:t.cash, card_total:t.card, visa_total:t.visa, wallet_total:t.wallet, credit_total:t.credit, closed_by:S.user.name
  });
  await idbTx(["shifts","audit","outbox"],"readwrite", function(tr){
    tr.objectStore("shifts").put(sh);
    auditRecord(tr, "shift", "إغلاق وردية — متوقع "+fmtPnum(expected)+" · معدود "+fmtPnum(counted)+" · فرق "+fmtPnum(diff), "shift:"+sh.id);
    if(isCloud()) outboxPut(tr, "shift_close", sh, sh.id);
  });
  var html = await shiftReportHTML("Z", { expected:expected, counted:counted, diff:diff });
  S.shift = null;
  $("zModal").classList.add("hidden");
  await loadShift(); renderShiftChip(); renderShiftBanner(); renderShift();
  await refreshPending(); flushOutbox(true);
  openPrintPreview("تقرير Z — إغلاق الوردية", html, "receipt");
  toast("اتقفلت الوردية — "+(diff>=0?"زيادة ":"عجز ")+fmtP(Math.abs(diff)));
});

export { renderShiftChip, renderShiftBanner, shiftSales, shiftTotals, renderShift, shiftReportHTML };
