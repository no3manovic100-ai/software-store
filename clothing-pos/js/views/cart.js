import { auditRecord, claimRegister, deviceId, ensureInvoiceBlock, instanceId, flushOutbox, isCloud, loadCustomers, loadProducts, outboxPut, refreshPending, sbRpc, snapshotNow } from "../api.js";
import { requireManager, setPinCancel } from "../auth.js";
import { S } from "../config.js";
import { dbAll, dbPut, idbReq, idbTx, metaGet, metaSet } from "../db.js";
import { PAY_METHODS, calcTotals, lineTotal, payLabel, vatBp, vatMode, vatPctLabel } from "../money.js";
import { linePromo, promoTotal } from "../promo.js";
import { openPrintPreview, receiptHTML } from "../receipt.js";
import { autoPrint } from "../print.js";
import { switchView } from "../router.js";
import { $, dateTimeStr, esc, fmtN, fmtP, fmtPnum, normalizeDigits, parseIntNum, parseMoney, parseNum, parseQty, qtyLabel, toast, uid, focusBarcode } from "../util.js";
import { prodById, renderProducts } from "./cashier.js";
import { renderReports } from "./reports.js";
import { renderShiftBanner, renderShiftChip } from "./shift.js";
import { CUST, custById, loadCustomersLocal } from "./customers.js";

function discountOf(discType, discValue, subtotal){
  var dv = parseNum(discValue);
  if(!(dv>0) || !(subtotal>0)) return 0;
  if(discType==="percent"){
    dv = Math.min(dv, 100);
    return Math.min(subtotal, Math.round(subtotal * Math.round(dv*100) / 10000));
  }
  return Math.min(subtotal, Math.max(0, parseMoney(discValue)));
}
function currentDiscount(subtotal){
  return discountOf($("discType").value, $("discValue").value, subtotal);
}


/* ===================== فواتير متعددة (تابات) ===================== */
/* كل فاتورة مفتوحة بتتحفظ كاملة في IndexedDB: الأصناف + الخصم + طريقة الدفع + المدفوع.
   مفيش PIN ولا كلمة سر ولا توكن موافقة بيتحفظوا هنا — دول في الذاكرة بس. */

var CARTS_KEY = "pos_carts_v1";
var cartsSaveTimer = null;

function newCartObj(){
  return { id: uid(), lines: [], discType:"percent", discValue:"", pay:"cash", paid:"", split:false,
    pays:{ cash:"", card:"", visa:"", wallet:"", credit:"" }, cust:"", pts:"", created_at:new Date().toISOString() };
}

function cartsKey(){
  return CARTS_KEY + ":" + ((S.store && S.store.id) ? S.store.id : "none");
}

function ensureCarts(){
  if(!S.carts || !S.carts.length){ S.carts = [newCartObj()]; S.activeCartId = S.carts[0].id; }
  var found = null;
  for(var i=0;i<S.carts.length;i++) if(S.carts[i].id===S.activeCartId) found = S.carts[i];
  if(!found){ found = S.carts[0]; S.activeCartId = found.id; }
  if(!found.lines) found.lines = [];
  S.cart = found.lines;
  return found;
}

function cartDiscount(c){
  var sub = 0; (c.lines||[]).forEach(function(l){ sub += lineTotal(l); });
  return discountOf(c.discType, c.discValue, sub);
}

function cartTotalOf(c){ var ls = c.lines||[]; return calcTotals(ls, cartDiscount(c), promoTotal(ls)).total; }

function readSplitInputs(){
  var pays = { cash:"", card:"", visa:"", wallet:"" };
  var ins = document.querySelectorAll(".split-in");
  for(var i=0;i<ins.length;i++){
    var m = ins[i].getAttribute("data-m");
    if(m) pays[m] = ins[i].value;
  }
  return pays;
}

function syncActiveFromView(){
  var c = ensureCarts();
  if($("discType")) c.discType = $("discType").value;
  if($("discValue")) c.discValue = $("discValue").value;
  if($("paidInput")) c.paid = $("paidInput").value;
  c.pay = S.pay || c.pay || "cash";
  c.split = !!S.split;
  if(c.split) c.pays = readSplitInputs();
  if($("saleCustomer")) c.cust = $("saleCustomer").value;
  if($("pointsUse")) c.pts = $("pointsUse").value;
  return c;
}

function applyActiveToView(){
  var c = ensureCarts();
  S.cart = c.lines;
  if($("discType")) $("discType").value = c.discType || "percent";
  if($("discValue")) $("discValue").value = c.discValue || "";
  S.pay = c.pay || "cash";
  S.split = !!c.split;
  if($("paidInput")) $("paidInput").value = c.paid || "";
  var pbs = document.querySelectorAll(".pay-btn");
  for(var i=0;i<pbs.length;i++){
    pbs[i].classList.toggle("active", !S.split && pbs[i].getAttribute("data-pay")===S.pay);
  }
  var sf = $("splitFields");
  if(sf) sf.classList.toggle("hidden", !S.split);
  var st = $("splitToggle");
  if(st) st.classList.toggle("active", !!S.split);
  if(S.split && c.pays){
    var ins = document.querySelectorAll(".split-in");
    for(var k=0;k<ins.length;k++){
      var m = ins[k].getAttribute("data-m");
      if(m) ins[k].value = (c.pays[m]==null ? "" : c.pays[m]);
    }
  }
  if($("cashFields")) $("cashFields").style.opacity = (!S.split && S.pay==="cash") ? "1" : ".45";
  if($("instFields")) $("instFields").classList.toggle("hidden", !(!S.split && S.pay==="instalment"));
  var _ii = $("instInfo");
  if(_ii){
    if(!S.split && S.pay==="instalment"){
      var _t = (S.lastTotals && S.lastTotals.total) || 0;
      var _d = parseMoney($("instDown") ? $("instDown").value : 0) || 0;
      var _m = parseIntNum($("instMonths") ? $("instMonths").value : 6) || 6;
      var _cr = Math.max(_t - _d, 0);
      var _pp = _m > 0 ? Math.floor(_cr / _m) : 0;
      _ii.classList.remove("hidden");
      _ii.innerHTML = _cr > 0
        ? '<span class="split-ok">'+_m+' قسط × '+fmtP(_pp)+' شهريًا · على العميل '+fmtP(_cr)+' · المقدم '+fmtP(_d)+'</span>'
        : '<span class="split-bad">حدّد المقدم وعدد الأقساط.</span>';
    } else { _ii.classList.add("hidden"); _ii.innerHTML = ""; }
  }
  if($("saleCustomer")) $("saleCustomer").value = c.cust || "";
  if($("pointsUse")) $("pointsUse").value = c.pts || "";
  renderCustPicker();
  updateChange();
}

function saveCarts(){
  try{ syncActiveFromView(); }catch(e){}
  clearTimeout(cartsSaveTimer);
  cartsSaveTimer = setTimeout(function(){
    try{
      var payload = { active: S.activeCartId, at: new Date().toISOString(), carts: (S.carts||[]).map(function(c){
        return { id:c.id,
          lines:(c.lines||[]).map(function(l){ return { pid:l.pid, name:l.name, unit:l.unit, factor:l.factor, unit_price:l.unit_price, milli:l.milli }; }),
          discType:c.discType, discValue:c.discValue, pay:c.pay, paid:c.paid, cust:c.cust||"", pts:c.pts||"",
          split:!!c.split, pays:(c.pays||{cash:"",card:"",visa:"",wallet:"",credit:""}), created_at:c.created_at };
      })};
      metaSet(cartsKey(), payload);
    }catch(e){}
  }, 250);
}

function renderCartTabs(){
  var box = $("cartTabs"); if(!box) return;
  ensureCarts();
  var html = S.carts.map(function(c,i){
    var n = (c.lines||[]).length;
    var on = c.id===S.activeCartId;
    return '<button type="button" class="cart-tab'+(on?' active':'')+'" data-tab="'+esc(c.id)+'">'
      + '<span class="tt">فاتورة '+fmtN(i+1)+'</span>'
      + '<span class="tc">'+(n ? fmtN(n)+' صنف · '+fmtP(cartTotalOf(c)) : 'فاضية')+'</span>'
      + (S.carts.length>1 ? '<span class="tx" data-close="'+esc(c.id)+'" title="قفل الفاتورة">✕</span>' : '')
      + '</button>';
  }).join("") + '<button type="button" class="cart-tab add" data-new="1">+ فاتورة جديدة</button>';
  box.innerHTML = html;
  var tabs = box.querySelectorAll("[data-tab]");
  for(var t=0;t<tabs.length;t++) tabs[t].addEventListener("click", function(ev){
    if(ev.target && ev.target.getAttribute && ev.target.getAttribute("data-close")) return;
    switchCart(this.getAttribute("data-tab"));
  });
  var xs = box.querySelectorAll("[data-close]");
  for(var x=0;x<xs.length;x++) xs[x].addEventListener("click", function(ev){ ev.stopPropagation(); closeCart(this.getAttribute("data-close")); });
  var nw = box.querySelector("[data-new]");
  if(nw) nw.addEventListener("click", function(){ addCart(); });
}

function switchCart(id){
  if(!id || id===S.activeCartId) return;
  syncActiveFromView();
  S.activeCartId = id;
  applyActiveToView();
  renderCart();
  focusBarcode();
}

function addCart(){
  syncActiveFromView();
  var c = newCartObj();
  S.carts.push(c);
  S.activeCartId = c.id;
  applyActiveToView();
  renderCart();
  focusBarcode();
  toast("فاتورة جديدة — اللي قبلها محفوظة");
}

function closeCart(id){
  var idx = -1;
  for(var i=0;i<S.carts.length;i++) if(S.carts[i].id===id) idx = i;
  if(idx<0) return;
  var c = S.carts[idx];
  if((c.lines||[]).length && !confirm("تقفل الفاتورة دي؟ فيها "+fmtN(c.lines.length)+" صنف وهتتشال.")) return;
  var wasActive = (id===S.activeCartId);
  S.carts.splice(idx,1);
  if(!S.carts.length) S.carts.push(newCartObj());
  if(wasActive) S.activeCartId = S.carts[Math.min(idx, S.carts.length-1)].id;
  applyActiveToView();
  renderCart();
  focusBarcode();
}

/* الفاتورة اتطبعـت: بنقفل تابها ونفتح تاب جديد فاضي */
function finishActiveCart(){
  var idx = -1;
  for(var i=0;i<S.carts.length;i++) if(S.carts[i].id===S.activeCartId) idx = i;
  if(idx>=0) S.carts.splice(idx,1);
  var c = newCartObj();
  S.carts.push(c);
  S.activeCartId = c.id;
  applyActiveToView();
}

var cartsRestored = false;
async function restoreCarts(){
  if(cartsRestored) return;
  if(!S.store || !S.user) return;
  cartsRestored = true;
  try{
    var saved = await metaGet(cartsKey(), null);
    if(saved && saved.carts && saved.carts.length){
      S.carts = saved.carts.map(function(c){
        return { id: c.id || uid(),
          lines: (c.lines||[]).map(function(l){ return { pid:l.pid, name:l.name, unit:l.unit, factor:l.factor, unit_price:l.unit_price, milli:l.milli }; }),
          discType: c.discType || "percent", discValue: (c.discValue==null?"":c.discValue),
          pay: c.pay || "cash", paid: (c.paid==null?"":c.paid),
          split: !!c.split, pays: c.pays || { cash:"", card:"", visa:"", wallet:"", credit:"" }, cust: c.cust || "", pts: (c.pts==null?"":c.pts),
          created_at: c.created_at || new Date().toISOString() };
      });
      S.activeCartId = saved.active || S.carts[0].id;
    }
  }catch(e){}
  /* سطور السلة اللي مش من أصناف المحل الحالي بتتشال، والسليم بيفضل — بسطر واحد بيقول كده */
  try{
    var prods = await dbAll("products");
    var known = {};
    for(var i=0;i<prods.length;i++){ if(prods[i] && prods[i].id && prods[i].store_id===S.store.id) known[prods[i].id] = true; }
    var dropped = 0;
    for(var c=0;c<S.carts.length;c++){
      var lines = S.carts[c].lines || [];
      var keep = lines.filter(function(l){ return l && known[l.pid]; });
      dropped += lines.length - keep.length;
      S.carts[c].lines = keep;
    }
    if(dropped){
      try{ saveCarts(); }catch(e){}
      toast("اتشال " + dropped + " صنف من السلة لأنهم مش من المحل ده");
    }
  }catch(e){}
  applyActiveToView();
  renderCart();
}

/* استرجاع التابات أول ما التطبيق يفتح — من غير أي اعتماد على ملف تاني */
(function cartBootWatch(){
  var n = 0;
  var t = setInterval(function(){
    n++;
    var app = $("app");
    if(S.store && S.user && app && !app.classList.contains("hidden")){ clearInterval(t); restoreCarts(); }
    else if(n>240) clearInterval(t);
  }, 500);
})();

function renderCart(){
  var box = $("cartLines");
  box.innerHTML = S.cart.map(function(l,i){
    var kg = l.unit==="kg";
    var lp = linePromo(l);
    return '<div class="cart-line"><div class="nm">'+esc(l.name)
      +'<span class="meta">'+fmtP(l.unit_price)+' × '+qtyLabel(l.milli,l.unit)+'</span>'
      + (lp.disc>0 ? '<span class="promo-tag">🎁 '+esc(lp.name)+' −'+fmtP(lp.disc)+'</span>' : '')
      + (l.override ? '<span class="promo-tag over">سعر معدّل</span>' : '')
      +'</div>'
      +'<div class="qty-ctrl">'
      +(kg
        ? '<input class="qty-in" type="text" inputmode="decimal" value="'+(l.milli/1000)+'" data-qty="'+i+'" dir="ltr" />'
        : '<button data-act="dec" data-i="'+i+'">−</button><b>'+fmtN(l.milli/1000)+'</b><button data-act="inc" data-i="'+i+'">+</button>')
      +'</div>'
      +'<span class="line-total">'+fmtP(lineTotal(l)-lp.disc)+'</span>'
      +'<button class="del-line" data-act="price" data-i="'+i+'" title="تعديل سعر">✎</button>'
      +'<button class="del-line" data-act="del" data-i="'+i+'" title="حذف">✕</button></div>';
  }).join("");
  $("cartEmpty").classList.toggle("hidden", S.cart.length>0);
  var bs = box.querySelectorAll("button[data-act]");
  for(var k=0;k<bs.length;k++){
    bs[k].addEventListener("click", function(){
      var i = Number(this.getAttribute("data-i")), act = this.getAttribute("data-act");
      var l = S.cart[i]; if(!l) return;
      if(act==="inc"){
        var p = prodById(l.pid);
        if(!p){ toast("الصنف مش موجود في المخزون."); return; }
        var samePid = S.cart.filter(function(x){ return x.pid===l.pid; }).reduce(function(a,x){ return a+(x.milli||0); },0);
        if(((samePid+1000)*(l.factor||1)) > (p.stock_milli||0)){ toast("وصلت لآخر كمية متاحة."); return; }
        l.milli += 1000;
      }
      if(act==="dec"){ l.milli -= 1000; if(l.milli<=0) S.cart.splice(i,1); }
      if(act==="del"){ S.cart.splice(i,1); }
      if(act==="price"){
        var nv = window.prompt("السعر الجديد للوحدة ("+l.name+")", (l.unit_price/100).toFixed(2));
        if(nv===null) return;
        var pi = parseMoney(nv);
        if(!(pi>0)) return toast("سعر غير صالح.");
        l.unit_price = pi; l.override = true; renderCart();
        return;
      }
      renderCart();
    });
  }
  var qs = box.querySelectorAll("input[data-qty]");
  for(var q=0;q<qs.length;q++){
    qs[q].addEventListener("change", function(){
      var i = Number(this.getAttribute("data-qty"));
      var l = S.cart[i]; if(!l) return;
      var p = prodById(l.pid);
      if(!p){ toast("الصنف مش موجود في المخزون."); renderCart(); return; }
      var m = parseQty(this.value);
      if(m<=0){ S.cart.splice(i,1); renderCart(); return; }
      if(m > (p.stock_milli||0)){ toast("المخزون مش كافي — المتاح "+qtyLabel(p.stock_milli||0,p.unit)); m = p.stock_milli; }
      l.milli = m; renderCart(); focusBarcode();
    });
  }
  var sub = 0;
  S.cart.forEach(function(l){ sub += lineTotal(l); });
  var disc = currentDiscount(sub);
  /* خصم العروض لازم يظهر في الإجمالي على الشاشة زي ما بيتطبق على الفاتورة */
  var tot = calcTotals(S.cart, disc, promoTotal(S.cart), pointsPi());
  S.lastTotals = tot;
  $("tSub").textContent = fmtP(tot.subtotal);
  $("tDisc").textContent = "− " + fmtP(tot.disc);
  $("tVatLbl").textContent = "ضريبة القيمة المضافة ("+vatPctLabel()+(vatMode()==="included"?" — مشمولة":"")+")";
  $("tVat").textContent = fmtP(tot.vat);
  $("tGrand").textContent = fmtP(tot.total);
  renderCustPicker();
  updateChange();
  renderCartTabs();
  saveCarts();
  if(window.__cartFabUpdate) window.__cartFabUpdate();
}

/* العميل المختار في الفاتورة الحالية */
function customerInStore(c){
  if(!c) return false;
  var sid = S.store ? S.store.id : null;
  if(!sid) return true;
  if(!c.store_id && !c.branch_group_id) return true;
  return c.store_id===sid || c.branch_group_id===sid;
}

function selectedCustomer(){
  var id = $("saleCustomer") ? $("saleCustomer").value : "";
  if(!id) return null;
  var c = custById(id);
  return customerInStore(c) ? c : null;
}

/* الآجل المسجّل في الطابور ولسه ما وصلش السيرفر — السيرفر هيحسبه مع الرصيد لما ينزل */
async function pendingCreditFor(custId){
  var sum = 0;
  try{
    var rows = await dbAll("outbox");
    rows.forEach(function(r){
      if(r.discarded_at) return;
      var p = r.payload || {};
      if(!p.customer_id || p.customer_id !== custId) return;
      (p.payments||[]).forEach(function(x){ if(x && x.method === "credit") sum += Number(x.amount||0); });
    });
  }catch(e){}
  return sum;
}

/* نفس قاعدة السيرفر: الحد صفر = مفتوح، والرفض لما (الرصيد + الآجل) يعدّي الحد */
function creditBlocked(cu, creditPi, pendingPi){
  if(!cu) return "البيع بالآجل محتاج اختيار عميل.";
  var lim = Number(cu.credit_limit||0), bal = Number(cu.balance||0) + Number(pendingPi||0);
  if(lim <= 0) return null;
  if(bal + Number(creditPi||0) <= lim) return null;
  var avail = Math.max(lim - bal, 0);
  return "الآجل أكبر من الحد الائتماني — المتاح للعميل ده " + fmtPnum(avail) + " ج، والفاتورة محتاجة " + fmtPnum(creditPi) + " ج آجل. خليه يدفع نقدي أو قلل الآجل.";
}

/* قيمة النقطة بالقرش من إعدادات المحل */
function pointValue(){
  var v = Number((S.store && S.store.loyalty_point_value) || 0);
  return v > 0 ? v : 0;
}

/* عدد النقاط المستخدمة بعد الحد بالمتاح للعميل */
function pointsUsed(){
  var c = selectedCustomer(); if(!c) return 0;
  if(pointValue() <= 0) return 0;
  var n = parseIntNum($("pointsUse") ? $("pointsUse").value : "0");
  if(n <= 0) return 0;
  var maxPts = Number(c.points||0);
  return n > maxPts ? maxPts : n;
}

function pointsPi(){ return pointsUsed() * pointValue(); }

/* قائمة العملاء في السلة + بيانات المستحق والحد والنقاط */
function renderCustPicker(){
  var sel = $("saleCustomer"); if(!sel) return;
  var c = ensureCarts();
  var opts = '<option value="">— بدون عميل —</option>' + CUST.map(function(x){
    return '<option value="'+esc(x.id)+'">'+esc(x.name)+(x.balance>0?' — مستحق '+fmtP(x.balance):'')+'</option>';
  }).join("");
  if(sel.innerHTML !== opts) sel.innerHTML = opts;
  var live = sel.value || c.cust || "";
  sel.value = live;
  var cu = live ? custById(live) : null;
  var info = $("saleCustInfo");
  if(info){
    info.innerHTML = cu
      ? ('المستحق: <b>'+fmtP(cu.balance||0)+'</b> · الحد: '+(cu.credit_limit>0?fmtP(cu.credit_limit):'مفتوح')+' · النقاط: <b>'+fmtN(cu.points||0)+'</b>')
      : 'اختار عميل لو البيع آجل أو لو هيدفع بنقاط.';
  }
  var pf = $("pointsFields");
  if(pf) pf.classList.toggle("hidden", !cu);
  var pv = $("pointsVal");
  if(pv) pv.value = fmtP(pointsPi());
  if(!CUST.length){ loadCustomers().then(function(){ return loadCustomersLocal(); }).then(function(){ renderCustPicker(); }).catch(function(){}); }
}

/* خطة الدفع: المبلغ على كل طريقة + المستلم نقدًا + الباقي للعميل.
   القاعدة: مجموع طرق الدفع لازم يساوي إجمالي الفاتورة، وأي زيادة لازم تكون في الجزء النقدي. */
function payPlan(tot){
  var total = (tot && tot.total) || 0;
  if(!S.split){
    var m = S.pay || "cash";
    if(m === "cash"){
      var tendered = parseMoney($("paidInput").value);
      if(tendered <= 0) tendered = total;
      if(tendered < total) return { error:"المبلغ المدفوع أقل من الإجمالي." };
      return { list:[{method:"cash", amount:total}], method:"cash", paid:tendered,
               change:tendered-total, assigned:total };
    }
    if(m === "instalment"){
      if(!selectedCustomer()) return { error: ($("saleCustomer") && $("saleCustomer").value) ? "العميل اللي مختاره مش تابع للمحل ده — اختار عميل تاني." : "التقسيط محتاج اختيار عميل." };
      var _down = parseMoney($("instDown") ? $("instDown").value : 0) || 0;
      if(_down < 0) _down = 0;
      if(_down >= total) return { error:"المقدم لازم يكون أقل من إجمالي الفاتورة عشان يفضل تقسيط." };
      var _months = parseIntNum($("instMonths") ? $("instMonths").value : 6) || 6;
      if(_months < 2 || _months > 36) return { error:"عدد الأقساط من ٢ لـ ٣٦ قسط." };
      var _list = _down > 0 ? [{ method:"cash", amount:_down }] : [];
      return { list:_list, method:"instalment", paid:_down, change:0, assigned:total, credit:total-_down,
               inst:{ months:_months, down:_down, credit:total-_down } };
    }
    if(m === "credit"){
      if(!selectedCustomer()) return { error: ($("saleCustomer") && $("saleCustomer").value) ? "العميل اللي مختاره مش تابع للمحل ده — اختار عميل تاني." : "البيع بالآجل محتاج اختيار عميل." };
      return { list:[{method:"credit", amount:total}], method:"credit", paid:0, change:0, assigned:total, credit:total };
    }
    return { list:[{method:m, amount:total}], method:m, paid:total, change:0, assigned:total, credit:0 };
  }
  var raw = readSplitInputs(), sum = 0;
  ["cash","card","visa","wallet","credit"].forEach(function(k){
    var v = parseMoney(raw[k]); if(v < 0) v = 0;
    raw[k] = v; sum += v;
  });
  if(sum < total) return { error:"مبالغ طرق الدفع أقل من الإجمالي — ناقص "+fmtP(total-sum) };
  var cashIn = raw.cash || 0, cashApplied = cashIn;
  if(sum > total){
    var over = sum - total;
    if(cashIn < over) return { error:"الزيادة "+fmtP(over)+" لازم تكون داخل الجزء النقدي." };
    cashApplied = cashIn - over;
  }
  var creditIn = raw.credit || 0;
  if(creditIn > 0 && !selectedCustomer()) return { error: ($("saleCustomer") && $("saleCustomer").value) ? "العميل اللي مختاره مش تابع للمحل ده — اختار عميل تاني." : "البيع بالآجل محتاج اختيار عميل." };
  var nonCash = (raw.card||0) + (raw.visa||0) + (raw.wallet||0) + creditIn;
  if(nonCash > total) return { error:"مبالغ الشبكة والفيزا والمحفظة والآجل أكبر من الإجمالي." };
  var list = [];
  ["cash","card","visa","wallet","credit"].forEach(function(k){
    var amt = (k==="cash") ? cashApplied : (raw[k]||0);
    if(amt > 0) list.push({ method:k, amount:amt });
  });
  if(!list.length) return { error:"حدّد مبلغ على طريقة دفع واحدة على الأقل." };
  var method = list.length > 1 ? "split" : list[0].method;
  return { list:list, method:method, paid:(cashIn>0?cashIn:total-creditIn), change:Math.max(sum-total,0), assigned:total, credit:creditIn };
}

function updateChange(){
  var tot = S.lastTotals || {total:0};
  var plan = payPlan(tot);
  var info = $("splitInfo");
  if(info){
    if(!S.split){ info.classList.add("hidden"); info.innerHTML=""; }
    else {
      info.classList.remove("hidden");
      if(plan.error) info.innerHTML = '<span class="split-bad">'+esc(plan.error)+'</span>';
      else info.innerHTML = '<span class="split-ok">موزّع '+fmtP(plan.assigned)+' من '+fmtP(tot.total)
        +'</span> · الباقي للعميل '+fmtP(plan.change||0);
    }
  }
  $("changeOut").value = fmtP(plan.error ? 0 : (plan.change||0));
}

/* اختيار طريقة دفع واحدة بيلغي التقسيم */
function setPayMethod(m){
  var c = ensureCarts();
  c.split = false; c.pay = m || "cash"; c.pays = { cash:"", card:"", visa:"", wallet:"", credit:"" };
  S.split = false; S.pay = m || "cash";
  applyActiveToView();
  renderCart();
  focusBarcode();
}

/* تشغيل/إيقاف التقسيم — بنبدأ بملء النقدي بالإجمالي عشان الكاشير يعدّل عليه */
function setSplitMode(on){
  var c = ensureCarts();
  c.split = !!on;
  S.split = !!on;
  if(on){
    var total = (S.lastTotals && S.lastTotals.total) || 0;
    var any = false;
    ["cash","card","visa","wallet"].forEach(function(k){ if(parseMoney(c.pays[k]) > 0) any = true; });
    if(!any) c.pays = { cash:(total>0 ? (total/100).toFixed(2) : ""), card:"", visa:"", wallet:"" };
  }
  applyActiveToView();
  saveCarts();
  updateChange();
  focusBarcode();
}

/* خانات الفلوس: type=number بيرفض الأرقام العربية والفاصلة العشرية،
   فبنحوّل خانات الكاشير لنص بلوحة أرقام — التحليل في parseMoney/parseNum. */
(function numericInputs(){
  ["discValue","paidInput","pointsUse","instDown","instMonths","retInvoiceNo","exInvoiceNo"].forEach(function(id){
    var e = $(id); if(!e) return;
    e.type = "text";
    e.setAttribute("inputmode", (id==="pointsUse"||id==="instMonths"||id.indexOf("InvoiceNo")>=0) ? "numeric" : "decimal");
  });
  document.querySelectorAll(".split-in").forEach(function(e){
    e.type = "text"; e.setAttribute("inputmode","decimal");
  });
})();

$("discType").addEventListener("change", renderCart);


$("discValue").addEventListener("input", renderCart);


$("paidInput").addEventListener("input", updateChange);

if($("instDown")) $("instDown").addEventListener("input", function(){ var c=ensureCarts(); c.instDown=this.value; renderCart(); });
if($("instMonths")) $("instMonths").addEventListener("input", function(){ var c=ensureCarts(); c.instMonths=this.value; renderCart(); });

$("saleCustomer").addEventListener("change", function(){ renderCart(); });

$("pointsUse").addEventListener("input", function(){ renderCart(); });

$("saleCustNew").addEventListener("click", function(){ switchView("customers"); });

$("clearCartBtn").addEventListener("click", function(){
  var c = ensureCarts();
  c.lines.length = 0; c.discValue = ""; c.paid = "";
  S.cart = c.lines;
  $("discValue").value = ""; $("paidInput").value = "";
  renderCart(); focusBarcode();
});


$("modeSale").addEventListener("click", function(){ document.body.classList.remove("returning"); $("salePane").classList.remove("hidden"); $("returnPane").classList.add("hidden"); $("exchangePane").classList.add("hidden"); });


$("modeReturn").addEventListener("click", function(){ document.body.classList.add("returning"); $("salePane").classList.add("hidden"); $("returnPane").classList.remove("hidden"); $("exchangePane").classList.add("hidden"); });



/* ---- إتمام البيع ---- */

/* حارس ضغطة مزدوجة: الزر بيقفل من أول ضغطة لحد ما العملية تخلص
   (أو المدير يلغي الرقم السري) — فاتورة/مرتجع/استبدال واحد بس. */
var _locks = {};
function lockBtn(key, btnId, on){
  _locks[key] = !!on;
  var b = $(btnId);
  if(b){ b.disabled = !!on; b.classList.toggle("busy", !!on); }
}
function locked(key){ return !!_locks[key]; }

$("checkoutBtn").addEventListener("click", async function(){
  if(locked("checkout")) return;
  lockBtn("checkout", "checkoutBtn", true);
  try{
    var pending = await checkoutFlow();
    if(!pending) lockBtn("checkout", "checkoutBtn", false);
  }catch(e){
    lockBtn("checkout", "checkoutBtn", false);
    toast((e && e.message) || "فشلت عملية البيع");
  }
});

async function checkoutFlow(){
  if(!S.shift){ toast("افتح وردية الأول من صفحة الوردية."); switchView("shift"); return; }
  if(!S.cart.length){ toast("السلة فاضية — ضيف صنف الأول."); return; }
  var sub=0; S.cart.forEach(function(l){ sub += lineTotal(l); });
  var disc = currentDiscount(sub);
  var tot = calcTotals(S.cart, disc, promoTotal(S.cart), pointsPi());
  var plan = payPlan(tot);
  if(plan.error){ toast(plan.error); return; }
  if((plan.credit||0) > 0){
    var _cu0 = selectedCustomer();
    if(!_cu0){ toast("البيع بالآجل محتاج اختيار عميل."); return; }
    /* الرصيد بيتحدّث من السيرفر قبل البيع بالآجل لو فيه نت — عشان ما نسمحش ببيع السيرفر هيرفضه */
    if(isCloud() && S.online){
      try{ await loadCustomers(); await loadCustomersLocal(); }catch(e){}
      _cu0 = custById(_cu0.id);
      if(!_cu0 || !customerInStore(_cu0)){ toast("العميل اللي مختاره مش تابع للمحل ده — اختار عميل تاني."); return; }
    }
    var _pend = await pendingCreditFor(_cu0.id);
    var _block = creditBlocked(_cu0, plan.credit, _pend);
    if(_block){ toast(_block); return; }
  }
  var sid = uid();
  var hasOverride = S.cart.some(function(l){ return !!l.override; });
  var go = function(){
    lockBtn("checkout", "checkoutBtn", true);
    Promise.resolve(commitSale(tot, plan, sid))
      .catch(function(e){ toast((e && e.message) || "فشلت عملية البيع"); })
      .then(function(){ lockBtn("checkout", "checkoutBtn", false); });
  };
  if(hasOverride || disc>0){
    if(hasOverride) window.__posApprOps = [{ kind:"price_override", op_id:sid, amount:tot.subtotal }];
    try{ setPinCancel(function(){ lockBtn("checkout", "checkoutBtn", false); }); }catch(e){}
    requireManager(hasOverride
      ? "تعديل سعر يدوي — محتاج موافقة المدير"
      : "خصم "+fmtP(disc)+" على الفاتورة — محتاج موافقة المدير", go, true);
  }
  else go();
  return true;
}



function salePayload(sale, lines){
  return {
    id: sale.id, invoice_no: sale.invoice_no, register_id: sale.register_id, device_id: deviceId(), instance_id: instanceId(), shift_id: sale.shift_id,
    cashier_id: sale.cashier_id, cashier_name: sale.cashier_name, pay_method: sale.pay_method,
    payments: sale.payments || null,
    subtotal: sale.subtotal, discount: (sale.inv_disc!=null ? sale.inv_disc : sale.discount), vat: sale.vat,
    vat_bp: sale.vat_bp, vat_mode: sale.vat_mode,
    total: sale.total, paid: sale.paid, change: sale.change, created_at: sale.created_at, type: sale.type,
    credit_amount: sale.credit_amount || 0, customer_id: sale.customer_id || null,
    customer_name: sale.customer_name || null, reservation_id: sale.reservation_id || null,
    deposit_applied: sale.deposit_applied || 0, void: !!sale.void,
    ref_invoice_id: sale.ref_invoice_id||null, reason: sale.reason||null,
    approval: sale.approval || null, price_notes: sale.price_notes || null,
    customer_id: sale.customer_id || null, points_used: sale.points_used || 0,
    lines: lines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit, factor:l.factor,
      milli:l.milli, unit_price:l.unit_price, line_total:l.line_total }; })
  };
}


var _busy_commitSale = false;
async function commitSale(tot, plan, sid){
  if(_busy_commitSale) return;
  _busy_commitSale = true;
  try{ return await commitSaleInner(tot, plan, sid); }
  finally{ _busy_commitSale = false; }
}
async function commitSaleInner(tot, plan, sid){
  var cl = await claimRegister();
  if(cl && cl.error){ toast(cl.error); return; }
  if(isCloud()){
    var blk = await ensureInvoiceBlock(false);
    if(!blk){ toast("الماكينة لسه ما خدتش أرقام فواتير من السيرفر — وصّل النت مرة واحدة عشان تاخد أرقام."); return; }
    if(Number(blk.next) > Number(blk.block_end)){ toast("الماكينة خلصت أرقام الفواتير بتاعتها — وصّل النت مرة واحدة عشان تاخد أرقام جديدة."); return; }
  }
  var saleId = sid || uid(), now = new Date().toISOString(), reg = String(S.store.register_id||"1");
  var lines = S.cart.map(function(l){
    var lp = linePromo(l);
    return { product_id:l.pid, name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price,
      line_total:lineTotal(l)-lp.disc, discount:lp.disc, promo:lp.name||null, override:!!l.override };
  });
  var sale = { id:saleId, store_id:S.store.id, register_id:reg, invoice_no:0, type:"sale", ref_invoice_id:null,
    shift_id:S.shift.id, cashier_id:S.user.id, cashier_name:S.user.name, pay_method:plan.method,
    payments:plan.list,
    subtotal:tot.subtotal, discount:tot.disc, vat:tot.vat, vat_bp:vatBp(), vat_mode:vatMode(),
    total:tot.total, paid:plan.paid, change:plan.change, created_at:now, void:false, synced:!isCloud(),
    instalment: plan.inst ? { months:plan.inst.months, down:plan.inst.down, credit:plan.inst.credit,
      per: Math.floor(plan.inst.credit / plan.inst.months),
      first_due: (function(){ var d=new Date(now); d.setMonth(d.getMonth()+1); return d.toISOString().slice(0,10); })() } : null,
    inv_disc:tot.invDisc, promo_disc:tot.promoDisc, approval:S.approval||null,
    price_notes:(S.cart.filter(function(l){ return !!l.override; }).map(function(l){
      var pr = prodById(l.pid) || {};
      return { name:l.name, paid:l.unit_price, current:(pr.sell_price||0) };
    })) };
  var _cu = selectedCustomer();
  sale.customer_id = _cu ? _cu.id : null;
  sale.customer_name = _cu ? _cu.name : "";
  sale.credit_amount = plan.credit || 0;
  sale.points_used = pointValue()>0 ? Math.round((tot.ptsDisc||0)/pointValue()) : 0;
  sale.points_earned = (_cu && S.store.loyalty_earn_per > 0) ? Math.floor(tot.total / S.store.loyalty_earn_per) : 0;
  sale.customer_balance = _cu ? (Number(_cu.balance||0) + sale.credit_amount) : null;
  var _instRows = [];
  try {
    await idbTx(["products","sales","sale_items","counters","audit","outbox","customers","instalments"], "readwrite", async function(t){
      for(var i=0;i<lines.length;i++){
        var ln = lines[i];
        var p = await idbReq(t.objectStore("products").get(ln.product_id));
        if(!p) throw new Error("الصنف مش موجود: "+ln.name);
        var need = ln.milli * ln.factor;
        if((p.stock_milli||0) < need) throw new Error("المخزون مش كافي في "+p.name+" — المتاح "+qtyLabel(p.stock_milli||0,p.unit));
        p.stock_milli = (p.stock_milli||0) - need;
        p.updated_at = now;
        t.objectStore("products").put(p);
      }
      var cKey = S.store.id+":"+reg;
      var c = await idbReq(t.objectStore("counters").get(cKey));
      var no = c ? c.next : (S.store.invoice_start||1001);
      t.objectStore("counters").put(Object.assign({}, c||{}, { key:cKey, next:no+1 }));
      sale.invoice_no = no;
      t.objectStore("sales").put(sale);
      lines.forEach(function(l){
        t.objectStore("sale_items").put({ id:uid(), sale_id:saleId, store_id:S.store.id, product_id:l.product_id,
          name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price, line_total:l.line_total,
          discount:l.discount||0, promo:l.promo||null, override:!!l.override });
      });
      if(sale.instalment){
        var _per = Math.floor(sale.instalment.credit / sale.instalment.months);
        var _rest = sale.instalment.credit - _per * sale.instalment.months;
        for(var _q=0; _q<sale.instalment.months; _q++){
          var _amt = _per + (_q === sale.instalment.months-1 ? _rest : 0);
          var _due = new Date(now); _due.setMonth(_due.getMonth() + _q + 1);
          var _irow = { id:uid(), store_id:S.store.id, sale_id:saleId, invoice_no:no,
            customer_id:sale.customer_id || null, customer_name:sale.customer_name || "",
            no:_q+1, of:sale.instalment.months, due_at:_due.toISOString().slice(0,10),
            amount:_amt, paid_amount:0, paid_at:null, status:"due", created_at:now };
          _instRows.push(_irow);
          t.objectStore("instalments").put(_irow);
        }
        auditRecord(t, "instalment", "فاتورة "+no+" — تقسيط "+sale.instalment.months+" قسط، مقدم "+fmtPnum(sale.instalment.down), "invoice:"+no);
      }
      if(tot.disc>0) auditRecord(t, "discount", "خصم "+fmtPnum(tot.disc)+" على فاتورة رقم "+no, "invoice:"+no);
      if(isCloud()) outboxPut(t, "sale", salePayload(sale, lines), saleId);
    });
  } catch(err){
    toast(err.message || "فشلت عملية البيع");
    return;
  }
  if(sale.customer_id){
    try{
      var _c2 = custById(sale.customer_id);
      if(_c2){
        var _crec = Object.assign({}, _c2, { balance:(Number(_c2.balance||0) + sale.credit_amount),
          points:(Number(_c2.points||0) + sale.points_earned - sale.points_used), updated_at:now });
        await dbPut("customers", _crec);
        await loadCustomersLocal();
      }
    }catch(e){}
  }
  try{
    var _cloud = await import("../cloud.js");
    for(var _ir=0; _ir<_instRows.length; _ir++){ _cloud.enqueue("instalment", _instRows[_ir]); }
    _cloud.enqueue("sale", salePayload(sale, lines), lines.map(function(l){
      var _p = prodById(l.product_id) || {};
      return { sale_id:saleId, variant_id:l.product_id, name:l.name, size:_p.size||"", color:_p.color||"",
               milli:l.milli, unit_price:l.unit_price, line_total:l.line_total, discount:l.discount||0 };
    }));
  }catch(e){}
  finishActiveCart();
  focusBarcode();
  await loadProducts();
  renderCart(); renderProducts(); renderShiftChip(); renderShiftBanner();
  if(S.view==="reports") renderReports();
  await refreshPending();
  flushOutbox(true);
  openPrintPreview("فاتورة بيع رقم "+fmtN(sale.invoice_no), receiptHTML(sale, lines), "receipt");
  toast("اتسجلت الفاتورة رقم "+fmtN(sale.invoice_no)+" باسم "+S.user.name);
  snapshotNow().catch(function(){});
  if(isCloud() && S.online){ ensureInvoiceBlock(true).catch(function(){}); }
  autoPrint(receiptHTML(sale, lines), "receipt").catch(function(){});
}


/* ===================== المرتجعات ===================== */

/* قيمة المرتجع الفعلية: العميل بيسترد اللي دفعه فعلاً، مش سعر التيكت.
   - line_total الأصلي شامل خصم العرض على السطر.
   - نسبة (إجمالي الفاتورة / مجموع line_total) بتوزع خصم الفاتورة
     والنقاط والضريبة المضافة على السطور بنفس النسبة.
   - السقف: مجموع المرتجعات على الفاتورة عمره ما يعدّي إجماليها المدفوع. */
function origLineValue(it){
  if(it && it.line_total!=null && isFinite(Number(it.line_total))) return Number(it.line_total);
  return lineTotal({ unit_price:(it&&it.unit_price)||0, milli:(it&&it.milli)||0 });
}
function effectiveReturnTotals(lines, orig, items, priorReturnedTotal){
  var gross = 0;
  lines.forEach(function(l){ gross += lineTotal(l); });
  var sumOrig = (items||[]).reduce(function(a,it){ return a + origLineValue(it); }, 0);
  if(!(sumOrig>0)) sumOrig = Number((orig && orig.subtotal) || 0) || gross;
  var origTotal = Math.max(0, Number((orig && orig.total) || 0));
  var ratio = sumOrig>0 ? (origTotal / sumOrig) : 0;
  var eff = lines.map(function(l){
    var base = (l.orig_milli>0 && l.orig_line_total!=null)
      ? (l.orig_line_total * l.milli / l.orig_milli)
      : lineTotal(l);
    return Math.max(0, Math.round(base * ratio));
  });
  var total = eff.reduce(function(a,x){ return a+x; }, 0);
  var cap = Math.max(0, origTotal - Math.max(0, Number(priorReturnedTotal||0)));
  if(total > cap){
    /* تقليص تناسبي مع تثبيت المجموع على السقف بالظبط */
    var scaled = eff.map(function(x){ return total>0 ? Math.floor(x * cap / total) : 0; });
    var rest = cap - scaled.reduce(function(a,x){ return a+x; }, 0);
    for(var i=0; rest>0 && scaled.length; i=(i+1)%scaled.length){ scaled[i]++; rest--; }
    eff = scaled; total = cap;
  }
  lines.forEach(function(l,i){ l.line_total = eff[i]; });
  var discount = Math.max(0, gross - total);
  var vat = origTotal>0 ? Math.round(Number((orig && orig.vat) || 0) * total / origTotal) : 0;
  return { subtotal:gross, invDisc:discount, promoDisc:0, ptsDisc:0, disc:discount,
           net:total, vat:vat, total:total, cap:cap };
}
/* تقدير قيمة مرتجعات سابقة جاية من السيرفر (كميات بس) بنفس النسبة */
function priorReturnEstimate(orig, items, returnedByProduct){
  var lines = [];
  (items||[]).forEach(function(it){
    var m = Math.min(Number(it.milli||0), Number((returnedByProduct||{})[it.product_id]||0));
    if(m>0) lines.push({ product_id:it.product_id, name:it.name, unit:it.unit, factor:it.factor||1,
      milli:m, unit_price:it.unit_price, orig_milli:it.milli, orig_line_total:origLineValue(it) });
  });
  if(!lines.length) return 0;
  return effectiveReturnTotals(lines, orig, items, 0).total;
}
/* المتاح للمرتجع من سطر بعينه: كميته، وبسقف إجمالي المباع من نفس
   المتغيّر ناقص اللي اترجع قبل كده وناقص اختيارات السطور التانية. */
function remainingForLine(items, returned, sel, idx){
  var it = items[idx]; if(!it) return 0;
  var sold = 0, otherSel = 0;
  items.forEach(function(x){ if(x.product_id===it.product_id) sold += Number(x.milli||0); });
  Object.keys(sel||{}).forEach(function(k){
    if(Number(k)!==idx && items[Number(k)] && items[Number(k)].product_id===it.product_id)
      otherSel += Number(sel[k]||0);
  });
  return Math.max(0, Math.min(Number(it.milli||0),
    sold - Number((returned||{})[it.product_id]||0) - otherSel));
}

$("loadInvoiceBtn").addEventListener("click", async function(){
  if(locked("retLoad")) return;
  lockBtn("retLoad", "loadInvoiceBtn", true);
  try{ await loadReturnInvoice(); }
  finally{ lockBtn("retLoad", "loadInvoiceBtn", false); }
});
async function loadReturnInvoice(){
  var no = parseIntNum(normalizeDigits($("retInvoiceNo").value).replace(/[^\d]/g,""));
  if(!no){ $("retInvoiceInfo").innerHTML='<div class="notice bad">ادخل رقم فاتورة صحيح.</div>'; return; }
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id===S.store.id; });
  var orig = sales.filter(function(s){ return s.invoice_no===no && s.type==="sale" && !s.void; })[0];
  var srv = null;
  /* السيرفر الأول لو فيه نت: الرقم على الجهاز ممكن يكون لفاتورة تانية من جهاز تاني */
  if(isCloud()){
    try{ srv = await sbRpc("pos_sale_by_no", {p_token:S.sbToken, p_invoice_no:no}); }catch(e){ srv = null; }
    if(srv && srv.sale) orig = srv.sale;
  }
  if(!orig){
    $("retInvoiceInfo").innerHTML = '<div class="notice bad">مفيش فاتورة بيع بالرقم '+fmtN(no)+' في المحل ده.</div>';
    $("retLines").innerHTML=""; $("retForm").classList.add("hidden"); S.ret=null; return;
  }
  var allItems = await dbAll("sale_items");
  var items = srv ? (srv.items||[]) : allItems.filter(function(i){ return i.sale_id===orig.id; });
  var retSales = sales.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; });
  var retIds = retSales.map(function(r){ return r.id; });
  var returnedByProduct = {};
  if(srv && srv.returned){
    (srv.returned||[]).forEach(function(r){ returnedByProduct[r.product_id] = (returnedByProduct[r.product_id]||0) + Number(r.milli||0); });
  } else allItems.filter(function(i){ return retIds.indexOf(i.sale_id)>=0; }).forEach(function(i){
    returnedByProduct[i.product_id] = (returnedByProduct[i.product_id]||0) + i.milli;
  });
  var priorTotal = retSales.reduce(function(a,r){ return a + Number(r.total||0); }, 0);
  if(srv && srv.returned && !retSales.length)
    priorTotal = priorReturnEstimate(orig, items, returnedByProduct);
  S.ret = { sale:orig, items:items, returned:returnedByProduct, sel:{}, priorTotal:priorTotal };
  $("retInvoiceInfo").innerHTML = '<div class="notice ok">فاتورة رقم <b>'+fmtN(orig.invoice_no)+'</b> — '+dateTimeStr(orig.created_at)
    +' · الكاشير: '+esc(orig.cashier_name)+' · الإجمالي: <b>'+fmtP(orig.total)+'</b>'
    + (orig.customer_name ? '<br>العميل: <b>'+esc(orig.customer_name)+'</b>'
        + (orig.credit_amount>0 ? ' · آجل على الفاتورة: <b>'+fmtP(orig.credit_amount)+'</b>' : '') : '')
    + '</div>';
  renderRetLines();
}


function renderRetLines(){
  if(!S.ret) return;
  var rows = S.ret.items.map(function(it, idx){
    var already = S.ret.returned[it.product_id]||0;
    var remaining = remainingForLine(S.ret.items, S.ret.returned, S.ret.sel, idx);
    var dis = remaining<=0;
    return '<div class="ret-line'+(dis?" disabled":"")+'"><div><span class="nm">'+esc(it.name)+'</span>'
      +'<span class="sold">سعر الفاتورة '+fmtP(it.unit_price)+' · اتباع '+qtyLabel(it.milli,it.unit)+(already?(' · اترجع '+qtyLabel(already,it.unit)):'')+'</span></div>'
      +'<input type="text" inputmode="'+(it.unit==="kg"?"decimal":"numeric")+'" value="0" data-ret="'+idx+'" '+(dis?"disabled":"")+' dir="ltr" />'
      +'<span class="mini">'+(dis?"مكتمل":"متاح "+qtyLabel(remaining,it.unit))+'</span></div>';
  }).join("");
  $("retLines").innerHTML = rows;
  $("retForm").classList.remove("hidden");
  var ins = document.querySelectorAll("#retLines input[data-ret]");
  for(var i=0;i<ins.length;i++){
    ins[i].addEventListener("input", function(){
      var idx = Number(this.getAttribute("data-ret"));
      var it = S.ret.items[idx];
      var m = Math.max(0, parseQty(this.value));
      var remaining = remainingForLine(S.ret.items, S.ret.returned, S.ret.sel, idx);
      if(m>remaining){ m = remaining; this.value = (m/1000); }
      if(m<=0) delete S.ret.sel[idx]; else S.ret.sel[idx] = m;
      var tot = retTotals();
      $("retTotal").textContent = fmtP(tot.total);
    });
  }
  $("retTotal").textContent = fmtP(retTotals().total);
}

function retLinesArray(){
  if(!S.ret) return [];
  var out = [];
  Object.keys(S.ret.sel).forEach(function(k){
    var it = S.ret.items[Number(k)];
    if(!it) return;
    out.push({ product_id:it.product_id, name:it.name, unit:it.unit, factor:it.factor||1, milli:S.ret.sel[k], unit_price:it.unit_price,
      orig_milli:it.milli, orig_line_total:origLineValue(it) });
  });
  return out;
}

function retTotals(){
  if(!S.ret) return calcTotals([], 0);
  return effectiveReturnTotals(retLinesArray(), S.ret.sale, S.ret.items, S.ret.priorTotal||0);
}

$("confirmReturnBtn").addEventListener("click", function(){
  if(locked("return")) return;
  if(!S.ret){ toast("حمّل فاتورة الأول."); return; }
  var lines = retLinesArray();
  if(!lines.length){ toast("اختار كمية واحدة على الأقل للمرتجع."); return; }
  var reason = $("retReason").value + ($("retNote").value.trim()? " — "+$("retNote").value.trim() : "");
  /* الموافقة مربوطة بالعملية: بنولّد رقم المرتجع قبل ما نطلب الرقم السري */
  var rid = uid(), tot0 = retTotals();
  window.__posApprOps = [{ kind:"return", op_id:rid, amount:tot0.total }];
  lockBtn("return", "confirmReturnBtn", true);
  try{ setPinCancel(function(){ lockBtn("return", "confirmReturnBtn", false); }); }catch(e){}
  requireManager("مرتجع على فاتورة "+fmtN(S.ret.sale.invoice_no)+" — محتاج رقم سر المدير", function(){
    Promise.resolve(commitReturn(lines, reason, rid))
      .catch(function(e){ toast((e && e.message) || "فشل تسجيل المرتجع"); })
      .then(function(){ lockBtn("return", "confirmReturnBtn", false); });
  }, true);
});


var _busy_commitReturn = false;
async function commitReturn(lines, reason, forcedId){
  if(_busy_commitReturn) return;
  _busy_commitReturn = true;
  try{ return await commitReturnInner(lines, reason, forcedId); }
  finally{ _busy_commitReturn = false; }
}
async function commitReturnInner(lines, reason, forcedId){
  var tot = effectiveReturnTotals(lines, S.ret.sale, S.ret.items, S.ret.priorTotal||0);
  var now = new Date().toISOString(), reg = String(S.store.register_id||"1");
  var retId = forcedId || uid();
  var orig = S.ret.sale;
  var sale = { id:retId, store_id:S.store.id, register_id:reg, invoice_no:0, type:"return", ref_invoice_id:orig.id,
    shift_id:S.shift?S.shift.id:null, cashier_id:S.user.id, cashier_name:S.user.name, pay_method:"cash",
    subtotal:tot.subtotal, discount:tot.disc, vat:tot.vat, vat_bp:vatBp(), vat_mode:vatMode(), total:tot.total, paid:tot.total,
    change:0, created_at:now, void:false, reason:reason, ref_no:orig.invoice_no, synced:!isCloud() };
  try {
    await idbTx(["products","sales","sale_items","counters","audit","outbox","customers"], "readwrite", async function(t){
      // تحقق نهائي من الكميات المرتجعة داخل نفس المعاملة
      var allItems = await idbReq(t.objectStore("sale_items").getAll());
      var salesAll = await idbReq(t.objectStore("sales").getAll());
      var retIds = salesAll.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; }).map(function(r){ return r.id; });
      var returned = {};
      allItems.filter(function(i){ return retIds.indexOf(i.sale_id)>=0; }).forEach(function(i){ returned[i.product_id]=(returned[i.product_id]||0)+i.milli; });
      var sold = {};
      allItems.filter(function(i){ return i.sale_id===orig.id; }).forEach(function(i){ sold[i.product_id]=(sold[i.product_id]||0)+i.milli; });
      /* فاتورة جاية من السيرفر (مرتجع من جهاز تاني): الكميات المباعة والمرتجعة بناخدها من رد السيرفر مش من الجداول المحلية */
      if(!Object.keys(sold).length && S.ret && S.ret.items && S.ret.items.length){
        S.ret.items.forEach(function(i){ sold[i.product_id] = (sold[i.product_id]||0) + Number(i.milli||0); });
        Object.keys(S.ret.returned||{}).forEach(function(k){ returned[k] = (returned[k]||0) + Number(S.ret.returned[k]||0); });
      }
      var _priorLocalTotal = salesAll.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; })
        .reduce(function(a,s){ return a + Number(s.total||0); }, 0);
      if(_priorLocalTotal + tot.total > Number(orig.total||0) && _priorLocalTotal > (S.ret.priorTotal||0))
        throw new Error("اتسجل مرتجع تاني على الفاتورة دي — حمّلها من جديد عشان السقف يتحسب صح.");
      var _selByProduct = {};
      lines.forEach(function(l){ _selByProduct[l.product_id] = (_selByProduct[l.product_id]||0) + l.milli; });
      for(var i=0;i<lines.length;i++){
        var ln = lines[i];
        var remaining = (sold[ln.product_id]||0) - (returned[ln.product_id]||0);
        if(_selByProduct[ln.product_id] > remaining) throw new Error("كمية أكبر من اللي اتباعت في الفاتورة: "+ln.name);
        var p = await idbReq(t.objectStore("products").get(ln.product_id));
        if(p){
          p.stock_milli = (p.stock_milli||0) + ln.milli*ln.factor;
          p.updated_at = now;
          t.objectStore("products").put(p);
        }
      }
      var cKey = S.store.id+":"+reg;
      var c = await idbReq(t.objectStore("counters").get(cKey));
      var no = c ? c.next : (S.store.invoice_start||1001);
      t.objectStore("counters").put(Object.assign({}, c||{}, { key:cKey, next:no+1 }));
      sale.invoice_no = no;
      // الآجل والنقاط على الفاتورة الأصلية: المرتجع بيتخصم من الآجل الأول، والنقاط بتترجع بنسبة قيمة المرتجع
      var _oc = orig.customer_id ? custById(orig.customer_id) : null;
      if(_oc){
        var _priorRev = 0;
        salesAll.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; })
          .forEach(function(s){ _priorRev += (s.credit_rev||0); });
        var _creditRev = Math.min(Math.max((orig.credit_amount||0) - _priorRev, 0), tot.total);
        /* في وضع السحابة السيرفر هو اللي بيحسب رجوع النقاط، والجهاز بيقرأها منه بعد المرتجع.
           في الوضع المحلي (من غير سيرفر) بنحسبها هنا. */
        var _earnRev = 0, _useBack = 0, _delta = 0;
        if(!isCloud() && orig.total>0){
          _earnRev = Math.floor((orig.points_earned||0) * tot.total / orig.total);
          _useBack = Math.floor((orig.points_used||0) * tot.total / orig.total);
          _delta = _useBack - _earnRev;
        }
        sale.customer_id = _oc.id; sale.customer_name = _oc.name; sale.credit_rev = _creditRev;
        sale.credit_amount = _creditRev;
        sale.customer_balance = Math.max((_oc.balance||0) - _creditRev, 0);
        /* طريقة رد المبلغ: اللي اتخصم من الآجل مش كاش */
        sale.pay_method = (_creditRev >= tot.total && tot.total > 0) ? "credit" : (_creditRev > 0 ? "split" : "cash");
        sale.payments = [];
        if(_creditRev > 0) sale.payments.push({ method:"credit", amount:_creditRev });
        if(tot.total - _creditRev > 0) sale.payments.push({ method:"cash", amount: tot.total - _creditRev });
        t.objectStore("customers").put(Object.assign({}, _oc, {
          balance: sale.customer_balance, points: Math.max((_oc.points||0) + _delta, 0), updated_at: now }));
      }
      t.objectStore("sales").put(sale);
      lines.forEach(function(l){
        t.objectStore("sale_items").put({ id:uid(), sale_id:retId, store_id:S.store.id, product_id:l.product_id,
          name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price, line_total:l.line_total });
      });
      auditRecord(t, "return", "مرتجع "+fmtPnum(tot.total)+" على فاتورة "+orig.invoice_no+" — "+reason, "invoice:"+no);
      if(isCloud()){ var rp = salePayload(sale, lines); rp.approval = S.approval || null; delete rp.invoice_no; outboxPut(t, "return", rp, retId); }
    });
  } catch(err){
    toast(err.message||"فشل تسجيل المرتجع");
    return;
  }
  await loadProducts();
  if(sale.customer_id){ try{ await loadCustomersLocal(); }catch(e){} }
  S.ret=null; $("retInvoiceInfo").innerHTML=""; $("retLines").innerHTML=""; $("retForm").classList.add("hidden");
  $("retInvoiceNo").value=""; $("retNote").value="";
  renderProducts(); renderCart(); renderShiftChip();
  await refreshPending(); await flushOutbox(true);
  /* بعد المرتجع: الرصيد والنقاط بتتقرأ من السيرفر (هو اللي بيحسب رجوع النقاط) */
  if(sale.customer_id && isCloud()){ try{ await loadCustomers(); await loadCustomersLocal(); renderCustPicker(); }catch(e){} }
  try{ var _rs = (await dbAll("sales")).filter(function(x){ return x.id===retId; })[0]; if(_rs && Number(_rs.invoice_no)>0) sale.invoice_no = Number(_rs.invoice_no); }catch(e){}
  openPrintPreview("إيصال مرتجع رقم "+fmtN(sale.invoice_no), receiptHTML(sale, lines), "receipt");
  toast("اتسجل المرتجع رقم "+fmtN(sale.invoice_no)+" — المبلغ المسترد "+fmtP(tot.total)
    + (sale.credit_amount>0 ? " · اتخصم من الآجل "+fmtP(sale.credit_amount) : ""));
  autoPrint(receiptHTML(sale, lines), "receipt").catch(function(){});
}


/* ===================== الاستبدال ===================== */

function exState(){
  if(!S.ex) S.ex = { sale:null, items:[], returned:{}, retSel:{}, newLines:[], pay:"cash", priorTotal:0 };
  return S.ex;
}
function varLabelOf(p){
  var a = [];
  if(p.size) a.push("مقاس "+p.size);
  if(p.color) a.push(p.color);
  return a.length ? (p.name+" — "+a.join(" • ")) : p.name;
}

$("modeExchange").addEventListener("click", function(){
  document.body.classList.add("returning");
  $("salePane").classList.add("hidden");
  $("returnPane").classList.add("hidden");
  $("exchangePane").classList.remove("hidden");
  renderEx();
});


$("exLoadInvoiceBtn").addEventListener("click", async function(){
  if(locked("exLoad")) return;
  lockBtn("exLoad", "exLoadInvoiceBtn", true);
  try{ await loadExchangeInvoice(); }
  finally{ lockBtn("exLoad", "exLoadInvoiceBtn", false); }
});
async function loadExchangeInvoice(){
  var no = parseIntNum(normalizeDigits($("exInvoiceNo").value).replace(/[^\d]/g,""));
  var ex = exState();
  ex.sale=null; ex.items=[]; ex.returned={}; ex.retSel={}; ex.newLines=[]; ex.priorTotal=0;
  $("exSearch").value="";
  if(!no){
    $("exInvoiceInfo").innerHTML = '<div class="notice bad">ادخل رقم فاتورة صحيح.</div>';
    renderEx(); return;
  }
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id===S.store.id; });
  var orig = sales.filter(function(s){ return s.invoice_no===no && s.type==="sale" && !s.void; })[0];
  var srv = null;
  /* السيرفر الأول لو فيه نت: الفاتورة ممكن تكون اتعملت على جهاز تاني في نفس المحل */
  if(isCloud()){
    try{ srv = await sbRpc("pos_sale_by_no", {p_token:S.sbToken, p_invoice_no:no}); }catch(e){ srv = null; }
    if(srv && srv.sale) orig = srv.sale;
  }
  if(!orig){
    $("exInvoiceInfo").innerHTML = '<div class="notice bad">مفيش فاتورة بيع بالرقم '+fmtN(no)+' في المحل ده.</div>';
    renderEx(); return;
  }
  var allItems = await dbAll("sale_items");
  ex.items = srv ? (srv.items||[]) : allItems.filter(function(i){ return i.sale_id===orig.id; });
  if(srv && srv.returned){
    (srv.returned||[]).forEach(function(r){ ex.returned[r.product_id] = (ex.returned[r.product_id]||0) + Number(r.milli||0); });
  } else {
    var retSales = sales.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; });
    var retIds = retSales.map(function(r){ return r.id; });
    allItems.filter(function(i){ return retIds.indexOf(i.sale_id)>=0; }).forEach(function(i){
      ex.returned[i.product_id] = (ex.returned[i.product_id]||0) + i.milli;
    });
  }
  ex.sale = orig;
  var _retSales = sales.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; });
  ex.priorTotal = _retSales.reduce(function(a,r){ return a + Number(r.total||0); }, 0);
  if(srv && srv.returned && !_retSales.length)
    ex.priorTotal = priorReturnEstimate(orig, ex.items, ex.returned);
  $("exInvoiceInfo").innerHTML = '<div class="notice ok">فاتورة رقم <b>'+fmtN(orig.invoice_no)+'</b> — '+dateTimeStr(orig.created_at)
    +' · الكاشير: '+esc(orig.cashier_name)+' · الإجمالي: <b>'+fmtP(orig.total)+'</b></div>';
  renderEx();
}


function exRetLinesArray(){
  var ex = exState(), out = [];
  if(!ex.sale) return out;
  Object.keys(ex.retSel).forEach(function(k){
    var it = ex.items[Number(k)];
    if(!it) return;
    out.push({ product_id:it.product_id, name:it.name, unit:it.unit, factor:it.factor||1, milli:ex.retSel[k], unit_price:it.unit_price,
      orig_milli:it.milli, orig_line_total:origLineValue(it) });
  });
  return out;
}


function exNewLinesArray(){ return exState().newLines.slice(); }


function exRetTotals(){
  var ex = exState();
  if(!ex.sale) return calcTotals([], 0);
  return effectiveReturnTotals(exRetLinesArray(), ex.sale, ex.items, ex.priorTotal||0);
}


function exNewTotals(){
  var lines = exNewLinesArray();
  lines.forEach(function(l){ l.line_total = lineTotal(l); });
  return calcTotals(lines, 0);
}


function renderExPick(){
  var ex = exState();
  var q = normalizeDigits(($("exSearch").value||"").trim());
  if(!ex.sale || !q){ $("exPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){
    return p.name.indexOf(q)>=0 || String(p.barcode||"").indexOf(q)>=0
      || String(p.code||"").indexOf(q)>=0 || String(p.item_code||"").indexOf(q)>=0
      || String(p.size||"").indexOf(q)>=0 || String(p.color||"").indexOf(q)>=0;
  }).slice(0,12);
  $("exPick").innerHTML = hits.map(function(p){
    return '<button type="button" class="btn-ghost btn-sm" data-expick="'+esc(p.id)+'" style="margin:0 6px 6px 0">'
      + esc(varLabelOf(p)) + ' — ' + fmtP(p.sell_price) + ' · متاح ' + qtyLabel(p.stock_milli||0,p.unit) + '</button>';
  }).join("") || '<div class="mini">مفيش أصناف مطابقة.</div>';
  var bs = $("exPick").querySelectorAll("[data-expick]");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){
      var pid = this.getAttribute("data-expick");
      var p = prodById(pid);
      if(!p) return;
      var factor = p.unit==="carton" ? (p.carton_factor||1) : 1;
      var line = ex.newLines.filter(function(l){ return l.pid===pid; })[0];
      var have = line ? line.milli : 0;
      if((have+1000)*factor > (p.stock_milli||0)){ toast("المخزون مش كافي في "+varLabelOf(p)+" — المتاح "+qtyLabel(p.stock_milli||0,p.unit)); return; }
      if(line){ line.milli += 1000; }
      else ex.newLines.push({ pid:pid, product_id:pid, name:varLabelOf(p), unit:p.unit, factor:factor, milli:1000, unit_price:p.sell_price });
      $("exSearch").value=""; renderEx();
    });
  }
}


function renderEx(){
  var ex = exState();
  if(!ex.sale){
    $("exRetLines").innerHTML="";
    $("exNewBox").classList.add("hidden");
    $("exSummary").innerHTML="";
    $("exPick").innerHTML="";
    return;
  }
  $("exRetLines").innerHTML = ex.items.map(function(it, idx){
    var already = ex.returned[it.product_id]||0;
    var remaining = remainingForLine(ex.items, ex.returned, ex.retSel, idx);
    var dis = remaining<=0;
    return '<div class="ret-line'+(dis?" disabled":"")+'"><div><span class="nm">'+esc(it.name)+'</span>'
      +'<span class="sold">سعر الفاتورة '+fmtP(it.unit_price)+' · اتباع '+qtyLabel(it.milli,it.unit)+(already?(' · اترجع '+qtyLabel(already,it.unit)):'')+'</span></div>'
      +'<input type="text" inputmode="'+(it.unit==="kg"?"decimal":"numeric")+'" value="'+(dis?0:(ex.retSel[idx]?(ex.retSel[idx]/1000):0))+'" data-exret="'+idx+'" '+(dis?"disabled":"")+' dir="ltr" />'
      +'<span class="mini">'+(dis?"مكتمل":"متاح "+qtyLabel(remaining,it.unit))+'</span></div>';
  }).join("");
  var ins = $("exRetLines").querySelectorAll("input[data-exret]");
  for(var i=0;i<ins.length;i++){
    ins[i].addEventListener("input", function(){
      var idx = Number(this.getAttribute("data-exret"));
      var it = ex.items[idx];
      var remaining = remainingForLine(ex.items, ex.returned, ex.retSel, idx);
      var m = Math.max(0, parseQty(this.value));
      if(m>remaining){ m=remaining; this.value = m/1000; }
      if(m<=0) delete ex.retSel[idx]; else ex.retSel[idx]=m;
      renderExSummary();
    });
  }

  $("exNewBox").classList.remove("hidden");
  $("exNewLines").innerHTML = ex.newLines.length ? ex.newLines.map(function(l,i){
    return '<div class="ret-line"><div><span class="nm">'+esc(l.name)+'</span>'
      +'<span class="sold">'+fmtP(l.unit_price)+' × '+qtyLabel(l.milli,l.unit)+'</span></div>'
      +'<input type="text" inputmode="'+(l.unit==="kg"?"decimal":"numeric")+'" value="'+(l.milli/1000)+'" data-exnew="'+i+'" dir="ltr" />'
      +'<button type="button" class="btn-ghost btn-sm" data-exdel="'+i+'">حذف</button></div>';
  }).join("") : '<div class="mini">مفيش صنف جديد لسه — اختار من فوق.</div>';

  var nins = $("exNewLines").querySelectorAll("input[data-exnew]");
  for(var n=0;n<nins.length;n++){
    nins[n].addEventListener("input", function(){
      var i2 = Number(this.getAttribute("data-exnew"));
      var l = ex.newLines[i2]; if(!l) return;
      var m = Math.max(0, parseQty(this.value));
      if(m<=0){ ex.newLines.splice(i2,1); renderEx(); return; }
      var p3 = prodById(l.pid);
      if(p3 && m*(l.factor||1) > (p3.stock_milli||0)){
        m = Math.floor((p3.stock_milli||0)/(l.factor||1));
        this.value = m/1000;
        toast("المخزون مش كافي في "+l.name+" — المتاح "+qtyLabel(p3.stock_milli||0,l.unit));
      }
      l.milli = m; renderExSummary();
    });
  }
  var dels = $("exNewLines").querySelectorAll("[data-exdel]");
  for(var d=0;d<dels.length;d++){
    dels[d].addEventListener("click", function(){
      ex.newLines.splice(Number(this.getAttribute("data-exdel")),1); renderEx();
    });
  }
  renderExPick();
  renderExSummary();
}


function renderExSummary(){
  var ex = exState();
  if(!ex.sale) return;
  var rt = exRetTotals(), nt = exNewTotals();
  var diff = nt.total - rt.total;
  var who = diff>0 ? ('على العميل يدفع <b>'+fmtP(diff)+'</b>')
          : diff<0 ? ('يرجع للعميل <b>'+fmtP(-diff)+'</b>')
          : 'مفيش فرق';
  $("exSummary").innerHTML = '<div class="totals" style="margin-top:8px">'
    + '<div class="row"><span>قيمة الراجع</span><b>'+fmtP(rt.total)+'</b></div>'
    + '<div class="row"><span>قيمة الجديد</span><b>'+fmtP(nt.total)+'</b></div>'
    + '<div class="row grand"><span>الفرق</span><span>'+who+'</span></div></div>';
  renderExPay(diff, ex);
}

/* طريقة دفع الفرق: نقدي / شبكة / فيزا / محفظة / آجل — زي أي بيع */
function renderExPay(diff, ex){
  var box = $("exPayBox");
  if(!box) return;
  if(!(diff > 0)){ box.classList.add("hidden"); $("exPayBtns").innerHTML=""; return; }
  box.classList.remove("hidden");
  if(!ex.pay) ex.pay = "cash";
  $("exPayBtns").innerHTML = PAY_METHODS.map(function(m){
    return '<button type="button" class="btn-'+(ex.pay===m?"primary":"ghost")+' btn-sm" data-expay="'+m+'" style="margin:0 6px 6px 0">'+esc(payLabel(m))+'</button>';
  }).join("");
  var bs = $("exPayBtns").querySelectorAll("[data-expay]");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){ ex.pay = this.getAttribute("data-expay"); renderExSummary(); });
  }
}


$("exSearch").addEventListener("input", renderExPick);


$("exConfirmBtn").addEventListener("click", function(){
  if(locked("exchange")) return;
  var ex = exState();
  if(!ex.sale){ toast("حمّل فاتورة الأول."); return; }
  var lines = exRetLinesArray();
  var nl = exNewLinesArray();
  if(!lines.length){ toast("حدّد الكمية الراجعة من الفاتورة."); return; }
  if(!nl.length){ toast("اختار الصنف الجديد اللي بيخرج."); return; }
  var reason = $("exReason").value;
  var rid2 = uid();
  window.__posApprOps = [{ kind:"exchange", op_id:rid2, amount:null }];
  lockBtn("exchange", "exConfirmBtn", true);
  try{ setPinCancel(function(){ lockBtn("exchange", "exConfirmBtn", false); }); }catch(e){}
  requireManager("استبدال على فاتورة "+fmtN(ex.sale.invoice_no)+" — محتاج رقم سر المدير", function(){
    Promise.resolve(commitExchange(lines, nl, reason, rid2))
      .catch(function(e){ toast((e && e.message) || "فشل تسجيل الاستبدال"); })
      .then(function(){ lockBtn("exchange", "exConfirmBtn", false); });
  }, true);
});


var _busy_commitExchange = false;
async function commitExchange(lines, newLines, reason, forcedRetId){
  if(_busy_commitExchange) return;
  _busy_commitExchange = true;
  try{ return await commitExchangeInner(lines, newLines, reason, forcedRetId); }
  finally{ _busy_commitExchange = false; }
}
async function commitExchangeInner(lines, newLines, reason, forcedRetId){
  var ex = exState(), orig = ex.sale;
  newLines.forEach(function(l){ l.line_total = lineTotal(l); });
  var rt = effectiveReturnTotals(lines, orig, ex.items, ex.priorTotal||0), nt = exNewTotals();
  var now = new Date().toISOString(), reg = String(S.store.register_id||"1");
  var retId = forcedRetId || uid(), saleId = uid();
  var ret = { id:retId, store_id:S.store.id, register_id:reg, invoice_no:0, type:"return", ref_invoice_id:orig.id,
    ref_no:orig.invoice_no, shift_id:S.shift?S.shift.id:null, cashier_id:S.user.id, cashier_name:S.user.name,
    pay_method:"cash", subtotal:rt.subtotal, discount:rt.disc, vat:rt.vat, vat_bp:vatBp(), vat_mode:vatMode(),
    total:rt.total, paid:rt.total, change:0, created_at:now, void:false, reason:"استبدال — "+reason, synced:!isCloud() };
  var nw = { id:saleId, store_id:S.store.id, register_id:reg, invoice_no:0, type:"sale", ref_invoice_id:orig.id,
    ref_no:orig.invoice_no, shift_id:S.shift?S.shift.id:null, cashier_id:S.user.id, cashier_name:S.user.name,
    pay_method:"cash", subtotal:nt.subtotal, discount:0, vat:nt.vat, vat_bp:vatBp(), vat_mode:vatMode(),
    total:nt.total, paid:nt.total, change:0, created_at:now, void:false,
    reason:"استبدال على فاتورة "+orig.invoice_no, synced:!isCloud() };
  /* نفس تقسيم السيرفر: قيمة الراجع بنفس طريقة دفع الفاتورة الأصلية، والفرق بالطريقة اللي اختارها الكاشير */
  var _origPays = (orig.payments||[]).filter(function(p){ return p.method!=="credit" && p.amount>0; });
  if(!_origPays.length && orig.pay_method && orig.total>0) _origPays = [{ method:orig.pay_method, amount:orig.total }];
  var _rleft = rt.total, _rp = [];
  _origPays.slice().sort(function(a,b){ return b.amount-a.amount; }).forEach(function(p){
    if(_rleft<=0) return; var take = Math.min(p.amount,_rleft); if(take>0){ _rp.push({ method:p.method, amount:take }); _rleft -= take; } });
  if(_rleft>0){ _rp.push({ method:"cash", amount:_rleft }); _rleft = 0; }
  ret.payments = _rp; ret.pay_method = _rp.length>1 ? "split" : (_rp[0] ? _rp[0].method : "cash");
  var _nleft = nt.total, _np = [];
  _rp.forEach(function(p){ if(_nleft<=0) return; var take = Math.min(p.amount,_nleft); if(take>0){ _np.push({ method:p.method, amount:take }); _nleft -= take; } });
  if(_nleft>0){ _np.push({ method:(ex.pay||"cash"), amount:_nleft }); _nleft = 0; }
  nw.payments = _np; nw.pay_method = _np.length>1 ? "split" : (_np[0] ? _np[0].method : "cash");
  try {
    await idbTx(["products","sales","sale_items","counters","audit","outbox"], "readwrite", async function(t){
      var allItems = await idbReq(t.objectStore("sale_items").getAll());
      var salesAll = await idbReq(t.objectStore("sales").getAll());
      var retIds = salesAll.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; }).map(function(r){ return r.id; });
      var returned = {}, sold = {};
      allItems.filter(function(i){ return retIds.indexOf(i.sale_id)>=0; }).forEach(function(i){ returned[i.product_id]=(returned[i.product_id]||0)+i.milli; });
      allItems.filter(function(i){ return i.sale_id===orig.id; }).forEach(function(i){ sold[i.product_id]=(sold[i.product_id]||0)+i.milli; });
      /* فاتورة جاية من السيرفر (استبدال من جهاز تاني): الكميات المباعة والمرتجعة بناخدها من رد السيرفر */
      if(!Object.keys(sold).length && ex.items && ex.items.length){
        ex.items.forEach(function(i){ sold[i.product_id] = (sold[i.product_id]||0) + Number(i.milli||0); });
        Object.keys(ex.returned||{}).forEach(function(k){ returned[k] = (returned[k]||0) + Number(ex.returned[k]||0); });
      }
      var _priorLocalTotal = salesAll.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; })
        .reduce(function(a,s){ return a + Number(s.total||0); }, 0);
      if(_priorLocalTotal + rt.total > Number(orig.total||0) && _priorLocalTotal > (ex.priorTotal||0))
        throw new Error("اتسجل مرتجع تاني على الفاتورة دي — حمّلها من جديد عشان السقف يتحسب صح.");
      var _selByProduct = {};
      lines.forEach(function(l){ _selByProduct[l.product_id] = (_selByProduct[l.product_id]||0) + l.milli; });
      // 1) الراجع يرجع للمخزون
      for(var i=0;i<lines.length;i++){
        var ln = lines[i];
        var remaining = (sold[ln.product_id]||0) - (returned[ln.product_id]||0);
        if(_selByProduct[ln.product_id] > remaining) throw new Error("كمية أكبر من اللي اتباعت في الفاتورة: "+ln.name);
        var p = await idbReq(t.objectStore("products").get(ln.product_id));
        if(p){ p.stock_milli = (p.stock_milli||0) + ln.milli*(ln.factor||1); p.updated_at = now; t.objectStore("products").put(p); }
      }
      // 2) الجديد يخرج من المخزون
      for(var j=0;j<newLines.length;j++){
        var nl2 = newLines[j];
        var p2 = await idbReq(t.objectStore("products").get(nl2.product_id));
        if(!p2) throw new Error("الصنف مش موجود: "+nl2.name);
        var need = nl2.milli*(nl2.factor||1);
        if((p2.stock_milli||0) < need) throw new Error("المخزون مش كافي في "+p2.name+" — المتاح "+qtyLabel(p2.stock_milli||0,p2.unit));
        p2.stock_milli = (p2.stock_milli||0) - need; p2.updated_at = now; t.objectStore("products").put(p2);
      }
      // 3) رقمين فاتورة متتاليين
      var cKey = S.store.id+":"+reg;
      var c = await idbReq(t.objectStore("counters").get(cKey));
      var no = c ? c.next : (S.store.invoice_start||1001);
      t.objectStore("counters").put(Object.assign({}, c||{}, { key:cKey, next:no+2 }));
      ret.invoice_no = no; nw.invoice_no = no+1;
      /* حساب العميل: الجزء الراجع بيتخصم من الآجل، والجديد بيتضاف لو الأصل كان آجل.
         الحساب النهائي للرصيد والنقاط بيعمله السيرفر، والجهاز بيقرأه بعده. */
      if(orig.customer_id){
        var _priorRev = 0;
        salesAll.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id && s.id!==retId; })
          .forEach(function(s){ _priorRev += (s.credit_rev||0); });
        var _creditRev = Math.min(Math.max((orig.credit_amount||0) - _priorRev, 0), rt.total);
        ret.customer_id = orig.customer_id; ret.customer_name = orig.customer_name || "";
        ret.credit_rev = _creditRev; ret.credit_amount = _creditRev;
        ret.pay_method = (_creditRev >= rt.total && rt.total > 0) ? "credit" : (_creditRev > 0 ? "split" : "cash");
        ret.payments = [];
        if(_creditRev > 0) ret.payments.push({ method:"credit", amount:_creditRev });
        if(rt.total - _creditRev > 0) ret.payments.push({ method:"cash", amount: rt.total - _creditRev });
        nw.customer_id = orig.customer_id; nw.customer_name = ret.customer_name;
        /* دفعات الجديد: الجزء المكافئ للراجع بنفس طريقة تسويته، والفرق بالطريقة اللي اختارها الكاشير */
        var _rem = nt.total, _pays = [];
        (ret.payments||[]).forEach(function(p){ if(_rem<=0) return; var take = Math.min(p.amount,_rem); if(take>0){ _pays.push({ method:p.method, amount:take }); _rem -= take; } });
        if(_rem>0){ _pays.push({ method:(ex.pay||"cash"), amount:_rem }); _rem = 0; }
        nw.payments = _pays;
        nw.credit_amount = _pays.reduce(function(a,p){ return a + (p.method==="credit" ? p.amount : 0); },0);
        nw.pay_method = _pays.length>1 ? "split" : (_pays[0] ? _pays[0].method : "cash");
      }
      t.objectStore("sales").put(ret);
      t.objectStore("sales").put(nw);
      lines.forEach(function(l){
        t.objectStore("sale_items").put({ id:uid(), sale_id:retId, store_id:S.store.id, product_id:l.product_id,
          name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price, line_total:l.line_total });
      });
      newLines.forEach(function(l){
        t.objectStore("sale_items").put({ id:uid(), sale_id:saleId, store_id:S.store.id, product_id:l.product_id,
          name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price, line_total:l.line_total });
      });
      auditRecord(t, "exchange", "استبدال على فاتورة "+orig.invoice_no+" — راجع "+fmtPnum(rt.total)+" / جديد "+fmtPnum(nt.total)+" — "+reason, "exchange:"+no+"/"+(no+1));
      if(isCloud()){
        outboxPut(t, "exchange", {
          ref_invoice_id:orig.id, ret_id:retId, ret_no:no, sale_id:saleId, sale_no:no+1,
          register_id:reg, shift_id:S.shift?S.shift.id:null, cashier_name:S.user.name, pay_method:(ex.pay||"cash"),
          reason:"استبدال — "+reason, created_at:now,
          lines:lines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit, factor:l.factor, milli:l.milli }; }),
          new_lines:newLines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price }; }),
          approval:S.approval||null
        }, retId);
      }
    });
  } catch(err){
    toast(err.message||"فشل تسجيل الاستبدال");
    return;
  }
  await loadProducts();
  S.ex = null;
  $("exInvoiceNo").value=""; $("exInvoiceInfo").innerHTML=""; $("exRetLines").innerHTML="";
  $("exNewLines").innerHTML=""; $("exSummary").innerHTML=""; $("exPick").innerHTML=""; $("exSearch").value="";
  $("exNewBox").classList.add("hidden");
  renderProducts(); renderCart(); renderShiftChip();
  await refreshPending(); await flushOutbox(true);
  /* بعد الاستبدال: الرصيد والنقاط بتتقرأ من السيرفر (هو اللي بيحسبهم) */
  if(orig.customer_id && isCloud()){ try{ await loadCustomers(); await loadCustomersLocal(); renderCustPicker(); }catch(e){} }
  var diff = nt.total - rt.total;
  toast("اتسجل الاستبدال — راجع "+fmtN(ret.invoice_no)+" وجديد "+fmtN(nw.invoice_no)
    + (diff>0 ? (" · على العميل "+fmtP(diff)) : diff<0 ? (" · يرجعه للعميل "+fmtP(-diff)) : ""));
  openPrintPreview("إيصال استبدال — فاتورة "+fmtN(nw.invoice_no), receiptHTML(nw, newLines), "receipt");
}

export { currentDiscount, renderCart, updateChange, payPlan, setPayMethod, setSplitMode,
  salePayload, commitSale, renderRetLines, retLinesArray, retTotals, commitReturn, commitExchange, exState };
