import { auditRecord, flushOutbox, isCloud, loadShift, outboxPut, refreshPending, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import * as PM from "../paymethods.js";
import { dbAll, dbDel, dbPut, idbTx } from "../db.js";
import { PAY_METHODS, salePayments } from "../money.js";
import { openPrintPreview, receiptHTML } from "../receipt.js";
import { switchView } from "../router.js";
import { DENOMS, cashMoveMethod, denomTotal, shiftCashMoves } from "./extras.js";
import { $, csvCell, genModal, dateStr, dateTimeStr, esc, fmtN, fmtP, fmtPnum, isoDay, parseMoney, normAr, timeStr, toast, uid } from "../util.js";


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
  if(!S.shift) return { cash:0, card:0, wallet:0, total:0, count:0 };
  var rows = (await dbAll("customer_ledger")).filter(function(r){
    return r.store_id===S.store.id && r.shift_id===S.shift.id && r.kind==="payment";
  });
  var out = { cash:0, card:0, wallet:0, total:0, count:rows.length };
  rows.forEach(function(r){ var m = r.method||"cash"; var amt = Math.abs(r.amount||0); out[m] = (out[m]||0) + amt; out.total += amt; });
  return out;
}

/* النقدية المتوقعة = عُهدة + كاش مبيعات + تحصيلات نقدية + صافي حركات الصندوق */
async function expectedCash(t, col){
  var cm = await shiftCashMoves();
  return { expected:(S.shift?S.shift.opening_float||0:0) + cashLikeNet(t) + col.cash + cm.net, cashMoves:cm };
}

/* الوردية بتتحسب لكل طريقة دفع على حدة: نقدي / شبكة / فيزا / محفظة.
   صافي كل طريقة = مبيعاتها ناقص مرتجعاتها، ومجموعهم = صافي الوردية. */
/* مجموع الطرق اللي بتتحسب كاش في الدرج (بما فيها «نقدي») */
function cashLikeNet(t){
  var total = 0;
  try{
    var seen = {};
    PM.list().forEach(function(m){
      if(PM.isCashKey(m.id)){
        var v = (t && t.netByKey && t.netByKey[m.id] != null) ? t.netByKey[m.id] : (m.id === "cash" ? t.cash : 0);
        total += (v || 0); seen[m.id] = true;
      }
    });
    if(!seen["cash"] && t) total += (t.cash || 0);
  }catch(e){ total = (t && t.cash) || 0; }
  return total;
}

/* صفوف طرق الدفع في التقارير: بتتاخد من طرق الدفع المتفعّلة في الإعدادات
   بنفس الاسم والترتيب، ومجموع كل طريقة من فواتير الوردية نفسها. */
function shiftMethodRows(t){
  var ms = PM.activeMethods();
  if(!ms.length) ms = [{ id:"cash", name:"نقدي" }];
  return ms.map(function(m){
    var n = (t && t.netByKey && t.netByKey[m.id] != null) ? t.netByKey[m.id] : 0;
    return '<div class="r"><span>'+esc(m.name)+'</span><span>'+fmtP(n)+'</span></div>';
  }).join("");
}

function shiftMethodReturns(t){
  var ms = PM.activeMethods().filter(function(m){
    return t && t.backByKey && (t.backByKey[m.id]||0) > 0;
  });
  if(!ms.length) return "";
  return ms.map(function(m){
    return '<div class="r"><span>مرتجع '+esc(m.name)+'</span><span>'+fmtP(t.backByKey[m.id]||0)+'</span></div>';
  }).join("");
}

function shiftTotals(list){
  var sum = function(arr){ return arr.reduce(function(a,s){ return a+s.total; },0); };
  var sales = list.filter(function(s){ return s.type==="sale"; });
  var rets = list.filter(function(s){ return s.type==="return"; });
  var gross = {}, back = {};
  var keys = PAY_METHODS.slice();
  try{ PM.list().forEach(function(m){ if(keys.indexOf(m.id) < 0) keys.push(m.id); }); }catch(e){}
  keys.forEach(function(m){ gross[m] = 0; back[m] = 0; });
  sales.forEach(function(s){
    var p = salePayments(s);
    keys.forEach(function(m){ gross[m] += (p[m]||0); });
  });
  rets.forEach(function(s){
    var p = salePayments(s);
    keys.forEach(function(m){ back[m] += (p[m]||0); });
  });
  var netBy = {}, sumNet = 0;
  PAY_METHODS.forEach(function(m){ netBy[m] = gross[m] - back[m]; sumNet += netBy[m]; });
  var netByKey = {};
  Object.keys(gross).forEach(function(k){ netByKey[k] = (gross[k]||0) - (back[k]||0); });
  return { count:list.length, salesCount:sales.length, retCount:rets.length,
    salesTotal:sum(sales), retTotal:sum(rets), net:sum(sales)-sum(rets),
    cash:netBy.cash, card:netBy.card, visa:netBy.visa, wallet:netBy.wallet, credit:netBy.credit,
    cashGross:gross.cash, cardGross:gross.card, visaGross:gross.visa, walletGross:gross.wallet,
    cashReturns:back.cash, cardReturns:back.card, visaReturns:back.visa, walletReturns:back.wallet,
    creditGross:gross.credit, creditReturns:back.credit,
    byMethodTotal:sumNet, netByKey:netByKey, grossByKey:gross, backByKey:back,
    discount:list.reduce(function(a,s){ return a+(s.discount||0); },0),
    vat:list.reduce(function(a,s){ return a+(s.type==="return"?-s.vat:s.vat); },0) };
}

async function renderShift(){
  try{ await PM.loadMethods(); }catch(e){}   // طرق الدفع من الإعدادات قبل أي حساب
  var open = !!S.shift;
  $("shiftOpenBox").classList.toggle("hidden", open);
  var list = await shiftSales();
  var t = shiftTotals(list);
  $("shiftInvoices").textContent = fmtN(t.count);
  $("shiftTotal").textContent = fmtP(t.net);
  var _cm = await shiftCashMoves();
  var _out = _cm.totalOut;
  if($("shiftCashOut")) $("shiftCashOut").textContent = fmtP(_out);
  if($("shiftNetAfterOut")) $("shiftNetAfterOut").textContent = fmtP(t.net - _out);
  $("shiftCashCard").textContent = fmtP(cashLikeNet(t));
  var _ms = PM.activeMethods();
  if($("shiftMethodBreak")){
    $("shiftMethodBreak").textContent = _ms.length
      ? _ms.map(function(m){ var v = (t.netByKey && t.netByKey[m.id] != null) ? t.netByKey[m.id] : 0; return m.name+" "+fmtP(v); }).join(" · ")
      : "";
  }
  if($("shiftCashLabel")) $("shiftCashLabel").textContent = "كاش في الدرج";
  $("shiftFloat").textContent = open ? fmtP(S.shift.opening_float||0) : "—";
  var shifts = (await dbAll("shifts")).filter(function(sh){ return sh.store_id===S.store.id && sh.status==="closed"; });
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      var _srvSh = await sbRpc("pos_shifts_list", { p_token:S.sbToken });
      if(Array.isArray(_srvSh)){
        var _seenSh = {}; shifts.forEach(function(x){ _seenSh[x.id]=1; });
        _srvSh.forEach(function(x){ if(!_seenSh[x.id]) shifts.push(x); });
      }
    }catch(e){}
  }
  shifts.sort(function(a,b){ return a.closed_at<b.closed_at?1:-1; });
  $("closedShifts").innerHTML = shifts.length ? '<div class="table-wrap"><table><thead><tr><th>الوردية</th><th>فتحها</th><th>اتفتحت</th><th>اتقفلت</th><th>قفلها</th><th>الفواتير</th><th>الصافي</th><th>العُهدة</th><th>المتوقع</th><th>المعدود</th><th>الفرق</th></tr></thead><tbody>'
    + shifts.slice(0,20).map(function(z){
        var diff = (z.counted_cash||0) - (z.expected_cash||0);
        var opener = z.cashier_name || "—";
        var closer = z.closed_by || opener;
        var closerCell = (closer && closer !== opener) ? esc(closer) : '<span class="mini">هو نفسه</span>';
        return '<tr><td dir="ltr" style="text-align:right;font-family:monospace">'+esc(String(z.id||"").slice(0,6))+'</td>'
          +'<td><b>'+esc(opener)+'</b></td>'
          +'<td>'+(z.opened_at?dateTimeStr(z.opened_at):"—")+'</td>'
          +'<td>'+(z.closed_at?dateTimeStr(z.closed_at):"—")+'</td>'
          +'<td>'+closerCell+'</td>'
          +'<td>'+fmtN(z.invoice_count||0)+'</td><td>'+fmtP(z.net_total||0)
          +'</td><td>'+fmtP(z.opening_float||0)+'</td><td>'+fmtP(z.expected_cash||0)+'</td><td>'+fmtP(z.counted_cash||0)+'</td>'
          +'<td class="over-short '+(diff>=0?"pos":"neg")+'">'+(diff>=0?"+":"")+fmtP(diff)+'</td></tr>';
      }).join("") + '</tbody></table></div>'
    : '<div class="empty-note">لسه مفيش ورديات اتقفلت.</div>';
  await renderOrphanCard();
  renderReceivedBox();
  renderSupplierPayouts().catch(function(e){ console.warn("[shift:renderSupplierPayouts]", e); });
  renderShiftOut().catch(function(e){ console.warn("[shift:renderShiftOut]", e); });
  renderShiftHome(list, t).catch(function(e){ console.warn("[shift:renderShiftHome]", e); });
  renderShiftCloseCards(list, t).catch(function(e){ console.warn("[shift:renderShiftCloseCards]", e); });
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

if($("openShiftBtn")) $("openShiftBtn").addEventListener("click", async function(){
  if(S.shift){ toast("فيه وردية مفتوحة بالفعل."); return; }
  var today = isoDay(new Date());
  var dayClosed = (await dbAll("shifts")).some(function(x){
    return x.store_id === S.store.id && x.close_kind === "day" && isoDay(x.closed_at) === today;
  });
  if(dayClosed){
    genModal("فتح وردية بعد تقفيل اليوم",
      '<p class="hint-line">اليوم اتقفل خلاص. فتح وردية جديدة في نفس اليوم محتاج رقم سر المدير وكتابة سبب، وبيتسجل.</p>'
      + '<div class="field"><label>سبب فتح وردية بعد تقفيل اليوم</label><input id="reopenReason" /></div>',
      [{ label:"فتح الوردية", cls:"btn-green", cb:function(){
        var reason = $("reopenReason").value.trim();
        if(!reason){ toast("اكتب سبب فتح الوردية بعد تقفيل اليوم."); return false; }
        requireManager("فتح وردية بعد تقفيل اليوم — محتاج رقم سر المدير", function(){ openShiftGo(reason); }, true);
        return true;
      } }]);
    return;
  }
  openShiftGo("");
});
async function openShiftGo(reopenReason){
  var fl = parseMoney($("openFloat").value);
  var shift = { id:uid(), store_id:S.store.id, register_id:String(S.store.register_id||"1"),
    cashier_id:S.user.id, cashier_name:S.user.name, opened_at:new Date().toISOString(),
    opening_float:fl, status:"open", closed_at:null, counted_cash:null, expected_cash:null, over_short:null, x_count:0,
    reopen_after_day_close:reopenReason || null };
  await idbTx(["shifts","audit","outbox"],"readwrite", function(t){
    t.objectStore("shifts").put(shift);
    auditRecord(t, "shift", "فتح وردية بعُهدة "+fmtPnum(fl) + (reopenReason ? " — بعد تقفيل اليوم، السبب: " + reopenReason : ""), "shift:"+shift.id);
    if(isCloud()) outboxPut(t, "shift_open", shift, shift.id);
  });
  S.shift = shift;
  renderShiftChip(); renderShiftBanner(); renderShift();
  await refreshPending(); flushOutbox(true);
  toast("اتفتحت الوردية بعُهدة "+fmtP(fl));
}



async function shiftReportHTML(kind, extra){
  var list = await shiftSales();
  var t = shiftTotals(list);
  var col = await shiftCollections();
  var cm = await shiftCashMoves();
  var store = S.store, sh = S.shift || {};
  var _allSales = await dbAll("sales"); var _byId = {}; _allSales.forEach(function(x){ _byId[x.id] = x; });
  var _cross = list.filter(function(s){ if(s.type!=="return") return false; var o = s.ref_invoice_id ? _byId[s.ref_invoice_id] : null; return !o || o.shift_id !== sh.id; });
  var crossLine = _cross.length ? '<div class="sep"></div><div class="r"><span>مرتجع فاتورة من جهاز أو وردية تانية</span><span>'+fmtP(_cross.reduce(function(a,s){ return a + s.total; },0))+'</span></div><div class="mini">المرتجع ده اتصرف من الدرج وفاتورته الأصلية اتعملت على جهاز أو وردية تانية، فالنقدية المتوقعة أقل بالمبلغ ده. مش خطأ من الكاشير.</div>' : '';
  var body = '<div class="receipt-v2"><h4>'+esc(store.name)+'</h4>'
    +'<div class="c small">'+esc(store.address||"")+'</div>'
    +'<div class="c small">'+(store.tax_reg_no?('الرقم الضريبي: '+esc(store.tax_reg_no)):'')+'</div>'
    +'<div class="sep"></div>'
    +'<div class="c" style="font-weight:900;font-size:14px">'+(kind==="Z"?"تقرير تقفيل وردية":"تقرير وردية")+'</div>'
    +'<div class="c small">'+esc(dateStr(new Date()))+' — '+esc(timeStr(new Date()))+'</div>'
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
    +'<div class="c small" style="font-weight:800;margin:2px 0">أرصدة الاستلام</div>'
    + shiftMethodRows(t)
    + shiftMethodReturns(t)
    +'<div class="tot r"><span>إجمالي الوردية (صافي المبيعات)</span><span>'+fmtP(t.net)+'</span></div>'
    +'<div class="r"><span>الفلوس اللي خرجت في الوردية</span><span>-'+fmtP(cm.totalOut)+'</span></div>'
    +'<div class="tot r"><span>صافي الوردية بعد اللي خرج</span><span>'+fmtP(t.net - cm.totalOut)+'</span></div>'
    +'<div class="sep"></div>'
    +'<div class="r"><span>تحصيلات نقدية من العملاء</span><span>'+fmtP(col.cash)+'</span></div>'
    +'<div class="r"><span>مصروفات صندوق</span><span>-'+fmtP(cm.expense)+'</span></div>'
    +(cm.supplierOut ? '<div class="r"><span>مدفوعات موردين من الدرج</span><span>-'+fmtP(cm.supplierOut)+'</span></div>' : '')
    + Object.keys(cm.methodOut || {}).filter(function(k){ return k !== "cash"; }).map(function(k){
        return '<div class="r"><span>خرج من '+esc(PM.label(k))+'</span><span>-'+fmtP(cm.methodOut[k])+'</span></div>';
      }).join("")
    +'<div class="r"><span>سحوبات ومصروفات كاش أخرى</span><span>-'+fmtP((cm.methodOut.cash || 0) - (cm.supplierOut||0))+'</span></div>'
    +'<div class="r"><span>تغذية صندوق</span><span>+'+fmtP(cm.deposit)+'</span></div>'
    +'<div class="r"><span>تحصيلات '+esc(PM.label("card"))+' من العملاء</span><span>'+fmtP(col.card)+'</span></div>'
    +'<div class="r"><span>تحصيلات '+esc(PM.label("wallet"))+' من العملاء</span><span>'+fmtP(col.wallet)+'</span></div>';
  if(kind==="Z"){
    body += '<div class="r"><span>العُهدة الافتتاحية</span><span>'+fmtP(sh.opening_float||0)+'</span></div>'
      +'<div class="r"><span>النقدية المتوقعة</span><span>'+fmtP(extra.expected)+'</span></div>'
      +'<div class="r"><span>النقدية المعدودة</span><span>'+fmtP(extra.counted)+'</span></div>'
      +'<div class="tot r"><span>'+(extra.diff>=0?"زيادة":"عجز")+'</span><span>'+(extra.diff>=0?"+":"")+fmtP(extra.diff)+'</span></div>'
      + (extra.denoms ? '<div class="sep"></div><div class="c small" style="font-weight:800">جرد فئات النقد</div>' + DENOMS.filter(function(d){ return extra.denoms[d]; }).map(function(d){ return '<div class="r"><span>'+fmtN(d)+' ج × '+fmtN(extra.denoms[d])+'</span><span>'+fmtP(d*100*extra.denoms[d])+'</span></div>'; }).join("") : '')
      + (crossLine || '')
      + (extra.mode === "handover"
          ? '<div class="c small">تسليم وردية: كل النقدية المعدودة ('+fmtP(extra.counted)+') اتسلمت عُهدة للوردية اللي بعدها'+(extra.receiverName ? ' — استلمها '+esc(extra.receiverName) : '')+'</div>'
          : extra.mode === "day"
            ? '<div class="c small">تقفيل يوم: كل النقدية المعدودة ('+fmtP(extra.counted)+') اتسحبت من الدرج ومفيش وردية مفتوحة</div>'
            : '<div class="c small">تم تقفيل الوردية — التقرير نهائي</div>');
  } else {
    body += '<div class="r"><span>النقدية المتوقعة حتى الآن</span><span>'+fmtP((sh.opening_float||0)+cashLikeNet(t)+col.cash+cm.net)+'</span></div>'
      +'<div class="c small">الوردية لسه مفتوحة</div>';
  }
  body += '<div class="sep"></div><div class="c small">'+esc(store.name)+' — '+dateStr(new Date())+'</div></div>';
  return body;
}

function buildDenomInputs(){
  var host = $("zDenoms");
  if(!host) return;
  host.innerHTML = '<div style="font-weight:800;margin-bottom:8px">جرد فئات النقد في الدرج (جنيه)</div>'
    + '<div class="denom-grid">' + DENOMS.map(function(d){
        return '<label class="denom-cell"><span>'+fmtN(d)+' ج</span>'
          + '<input type="number" min="0" step="1" inputmode="numeric" data-denom="'+d+'" placeholder="العدد" autocomplete="off" />'
          + '<b data-denom-sum="'+d+'">٠ ج</b></label>';
      }).join("") + '</div>'
    + '<div class="stat-line"><span>إجمالي المعدود بالفئات</span><b id="denomTotalLbl">٠٫٠٠ ج</b></div>';
  host.querySelectorAll("[data-denom]").forEach(function(inp){
    inp.addEventListener("input", function(){
      var counts = readDenoms();
      DENOMS.forEach(function(d){
        var s = host.querySelector('[data-denom-sum="'+d+'"]');
        if(s) s.textContent = fmtP(d*100*(counts[d]||0));
      });
      var total = denomTotal(counts);
      $("denomTotalLbl").textContent = fmtP(total);
      if(total > 0){ $("zCounted").value = total/100; $("zCounted").dispatchEvent(new Event("input")); }
    });
  });
}
function readDenoms(){
  var counts = {};
  document.querySelectorAll("[data-denom]").forEach(function(inp){
    counts[inp.getAttribute("data-denom")] = Math.max(0, Math.floor(Number(inp.value)||0));
  });
  return counts;
}

if($("printXBtn")) $("printXBtn").addEventListener("click", async function(){
  if(!S.shift){ toast("مفيش وردية مفتوحة."); return; }
  var html = await shiftReportHTML("X", null);
  openPrintPreview("تقرير وردية", html, "receipt");
});


var Z_MODE = "shift";
async function openZModal(mode){
  Z_MODE = mode || "shift";
  if(!S.shift){ toast("مفيش وردية مفتوحة."); return; }
  var list = await shiftSales();
  var t = shiftTotals(list);
  var col = await shiftCollections();
  var ec = await expectedCash(t, col);
  var expected = ec.expected;
  var cashOut = ec.cashMoves.totalOut;
  $("zTitle").textContent = Z_MODE === "handover" ? "تسليم الوردية بكل الفلوس للوردية التانية"
    : Z_MODE === "day" ? "تقفيل اليوم وسحب كل الفلوس" : "تقفيل الوردية";
  $("zConfirmBtn").textContent = Z_MODE === "handover" ? "تأكيد التسليم وفتح الوردية اللي بعدها وطباعة التقرير"
    : Z_MODE === "day" ? "تأكيد تقفيل اليوم وطباعة التقرير" : "تأكيد الإغلاق وطباعة Z";
  var recvBox = $("zReceiverBox"), recv = $("zReceiver");
  if(recvBox && recv){
    recvBox.classList.toggle("hidden", Z_MODE !== "handover");
    if(Z_MODE === "handover"){
      var users = (S.users || []).filter(function(u){ return u.active !== false; });
      if(!users.length && S.user) users = [S.user];
      recv.innerHTML = users.map(function(u){
        return '<option value="'+esc(u.id)+'"'+(S.user && u.id === S.user.id ? " selected" : "")+'>'+esc(u.name)+'</option>';
      }).join("");
    }
  }
  $("zSummary").innerHTML = '<div class="stat-line"><span>إجمالي الوردية (صافي المبيعات)</span><b>'+fmtP(t.net)+'</b></div>'
    +'<div class="stat-line"><span>الفلوس اللي خرجت من الدرج</span><b>-'+fmtP(cashOut)+'</b></div>'
    +'<div class="stat-line"><span>صافي الوردية بعد اللي خرج</span><b>'+fmtP(t.net - cashOut)+'</b></div>'
    +(Z_MODE === "handover" ? '<div class="notice">بعد العدّ والتأكيد، الوردية دي هتتقفل والوردية اللي بعدها هتتفتح على طول باسم الكاشير اللي هيستلم: الكاش بالمعدود فعليًا، وباقي طرق الدفع بالمبالغ المتبقية دي بالظبط:</div>'
      + methodBalanceRows(t, col, ec.cashMoves).map(function(r){
          return '<div class="stat-line"><span>'+esc(r.name)+' — هيستلم</span><b>'+fmtP(r.remaining)+'</b></div>';
        }).join("") : '')
    +(Z_MODE === "day" ? '<div class="notice">بعد العدّ والتأكيد، اليوم هيتقفل وكل النقدية المعدودة هتتسحب من الدرج، ومفيش وردية هتتفتح. أول وردية بعد كده تبدأ بعُهدة جديدة تدخلها وقت الفتح.</div>' : '')
    + PM.activeMethods().map(function(m){
        var v = (t.netByKey && t.netByKey[m.id] != null) ? t.netByKey[m.id] : 0;
        return '<div class="stat-line"><span>'+esc(m.name)+'</span><b>'+fmtP(v)+'</b></div>';
      }).join("")
    +'<div class="stat-line"><span>تحصيلات نقدية من العملاء</span><b>'+fmtP(col.cash)+'</b></div>'
    +'<div class="stat-line"><span>العُهدة الافتتاحية</span><b>'+fmtP(S.shift.opening_float||0)+'</b></div>'
    +(ec.cashMoves.supplierOut ? '<div class="stat-line"><span>مدفوعات موردين خرجت من الدرج</span><b>-'+fmtP(ec.cashMoves.supplierOut)+'</b></div>' : '')
    +'<div class="stat-line"><span>صافي حركات الصندوق (مصروفات/سحب/تغذية)</span><b>'+(ec.cashMoves.net>=0?"+":"")+fmtP(ec.cashMoves.net)+'</b></div>'
    +'<div class="stat-line"><span>النقدية المتوقعة في الدرج</span><b>'+fmtP(expected)+'</b></div>';
  buildDenomInputs();
  $("zCounted").value = "";
  $("zCalc").innerHTML = "";
  $("zModal").classList.remove("hidden");
  setTimeout(function(){ $("zCounted").focus(); },50);
}
if($("printZBtn")) $("printZBtn").addEventListener("click", function(){ openZModal("shift"); });
if($("handoverBtn")) $("handoverBtn").addEventListener("click", function(){ openZModal("handover"); });
if($("dayCloseBtn")) $("dayCloseBtn").addEventListener("click", function(){ openZModal("day"); });
if($("dayTransferBtn")) $("dayTransferBtn").addEventListener("click", function(){ openZModal("handover"); });


if($("zCounted")) $("zCounted").addEventListener("input", async function(){
  var list = await shiftSales();
  var t = shiftTotals(list);
  var col = await shiftCollections();
  var expected = (await expectedCash(t, col)).expected;
  var counted = parseMoney(this.value);
  if(!this.value){ $("zCalc").innerHTML=""; return; }
  var diff = counted - expected;
  $("zCalc").innerHTML = '<div class="stat-line"><span>الفرق (زيادة / عجز)</span><b class="over-short '+(diff>=0?"pos":"neg")+'">'+(diff>=0?"+":"")+fmtP(diff)+'</b></div>';
});


if($("zCancelBtn")) $("zCancelBtn").addEventListener("click", function(){ $("zModal").classList.add("hidden"); });


if($("zConfirmBtn")) $("zConfirmBtn").addEventListener("click", async function(){
  if(!S.shift){ return; }
  /* تقرير Z نهائي: مينفعش يتقفل وفيه استبدال لسه ما اتزامنش — الصفوف المحلية وقتها تقديرية */
  if(isCloud()){
    var pendEx = (await dbAll("outbox")).filter(function(r){ return r.kind==="exchange"; });
    if(pendEx.length){ toast("فيه استبدال لسه ما اتزامنش مع السيرفر. خلّي النت يرجع واستنى المزامنة تخلص، وبعدها اقفل الوردية — عشان التقرير يطلع بأرقامه الصح."); return; }
  }
  if(!$("zCounted").value){ toast("ادخل النقدية المعدودة."); return; }
  if(Z_MODE !== "shift" && (S.carts || []).some(function(c){ return (c.lines || []).length; })){
    toast("فيه سلة فيها أصناف لسه ما اتبعتش — خلّصها أو امسحها قبل " + (Z_MODE === "handover" ? "تسليم الوردية" : "تقفيل اليوم") + " عشان ما تتحسبش على الوردية اللي بعدها.");
    return;
  }
  var list = await shiftSales();
  var t = shiftTotals(list);
  var col = await shiftCollections();
  var ec2 = await expectedCash(t, col);
  var expected = ec2.expected;
  var denoms = readDenoms();
  var counted = denomTotal(denoms) > 0 ? denomTotal(denoms) : parseMoney($("zCounted").value);
  var diff = counted - expected;
  var sh = Object.assign({}, S.shift, {
    status:"closed", closed_at:new Date().toISOString(), counted_cash:counted, expected_cash:expected,
    over_short:diff, invoice_count:t.count, net_total:t.net, sales_total:t.salesTotal, ret_total:t.retTotal,
    denom_counts:denoms, cash_expense:ec2.cashMoves.expense, cash_withdraw:ec2.cashMoves.withdraw, cash_deposit:ec2.cashMoves.deposit, collections_cash:col.cash, collections_card:col.card, collections_wallet:col.wallet, cash_total:t.cash, card_total:t.card, visa_total:t.visa, wallet_total:t.wallet, credit_total:t.credit, closed_by:S.user.name,
    cash_out_total:ec2.cashMoves.totalOut,
    cash_out_by_method:ec2.cashMoves.methodOut,
    net_after_cash_out:t.net - ec2.cashMoves.totalOut,
    close_kind:Z_MODE,
    handed_over_cash:Z_MODE === "handover" ? counted : null,
    day_cash_taken:Z_MODE === "day" ? counted : null
  });
  var receiver = null;
  if(Z_MODE === "handover"){
    var recvId = $("zReceiver") ? $("zReceiver").value : "";
    receiver = (S.users || []).filter(function(u){ return u.id === recvId; })[0] || S.user;
    sh.handed_over_to = receiver ? receiver.name : "";
  }
  await idbTx(["shifts","audit","outbox"],"readwrite", function(tr){
    tr.objectStore("shifts").put(sh);
    auditRecord(tr, "shift", (Z_MODE === "handover" ? "تسليم وردية بكل الفلوس" : Z_MODE === "day" ? "تقفيل يوم وسحب كل الفلوس" : "إغلاق وردية")+" — متوقع "+fmtPnum(expected)+" · معدود "+fmtPnum(counted)+" · فرق "+fmtPnum(diff)+" · خرج من الدرج "+fmtPnum(sh.cash_out_total), "shift:"+sh.id);
    if(isCloud()) outboxPut(tr, "shift_close", sh, sh.id);
  });
  var html = await shiftReportHTML("Z", { expected:expected, counted:counted, diff:diff, denoms:denoms,
    mode:Z_MODE, receiverName:receiver ? receiver.name : "" });
  if(Z_MODE === "handover"){
    var nextShift = { id:uid(), store_id:S.store.id, register_id:String(S.store.register_id||"1"),
      cashier_id:receiver ? receiver.id : S.user.id, cashier_name:receiver ? receiver.name : S.user.name,
      opened_at:new Date().toISOString(), opening_float:counted, status:"open",
      opening_method_balances:(function(){
        var bal = {};
        methodBalanceRows(t, col, ec2.cashMoves).forEach(function(r){
          bal[r.id] = r.id === "cash" ? counted : r.remaining;
        });
        if(bal.cash == null) bal.cash = counted;
        return bal;
      })(),
      closed_at:null, counted_cash:null, expected_cash:null, over_short:null, x_count:0,
      handover_from:sh.id };
    await idbTx(["shifts","audit","outbox"],"readwrite", function(tr){
      tr.objectStore("shifts").put(nextShift);
      auditRecord(tr, "shift", "فتح وردية بالتسليم بعُهدة "+fmtPnum(counted)+" — استلمها "+nextShift.cashier_name, "shift:"+nextShift.id);
      if(isCloud()) outboxPut(tr, "shift_open", nextShift, nextShift.id);
    });
    S.shift = nextShift;
  } else {
    S.shift = null;
    if(Z_MODE === "day" && $("openFloat")) $("openFloat").value = "0";
  }
  $("zModal").classList.add("hidden");
  await loadShift(); renderShiftChip(); renderShiftBanner(); renderShift();
  if(typeof showShiftTab === "function") showShiftTab("current");
  await refreshPending(); flushOutbox(true);
  openPrintPreview(Z_MODE === "handover" ? "تقرير تسليم وردية" : Z_MODE === "day" ? "تقرير تقفيل اليوم" : "تقرير تقفيل وردية", html, "receipt");
  toast(Z_MODE === "handover"
    ? "اتسلمت الوردية بكل الفلوس "+fmtP(counted)+" للوردية اللي بعدها واتفتحت بعُهدة هي كل المعدود — الفرق "+(diff>=0?"زيادة ":"عجز ")+fmtP(Math.abs(diff))
    : Z_MODE === "day"
      ? "اتقفل اليوم واتسحبت كل الفلوس المعدودة "+fmtP(counted)+" من الدرج — الفرق "+(diff>=0?"زيادة ":"عجز ")+fmtP(Math.abs(diff))
      : "اتقفلت الوردية — "+(diff>=0?"زيادة ":"عجز ")+fmtP(Math.abs(diff)));
});

/* ===================== تاب تقفيل الوردية: فلوس خرجت لموردين =====================
   الدفعة بتتسجل مرتين بقصد، كل مرة في مكانها الصح:
   1) دفعة مورد على السيرفر (pos_supplier_payment_save) فتنزل من حسابه.
   2) حركة صندوق سحب على الوردية الحالية فتتخصم من النقدية المتوقعة.
   التسجيل أونلاين بس، لأن تنزيل حساب المورد لازم يحصل على السيرفر في
   نفس اللحظة؛ أوفلاين ممكن تتسجل مرتين عند إعادة المحاولة. */
var _supPayoutSuppliers = [];

function showShiftTab(which){
  document.querySelectorAll("[data-shift-tab]").forEach(function(b){
    b.classList.toggle("active", b.getAttribute("data-shift-tab") === which);
  });
  var cur = $("shiftTabCurrent"), closing = $("shiftTabClosing"), log = $("shiftTabLog");
  if(cur) cur.classList.toggle("hidden", which !== "current");
  if(closing) closing.classList.toggle("hidden", which !== "closing");
  if(log) log.classList.toggle("hidden", which !== "log");
  if(which === "closing"){
    renderSupplierPayouts().catch(function(e){ console.warn("[shift:showShiftTab:payouts]", e); });
    renderShiftOut().catch(function(e){ console.warn("[shift:showShiftTab:shiftOut]", e); });
    renderShiftCloseCards().catch(function(e){ console.warn("[shift:showShiftTab:cards]", e); });
  }
  if(which === "log") renderShiftLog().catch(function(e){ console.warn("[shift:showShiftTab:log]", e); });
}
document.querySelectorAll("[data-shift-tab]").forEach(function(b){
  b.addEventListener("click", function(){ showShiftTab(b.getAttribute("data-shift-tab")); });
});
if($("goShiftCloseTab")) $("goShiftCloseTab").addEventListener("click", function(){ showShiftTab("closing"); });

async function shiftSupplierPayoutRows(){
  if(!S.shift) return [];
  var rows = [];
  try{ rows = await dbAll("cash_moves"); }catch(e){ rows = []; }
  return rows.filter(function(r){
    return r.store_id === S.store.id && r.shift_id === S.shift.id && r.category === "دفع مورد";
  }).sort(function(a,b){ return a.created_at < b.created_at ? 1 : -1; });
}

function payoutWarn(){
  var warn = $("supPayoutWarn"); if(!warn) return;
  if(!($("supPayoutIsSupplier") && $("supPayoutIsSupplier").checked)){ warn.classList.add("hidden"); return; }
  var sel = $("supPayoutSupplier");
  var sup = _supPayoutSuppliers.filter(function(x){ return x.id === (sel && sel.value); })[0];
  var amt = parseMoney($("supPayoutAmount").value);
  if(sup && amt > (sup.balance || 0)){
    warn.textContent = "خلي بالك: المبلغ أكبر من اللي على حساب " + sup.name + " دلوقتي (" + fmtP(sup.balance || 0) + ") — الزيادة هتبقى رصيد للمورد عندك.";
    warn.classList.remove("hidden");
  }else warn.classList.add("hidden");
}

async function renderSupplierPayouts(){
  var sel = $("supPayoutSupplier"), list = $("supPayoutList");
  if(!sel || !list) return;
  var keep = sel.value;
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      _supPayoutSuppliers = (await sbRpc("pos_suppliers_list", { p_token:S.sbToken })) || [];
    }catch(e){ /* القائمة القديمة تفضل لو الجلب فشل */ }
  }
  sel.innerHTML = _supPayoutSuppliers.length
    ? _supPayoutSuppliers.map(function(x){
        return '<option value="'+esc(x.id)+'">'+esc(x.name)+' — عليه '+fmtP(x.balance||0)+'</option>';
      }).join("")
    : '<option value="">'+(navigator.onLine ? "مفيش موردين — ضيف مورد من شاشة الموردين الأول" : "محتاج نت عشان تجيب الموردين وتسجل الدفعة")+'</option>';
  if(keep && _supPayoutSuppliers.some(function(x){ return x.id === keep; })) sel.value = keep;
  payoutWarn();
  var rows = await shiftSupplierPayoutRows();
  var total = rows.reduce(function(a,r){ return a + Math.abs(r.amount||0); }, 0);
  list.innerHTML = rows.length
    ? '<div class="stat-line"><span>إجمالي اللي خرج للموردين في الوردية دي</span><b>-'+fmtP(total)+'</b></div>'
      + rows.map(function(r){
          return '<div class="stat-line"><span>'+esc(r.supplier_name || r.note || "مورد")
            + ' <span class="mini">'+timeStr(r.created_at)+(r.user_name ? " · "+esc(r.user_name) : "")+'</span></span>'
            + '<b>-'+fmtP(Math.abs(r.amount||0))+'</b></div>';
        }).join("")
    : '<p class="hint-line">لسه مفيش فلوس خرجت لموردين في الوردية دي.</p>';
  var dayBox = $("dayOutList");
  if(dayBox){
    var outRows = (await shiftOutRows()).filter(function(r){ return cashMoveMethod(r) === "cash"; });
    var outTotal = outRows.reduce(function(a,r){ return a + Math.abs(r.amount || 0); }, 0);
    dayBox.innerHTML = outRows.length
      ? '<div class="stat-line"><span>إجمالي اللي خرج ببيان من غير مورد في الوردية دي</span><b>-'+fmtP(outTotal)+'</b></div>'
        + outRows.map(function(r){
            return '<div class="stat-line"><span>'+esc(r.note || "بيان")
              + ' <span class="mini">'+timeStr(r.created_at)+(r.user_name ? " · "+esc(r.user_name) : "")+'</span></span>'
              + '<b>-'+fmtP(Math.abs(r.amount || 0))+'</b></div>';
          }).join("")
      : '';
  }
}
function supPayoutToggle(){
  var isSup = !!($("supPayoutIsSupplier") && $("supPayoutIsSupplier").checked);
  if($("supPayoutSupplierBox")) $("supPayoutSupplierBox").classList.toggle("hidden", !isSup);
  if($("supPayoutNoteLabel")) $("supPayoutNoteLabel").textContent = isSup ? "بيان / ملاحظات (اختياري)" : "البيان — الفلوس خرجت ليه";
  if($("supPayoutNote")) $("supPayoutNote").placeholder = isSup ? "مثال: دفعة من حساب فاتورة كذا" : "مثال: أجرة نقل، صيانة، مصروف";
  if($("supPayoutBtn")) $("supPayoutBtn").textContent = isSup
    ? "تسجيل الفلوس اللي خرجت وتنزيلها من حساب المورد"
    : "تسجيل الفلوس اللي خرجت للبيان ده";
  if(!isSup && $("supPayoutWarn")) $("supPayoutWarn").classList.add("hidden");
  if(isSup){ payoutWarn(); renderSupplierPayouts().catch(function(){}); }
}
if($("supPayoutIsSupplier")) $("supPayoutIsSupplier").addEventListener("change", supPayoutToggle);
if($("supPayoutSupplier")) $("supPayoutSupplier").addEventListener("change", payoutWarn);
if($("supPayoutAmount")) $("supPayoutAmount").addEventListener("input", payoutWarn);

if($("supPayoutBtn")) $("supPayoutBtn").addEventListener("click", function(){
  if(!S.shift){ toast("افتح وردية الأول عشان الفلوس اللي تخرج تتسجل عليها."); return; }
  var isSup = !!($("supPayoutIsSupplier") && $("supPayoutIsSupplier").checked);
  if(!isSup){
    var bayan = $("supPayoutNote").value.trim();
    if(!bayan){ toast("اكتب البيان — الفلوس خرجت ليه."); return; }
    var amtOut = parseMoney($("supPayoutAmount").value);
    if(amtOut <= 0){ toast("اكتب المبلغ اللي خرج."); return; }
    requireManager("تسجيل "+fmtP(amtOut)+" خرجت من الدرج — "+bayan+" — محتاج رقم سر المدير", async function(){
      var rec = { id:uid(), created_at:new Date().toISOString(), store_id:S.store.id,
        shift_id:S.shift.id, kind:"withdraw", category:"خرج من الوردية:cash", amount:amtOut,
        method:"cash", note:bayan, receipt_img:null,
        user_name:S.user ? S.user.name : "", status:"approved",
        approved_by:S.user ? S.user.name : "" };
      await dbPut("cash_moves", rec);
      await idbTx(["audit","outbox"], "readwrite", function(t){
        auditRecord(t, "cash", "فلوس خرجت من الدرج ببيان "+fmtPnum(amtOut)+" ج — "+bayan, "cash:"+rec.id);
        if(isCloud()) outboxPut(t, "cash_move", rec, rec.id);
      });
      await refreshPending(); flushOutbox(true);
      $("supPayoutAmount").value = ""; $("supPayoutNote").value = "";
      toast("اتسجلت "+fmtP(amtOut)+" خرجت للبيان «"+bayan+"» واتخصمت من الدرج وحساب الوردية — من غير تحديد مورد ومن غير ما تأثر على حساب حد.");
      renderShift();
    }, true);
    return;
  }
  if(!can("pay_supplier")){ toast("مالكش صلاحية تسجيل مدفوعات الموردين."); return; }
  if(!isCloud() || !S.sbToken || !navigator.onLine){
    toast("تسجيل دفعة المورد محتاج نت، عشان تنزل من حسابه على السيرفر في نفس اللحظة. وصّل النت وسجّلها قبل تقفيل الوردية.");
    return;
  }
  var sel = $("supPayoutSupplier");
  var sup = _supPayoutSuppliers.filter(function(x){ return x.id === (sel && sel.value); })[0];
  if(!sup){ toast("اختار المورد اللي الفلوس خرجت له."); return; }
  var amt = parseMoney($("supPayoutAmount").value);
  if(amt <= 0){ toast("اكتب المبلغ اللي خرج للمورد."); return; }
  var note = $("supPayoutNote").value.trim();
  requireManager("دفع " + fmtP(amt) + " من الدرج لمورد «" + sup.name + "» — محتاج رقم سر المدير", async function(){
    var btn = $("supPayoutBtn"); btn.disabled = true;
    try{
      await sbRpc("pos_supplier_payment_save", { p_token:S.sbToken, p_payload:{
        supplier_id: sup.id, amount: amt, method: "cash", paid_at: null,
        notes: "دفع نقدي من درج الوردية في التقفيل" + (note ? " — " + note : "") } });
      var rec = { id:uid(), created_at:new Date().toISOString(), store_id:S.store.id,
        shift_id:S.shift.id, kind:"withdraw", category:"دفع مورد", amount:amt,
        note:"دفع لمورد: " + sup.name + (note ? " — " + note : ""),
        supplier_id:sup.id, supplier_name:sup.name, receipt_img:null,
        user_name:S.user ? S.user.name : "", status:"approved",
        approved_by:S.user ? S.user.name : "" };
      await dbPut("cash_moves", rec);
      await idbTx(["audit","outbox"], "readwrite", function(t){
        auditRecord(t, "cash", "دفع مورد من الدرج " + fmtPnum(amt) + " ج — " + sup.name, "cash:" + rec.id);
        if(isCloud()) outboxPut(t, "cash_move", rec, rec.id);
      });
      await refreshPending(); flushOutbox(true);
      $("supPayoutAmount").value = ""; $("supPayoutNote").value = "";
      await renderSupplierPayouts();
      var after = _supPayoutSuppliers.filter(function(x){ return x.id === sup.id; })[0];
      toast("خرجت " + fmtP(amt) + " لمورد «" + sup.name + "» ونزلت من حسابه"
        + (after ? " — اللي عليه دلوقتي " + fmtP(after.balance || 0) : "")
        + "، واتخصمت من النقدية المتوقعة في الدرج.");
      renderShift();
    }catch(e){
      toast("الدفعة ما اتسجلتش: " + (e.message || e) + " — قبل ما تحاول تاني، بص على رصيد المورد في القائمة عشان ما تتسجلش مرتين.");
      renderSupplierPayouts().catch(function(){});
    }
    btn.disabled = false;
  }, true);
});

/* ===================== تاب تقفيل الوردية: فلوس خرجت بدون حسابات =====================
   حركات صندوق بس (cash_moves) بتصنيف «خرج من الوردية:<طريقة الدفع>»:
   بتتخصم من حساب الوردية ومن رصيد طريقة الدفع اللي خرجت منها،
   وما بتلمسش حساب عميل ولا مورد. الكاش منها بيقلل النقدية المتوقعة
   في الدرج، وغير الكاش بيقلل رصيد طريقته بس. بتشتغل أوفلاين وبتتزامن. */
function methodBalanceRows(t, col, cm){
  var methods = PM.activeMethods();
  if(!methods.length) methods = [{ id:"cash", name:"نقدي" }];
  return methods.map(function(m){
    var base = (t && t.netByKey && t.netByKey[m.id] != null) ? t.netByKey[m.id] : 0;
    if(m.id === "cash") base += (S.shift ? S.shift.opening_float || 0 : 0) + (col ? col.cash || 0 : 0) + (cm ? cm.deposit || 0 : 0);
    else if(col && col[m.id] != null) base += col[m.id] || 0;
    var out = (cm && cm.methodOut && cm.methodOut[m.id]) || 0;
    return { id:m.id, name:m.name, base:base, out:out, remaining:base - out,
      credit:PM.isCreditKey(m.id) };
  });
}

function renderReceivedBox(){
  var box = $("shiftReceivedBox");
  if(!box) return;
  var bal = S.shift && S.shift.opening_method_balances;
  if(!bal || !Object.keys(bal).length){ box.classList.add("hidden"); box.innerHTML = ""; return; }
  box.classList.remove("hidden");
  box.innerHTML = '<h3 style="margin-top:0;font-size:17px">الوردية دي استلمت من اللي قبلها</h3>'
    + Object.keys(bal).map(function(k){
        return '<div class="stat-line"><span>'+esc(PM.label(k))+'</span><b>'+fmtP(bal[k] || 0)+'</b></div>';
      }).join("")
    + '<p class="hint-line">الكاش هو العُهدة الافتتاحية المعدودة وقت التسليم، وباقي الطرق هي المبالغ المتبقية فيها من الوردية اللي فاتت بعد اللي خرج منها.</p>';
}

async function shiftOutRows(){
  if(!S.shift) return [];
  var rows = [];
  try{ rows = await dbAll("cash_moves"); }catch(e){ rows = []; }
  return rows.filter(function(r){
    return r.store_id === S.store.id && r.shift_id === S.shift.id
      && String(r.category || "").indexOf("خرج من الوردية") === 0;
  }).sort(function(a,b){ return a.created_at < b.created_at ? 1 : -1; });
}

async function renderShiftOut(){
  var sel = $("shiftOutMethod"), list = $("shiftOutList"), balBox = $("shiftMethodBalances");
  if(!sel || !list || !balBox) return;
  try{ await PM.loadMethods(); }catch(e){}
  var keep = sel.value;
  var methods = PM.activeMethods();
  sel.innerHTML = methods.length
    ? methods.map(function(m){ return '<option value="'+esc(m.id)+'">'+esc(m.name)+'</option>'; }).join("")
    : '<option value="cash">نقدي</option>';
  if(keep && methods.some(function(m){ return m.id === keep; })) sel.value = keep;
  var rows = await shiftOutRows();
  var total = rows.reduce(function(a,r){ return a + Math.abs(r.amount || 0); }, 0);
  list.innerHTML = rows.length
    ? '<div class="stat-line"><span>إجمالي اللي خرج في الوردية دي من التاب ده</span><b>-'+fmtP(total)+'</b></div>'
      + rows.map(function(r){
          return '<div class="stat-line"><span>'+esc(r.note || "خرجت")
            + ' <span class="mini">'+esc(PM.label(cashMoveMethod(r)))+' · '+timeStr(r.created_at)
            + (r.user_name ? " · "+esc(r.user_name) : "")+'</span></span>'
            + '<span style="white-space:nowrap"><b>-'+fmtP(Math.abs(r.amount || 0))+'</b> '
            + '<button type="button" class="btn-ghost btn-sm" data-shift-out-del="'+esc(r.id)+'">حذف</button></span></div>';
        }).join("")
    : '<p class="hint-line">لسه مفيش فلوس خرجت مسجلة في الوردية دي.</p>';
  list.querySelectorAll("[data-shift-out-del]").forEach(function(b){
    b.addEventListener("click", function(){
      var r = rows.filter(function(x){ return x.id === b.getAttribute("data-shift-out-del"); })[0];
      if(!r) return;
      requireManager("حذف مبلغ خرج "+fmtP(Math.abs(r.amount||0))+" من حساب الوردية — محتاج رقم سر المدير", async function(){
        await dbDel("cash_moves", r.id);
        await idbTx(["audit","outbox"], "readwrite", function(t){
          auditRecord(t, "cash", "حذف فلوس خرجت في الوردية "+fmtPnum(Math.abs(r.amount||0))+" ج — "+(r.note||""), "cash:"+r.id);
          if(isCloud()) outboxPut(t, "cash_move_delete", { id:r.id }, r.id);
        });
        await refreshPending(); flushOutbox(true);
        toast("اتحذف المبلغ ورجع لحساب الوردية.");
        renderShift();
      }, true);
    });
  });
  var list2 = await shiftSales();
  var t = shiftTotals(list2);
  var col = await shiftCollections();
  var cm = await shiftCashMoves();
  balBox.innerHTML = methodBalanceRows(t, col, cm).map(function(r){
    return '<div class="stat-line"><span>'+esc(r.name)
      + ' <span class="mini">إجمالي '+fmtP(r.base)+' · خرج -'+fmtP(r.out)
      + (r.credit ? " · آجل صادر مش فلوس مستلمة" : "")+'</span></span>'
      + '<b>المتبقي للتسليم '+fmtP(r.remaining)+'</b></div>';
  }).join("");
}

if($("shiftOutBtn")) $("shiftOutBtn").addEventListener("click", function(){
  if(!S.shift){ toast("افتح وردية الأول عشان الفلوس اللي تخرج تتخصم من حسابها."); return; }
  var to = $("shiftOutTo").value.trim();
  if(!to){ toast("اكتب الفلوس خرجت لمين أو ليه."); return; }
  var amt = parseMoney($("shiftOutAmount").value);
  if(amt <= 0){ toast("اكتب المبلغ اللي خرج."); return; }
  var method = $("shiftOutMethod").value || "cash";
  var note = $("shiftOutNote").value.trim();
  requireManager("تسجيل "+fmtP(amt)+" خرجت من "+PM.label(method)+" في الوردية — محتاج رقم سر المدير", async function(){
    var rec = { id:uid(), created_at:new Date().toISOString(), store_id:S.store.id,
      shift_id:S.shift.id, kind:"withdraw", category:"خرج من الوردية:"+method, amount:amt,
      method:method, note:to + (note ? " — " + note : ""), receipt_img:null,
      user_name:S.user ? S.user.name : "", status:"approved",
      approved_by:S.user ? S.user.name : "" };
    await dbPut("cash_moves", rec);
    await idbTx(["audit","outbox"], "readwrite", function(t){
      auditRecord(t, "cash", "فلوس خرجت في الوردية "+fmtPnum(amt)+" ج من "+PM.label(method)+" — "+to, "cash:"+rec.id);
      if(isCloud()) outboxPut(t, "cash_move", rec, rec.id);
    });
    await refreshPending(); flushOutbox(true);
    $("shiftOutTo").value = ""; $("shiftOutAmount").value = ""; $("shiftOutNote").value = "";
    toast("اتسجلت "+fmtP(amt)+" خرجت من "+PM.label(method)+" واتخصمت من حساب الوردية — من غير ما تأثر على حساب عميل أو مورد.");
    renderShift();
  }, true);
});


/* ===== الورديات والصندوق: الوردية الحالية / التقفيل / السجل ===== */
async function shiftNumber(sh){
  if(!sh) return "—";
  var day = isoDay(sh.opened_at || new Date());
  var seq = 1;
  try{
    var all = (await dbAll("shifts")).filter(function(x){
      return x.store_id === S.store.id && isoDay(x.opened_at) === day;
    }).sort(function(a,b){ return a.opened_at < b.opened_at ? -1 : 1; });
    var idx = all.findIndex(function(x){ return x.id === sh.id; });
    seq = idx >= 0 ? idx + 1 : all.length + 1;
  }catch(e){}
  return "JZ-" + day.replace(/-/g, "") + "-" + String(seq).padStart(2, "0");
}
function methodRowsHTML(t){
  var ms = PM.activeMethods();
  if(!ms.length) ms = [{ id:"cash", name:"نقدي" }];
  return ms.map(function(m){
    var v = (t.netByKey && t.netByKey[m.id] != null) ? t.netByKey[m.id] : 0;
    return '<div class="inv-pay-row"><span>'+esc(m.name)+'</span><b>'+fmtP(v)+'</b></div>';
  }).join("");
}
async function drawerMovements(){
  var sales = await shiftSales();
  var moves = [];
  try{ moves = await dbAll("cash_moves"); }catch(e){}
  moves = moves.filter(function(r){ return r.store_id === S.store.id && S.shift && r.shift_id === S.shift.id; });
  var rows = [];
  sales.forEach(function(s){
    var cash = salePayments(s).cash || 0;
    rows.push({ at:s.created_at, type:s.type === "return" ? "مرتجع" : "مبيعات نقدية",
      label:"فاتورة " + fmtN(s.invoice_no), amount:(s.type === "return" ? -1 : 1) * (cash || s.total),
      user:s.cashier_name || "", sale:s });
  });
  moves.forEach(function(r){
    var amt = Math.abs(r.amount || 0);
    var inn = r.kind === "deposit";
    rows.push({ at:r.created_at, type:inn ? "إضافة فلوس" : (r.category === "دفع مورد" ? "دفع مورد" : "سحب فلوس"),
      label:r.note || r.category || "", amount:inn ? amt : -amt, user:r.user_name || "", move:r });
  });
  return rows.sort(function(a,b){ return a.at < b.at ? 1 : -1; });
}
async function renderShiftHome(list, t){
  var host = $("shiftHome"); if(!host) return;
  list = list || await shiftSales(); t = t || shiftTotals(list);
  var col = await shiftCollections();
  var ec = await expectedCash(t, col);
  var cm = ec.cashMoves;
  var sh = S.shift;
  var moves = sh ? await drawerMovements() : [];
  host.innerHTML =
    '<div class="inv-cards shift-cards">'
    + '<div class="inv-card"><span>رقم الوردية</span><b dir="ltr">'+esc(await shiftNumber(sh))+'</b>'
    + '<small>'+(sh ? "بدأت " + esc(dateTimeStr(sh.opened_at)) : "مفيش وردية مفتوحة")+'</small></div>'
    + '<div class="inv-card"><span>الموظف</span><b>'+esc(sh ? (sh.cashier_name || "—") : "—")+'</b></div>'
    + '<div class="inv-card"><span>المبيعات</span><b class="inv-total">'+fmtP(t.net)+'</b>'
    + '<small>'+fmtN(t.salesCount)+' فاتورة</small></div>'
    + '</div>'
    + '<div class="shift-two">'
    + '<div class="card"><h3 style="margin-top:0">الصندوق</h3>'
    + '<div class="inv-pay-row"><span>الرصيد الافتتاحي</span><b>'+fmtP(sh ? sh.opening_float || 0 : 0)+'</b></div>'
    + '<div class="inv-pay-row"><span>المبيعات</span><b>'+fmtP(t.net + col.total)+'</b></div>'
    + '<div class="inv-pay-row"><span>المصاريف</span><b>-'+fmtP(cm.expense)+'</b></div>'
    + '<div class="inv-pay-row"><span>دفعات للموردين</span><b>-'+fmtP(cm.supplierOut)+'</b></div>'
    + '<div class="inv-pay-row"><span>فلوس داخلة</span><b>+'+fmtP(cm.deposit)+'</b></div>'
    + '<div class="inv-pay-row"><span>فلوس خارجة</span><b>-'+fmtP(Math.max(cm.withdraw - cm.supplierOut, 0))+'</b></div>'
    + '<div class="inv-pay-row inv-grand"><span>المتبقي في الدرج</span><b>'+fmtP(ec.expected)+'</b></div></div>'
    + '<div class="card"><h3 style="margin-top:0">أرصدة الاستلام</h3>' + methodRowsHTML(t)
    + '<div class="inv-pay-row"><span>المرتجعات</span><b>-'+fmtP(t.retTotal)+'</b></div>'
    + '<div class="inv-pay-row"><span>الخصومات</span><b>-'+fmtP(t.discount)+'</b></div>'
    + '<div class="inv-pay-row inv-grand"><span>الإجمالي</span><b>'+fmtP(t.net)+'</b></div></div>'
    + '</div>'
    + '<div class="card inv-table-card" style="margin-top:12px"><h3 style="margin:8px 4px">حركات الصندوق</h3>'
    + '<div class="table-wrap"><table><thead><tr><th>الوقت</th><th>النوع</th><th>البيان</th><th>المبلغ</th><th>الموظف</th></tr></thead><tbody>'
    + (moves.length ? moves.map(function(r){
        return '<tr><td>'+esc(timeStr(r.at))+'</td><td>'+esc(r.type)+'</td><td>'+esc(r.label)+'</td>'
          + '<td><b style="color:'+(r.amount >= 0 ? "var(--green)" : "var(--red)")+'">'+(r.amount >= 0 ? "+" : "-")+fmtP(Math.abs(r.amount))+'</b></td>'
          + '<td>'+esc(r.user || "—")+'</td></tr>';
      }).join("") : '<tr><td colspan="5" class="empty-note">لسه مفيش حركات على الدرج في الوردية دي.</td></tr>')
    + '</tbody></table></div><div class="inv-records">'+fmtN(moves.length)+' سجل</div></div>'
    + '<div class="shift-actions">'
    + '<button type="button" class="btn-green" id="shiftAddMoney">+ إضافة فلوس</button>'
    + '<button type="button" class="btn-ghost" id="shiftTakeMoney">− سحب فلوس</button>'
    + '<button type="button" class="btn-ghost" id="shiftPrintReport">طباعة تقرير الوردية 🖨</button>'
    + '<button type="button" class="btn-red" id="shiftCloseGo">إغلاق الوردية</button>'
    + '</div>';
  if($("shiftAddMoney")) $("shiftAddMoney").addEventListener("click", function(){ moneyMove(true); });
  if($("shiftTakeMoney")) $("shiftTakeMoney").addEventListener("click", function(){ moneyMove(false); });
  if($("shiftPrintReport")) $("shiftPrintReport").addEventListener("click", function(){ var b = $("printXBtn"); if(b) b.click(); });
  if($("shiftCloseGo")) $("shiftCloseGo").addEventListener("click", function(){ showShiftTab("closing"); });
}
function moneyMove(inn){
  if(!S.shift){ toast("افتح وردية الأول."); return; }
  genModal(inn ? "إضافة فلوس" : "سحب فلوس",
    '<div class="field"><label>المبلغ (جنيه)</label>'
    + '<input id="moneyMoveAmount" type="number" min="0" step="0.25" dir="ltr" style="text-align:left" /></div>'
    + '<div class="field"><label>البيان</label><input id="moneyMoveNote" /></div>'
    + (inn ? "" :
      '<label style="display:flex;gap:8px;align-items:center;margin:8px 0;cursor:pointer">'
      + '<input type="checkbox" id="moneyMoveSupplierChk" /> تحصيل لمورد</label>'
      + '<div class="field hidden" id="moneyMoveSupplierWrap"><label>المورد</label>'
      + '<div class="dd-wrap"><div style="display:flex;gap:6px">'
      + '<input id="moneyMoveSupplier" style="flex:1" placeholder="اكتب كام حرف وابحث عن المورد" />'
      + '<button type="button" class="btn-ghost" id="moneyMoveSupplierArrow" aria-label="كل الموردين">▾</button></div>'
      + '<div id="moneyMoveSupplierList"></div></div></div>'),
    [{ label: inn ? "إضافة" : "سحب", cls:"btn-green", cb:function(){
      var amt = parseMoney($("moneyMoveAmount").value);
      if(amt <= 0){ toast("اكتب مبلغ صحيح."); return false; }
      var note = $("moneyMoveNote").value.trim();
      var sup = null;
      if(!inn && $("moneyMoveSupplierChk") && $("moneyMoveSupplierChk").checked){
        var q = $("moneyMoveSupplier").value.trim();
        sup = _supPayoutSuppliers.filter(function(x){ return x.name === q; })[0]
           || _supPayoutSuppliers.filter(function(x){ return normAr(x.name).indexOf(normAr(q)) >= 0; })[0];
        if(!sup){ toast("اختار المورد من القائمة."); return false; }
        if(!can("pay_supplier")){ toast("مالكش صلاحية تسجيل مدفوعات الموردين."); return false; }
        if(!isCloud() || !S.sbToken || !navigator.onLine){
          toast("تحصيل المورد محتاج نت، عشان ينزل من حسابه على السيرفر في نفس اللحظة.");
          return false;
        }
      }
      var save = async function(){
        try{
          if(sup){
            await sbRpc("pos_supplier_payment_save", { p_token:S.sbToken, p_payload:{
              supplier_id:sup.id, amount:amt, method:"cash", paid_at:null,
              notes:"تحصيل نقدي من درج الوردية" + (note ? " — " + note : "") } });
          }
        }catch(e){
          toast("الدفعة ما اتسجلتش: " + (e.message || e) + " — قبل ما تحاول تاني، بص على رصيد المورد عشان ما تتسجلش مرتين.");
          return;
        }
        var rec = { id:uid(), created_at:new Date().toISOString(), store_id:S.store.id,
          shift_id:S.shift.id, kind:inn ? "deposit" : "withdraw",
          category:inn ? "إضافة فلوس" : (sup ? "دفع مورد" : "سحب فلوس"), amount:amt,
          note:sup ? "تحصيل لمورد: " + sup.name + (note ? " — " + note : "") : note,
          supplier_id:sup ? sup.id : null, supplier_name:sup ? sup.name : null,
          receipt_img:null, user_name:S.user ? S.user.name : "", status:"approved",
          approved_by:S.user ? S.user.name : "" };
        await dbPut("cash_moves", rec);
        await idbTx(["audit","outbox"], "readwrite", function(t){
          auditRecord(t, "cash", (inn ? "إضافة فلوس " : sup ? "تحصيل لمورد " + sup.name + " " : "سحب فلوس ")
            + fmtPnum(amt) + " ج" + (note ? " — " + note : ""), "cash:" + rec.id);
          if(isCloud()) outboxPut(t, "cash_move", rec, rec.id);
        });
        await refreshPending(); flushOutbox(true);
        toast(sup ? "اتسجل تحصيل " + fmtP(amt) + " لمورد «" + sup.name + "» ونزل من حسابه."
          : (inn ? "اتضافت " : "اتسحبت ") + fmtP(amt) + (inn ? " للدرج." : " من الدرج."));
        renderShift();
      };
      if(inn) save();
      else requireManager((sup ? "تحصيل " + fmtP(amt) + " لمورد «" + sup.name + "»" : "سحب " + fmtP(amt) + " من الدرج")
        + " — محتاج رقم سر المدير", save, true);
      return true;
    } }]);
  if(!inn){
    function paintSuppliers(q){
      var box = $("moneyMoveSupplierList"); if(!box) return;
      var hits = _supPayoutSuppliers.filter(function(x){
        return !q || normAr(x.name).indexOf(normAr(q)) >= 0;
      });
      box.innerHTML = hits.length
        ? '<div class="dd-list">' + hits.map(function(x){
            return '<button type="button" class="dd-item" data-sup="'+esc(x.name)+'"><span>'+esc(x.name)
              + '</span><span class="mini">عليه '+fmtP(x.balance||0)+'</span></button>';
          }).join("") + '</div>'
        : '<div class="mini">مفيش موردين مطابقين.</div>';
      box.querySelectorAll(".dd-item").forEach(function(btn){
        btn.addEventListener("click", function(){
          $("moneyMoveSupplier").value = btn.getAttribute("data-sup");
          box.innerHTML = "";
        });
      });
    }
    renderSupplierPayouts().catch(function(){});
    $("moneyMoveSupplier").addEventListener("input", function(){ paintSuppliers(this.value.trim()); });
    $("moneyMoveSupplier").addEventListener("focus", function(){ paintSuppliers(this.value.trim()); });
    $("moneyMoveSupplierArrow").addEventListener("click", function(){
      var box = $("moneyMoveSupplierList");
      if(box.innerHTML) box.innerHTML = ""; else paintSuppliers("");
    });
    var chk = $("moneyMoveSupplierChk");
    if(chk) chk.addEventListener("change", function(){
      $("moneyMoveSupplierWrap").classList.toggle("hidden", !chk.checked);
      if(chk.checked) $("moneyMoveSupplier").focus();
    });
  }
  setTimeout(function(){ var el = $("moneyMoveAmount"); if(el) el.focus(); }, 60);
}
async function renderShiftCloseCards(list, t){
  var host = $("shiftCloseCards"); if(!host) return;
  list = list || await shiftSales(); t = t || shiftTotals(list);
  var cm = await shiftCashMoves();
  host.innerHTML = '<div class="inv-cards shift-close-cards">'
    + '<div class="inv-card"><span>عدد الفواتير</span><b>'+fmtN(t.salesCount)+'</b></div>'
    + '<div class="inv-card"><span>إجمالي الفواتير</span><b class="inv-total">'+fmtP(t.net)+'</b></div>'
    + '<div class="inv-card"><span>أرصدة الاستلام</span>' + methodRowsHTML(t) + '</div>'
    + '<div class="inv-card"><span>المرتجعات</span><b>-'+fmtP(t.retTotal)+'</b></div>'
    + '<div class="inv-card"><span>المصروفات اللي خرجت</span><b>-'+fmtP(cm.totalOut)+'</b>'
    + '<span style="margin-top:10px">فلوس داخلة</span><b>+'+fmtP(cm.deposit)+'</b></div>'
    + '</div>';
}
/* السجل: كل الفواتير وحركات الفلوس في الفترة، والرصيد وصل لحد فين */
var shiftLogState = { period:"today", from:"", to:"" }, SHIFT_LOG_ROWS = [];
function shiftLogRange(){
  var now = new Date(), y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  var dow = (now.getDay() + 1) % 7, ws = new Date(y, m, d - dow);
  switch(shiftLogState.period){
    case "yesterday": { var yd = new Date(y, m, d - 1); return { from:isoDay(yd), to:isoDay(yd), label:"أمس" }; }
    case "week": return { from:isoDay(ws), to:isoDay(now), label:"الأسبوع الحالي" };
    case "lastweek": { var a = new Date(ws); a.setDate(a.getDate() - 7); var b = new Date(ws); b.setDate(b.getDate() - 1);
      return { from:isoDay(a), to:isoDay(b), label:"الأسبوع الماضي" }; }
    case "month": return { from:isoDay(new Date(y, m, 1)), to:isoDay(now), label:"الشهر الحالي" };
    case "lastmonth": return { from:isoDay(new Date(y, m - 1, 1)), to:isoDay(new Date(y, m, 0)), label:"الشهر الماضي" };
    case "year": return { from:isoDay(new Date(y, 0, 1)), to:isoDay(now), label:"السنة الحالية" };
    case "last7": return { from:isoDay(new Date(y, m, d - 6)), to:isoDay(now), label:"آخر 7 أيام" };
    case "last30": return { from:isoDay(new Date(y, m, d - 29)), to:isoDay(now), label:"آخر 30 يوم" };
    case "custom": { var f = shiftLogState.from || isoDay(now), t2 = shiftLogState.to || f;
      if(f > t2){ var tmp = f; f = t2; t2 = tmp; } return { from:f, to:t2, label:"فترة مخصصة" }; }
    default: return { from:isoDay(now), to:isoDay(now), label:"اليوم" };
  }
}
async function renderShiftLog(){
  var body = $("shiftLogBody"); if(!body) return;
  var range = shiftLogRange();
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id === S.store.id && !s.deleted_at && !s.void; });
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      var srv = await sbRpc("pos_sales_list", { p_token:S.sbToken,
        p_from:new Date(range.from + "T00:00:00").toISOString(),
        p_to:new Date(range.to + "T23:59:59").toISOString() });
      if(Array.isArray(srv)){
        var seen = {}; sales.forEach(function(x){ seen[x.id] = 1; });
        srv.forEach(function(x){ if(!seen[x.id] && !x.void) sales.push(x); });
      }
    }catch(e){}
  }
  var moves = [];
  try{ moves = await dbAll("cash_moves"); }catch(e){}
  moves = moves.filter(function(r){ return r.store_id === S.store.id; });
  var rows = [];
  sales.forEach(function(s){
    rows.push({ at:s.created_at, type:s.type === "return" ? "مرتجع" : "فاتورة",
      label:"فاتورة " + fmtN(s.invoice_no) + (s.customer_name ? " — " + s.customer_name : ""),
      amount:(s.type === "return" ? -1 : 1) * s.total, user:s.cashier_name || "", sale:s });
  });
  moves.forEach(function(r){
    var amt = Math.abs(r.amount || 0), inn = r.kind === "deposit";
    rows.push({ at:r.created_at, type:inn ? "إضافة فلوس" : (r.category === "دفع مورد" ? "دفع مورد" : "سحب فلوس"),
      label:r.note || r.category || "", amount:inn ? amt : -amt, user:r.user_name || "", move:r });
  });
  rows = rows.filter(function(r){ var day = isoDay(r.at); return day >= range.from && day <= range.to; })
    .sort(function(a,b){ return a.at < b.at ? -1 : 1; });
  var bal = 0;
  rows.forEach(function(r){ bal += r.amount; r.balance = bal; });
  SHIFT_LOG_ROWS = rows.slice().reverse();
  body.innerHTML = SHIFT_LOG_ROWS.length ? SHIFT_LOG_ROWS.map(function(r, i){
    return '<tr class="inv-row" data-log="'+i+'"><td>'+esc(dateTimeStr(r.at))+'</td><td>'+esc(r.type)+'</td>'
      + '<td>'+esc(r.label)+'</td>'
      + '<td><b style="color:'+(r.amount >= 0 ? "var(--green)" : "var(--red)")+'">'+(r.amount >= 0 ? "+" : "-")+fmtP(Math.abs(r.amount))+'</b></td>'
      + '<td><b>'+fmtP(r.balance)+'</b></td><td>'+esc(r.user || "—")+'</td></tr>';
  }).join("") : '<tr><td colspan="6" class="empty-note">مفيش حركات في الفترة دي.</td></tr>';
  if($("shiftLogCount")) $("shiftLogCount").textContent =
    fmtN(SHIFT_LOG_ROWS.length) + " سجل · الرصيد وصل " + fmtP(bal);
  body.querySelectorAll("[data-log]").forEach(function(tr){
    tr.addEventListener("click", function(){
      body.querySelectorAll(".inv-row").forEach(function(x){ x.classList.toggle("sel", x === tr); });
      openLogDetail(SHIFT_LOG_ROWS[Number(tr.getAttribute("data-log"))]);
    });
  });
}
async function openLogDetail(r){
  if(!r) return;
  var box = $("shiftLogDetail"); if(!box) return;
  var items = [];
  if(r.sale){
    items = (r.sale.items && r.sale.items.length) ? r.sale.items
      : (await dbAll("sale_items")).filter(function(x){ return x.sale_id === r.sale.id; });
  }
  box.innerHTML = '<div class="modal-bg" id="shiftLogBg"><div class="modal inv-detail">'
    + '<h3>'+esc(r.type)+' — '+esc(r.label)+'</h3>'
    + '<div class="mini" style="margin-bottom:10px">'+esc(dateTimeStr(r.at))+' · الموظف: '+esc(r.user || "—")+'</div>'
    + '<div class="inv-pay-row"><span>المبلغ</span><b>'+(r.amount >= 0 ? "+" : "-")+fmtP(Math.abs(r.amount))+'</b></div>'
    + '<div class="inv-pay-row"><span>الرصيد بعدها</span><b>'+fmtP(r.balance)+'</b></div>'
    + '<div style="margin-top:12px"><b>البيان</b><div class="log-note">'+esc((r.move && r.move.note) || r.label)+'</div></div>'
    + '<div class="actions inv-actions">'
    + '<button type="button" class="btn-ghost" id="shiftLogClose">إغلاق</button>'
    + '<button type="button" class="btn-ghost" id="shiftLogPrintOne">طباعة</button>'
    + '</div></div></div>';
  function close(){ box.innerHTML = ""; }
  $("shiftLogBg").addEventListener("click", function(e){ if(e.target === this) close(); });
  $("shiftLogClose").addEventListener("click", close);
  $("shiftLogPrintOne").addEventListener("click", function(){
    if(r.sale) openPrintPreview("فاتورة "+fmtN(r.sale.invoice_no), receiptHTML(r.sale, items), "receipt");
    else openPrintPreview(r.type, '<div class="receipt-v2"><h4>'+esc(r.type)+'</h4>'
      + '<div class="r"><span>البيان</span><span>'+esc(r.label)+'</span></div>'
      + '<div class="r"><span>المبلغ</span><span>'+fmtP(Math.abs(r.amount))+'</span></div>'
      + '<div class="r"><span>الوقت</span><span>'+esc(dateTimeStr(r.at))+'</span></div></div>', "receipt");
  });
}
function exportShiftLog(kind){
  var range = shiftLogRange();
  var head = ["الوقت","النوع","البيان","المبلغ","الرصيد","الموظف"];
  var rows = SHIFT_LOG_ROWS.map(function(r){
    return [dateTimeStr(r.at), r.type, r.label, fmtPnum(r.amount), fmtPnum(r.balance), r.user || ""];
  });
  var csv = "﻿" + [head].concat(rows).map(function(x){ return x.map(csvCell).join(","); }).join("\n");
  var blob = new Blob([csv], { type:"text/csv;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "shift-log-" + range.from + "-" + range.to + (kind === "excel" ? ".xls" : ".csv");
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 2000);
  toast("اتصدّر السجل (" + fmtN(SHIFT_LOG_ROWS.length) + " سجل).");
}
(function wireShiftLog(){
  var per = $("shiftLogPeriod");
  if(per) per.addEventListener("change", function(){
    shiftLogState.period = per.value;
    var c = $("shiftLogCustom");
    if(c) c.classList.toggle("hidden", per.value !== "custom");
    renderShiftLog();
  });
  ["shiftLogFrom","shiftLogTo"].forEach(function(id){
    var el = $(id);
    if(el) el.addEventListener("change", function(){
      shiftLogState.from = $("shiftLogFrom").value;
      shiftLogState.to = $("shiftLogTo").value;
      renderShiftLog();
    });
  });
  if($("shiftLogExcel")) $("shiftLogExcel").addEventListener("click", function(){ exportShiftLog("excel"); });
  if($("shiftLogCsv")) $("shiftLogCsv").addEventListener("click", function(){ exportShiftLog("csv"); });
  if($("shiftLogPrint")) $("shiftLogPrint").addEventListener("click", function(){
    var range = shiftLogRange();
    var html = '<h2>سجل الورديات والصندوق — ' + esc(range.label) + '</h2>'
      + '<table><thead><tr><th>الوقت</th><th>النوع</th><th>البيان</th><th>المبلغ</th><th>الرصيد</th><th>الموظف</th></tr></thead><tbody>'
      + SHIFT_LOG_ROWS.map(function(r){
          return '<tr><td>'+esc(dateTimeStr(r.at))+'</td><td>'+esc(r.type)+'</td><td>'+esc(r.label)+'</td>'
            + '<td>'+fmtP(r.amount)+'</td><td>'+fmtP(r.balance)+'</td><td>'+esc(r.user || "—")+'</td></tr>';
        }).join("") + '</tbody></table>';
    openPrintPreview("سجل الورديات والصندوق", html, "report");
  });
})();

export { renderShiftChip, renderShiftBanner, shiftSales, shiftTotals, renderShift, shiftReportHTML };
