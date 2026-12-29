import { auditRecord, claimRegister, showMachineBlocked, deviceId, ensureInvoiceBlock, instanceId, flushOutbox, isCloud, loadCustomers, loadProducts, outboxPut, refreshPending, sbRpc, snapshotNow } from "../api.js";
import { requireManager } from "../auth.js";
import { S } from "../config.js";
import * as PM from "../paymethods.js";
import { dbAll, dbPut, idbReq, idbTx, metaGet, metaSet } from "../db.js";
import { PAY_METHODS, calcTotals, lineTotal, payLabel, vatBp, vatMode, vatPctLabel } from "../money.js";
import { linePromo, promoTotal } from "../promo.js";
import { openPrintPreview, receiptHTML } from "../receipt.js";
import { autoPrint } from "../print.js";
import { switchView } from "../router.js";
import { $, dateTimeStr, esc, fmtN, fmtP, fmtPnum, genModal, parseMoney, parseQty, qtyLabel, toast, uid, focusBarcode, prodThumb } from "../util.js";
import { prodById, renderProducts } from "./cashier.js";
import { renderReports } from "./reports.js";
import { renderShiftBanner, renderShiftChip } from "./shift.js";
import { CUST, custById, loadCustomersLocal, openCustModal } from "./customers.js";

/* الخصم اليدوي: خصم على صنف محدد (على السطر نفسه) + خصم على الفاتورة.
   خصم الصنف بيتحسب على قيمة السطر بعد خصم العرض، وخصم الفاتورة على
   الباقي بعد العروض وخصومات الأصناف. المجموع بيروح للسيرفر في خانة
   خصم الفاتورة (inv_disc) زي ما كان، فمفيش تغيير في حسابات السيرفر. */
function discAmount(base, type, value){
  var dv = parseFloat(value)||0;
  if(dv<=0 || base<=0) return 0;
  var amt = (type==="percent") ? Math.round(base * Math.round(dv*100) / 10000) : parseMoney(String(value));
  return Math.max(0, Math.min(amt, base));
}
function lineManualDisc(l){
  if(!l || !l.discValue) return 0;
  return discAmount(lineTotal(l) - linePromo(l).disc, l.discType, l.discValue);
}
function lineDiscTotal(lines){
  return (lines||[]).reduce(function(a,l){ return a + lineManualDisc(l); }, 0);
}
function invoiceDiscOf(c){
  var lines = c.lines||[], sub = 0;
  lines.forEach(function(l){ sub += lineTotal(l); });
  var base = sub - promoTotal(lines) - lineDiscTotal(lines);
  return discAmount(base, c.discType, c.discValue);
}
function manualDiscTotal(c){ return lineDiscTotal(c.lines) + invoiceDiscOf(c); }
function currentDiscount(){ return manualDiscTotal(ensureCarts()); }


/* ===================== فواتير متعددة (تابات) ===================== */
/* كل فاتورة مفتوحة بتتحفظ كاملة في IndexedDB: الأصناف + الخصم + طريقة الدفع + المدفوع.
   مفيش PIN ولا كلمة سر ولا توكن موافقة بيتحفظوا هنا — دول في الذاكرة بس. */

var CARTS_KEY = "rpos_carts_v1";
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

function cartDiscount(c){ return manualDiscTotal(c); }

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
  if($("saleCustomer")) $("saleCustomer").value = c.cust || "";
  if($("pointsUse")) $("pointsUse").value = c.pts || "";
  renderCustPicker();
  updateChange();
}

function saveCarts(){
  try{ syncActiveFromView(); }catch(e){ console.warn("[cart:saveCarts:sync-view]", e); }
  clearTimeout(cartsSaveTimer);
  cartsSaveTimer = setTimeout(function(){
    try{
      var payload = { active: S.activeCartId, at: new Date().toISOString(), carts: (S.carts||[]).map(function(c){
        return { id:c.id,
          lines:(c.lines||[]).map(function(l){ return { pid:l.pid, name:l.name, unit:l.unit, factor:l.factor, unit_price:l.unit_price, milli:l.milli, discType:l.discType||"percent", discValue:(l.discValue==null?"":l.discValue) }; }),
          discType:c.discType, discValue:c.discValue, pay:c.pay, paid:c.paid, cust:c.cust||"", pts:c.pts||"",
          split:!!c.split, pays:(c.pays||{cash:"",card:"",visa:"",wallet:"",credit:""}), created_at:c.created_at };
      })};
      metaSet(cartsKey(), payload).catch(function(e){ console.error("[cart:saveCarts:persist-async]", e); toast("مش قادر أحفظ السلات المفتوحة على الجهاز — لو قفلت الصفحة ممكن تضيع."); });
    }catch(e){ console.error("[cart:saveCarts:persist]", e); toast("مش قادر أحفظ السلات المفتوحة على الجهاز — لو قفلت الصفحة ممكن تضيع."); }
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
  }).join("") + '<button type="button" class="cart-tab add" data-new="1" title="فاتورة جديدة" aria-label="فاتورة جديدة">+</button>';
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
  resetPanelToggles();
  refreshPanelLabels();
  focusBarcode();
}

function addCart(){
  syncActiveFromView();
  var c = newCartObj();
  S.carts.push(c);
  S.activeCartId = c.id;
  applyActiveToView();
  renderCart();
  resetPanelToggles();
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
  resetPanelToggles();
  focusBarcode();
}

/* الفاتورة اتطبعـت: بنقفل تابها ونفتح تاب جديد فاضي */
function finishActiveCart(soldId){
  var idx = -1, targetId = soldId || S.activeCartId;
  for(var i=0;i<S.carts.length;i++) if(S.carts[i].id===targetId) idx = i;
  var wasActive = (targetId===S.activeCartId);
  if(idx>=0) S.carts.splice(idx,1);
  var c = newCartObj();
  S.carts.push(c);
  if(wasActive || !S.carts.some(function(x){ return x.id===S.activeCartId; })) S.activeCartId = c.id;
  applyActiveToView();
  resetPanelToggles();
}

var cartsRestoredFor = null;
async function restoreCarts(){
  if(!S.store || !S.user) return;
  if(cartsRestoredFor === S.store.id) return;
  cartsRestoredFor = S.store.id;
  var storeAtStart = S.store.id;
  var hadLinesBefore = (S.carts||[]).some(function(c){ return (c.lines||[]).length; });
  try{
    var saved = await metaGet(cartsKey(), null);
    if(S.store && S.store.id !== storeAtStart) return; /* المحل اتغير أثناء الاسترجاع */
    var hasLinesNow = (S.carts||[]).some(function(c){ return (c.lines||[]).length; });
    if(saved && saved.carts && saved.carts.length && !hasLinesNow && !hadLinesBefore){
      S.carts = saved.carts.map(function(c){
        return { id: c.id || uid(),
          lines: (c.lines||[]).map(function(l){ return { pid:l.pid, name:l.name, unit:l.unit, factor:l.factor, unit_price:l.unit_price, milli:l.milli, discType:l.discType||"percent", discValue:(l.discValue==null?"":l.discValue) }; }),
          discType: c.discType || "percent", discValue: (c.discValue==null?"":c.discValue),
          pay: c.pay || "cash", paid: (c.paid==null?"":c.paid),
          split: !!c.split, pays: c.pays || { cash:"", card:"", visa:"", wallet:"", credit:"" }, cust: c.cust || "", pts: (c.pts==null?"":c.pts),
          created_at: c.created_at || new Date().toISOString() };
      });
      S.activeCartId = saved.active || S.carts[0].id;
    }
  }catch(e){ console.error("[cart:restoreCarts:load]", e); toast("مش قادر أسترجع السلات المحفوظة على الجهاز."); }
  /* سطور السلة اللي مش من أصناف المحل الحالي بتتشال، والسليم بيفضل — بسطر واحد بيقول كده */
  try{
    var prods = await dbAll("products");
    var foreign = {};
    for(var i=0;i<prods.length;i++){ if(prods[i] && prods[i].id && prods[i].store_id && prods[i].store_id!==S.store.id) foreign[prods[i].id] = true; }
    var dropped = 0;
    for(var c=0;prods.length && c<S.carts.length;c++){
      var lines = S.carts[c].lines || (S.carts[c].lines = []);
      for(var j=lines.length-1;j>=0;j--){ if(lines[j] && foreign[lines[j].pid]){ lines.splice(j,1); dropped++; } }
    }
    if(dropped){
      try{ saveCarts(); }catch(e){ console.warn("[cart:restoreCarts:save-after-drop]", e); }
      toast("اتشال " + dropped + " صنف من السلة لأنهم مش من المحل ده");
    }
  }catch(e){ console.error("[cart:restoreCarts:prune-foreign]", e); toast("مش قادر أراجع أصناف السلة على المحل الحالي — راجع السلة قبل البيع."); }
  applyActiveToView();
  renderCart();
}

/* استرجاع التابات أول ما التطبيق يفتح — من غير أي اعتماد على ملف تاني */
(function cartBootWatch(){
  var n = 0;
  var t = setInterval(function(){
    n++;
    var app = $("app");
    if(S.store && S.user && app && !app.classList.contains("hidden")) restoreCarts();
    else if(n>2400) clearInterval(t);
  }, 500);
})();

/* الصنف المتعلّم عليه في السلة: آخر صنف اتضاف افتراضيًا، والدوس على أي
   سطر بيعلّم عليه. F5 بيعدّل كميته وF8 بيمسحه. */
function selectedLineIndex(){
  ensureCarts();
  if(!S.cart.length) return -1;
  var i = Number(S.cartSelIdx);
  if(!isFinite(i) || i < 0 || i >= S.cart.length) i = S.cart.length - 1;
  S.cartSelIdx = i;
  return i;
}
function selectCartLine(i){
  S.cartSelIdx = i;
  document.querySelectorAll("#cartLines .cart-line").forEach(function(el){
    el.classList.toggle("sel", Number(el.getAttribute("data-line")) === i);
  });
}
function deleteSelectedLine(){
  var i = selectedLineIndex();
  if(i < 0) return null;
  var removed = S.cart.splice(i, 1)[0];
  S.cartSelIdx = Math.min(i, S.cart.length - 1);
  renderCart();
  return removed;
}

function renderCart(){
  ensureCarts(); /* الرسم دايمًا من الفاتورة النشطة — S.cart لازم يكون نفس مرجع سطورها */
  var selIdx = selectedLineIndex();
  var box = $("cartLines");
  box.innerHTML = S.cart.map(function(l,i){
    var kg = l.unit==="kg";
    var lp = linePromo(l);
    var md = lineManualDisc(l);
    var th = prodThumb(l.name);
    return '<div class="cart-line'+(i===selIdx?' sel':'')+(l._checked?' done':'')+'" data-line="'+i+'" title="دوس للتعليم على الصنف — F5 تعديل الكمية · F8 مسح">'
      +'<input type="checkbox" class="line-check" data-check="'+i+'"'+(l._checked?' checked':'')+' aria-label="تعليم على '+esc(l.name)+'" title="علّم عليه لما تراجعه أو تجهزه" />'
      +'<span class="cthumb" style="background:'+th.bg+'">'+esc(th.initial)+'</span><div class="nm">'+esc(l.name)
      +'<span class="meta">'+fmtP(l.unit_price)+' × '+qtyLabel(l.milli,l.unit)
      + (lp.name ? ' <span class="promo-tag">🎁 '+esc(lp.name)+(lp.disc>0?' −'+fmtP(lp.disc):'')+'</span>' : '')
      + (md>0 ? ' <span class="promo-tag manual">خصم −'+fmtP(md)+'</span>' : '')
      + (l.override ? ' <span class="promo-tag over">سعر معدّل</span>' : '')
      +'</span>' 
      +'</div>'
      +'<div class="qty-ctrl">'
      +(kg
        ? '<input class="qty-in" type="number" min="0.001" step="0.001" value="'+(l.milli/1000)+'" data-qty="'+i+'" dir="ltr" />'
        : '<button data-act="dec" data-i="'+i+'">−</button><b>'+fmtN(l.milli/1000)+'</b><button data-act="inc" data-i="'+i+'">+</button>')
      +'</div>'
      +'<span class="line-total">'+fmtP(lineTotal(l)-lp.disc-md)+'</span>'
      +'<button class="del-line" data-act="price" data-i="'+i+'" title="تعديل سعر">✎</button>'
      +'<button class="del-line" data-act="del" data-i="'+i+'" title="حذف" aria-label="حذف الصنف"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7"/></svg></button></div>';
  }).join("");
  $("cartEmpty").classList.toggle("hidden", S.cart.length>0);
  /* مربع تعليم فاضي جنب كل صنف للمراجعة/التجهيز: ما بيأثرش على الحساب
     ولا بيتحفظ مع السلة، وأي تغيير في الكمية بيرجّعه فاضي */
  box.querySelectorAll("input[data-check]").forEach(function(cb){
    cb.addEventListener("change", function(){
      var i = Number(this.getAttribute("data-check"));
      var l = S.cart[i]; if(!l) return;
      l._checked = this.checked;
      var line = this.closest(".cart-line");
      if(line) line.classList.toggle("done", this.checked);
    });
    cb.addEventListener("click", function(e){ e.stopPropagation(); });
  });
  box.querySelectorAll(".cart-line").forEach(function(el){
    el.addEventListener("click", function(e){
      if(e.target.closest("button") || e.target.closest("input")) return;
      selectCartLine(Number(el.getAttribute("data-line")));
    });
  });
  var bs = box.querySelectorAll("button[data-act]");
  for(var k=0;k<bs.length;k++){
    bs[k].addEventListener("click", function(){
      var i = Number(this.getAttribute("data-i")), act = this.getAttribute("data-act");
      var l = S.cart[i]; if(!l) return;
      S.cartSelIdx = i;
      if(act==="inc" || act==="dec") l._checked = false;
      if(act==="inc"){
        var p = prodById(l.pid);
        if(((l.milli+1000)*l.factor) > (p.stock_milli||0)){ toast("وصلت لآخر كمية متاحة."); return; }
        l.milli += 1000;
      }
      if(act==="dec"){ l.milli -= 1000; if(l.milli<=0) S.cart.splice(i,1); }
      if(act==="del"){ S.cart.splice(i,1); S.cartSelIdx = Math.min(i, S.cart.length - 1); }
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
      S.cartSelIdx = i;
      var p = prodById(l.pid);
      var m = parseQty(this.value);
      if(m<=0){ S.cart.splice(i,1); renderCart(); return; }
      if(m > (p.stock_milli||0)){ toast("المخزون مش كافي — المتاح "+qtyLabel(p.stock_milli||0,p.unit)); m = p.stock_milli; }
      l.milli = m; l._checked = false; renderCart(); focusBarcode();
    });
  }
  var sub = 0;
  S.cart.forEach(function(l){ sub += lineTotal(l); });
  var disc = currentDiscount();
  /* خصم العروض لازم يظهر في الإجمالي على الشاشة زي ما بيتطبق على الفاتورة */
  var tot = calcTotals(S.cart, disc, promoTotal(S.cart), pointsPi());
  S.lastTotals = tot;
  $("tSub").textContent = fmtP(tot.subtotal);
  $("tDisc").textContent = "− " + fmtP(tot.promoDisc);
  if($("tManualDisc")) $("tManualDisc").textContent = "− " + fmtP(tot.invDisc);
  if($("rowManualDisc")) $("rowManualDisc").style.display = tot.invDisc > 0 ? "" : "none";
  if($("tAfter")) $("tAfter").textContent = fmtP(tot.subtotal - tot.disc);
  $("tVatLbl").textContent = "ضريبة القيمة المضافة ("+vatPctLabel()+(vatMode()==="included"?" — مشمولة":"")+")";
  $("tVat").textContent = fmtP(tot.vat);
  $("tGrand").textContent = fmtP(tot.total);
  /* شاشة هادية: سطور الحساب الوسيطة بتظهر بس لما ليها قيمة */
  var showRows = tot.disc > 0;
  if($("rowSub")) $("rowSub").style.display = showRows ? "" : "none";
  if($("rowDisc")) $("rowDisc").style.display = ""; /* خصم العروض ظاهر دايمًا حتى لو صفر */
  if($("rowAfter")) $("rowAfter").style.display = showRows ? "" : "none";
  if($("rowVat")) $("rowVat").style.display = tot.vat > 0 ? "" : "none";
  var qtyMilli = 0;
  S.cart.forEach(function(l){ qtyMilli += (l.milli||0); });
  var pc = $("pos2Count");
  if(pc) pc.textContent = S.cart.length ? (fmtN(S.cart.length) + " صنف · " + fmtN(qtyMilli/1000) + " قطعة") : "";
  var ccl = $("cartCountLine");
  if(ccl) ccl.innerHTML = '<span>' + fmtN(S.cart.length) + " صنف · " + fmtN(qtyMilli/1000) + ' قطعة</span><b>' + fmtP(sub) + "</b>";
  renderCustPicker();
  updateChange();
  renderCartTabs();
  saveCarts();
  wirePanelToggles();
  refreshPanelLabels();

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
  }catch(e){ console.error("[cart:pendingCreditFor:outbox-read]", e); toast("مش قادر أقرأ الآجل المستني في الطابور — راجع حد العميل قبل البيع بالآجل."); }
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
  var n = parseInt(($("pointsUse") ? $("pointsUse").value : "0"), 10) || 0;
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
  if(!CUST.length){ loadCustomers().then(function(){ return loadCustomersLocal(); }).then(function(){ renderCustPicker(); }).catch(function(e){ console.warn("[cart:renderCustPicker:lazy-load-customers]", e); }); }
}

/* خطة الدفع: المبلغ على كل طريقة + المستلم نقدًا + الباقي للعميل.
   القاعدة: مجموع طرق الدفع لازم يساوي إجمالي الفاتورة، وأي زيادة لازم تكون في الجزء النقدي. */
function payPlan(tot){
  var total = (tot && tot.total) || 0;
  if(!S.split){
    var mid = S.pay || "cash";
    var m = PM.isServerReady() ? PM.keyFor(mid) : PM.bucketOf(mid);
    if(m === "cash" || PM.isCashKey(mid)){
      var tendered = parseMoney($("paidInput").value);
      if(tendered <= 0) tendered = total;
      if(tendered < total) return { error:"المبلغ المدفوع أقل من الإجمالي." };
      return { list:[{method:m, amount:total}], method:m, mid:mid, paid:tendered,
               change:tendered-total, assigned:total };
    }
    if(PM.isCreditKey(mid)){
      if(!selectedCustomer()) return { error: ($("saleCustomer") && $("saleCustomer").value) ? "العميل اللي مختاره مش تابع للمحل ده — اختار عميل تاني." : "البيع بالآجل محتاج اختيار عميل." };
      return { list:[{method:"credit", amount:total}], method:"credit", mid:mid, paid:0, change:0, assigned:total, credit:total };
    }
    return { list:[{method:m, amount:total}], method:m, mid:mid, paid:total, change:0, assigned:total, credit:0 };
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

/* ===== أزرار فتح الخصم / العميل / طريقة الدفع =====
   الشاشة بتفضل نضيفة، وكل زرار بيوري الحالة اللي متسجلة عليه من غير ما يتفتح. */
function setToggle(btnId, blockId, open){
  var b = $(btnId), blk = $(blockId);
  if(blk) blk.classList.toggle("hidden", !open);
  if(blk && blk.parentElement && blk.parentElement.classList.contains("panel-modal"))
    blk.parentElement.classList.toggle("hidden", !open);
  if(b) b.classList.toggle("open", !!open);
  if(open && blockId === "saleCustWrap"){ var s = $("saleCustomer"); if(s) setTimeout(function(){ try{ s.focus(); }catch(e){} }, 60); }
}

/* كل الخانات بتبدأ مقفولة: مع كل فاتورة جديدة أو تبديل تاب أو تحميل للصفحة */
function resetPanelToggles(){
  setToggle("tgCustomer", "saleCustWrap", false);
  setToggle("tgPay", "payBlock", false);
}

function isOpen(blockId){
  var blk = $(blockId);
  return !!blk && !blk.classList.contains("hidden");
}

function refreshPanelLabels(){
  // العميل: زرار أيقونة جنب البحث والبلس والكاميرا، واسمه في العنوان
  var sel = $("saleCustomer");
  var cName = "بدون عميل";
  if(sel && sel.value){
    var opt = sel.options[sel.selectedIndex];
    cName = opt ? opt.text : "عميل";
  }
  var tgC = $("tgCustomer");
  if(tgC){
    tgC.title = "العميل: " + cName;
    tgC.setAttribute("aria-label", "اختيار العميل — الحالي: " + cName);
    tgC.classList.toggle("has-cust", !!(sel && sel.value));
  }

  // طريقة الدفع
  var key = (S && S.pay) || "cash";
  var name = "";
  try{ name = PM.label(key); }catch(e){ name = key; }
  if(S && S.split) name = "دفع مقسم";
  if($("tgPay")) $("tgPay").innerHTML = '<span>💳 طريقة الدفع (' + esc(name || "نقدي") + ')</span>';
  var fnPay = document.querySelector('.fn-bar button[data-fn="paymethod"]');
  if(fnPay) fnPay.innerHTML = 'طريقة الدفع<small>(' + esc(name || "نقدي") + ')</small>';
}

function wirePanelToggles(){
  var c = $("tgCustomer"), p = $("tgPay");
  if(c && !c._wired){ c._wired = true; c.addEventListener("click", function(){ setToggle("tgCustomer", "saleCustWrap", !isOpen("saleCustWrap")); refreshPanelLabels(); }); }
  if(p && !p._wired){ p._wired = true; p.addEventListener("click", function(){ setToggle("tgPay", "payBlock", !isOpen("payBlock")); refreshPanelLabels(); }); }
  document.querySelectorAll(".panel-modal").forEach(function(m){
    if(m._wired) return; m._wired = true;
    m.addEventListener("click", function(e){
      if(e.target !== m) return;
      setToggle("tgCustomer", "saleCustWrap", false);
      setToggle("tgPay", "payBlock", false);
      focusBarcode();
    });
  });
  var pc = $("payCloseBtn");
  if(pc && !pc._wired){ pc._wired = true; pc.addEventListener("click", function(){ setToggle("tgPay", "payBlock", false); focusBarcode(); }); }
}

/* اختيار طريقة دفع واحدة بيلغي التقسيم */
function setPayMethod(m){
  var c = ensureCarts();
  c.split = false; c.pay = m || "cash"; c.pays = { cash:"", card:"", visa:"", wallet:"", credit:"" };
  S.split = false; S.pay = m || "cash";
  applyActiveToView();
  renderCart();
  setToggle("tgPay", "payBlock", false);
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

if($("paidInput")) $("paidInput").addEventListener("input", updateChange);

if($("saleCustomer")) $("saleCustomer").addEventListener("change", function(){ renderCart(); refreshPanelLabels(); setToggle("tgCustomer", "saleCustWrap", false); focusBarcode(); });

if($("pointsUse")) $("pointsUse").addEventListener("input", function(){ renderCart(); });

if($("saleCustNew")) $("saleCustNew").addEventListener("click", function(){
  setToggle("tgCustomer", "saleCustWrap", false);
  switchView("customers");
  openCustModal(null);
  setTimeout(function(){ var n = $("cuName"); if(n) n.focus(); }, 80);
});

if($("clearCartBtn")) $("clearCartBtn").addEventListener("click", function(){
  var c = ensureCarts();
  c.lines.length = 0; c.discValue = ""; c.paid = "";
  S.cart = c.lines;
  $("paidInput").value = "";
  renderCart(); focusBarcode();
});


if($("modeSale")) $("modeSale").addEventListener("click", function(){ document.body.classList.remove("returning"); $("salePane").classList.remove("hidden"); $("returnPane").classList.add("hidden"); $("exchangePane").classList.add("hidden"); });


if($("modeReturn")) $("modeReturn").addEventListener("click", function(){ document.body.classList.add("returning"); $("salePane").classList.add("hidden"); $("returnPane").classList.remove("hidden"); $("exchangePane").classList.add("hidden"); });




/* ===== نافذة الخصم (F3 / زرار خصم) =====
   خطوة أولى: خصم على الصنف المحدد باسمه أو على الفاتورة كاملة.
   خطوة تانية: حاسبة — الأساس، نسبة %/مبلغ، القيمة وما يعادلها،
   لوحة أرقام، موافق/إلغاء. مفيش سطر خصم في السلة نفسها. */
function openDiscountModal(){
  ensureCarts();
  if(!S.cart.length){ toast("السلة فاضية — ضيف صنف الأول وبعدين اعمل الخصم."); return; }
  var i = selectedLineIndex();
  var l = i >= 0 ? S.cart[i] : null;
  genModal("خصم",
    '<div class="disc-choices">'
    + (l ? '<button type="button" class="disc-choice" id="discOnLine">خصم على «'+esc(l.name)+'»</button>' : '')
    + '<button type="button" class="disc-choice" id="discOnInvoice">خصم على الفاتورة كاملة</button>'
    + '<div style="display:flex;gap:6px;margin-top:8px"><input id="couponCode" placeholder="promo code" style="flex:1"><button type="button" class="btn-ghost btn-sm" id="couponApply">تطبيق</button></div>'
    + '</div>', []);
  var bl = $("discOnLine"), bi = $("discOnInvoice");
  if(bl) bl.addEventListener("click", function(){ openDiscCalc("line", i); });
  if(bi) bi.addEventListener("click", function(){ openDiscCalc("invoice", -1); });
}
function openDiscCalc(target, lineIdx){
  var c = ensureCarts();
  var l = target === "line" ? S.cart[lineIdx] : null;
  if(target === "line" && !l){ toast("الصنف المحدد مش موجود — حدّد صنف تاني."); return; }
  var sub = 0; S.cart.forEach(function(x){ sub += lineTotal(x); });
  var base = l ? (lineTotal(l) - linePromo(l).disc)
               : (sub - promoTotal(S.cart) - lineDiscTotal(S.cart));
  var curType = (l ? l.discType : c.discType) || "percent";
  var curVal = (l ? l.discValue : c.discValue) || "";
  var title = l ? ("خصم على «" + l.name + "»") : "خصم على الفاتورة";
  genModal(title,
    '<div class="disc-calc">'
    + '<div class="disc-base">الأساس: <b>'+fmtP(base)+'</b></div>'
    + '<div class="disc-types"><button type="button" id="discTypePct" class="disc-type">نسبة %</button>'
    + '<button type="button" id="discTypeAmt" class="disc-type">مبلغ</button></div>'
    + '<div class="disc-equiv" id="discEquiv"></div>'
    + '<input id="discCalcIn" type="number" min="0" step="0.5" dir="ltr" placeholder="القيمة" autocomplete="off" value="'+esc(String(curVal))+'" />'
    + '<div class="disc-max" id="discMax"></div>'
    + '<div class="disc-pad" id="discPad"></div>'
    + '<div class="notice bad hidden" id="discCalcErr" style="margin-top:8px"></div>'
    + '</div>',
    [{ label: "موافق", cls: "btn-green", cb: function(){
      var err = $("discCalcErr");
      function fail(msg){ err.textContent = msg; err.classList.remove("hidden"); return false; }
      var v = parseFloat($("discCalcIn").value);
      if(isNaN(v) || v < 0) return fail("قيمة الخصم مش صالحة.");
      if(curType === "percent" && v > 100) return fail("النسبة ما تزيدش عن 100٪.");
      if(curType === "amount" && parseMoney(String(v)) > base) return fail("الخصم أكبر من الأساس "+fmtP(base)+".");
      var val = v > 0 ? String(v) : "";
      if(l){ l.discType = curType; l.discValue = val; }
      else { c.discType = curType; c.discValue = val; }
      renderCart();
      toast(v > 0 ? ("اتطبق خصم "+fmtP(discAmount(base, curType, val))+(l ? " على "+l.name : " على الفاتورة"))
                  : "اتشال الخصم.");
      focusBarcode();
      return true;
    }}]);
  var inp = $("discCalcIn"), eq = $("discEquiv"), mx = $("discMax");
  function paint(){
    $("discTypePct").classList.toggle("on", curType === "percent");
    $("discTypeAmt").classList.toggle("on", curType === "amount");
    var v = parseFloat(inp.value) || 0;
    var amt = discAmount(base, curType, String(v));
    var pct = base > 0 ? (amt * 100 / base) : 0;
    eq.textContent = curType === "percent"
      ? (fmtN(v) + "% = " + fmtP(amt))
      : (fmtP(parseMoney(String(v))) + " = " + pct.toLocaleString("ar-EG-u-nu-latn",{maximumFractionDigits:2}) + "%");
    mx.textContent = curType === "percent" ? "حدّك الأقصى 100%" : ("حدّك الأقصى " + fmtP(base));
  }
  $("discTypePct").addEventListener("click", function(){ curType = "percent"; paint(); inp.focus(); });
  $("discTypeAmt").addEventListener("click", function(){ curType = "amount"; paint(); inp.focus(); });
  inp.addEventListener("input", paint);
  var pad = $("discPad");
  ["7","8","9","4","5","6","1","2","3",".","0","⌫"].forEach(function(k){
    var b = document.createElement("button");
    b.type = "button"; b.textContent = k;
    b.addEventListener("click", function(){
      if(k === "⌫") inp.value = String(inp.value).slice(0, -1);
      else if(k === "."){ if(String(inp.value).indexOf(".") < 0) inp.value = (inp.value || "0") + "."; }
      else inp.value = String(inp.value) + k;
      paint(); inp.focus();
    });
    pad.appendChild(b);
  });
  paint();
  setTimeout(function(){ try{ inp.focus(); inp.select(); }catch(e){} }, 60);
}

/* ---- إتمام البيع ---- */

if($("checkoutBtn")) $("checkoutBtn").addEventListener("click", async function(){
  var active = ensureCarts(); /* الإتمام على الفاتورة الظاهرة النشطة، زي الضغط على الزرار بالظبط */
  var cartLines = active.lines.slice(); /* نسخة لحظة الضغط: أي استرجاع/تبديل ماكينة أو تاب بعد كده ما يغيّرش اللي بيتباع */
  if(!S.shift){ toast("افتح وردية الأول من صفحة الوردية."); switchView("shift"); return; }
  if(!cartLines.length){ toast("السلة فاضية — ضيف صنف الأول."); return; }
  var sub=0; cartLines.forEach(function(l){ sub += lineTotal(l); });
  var disc = manualDiscTotal(active);
  var tot = calcTotals(cartLines, disc, promoTotal(cartLines), pointsPi());
  var plan = payPlan(tot);
  if(plan.error){ toast(plan.error); return; }
  if((plan.credit||0) > 0){
    var _cu0 = selectedCustomer();
    if(!_cu0){ toast("البيع بالآجل محتاج اختيار عميل."); return; }
    /* الرصيد بيتحدّث من السيرفر قبل البيع بالآجل لو فيه نت — عشان ما نسمحش ببيع السيرفر هيرفضه */
    if(isCloud() && S.online){
      try{ await loadCustomers({ forceWarn:true, warnMsg:"مش قادر أحدّث بيانات العميل من السيرفر قبل البيع بالآجل — شغال بالبيانات المحفوظة، والرصيد ممكن يكون قديم." }); await loadCustomersLocal(); }catch(e){ console.error("[cart:checkout:credit-customer-refresh]", e); toast("مش قادر أحدّث بيانات العميل قبل البيع بالآجل — شغال بالبيانات المحفوظة."); }
      _cu0 = custById(_cu0.id);
      if(!_cu0 || !customerInStore(_cu0)){ toast("العميل اللي مختاره مش تابع للمحل ده — اختار عميل تاني."); return; }
    }
    var _pend = await pendingCreditFor(_cu0.id);
    var _block = creditBlocked(_cu0, plan.credit, _pend);
    if(_block){ toast(_block); return; }
  }
  var sid = uid();
  var hasOverride = cartLines.some(function(l){ return !!l.override; });
  var go = function(){ commitSale(tot, plan, sid, cartLines, active.id); };
  if(hasOverride){
    window.__posApprOps = [{ kind:"price_override", op_id:sid, amount:tot.subtotal }];
    requireManager("تعديل سعر يدوي — محتاج موافقة المدير", go, true);
  }
  else if(disc>0) requireManager("خصم "+fmtP(disc)+" على الفاتورة — محتاج موافقة المدير", go, true);
  else go();
});



function salePayload(sale, lines){
  return {
    id: sale.id, invoice_no: sale.invoice_no, register_id: sale.register_id, device_id: deviceId(), instance_id: instanceId(), shift_id: sale.shift_id,
    cashier_id: sale.cashier_id, cashier_name: sale.cashier_name, pay_method: sale.pay_method,
    payments: sale.payments || null,
    subtotal: sale.subtotal, discount: (sale.inv_disc!=null ? sale.inv_disc : sale.discount), vat: sale.vat,
    vat_bp: sale.vat_bp, vat_mode: sale.vat_mode,
    total: sale.total, paid: sale.paid, change: sale.change, created_at: sale.created_at, type: sale.type,
    ref_invoice_id: sale.ref_invoice_id||null, reason: sale.reason||null,
    approval: sale.approval || null, price_notes: sale.price_notes || null,
    customer_id: sale.customer_id || null, points_used: sale.points_used || 0,
    /* السيرفر بيستلم إجمالي السطر بعد خصم العرض بس، وخصم الصنف اليدوي
       داخل في خصم الفاتورة (inv_disc) — فحساب السيرفر ما بيتغيرش */
    lines: lines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit, factor:l.factor,
      milli:l.milli, unit_price:l.unit_price, line_total:l.line_total + (l.manual_disc||0) }; })
  };
}


async function commitSale(tot, plan, sid, cartLines, activeId){
  var srcLines = (cartLines && cartLines.length) ? cartLines : ensureCarts().lines;
  var cl = await claimRegister();
  if(cl && cl.error){ if(/مفتوحة/.test(cl.error)) showMachineBlocked(cl.error); else toast(cl.error); return; }
  if(isCloud()){
    var blk = await ensureInvoiceBlock(false);
    if(!blk){ toast("الماكينة لسه ما خدتش أرقام فواتير من السيرفر — وصّل النت مرة واحدة عشان تاخد أرقام."); return; }
    if(Number(blk.next) > Number(blk.block_end)){ toast("الماكينة خلصت أرقام الفواتير بتاعتها — وصّل النت مرة واحدة عشان تاخد أرقام جديدة."); return; }
  }
  var saleId = sid || uid(), now = new Date().toISOString(), reg = String(S.store.register_id||"1");
  var lines = srcLines.map(function(l){
    var lp = linePromo(l);
    var md = lineManualDisc(l);
    return { product_id:l.pid, name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price,
      line_total:lineTotal(l)-lp.disc-md, discount:lp.disc, manual_disc:md, promo:lp.name||null, override:!!l.override };
  });
  var sale = { id:saleId, store_id:S.store.id, register_id:reg, invoice_no:0, type:"sale", ref_invoice_id:null,
    shift_id:S.shift.id, cashier_id:S.user.id, cashier_name:S.user.name, pay_method:plan.method,
    mid:(plan.mid || (S.split ? null : S.pay) || null),
    payments:plan.list,
    subtotal:tot.subtotal, discount:tot.disc, vat:tot.vat, vat_bp:vatBp(), vat_mode:vatMode(),
    total:tot.total, paid:plan.paid, change:plan.change, created_at:now, void:false, synced:!isCloud(),
    inv_disc:tot.invDisc, promo_disc:tot.promoDisc, approval:S.approval||null,
    price_notes:(srcLines.filter(function(l){ return !!l.override; }).map(function(l){
      var pr = prodById(l.pid) || {};
      return { name:l.name, paid:l.unit_price, current:(pr.sell_price||0) };
    })) };
  var _cu = selectedCustomer();
  sale.customer_id = _cu ? _cu.id : null;
  sale.customer_name = _cu ? _cu.name : "";
  sale.credit_amount = plan.credit || 0;
  sale.points_used = pointsUsed();
  sale.points_earned = (_cu && S.store.loyalty_earn_per > 0) ? Math.floor(tot.total / S.store.loyalty_earn_per) : 0;
  sale.customer_balance = _cu ? (Number(_cu.balance||0) + sale.credit_amount) : null;
  try {
    await idbTx(["products","sales","sale_items","counters","audit","outbox","customers"], "readwrite", async function(t){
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
          discount:l.discount||0, manual_disc:l.manual_disc||0, promo:l.promo||null, override:!!l.override });
      });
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
    }catch(e){ console.error("[cart:commitSale:customer-balance-points]", e); toast("الفاتورة اتسجلت، بس رصيد العميل ونقاطه ما اتحدّثوش على الجهاز."); }
  }
  finishActiveCart(activeId);
  focusBarcode();
  await loadProducts();
  renderCart(); renderProducts(); renderShiftChip(); renderShiftBanner();
  if(S.view==="reports") renderReports();
  await refreshPending();
  flushOutbox(true);
  openPrintPreview("فاتورة بيع رقم "+fmtN(sale.invoice_no), receiptHTML(sale, lines), "receipt");
  toast("اتسجلت الفاتورة رقم "+fmtN(sale.invoice_no)+" باسم "+S.user.name);
  snapshotNow().catch(function(e){ console.warn("[cart:commitSale:snapshot]", e); });
  if(isCloud() && S.online){ ensureInvoiceBlock(true).catch(function(e){ console.warn("[cart:commitSale:invoice-block-refill]", e); }); }
  autoPrint(receiptHTML(sale, lines), "receipt").catch(function(e){ console.error("[cart:commitSale:auto-print]", e); toast("الفاتورة اتسجلت، بس الطباعة التلقائية فشلت — اطبعها من شاشة الفواتير."); });
}


/* ===================== المرتجعات ===================== */

if($("loadInvoiceBtn")) $("loadInvoiceBtn").addEventListener("click", async function(){
  var no = parseInt(String($("retInvoiceNo").value).replace(/[^\d]/g,""),10);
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
  S.ret = { sale:orig, items:items, returned:returnedByProduct, sel:{} };
  $("retInvoiceInfo").innerHTML = '<div class="notice ok">فاتورة رقم <b>'+fmtN(orig.invoice_no)+'</b> — '+dateTimeStr(orig.created_at)
    +' · الكاشير: '+esc(orig.cashier_name)+' · الإجمالي: <b>'+fmtP(orig.total)+'</b>'
    + (orig.customer_name ? '<br>العميل: <b>'+esc(orig.customer_name)+'</b>'
        + (orig.credit_amount>0 ? ' · آجل على الفاتورة: <b>'+fmtP(orig.credit_amount)+'</b>' : '') : '')
    + '</div>';
  renderRetLines();
});


function renderRetLines(){
  if(!S.ret) return;
  var rows = S.ret.items.map(function(it, idx){
    var already = S.ret.returned[it.product_id]||0;
    var remaining = it.milli - already;
    var dis = remaining<=0;
    return '<div class="ret-line'+(dis?" disabled":"")+'"><div><span class="nm">'+esc(it.name)+'</span>'
      +'<span class="sold">سعر الفاتورة '+fmtP(it.unit_price)+' · اتباع '+qtyLabel(it.milli,it.unit)+(already?(' · اترجع '+qtyLabel(already,it.unit)):'')+'</span></div>'
      +'<input type="number" min="0" step="'+(it.unit==="kg"?"0.001":"1")+'" value="0" data-ret="'+idx+'" '+(dis?"disabled":"")+' dir="ltr" />'
      +'<span class="mini">'+(dis?"مكتمل":"متاح "+qtyLabel(remaining,it.unit))+'</span></div>';
  }).join("");
  $("retLines").innerHTML = rows;
  $("retForm").classList.remove("hidden");
  var ins = document.querySelectorAll("#retLines input[data-ret]");
  for(var i=0;i<ins.length;i++){
    ins[i].addEventListener("input", function(){
      var idx = Number(this.getAttribute("data-ret"));
      var it = S.ret.items[idx];
      var m = parseQty(this.value);
      var remaining = it.milli - (S.ret.returned[it.product_id]||0);
      if(m>remaining){ m = remaining; this.value = it.unit==="kg" ? (m/1000) : (m/1000); }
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
    out.push({ product_id:it.product_id, name:it.name, unit:it.unit, factor:it.factor, milli:S.ret.sel[k], unit_price:it.unit_price });
  });
  return out;
}

function retTotals(){
  var lines = retLinesArray();
  lines.forEach(function(l){ l.line_total = lineTotal(l); });
  return calcTotals(lines, 0);
}

if($("confirmReturnBtn")) $("confirmReturnBtn").addEventListener("click", function(){
  if(!S.ret){ toast("حمّل فاتورة الأول."); return; }
  var lines = retLinesArray();
  if(!lines.length){ toast("اختار كمية واحدة على الأقل للمرتجع."); return; }
  var reason = $("retReason").value + ($("retNote").value.trim()? " — "+$("retNote").value.trim() : "");
  /* الموافقة مربوطة بالعملية: بنولّد رقم المرتجع قبل ما نطلب الرقم السري */
  var rid = uid(), tot0 = retTotals();
  window.__posApprOps = [{ kind:"return", op_id:rid, amount:tot0.total }];
  requireManager("مرتجع على فاتورة "+fmtN(S.ret.sale.invoice_no)+" — محتاج رقم سر المدير", function(){
    commitReturn(lines, reason, rid);
  }, true);
});


async function commitReturn(lines, reason, forcedId){
  lines.forEach(function(l){ l.line_total = lineTotal(l); });
  var tot = retTotals();
  var now = new Date().toISOString(), reg = String(S.store.register_id||"1");
  var retId = forcedId || uid();
  var orig = S.ret.sale;
  var sale = { id:retId, store_id:S.store.id, register_id:reg, invoice_no:0, type:"return", ref_invoice_id:orig.id,
    shift_id:S.shift?S.shift.id:null, cashier_id:S.user.id, cashier_name:S.user.name, pay_method:"cash",
    subtotal:tot.subtotal, discount:0, vat:tot.vat, vat_bp:vatBp(), vat_mode:vatMode(), total:tot.total, paid:tot.total,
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
      for(var i=0;i<lines.length;i++){
        var ln = lines[i];
        var remaining = (sold[ln.product_id]||0) - (returned[ln.product_id]||0);
        if(ln.milli > remaining) throw new Error("كمية أكبر من اللي اتباعت في الفاتورة: "+ln.name);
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
      var cKey = S.store.id+":"+reg;
      var c = await idbReq(t.objectStore("counters").get(cKey));
      var no = c ? c.next : (S.store.invoice_start||1001);
      t.objectStore("counters").put(Object.assign({}, c||{}, { key:cKey, next:no+1 }));
      sale.invoice_no = no;
      t.objectStore("sales").put(sale);
      lines.forEach(function(l){
        t.objectStore("sale_items").put({ id:uid(), sale_id:retId, store_id:S.store.id, product_id:l.product_id,
          name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price, line_total:lineTotal(l) });
      });
      auditRecord(t, "return", "مرتجع "+fmtPnum(tot.total)+" على فاتورة "+orig.invoice_no+" — "+reason, "invoice:"+no);
      if(isCloud()){ var rp = salePayload(sale, lines); rp.approval = S.approval || null; delete rp.invoice_no; outboxPut(t, "return", rp, retId); }
    });
  } catch(err){
    toast(err.message||"فشل تسجيل المرتجع");
    return;
  }
  await loadProducts();
  if(sale.customer_id){ try{ await loadCustomersLocal(); }catch(e){ console.error("[cart:commitReturn:reload-customers-local]", e); } }
  S.ret=null; $("retInvoiceInfo").innerHTML=""; $("retLines").innerHTML=""; $("retForm").classList.add("hidden");
  $("retInvoiceNo").value=""; $("retNote").value="";
  renderProducts(); renderCart(); renderShiftChip();
  await refreshPending(); await flushOutbox(true);
  /* بعد المرتجع: الرصيد والنقاط بتتقرأ من السيرفر (هو اللي بيحسب رجوع النقاط) */
  if(sale.customer_id && isCloud()){ try{ await loadCustomers(); await loadCustomersLocal(); renderCustPicker(); }catch(e){ console.error("[cart:commitReturn:customer-refresh]", e); } }
  try{ var _rs = (await dbAll("sales")).filter(function(x){ return x.id===retId; })[0]; if(_rs && Number(_rs.invoice_no)>0) sale.invoice_no = Number(_rs.invoice_no); }catch(e){ console.error("[cart:commitReturn:reread-invoice-no]", e); }
  openPrintPreview("إيصال مرتجع رقم "+fmtN(sale.invoice_no), receiptHTML(sale, lines), "receipt");
  toast("اتسجل المرتجع رقم "+fmtN(sale.invoice_no)+" — المبلغ المسترد "+fmtP(tot.total)
    + (sale.credit_amount>0 ? " · اتخصم من الآجل "+fmtP(sale.credit_amount) : ""));
  autoPrint(receiptHTML(sale, lines), "receipt").catch(function(e){ console.error("[cart:commitReturn:auto-print]", e); toast("المرتجع اتسجل، بس الطباعة التلقائية فشلت — اطبعه من شاشة الفواتير."); });
}


/* ===================== الاستبدال ===================== */

function exState(){
  if(!S.ex) S.ex = { sale:null, items:[], returned:{}, retSel:{}, newLines:[], pay:"cash" };
  return S.ex;
}

if($("modeExchange")) $("modeExchange").addEventListener("click", function(){
  document.body.classList.add("returning");
  $("salePane").classList.add("hidden");
  $("returnPane").classList.add("hidden");
  $("exchangePane").classList.remove("hidden");
  renderEx();
});


if($("exLoadInvoiceBtn")) $("exLoadInvoiceBtn").addEventListener("click", async function(){
  var no = parseInt(String($("exInvoiceNo").value).replace(/[^\d]/g,""),10);
  var ex = exState();
  ex.sale=null; ex.items=[]; ex.returned={}; ex.retSel={}; ex.newLines=[];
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
  $("exInvoiceInfo").innerHTML = '<div class="notice ok">فاتورة رقم <b>'+fmtN(orig.invoice_no)+'</b> — '+dateTimeStr(orig.created_at)
    +' · الكاشير: '+esc(orig.cashier_name)+' · الإجمالي: <b>'+fmtP(orig.total)+'</b></div>';
  renderEx();
});


function exRetLinesArray(){
  var ex = exState(), out = [];
  if(!ex.sale) return out;
  Object.keys(ex.retSel).forEach(function(k){
    var it = ex.items[Number(k)];
    if(!it) return;
    out.push({ product_id:it.product_id, name:it.name, unit:it.unit, factor:it.factor, milli:ex.retSel[k], unit_price:it.unit_price });
  });
  return out;
}


function exNewLinesArray(){ return exState().newLines.slice(); }


function exRetTotals(){
  var lines = exRetLinesArray();
  lines.forEach(function(l){ l.line_total = lineTotal(l); });
  return calcTotals(lines, 0);
}


function exNewTotals(){
  var lines = exNewLinesArray();
  lines.forEach(function(l){ l.line_total = lineTotal(l); });
  return calcTotals(lines, 0);
}


function renderExPick(){
  var ex = exState();
  var q = ($("exSearch").value||"").trim();
  if(!ex.sale || !q){ $("exPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){
    return p.name.indexOf(q)>=0 || String(p.barcode||"").indexOf(q)>=0 || String(p.item_code||"").indexOf(q)>=0;
  }).slice(0,8);
  $("exPick").innerHTML = hits.map(function(p){
    return '<button type="button" class="btn-ghost btn-sm" data-expick="'+esc(p.id)+'" style="margin:0 6px 6px 0">'
      + esc(p.name) + ' — ' + fmtP(p.sell_price) + ' · متاح ' + qtyLabel(p.stock_milli||0,p.unit) + '</button>';
  }).join("") || '<div class="mini">مفيش أصناف مطابقة.</div>';
  var bs = $("exPick").querySelectorAll("[data-expick]");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){
      var pid = this.getAttribute("data-expick");
      var p = prodById(pid);
      if(!p) return;
      var line = ex.newLines.filter(function(l){ return l.pid===pid; })[0];
      if(line){ line.milli += 1000; }
      else ex.newLines.push({ pid:pid, product_id:pid, name:p.name, unit:p.unit, factor:p.factor||1, milli:1000, unit_price:p.sell_price });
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
    var remaining = it.milli - already;
    var dis = remaining<=0;
    return '<div class="ret-line'+(dis?" disabled":"")+'"><div><span class="nm">'+esc(it.name)+'</span>'
      +'<span class="sold">سعر الفاتورة '+fmtP(it.unit_price)+' · اتباع '+qtyLabel(it.milli,it.unit)+(already?(' · اترجع '+qtyLabel(already,it.unit)):'')+'</span></div>'
      +'<input type="number" min="0" step="'+(it.unit==="kg"?"0.001":"1")+'" value="'+(dis?0:(ex.retSel[idx]?(ex.retSel[idx]/1000):0))+'" data-exret="'+idx+'" '+(dis?"disabled":"")+' dir="ltr" />'
      +'<span class="mini">'+(dis?"مكتمل":"متاح "+qtyLabel(remaining,it.unit))+'</span></div>';
  }).join("");
  var ins = $("exRetLines").querySelectorAll("input[data-exret]");
  for(var i=0;i<ins.length;i++){
    ins[i].addEventListener("input", function(){
      var idx = Number(this.getAttribute("data-exret"));
      var it = ex.items[idx];
      var remaining = it.milli - (ex.returned[it.product_id]||0);
      var m = parseQty(this.value);
      if(m>remaining){ m=remaining; this.value = m/1000; }
      if(m<=0) delete ex.retSel[idx]; else ex.retSel[idx]=m;
      renderExSummary();
    });
  }

  $("exNewBox").classList.remove("hidden");
  $("exNewLines").innerHTML = ex.newLines.length ? ex.newLines.map(function(l,i){
    return '<div class="ret-line"><div><span class="nm">'+esc(l.name)+'</span>'
      +'<span class="sold">'+fmtP(l.unit_price)+' × '+qtyLabel(l.milli,l.unit)+'</span></div>'
      +'<input type="number" min="0" step="'+(l.unit==="kg"?"0.001":"1")+'" value="'+(l.milli/1000)+'" data-exnew="'+i+'" dir="ltr" />'
      +'<button type="button" class="btn-ghost btn-sm" data-exdel="'+i+'">حذف</button></div>';
  }).join("") : '<div class="mini">مفيش صنف جديد لسه — اختار من فوق.</div>';

  var nins = $("exNewLines").querySelectorAll("input[data-exnew]");
  for(var n=0;n<nins.length;n++){
    nins[n].addEventListener("input", function(){
      var i2 = Number(this.getAttribute("data-exnew"));
      var l = ex.newLines[i2]; if(!l) return;
      var m = parseQty(this.value);
      if(m<=0){ ex.newLines.splice(i2,1); renderEx(); return; }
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


if($("exSearch")) $("exSearch").addEventListener("input", renderExPick);


if($("exConfirmBtn")) $("exConfirmBtn").addEventListener("click", function(){
  var ex = exState();
  if(!ex.sale){ toast("حمّل فاتورة الأول."); return; }
  var lines = exRetLinesArray();
  var nl = exNewLinesArray();
  if(!lines.length){ toast("حدّد الكمية الراجعة من الفاتورة."); return; }
  if(!nl.length){ toast("اختار الصنف الجديد اللي بيخرج."); return; }
  var reason = $("exReason").value;
  var rid2 = uid();
  window.__posApprOps = [{ kind:"exchange", op_id:rid2, amount:null }];
  requireManager("استبدال على فاتورة "+fmtN(ex.sale.invoice_no)+" — محتاج رقم سر المدير", function(){
    commitExchange(lines, nl, reason, rid2);
  }, true);
});


async function commitExchange(lines, newLines, reason, forcedRetId){
  var ex = exState(), orig = ex.sale;
  lines.forEach(function(l){ l.line_total = lineTotal(l); });
  newLines.forEach(function(l){ l.line_total = lineTotal(l); });
  var rt = exRetTotals(), nt = exNewTotals();
  var now = new Date().toISOString(), reg = String(S.store.register_id||"1");
  var retId = forcedRetId || uid(), saleId = uid();
  var ret = { id:retId, store_id:S.store.id, register_id:reg, invoice_no:0, type:"return", ref_invoice_id:orig.id,
    ref_no:orig.invoice_no, shift_id:S.shift?S.shift.id:null, cashier_id:S.user.id, cashier_name:S.user.name,
    pay_method:"cash", subtotal:rt.subtotal, discount:0, vat:rt.vat, vat_bp:vatBp(), vat_mode:vatMode(),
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
      // 1) الراجع يرجع للمخزون
      for(var i=0;i<lines.length;i++){
        var ln = lines[i];
        var remaining = (sold[ln.product_id]||0) - (returned[ln.product_id]||0);
        if(ln.milli > remaining) throw new Error("كمية أكبر من اللي اتباعت في الفاتورة: "+ln.name);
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
  if(orig.customer_id && isCloud()){ try{ await loadCustomers(); await loadCustomersLocal(); renderCustPicker(); }catch(e){ console.error("[cart:commitExchange:customer-refresh]", e); } }
  var diff = nt.total - rt.total;
  toast("اتسجل الاستبدال — راجع "+fmtN(ret.invoice_no)+" وجديد "+fmtN(nw.invoice_no)
    + (diff>0 ? (" · على العميل "+fmtP(diff)) : diff<0 ? (" · يرجعه للعميل "+fmtP(-diff)) : ""));
  openPrintPreview("إيصال استبدال — فاتورة "+fmtN(nw.invoice_no), receiptHTML(nw, newLines), "receipt");
}

document.addEventListener("click",function(e){if(e.target&&e.target.id==="couponApply"){var v=document.getElementById("couponCode");localStorage.setItem("rpos_coupon",(v?v.value:"").trim());renderCart();}});
export { currentDiscount, openDiscountModal, ensureCarts, renderCart, updateChange, payPlan, setPayMethod, setSplitMode, selectedLineIndex, selectCartLine, deleteSelectedLine,
  salePayload, commitSale, renderRetLines, retLinesArray, retTotals, commitReturn, commitExchange, exState };
