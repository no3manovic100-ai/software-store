import { auditRecord, flushOutbox, isCloud, loadProducts, outboxPut, refreshPending } from "../api.js";
import { requireManager } from "../auth.js";
import { S } from "../config.js";
import { dbAll, idbReq, idbTx } from "../db.js";
import { calcTotals, lineTotal, vatBp, vatMode, vatPctLabel } from "../money.js";
import { openPrintPreview, receiptHTML } from "../receipt.js";
import { switchView } from "../router.js";
import { $, dateTimeStr, esc, fmtN, fmtP, fmtPnum, parseMoney, parseQty, qtyLabel, toast, uid } from "../util.js";
import { prodById, renderProducts } from "./cashier.js";
import { renderReports } from "./reports.js";
import { renderShiftBanner, renderShiftChip } from "./shift.js";

function currentDiscount(subtotal){
  var dt = $("discType").value, dv = parseFloat($("discValue").value)||0;
  if(dv<=0) return 0;
  if(dt==="percent") return Math.round(subtotal * Math.round(dv*100) / 10000);
  return parseMoney($("discValue").value);
}

function renderCart(){
  var box = $("cartLines");
  box.innerHTML = S.cart.map(function(l,i){
    var kg = l.unit==="kg";
    return '<div class="cart-line"><div class="nm">'+esc(l.name)
      +'<span class="meta">'+fmtP(l.unit_price)+' × '+qtyLabel(l.milli,l.unit)+'</span></div>'
      +'<div class="qty-ctrl">'
      +(kg
        ? '<input class="qty-in" type="number" min="0.001" step="0.001" value="'+(l.milli/1000)+'" data-qty="'+i+'" dir="ltr" />'
        : '<button data-act="dec" data-i="'+i+'">−</button><b>'+fmtN(l.milli/1000)+'</b><button data-act="inc" data-i="'+i+'">+</button>')
      +'</div>'
      +'<span class="line-total">'+fmtP(lineTotal(l))+'</span>'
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
        if(((l.milli+1000)*l.factor) > (p.stock_milli||0)){ toast("وصلت لآخر كمية متاحة."); return; }
        l.milli += 1000;
      }
      if(act==="dec"){ l.milli -= 1000; if(l.milli<=0) S.cart.splice(i,1); }
      if(act==="del"){ S.cart.splice(i,1); }
      renderCart();
    });
  }
  var qs = box.querySelectorAll("input[data-qty]");
  for(var q=0;q<qs.length;q++){
    qs[q].addEventListener("change", function(){
      var i = Number(this.getAttribute("data-qty"));
      var l = S.cart[i]; if(!l) return;
      var p = prodById(l.pid);
      var m = parseQty(this.value);
      if(m<=0){ S.cart.splice(i,1); renderCart(); return; }
      if(m > (p.stock_milli||0)){ toast("المخزون مش كافي — المتاح "+qtyLabel(p.stock_milli||0,p.unit)); m = p.stock_milli; }
      l.milli = m; renderCart();
    });
  }
  var sub = 0;
  S.cart.forEach(function(l){ sub += lineTotal(l); });
  var disc = currentDiscount(sub);
  var tot = calcTotals(S.cart, disc);
  S.lastTotals = tot;
  $("tSub").textContent = fmtP(tot.subtotal);
  $("tDisc").textContent = "− " + fmtP(tot.disc);
  $("tVatLbl").textContent = "ضريبة القيمة المضافة ("+vatPctLabel()+(vatMode()==="included"?" — مشمولة":"")+")";
  $("tVat").textContent = fmtP(tot.vat);
  $("tGrand").textContent = fmtP(tot.total);
  updateChange();
}

function updateChange(){
  var tot = S.lastTotals || {total:0};
  var paid = parseMoney($("paidInput").value);
  $("changeOut").value = (S.pay==="cash" && paid>0) ? fmtP(Math.max(paid-tot.total,0)) : fmtP(0);
}

$("discType").addEventListener("change", renderCart);


$("discValue").addEventListener("input", renderCart);


$("paidInput").addEventListener("input", updateChange);

$("clearCartBtn").addEventListener("click", function(){ S.cart=[]; $("discValue").value=0; $("paidInput").value=""; renderCart(); });


$("modeSale").addEventListener("click", function(){ document.body.classList.remove("returning"); $("salePane").classList.remove("hidden"); $("returnPane").classList.add("hidden"); });


$("modeReturn").addEventListener("click", function(){ document.body.classList.add("returning"); $("salePane").classList.add("hidden"); $("returnPane").classList.remove("hidden"); });



/* ---- إتمام البيع ---- */

$("checkoutBtn").addEventListener("click", function(){
  if(!S.shift){ toast("افتح وردية الأول من صفحة الوردية."); switchView("shift"); return; }
  if(!S.cart.length){ toast("السلة فاضية — ضيف صنف الأول."); return; }
  var sub=0; S.cart.forEach(function(l){ sub += lineTotal(l); });
  var disc = currentDiscount(sub);
  var tot = calcTotals(S.cart, disc);
  var paid = S.pay==="cash" ? parseMoney($("paidInput").value) : tot.total;
  if(S.pay==="cash" && paid>0 && paid<tot.total){ toast("المبلغ المدفوع أقل من الإجمالي."); return; }
  if(S.pay==="cash" && paid===0) paid = tot.total;
  var go = function(){ commitSale(tot, paid); };
  if(disc>0) requireManager("خصم "+fmtP(disc)+" على الفاتورة — محتاج موافقة المدير", go, true);
  else go();
});



function salePayload(sale, lines){
  return {
    id: sale.id, invoice_no: sale.invoice_no, register_id: sale.register_id, shift_id: sale.shift_id,
    cashier_id: sale.cashier_id, cashier_name: sale.cashier_name, pay_method: sale.pay_method,
    subtotal: sale.subtotal, discount: sale.discount, vat: sale.vat, vat_bp: sale.vat_bp, vat_mode: sale.vat_mode,
    total: sale.total, paid: sale.paid, change: sale.change, created_at: sale.created_at, type: sale.type,
    ref_invoice_id: sale.ref_invoice_id||null, reason: sale.reason||null,
    lines: lines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit, factor:l.factor,
      milli:l.milli, unit_price:l.unit_price, line_total:l.line_total }; })
  };
}


async function commitSale(tot, paid){
  var saleId = uid(), now = new Date().toISOString(), reg = String(S.store.register_id||"1");
  var lines = S.cart.map(function(l){
    return { product_id:l.pid, name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price, line_total:lineTotal(l) };
  });
  var sale = { id:saleId, store_id:S.store.id, register_id:reg, invoice_no:0, type:"sale", ref_invoice_id:null,
    shift_id:S.shift.id, cashier_id:S.user.id, cashier_name:S.user.name, pay_method:S.pay,
    subtotal:tot.subtotal, discount:tot.disc, vat:tot.vat, vat_bp:vatBp(), vat_mode:vatMode(),
    total:tot.total, paid:paid, change:Math.max(paid-tot.total,0), created_at:now, void:false, synced:!isCloud() };
  try {
    await idbTx(["products","sales","sale_items","counters","audit","outbox"], "readwrite", async function(t){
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
      t.objectStore("counters").put({ key:cKey, next:no+1 });
      sale.invoice_no = no;
      t.objectStore("sales").put(sale);
      lines.forEach(function(l){
        t.objectStore("sale_items").put({ id:uid(), sale_id:saleId, store_id:S.store.id, product_id:l.product_id,
          name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price, line_total:l.line_total });
      });
      if(tot.disc>0) auditRecord(t, "discount", "خصم "+fmtPnum(tot.disc)+" على فاتورة رقم "+no, "invoice:"+no);
      if(isCloud()) outboxPut(t, "sale", salePayload(sale, lines), saleId);
    });
  } catch(err){
    toast(err.message || "فشلت عملية البيع");
    return;
  }
  S.cart = []; $("discValue").value=0; $("paidInput").value="";
  await loadProducts();
  renderCart(); renderProducts(); renderShiftChip(); renderShiftBanner();
  if(S.view==="reports") renderReports();
  await refreshPending();
  flushOutbox(true);
  openPrintPreview("فاتورة بيع رقم "+fmtN(sale.invoice_no), receiptHTML(sale, lines), "receipt");
  toast("اتسجلت الفاتورة رقم "+fmtN(sale.invoice_no)+" باسم "+S.user.name);
}


/* ===================== المرتجعات ===================== */

$("loadInvoiceBtn").addEventListener("click", async function(){
  var no = parseInt(String($("retInvoiceNo").value).replace(/[^\d]/g,""),10);
  if(!no){ $("retInvoiceInfo").innerHTML='<div class="notice bad">ادخل رقم فاتورة صحيح.</div>'; return; }
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id===S.store.id; });
  var orig = sales.filter(function(s){ return s.invoice_no===no && s.type==="sale" && !s.void; })[0];
  if(!orig){
    $("retInvoiceInfo").innerHTML = '<div class="notice bad">مفيش فاتورة بيع بالرقم '+fmtN(no)+' في المحل ده.</div>';
    $("retLines").innerHTML=""; $("retForm").classList.add("hidden"); S.ret=null; return;
  }
  var allItems = await dbAll("sale_items");
  var items = allItems.filter(function(i){ return i.sale_id===orig.id; });
  var retSales = sales.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; });
  var retIds = retSales.map(function(r){ return r.id; });
  var returnedByProduct = {};
  allItems.filter(function(i){ return retIds.indexOf(i.sale_id)>=0; }).forEach(function(i){
    returnedByProduct[i.product_id] = (returnedByProduct[i.product_id]||0) + i.milli;
  });
  S.ret = { sale:orig, items:items, returned:returnedByProduct, sel:{} };
  $("retInvoiceInfo").innerHTML = '<div class="notice ok">فاتورة رقم <b>'+fmtN(orig.invoice_no)+'</b> — '+dateTimeStr(orig.created_at)
    +' · الكاشير: '+esc(orig.cashier_name)+' · الإجمالي: <b>'+fmtP(orig.total)+'</b></div>';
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

$("confirmReturnBtn").addEventListener("click", function(){
  if(!S.ret){ toast("حمّل فاتورة الأول."); return; }
  var lines = retLinesArray();
  if(!lines.length){ toast("اختار كمية واحدة على الأقل للمرتجع."); return; }
  var reason = $("retReason").value + ($("retNote").value.trim()? " — "+$("retNote").value.trim() : "");
  requireManager("مرتجع على فاتورة "+fmtN(S.ret.sale.invoice_no)+" — محتاج رقم سر المدير", function(){
    commitReturn(lines, reason);
  }, true);
});


async function commitReturn(lines, reason){
  lines.forEach(function(l){ l.line_total = lineTotal(l); });
  var tot = retTotals();
  var now = new Date().toISOString(), reg = String(S.store.register_id||"1");
  var retId = uid();
  var orig = S.ret.sale;
  var sale = { id:retId, store_id:S.store.id, register_id:reg, invoice_no:0, type:"return", ref_invoice_id:orig.id,
    shift_id:S.shift?S.shift.id:null, cashier_id:S.user.id, cashier_name:S.user.name, pay_method:"cash",
    subtotal:tot.subtotal, discount:0, vat:tot.vat, vat_bp:vatBp(), vat_mode:vatMode(), total:tot.total, paid:tot.total,
    change:0, created_at:now, void:false, reason:reason, ref_no:orig.invoice_no, synced:!isCloud() };
  try {
    await idbTx(["products","sales","sale_items","counters","audit","outbox"], "readwrite", async function(t){
      // تحقق نهائي من الكميات المرتجعة داخل نفس المعاملة
      var allItems = await idbReq(t.objectStore("sale_items").getAll());
      var salesAll = await idbReq(t.objectStore("sales").getAll());
      var retIds = salesAll.filter(function(s){ return s.type==="return" && s.ref_invoice_id===orig.id; }).map(function(r){ return r.id; });
      var returned = {};
      allItems.filter(function(i){ return retIds.indexOf(i.sale_id)>=0; }).forEach(function(i){ returned[i.product_id]=(returned[i.product_id]||0)+i.milli; });
      var sold = {};
      allItems.filter(function(i){ return i.sale_id===orig.id; }).forEach(function(i){ sold[i.product_id]=(sold[i.product_id]||0)+i.milli; });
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
      t.objectStore("counters").put({ key:cKey, next:no+1 });
      sale.invoice_no = no;
      t.objectStore("sales").put(sale);
      lines.forEach(function(l){
        t.objectStore("sale_items").put({ id:uid(), sale_id:retId, store_id:S.store.id, product_id:l.product_id,
          name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price, line_total:lineTotal(l) });
      });
      auditRecord(t, "return", "مرتجع "+fmtPnum(tot.total)+" على فاتورة "+orig.invoice_no+" — "+reason, "invoice:"+no);
      if(isCloud()){ var rp = salePayload(sale, lines); rp.approval = S.approval || null; outboxPut(t, "return", rp, retId); }
    });
  } catch(err){
    toast(err.message||"فشل تسجيل المرتجع");
    return;
  }
  await loadProducts();
  S.ret=null; $("retInvoiceInfo").innerHTML=""; $("retLines").innerHTML=""; $("retForm").classList.add("hidden");
  $("retInvoiceNo").value=""; $("retNote").value="";
  renderProducts(); renderCart(); renderShiftChip();
  await refreshPending(); flushOutbox(true);
  openPrintPreview("إيصال مرتجع رقم "+fmtN(sale.invoice_no), receiptHTML(sale, lines), "receipt");
  toast("اتسجل المرتجع رقم "+fmtN(sale.invoice_no)+" — المبلغ المسترد "+fmtP(tot.total));
}

export { currentDiscount, renderCart, updateChange, salePayload, commitSale, renderRetLines, retLinesArray, retTotals, commitReturn };
