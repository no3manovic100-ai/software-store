/* ============================================================
   الحجوزات والعربون — حجز صنف/مقاس/لون لعميل بعربون،
   المتغيّر المحجوز بيتشال من المتاح للبيع لحد ما يتحصّل أو يتلغي أو تنتهي مدة الحجز.
   ============================================================ */

import { S, can } from "../config.js";
import { dbAll, dbGet, dbPut, idbTx } from "../db.js";
import { $, esc, fmtN, fmtP, fmtPnum, normalizeDigits, parseIntNum, parseMoney, toast, uid, dateStr, isoDay } from "../util.js";
import { groupProducts, varSuffix, colorHex } from "../clothing.js";
import { auditRecord, loadProducts, claimRegister } from "../api.js";
import { calcTotals } from "../money.js";
import { renderCats, renderProducts } from "./cashier.js";
import { renderCart } from "./cart.js";

var LIST = [];
var NEW = null;      // {customer_name, customer_phone, days, deposit, notes, lines:[]}
var PICKQ = "";

function pieces(m){ return Math.round((m||0)/1000); }
function codeOf(){ return "R-" + String(Date.now()).slice(-6); }

function statusBadge(r){
  if(r.status==="active") return '<span class="badge warn">محجوز</span>';
  if(r.status==="collected") return '<span class="badge ok">اتحصّل</span>';
  if(r.status==="cancelled") return '<span class="badge">ملغي</span>';
  if(r.status==="expired") return '<span class="badge low">انتهى</span>';
  return '<span class="badge">'+esc(r.status)+'</span>';
}

/* ---------------- انتهاء مدة الحجز ---------------- */

async function expireStale(){
  var now = Date.now();
  var all = (await dbAll("reservations")).filter(function(r){ return r.store_id===S.store.id && r.status==="active"; });
  var stale = all.filter(function(r){ return r.expires_at && new Date(r.expires_at).getTime() < now; });
  if(!stale.length) return 0;
  await idbTx(["reservations","products","audit"], "readwrite", async function(t){
    for(var i=0;i<stale.length;i++){
      var r = stale[i];
      for(var j=0;j<(r.items||[]).length;j++){
        var it = r.items[j];
        var p = await new Promise(function(res){ var rq=t.objectStore("products").get(it.product_id); rq.onsuccess=function(){res(rq.result);}; rq.onerror=function(){res(null);}; });
        if(p){ p.stock_milli = (p.stock_milli||0) + it.qty*1000; p.updated_at = new Date().toISOString(); t.objectStore("products").put(p); }
      }
      r.status = "expired"; r.updated_at = new Date().toISOString();
      t.objectStore("reservations").put(r);
      auditRecord(t, "reservation", "انتهاء حجز "+r.code+" — رجع المخزون", "reservation:"+r.id);
    }
  });
  return stale.length;
}

/* ---------------- الشاشة ---------------- */

export async function renderReservations(){
  if(!$("resBody")) return;
  var expired = await expireStale();
  if(expired){ await loadProducts(); renderCats(); renderProducts(); }
  LIST = (await dbAll("reservations")).filter(function(r){ return r.store_id===S.store.id; })
    .sort(function(a,b){ return a.created_at < b.created_at ? 1 : -1; });
  var q = (($("resSearch")||{}).value||"").trim();
  var only = (($("resStatus")||{}).value||"active");

  var rows = LIST.filter(function(r){
    if(only!=="all" && r.status!==only) return false;
    if(!q) return true;
    return String(r.code||"").indexOf(q)>=0 || String(r.customer_name||"").indexOf(q)>=0 || String(r.customer_phone||"").indexOf(q)>=0;
  });

  var active = LIST.filter(function(r){ return r.status==="active"; });
  var heldPieces = 0, deposits = 0;
  active.forEach(function(r){
    (r.items||[]).forEach(function(it){ heldPieces += it.qty; });
    deposits += r.deposit||0;
  });
  if($("resKpis")){
    $("resKpis").innerHTML = [
      ["حجوزات شغالة", fmtN(active.length)],
      ["قطع محجوزة", fmtN(heldPieces)],
      ["عربونات محصّلة", fmtP(deposits)],
      ["حجوزات منتهية", fmtN(LIST.filter(function(r){ return r.status==="expired"; }).length)]
    ].map(function(k){ return '<div class="kpi"><div class="num">'+k[1]+'</div><div class="lbl">'+k[0]+'</div></div>'; }).join("");
  }

  $("resBody").innerHTML = rows.map(function(r){
    var items = (r.items||[]).map(function(it){
      return '<div class="mini">'+esc(it.name)+(it.size||it.color?' — '+esc([it.size?"مقاس "+it.size:"",it.color||""].filter(Boolean).join(" • ")):'')
        + ' × '+fmtN(it.qty)+'</div>';
    }).join("");
    var due = (r.total||0) - (r.deposit||0);
    var actions = "";
    if(r.status==="active"){
      actions = '<button class="btn-green btn-sm" data-collect="'+esc(r.id)+'">تحصيل</button> '
              + '<button class="btn-ghost btn-sm" data-cancel="'+esc(r.id)+'">إلغاء</button>';
    }
    return '<tr><td><b>'+esc(r.code||"")+'</b><div class="mini">'+esc(String(r.created_at).slice(0,10))+'</div></td>'
      + '<td><b>'+esc(r.customer_name||"—")+'</b>'+(r.customer_phone?'<div class="mini" dir="ltr" style="text-align:right">'+esc(r.customer_phone)+'</div>':'')+'</td>'
      + '<td>'+items+'</td>'
      + '<td>'+fmtP(r.total||0)+'</td>'
      + '<td>'+fmtP(r.deposit||0)+'</td>'
      + '<td>'+(r.status==="active"?fmtP(due):"—")+'</td>'
      + '<td>'+(r.expires_at?esc(String(r.expires_at).slice(0,10)):"—")+'</td>'
      + '<td>'+statusBadge(r)+'</td>'
      + '<td style="white-space:nowrap">'+actions+'</td></tr>';
  }).join("") || '<tr><td colspan="9" class="empty-note">مفيش حجوزات في القائمة دي.</td></tr>';

  document.querySelectorAll("[data-collect]").forEach(function(b){
    b.addEventListener("click", function(){ openCollect(this.getAttribute("data-collect")); });
  });
  document.querySelectorAll("[data-cancel]").forEach(function(b){
    b.addEventListener("click", function(){ cancelRes(this.getAttribute("data-cancel")); });
  });
}

/* ---------------- حجز جديد ---------------- */

function ensureModal(){
  if($("resModal")) return;
  var d = document.createElement("div");
  d.id = "resModal"; d.className = "modal-bg hidden";
  d.innerHTML = '<div class="modal" style="max-width:720px"><h3 id="resTitle">حجز جديد</h3><div id="resFormBody"></div>'
    + '<div class="actions"><button type="button" class="btn-green" id="resSave">حفظ الحجز</button>'
    + '<button type="button" class="btn-ghost" id="resClose">إلغاء</button></div></div>';
  document.body.appendChild(d);
  $("resClose").addEventListener("click", function(){ d.classList.add("hidden"); });
  $("resSave").addEventListener("click", saveNew);
}

function openNew(){
  ensureModal();
  NEW = { customer_name:"", customer_phone:"", days:7, deposit:0, notes:"", lines:[] };
  PICKQ = "";
  $("resTitle").textContent = "حجز جديد";
  $("resFormBody").innerHTML =
      '<div class="form-grid">'
    + '<div><label>اسم العميل</label><input id="resCust" placeholder="اسم العميل" /></div>'
    + '<div><label>تليفون العميل</label><input id="resPhone" dir="ltr" style="text-align:left" placeholder="01xxxxxxxxx" /></div>'
    + '<div><label>مدة الحجز (أيام)</label><input id="resDays" type="text" inputmode="numeric" value="7" /></div>'
    + '<div><label>العربون (ج)</label><input id="resDep" type="text" inputmode="decimal" value="0" /></div>'
    + '<div class="full"><label>ملاحظات</label><input id="resNotes" placeholder="اختياري" /></div>'
    + '</div>'
    + '<div class="setup-section"><h3 style="font-size:14px">الصنف المحجوز</h3>'
    + '<input id="resSearch" placeholder="ابحث بالاسم أو الباركود…" />'
    + '<div id="resPick" style="margin-top:8px"></div>'
    + '<div id="resLines" style="margin-top:8px"></div>'
    + '<div class="mini" style="margin-top:8px">المتغيّر المحجوز بيتشال من المتاح للبيع لحد ما يتحصّل أو يتلغي أو تنتهي المدة.</div></div>';
  renderLines(); renderPick();
  $("resSearch").addEventListener("input", function(){ PICKQ = normalizeDigits(this.value.trim()); renderPick(); });
  $("resModal").classList.remove("hidden");
}

function renderPick(){
  if(!$("resPick")) return;
  if(!PICKQ){ $("resPick").innerHTML = ""; return; }
  var groups = groupProducts(S.products);
  var hits = [];
  groups.forEach(function(g){
    if(String(g.name).indexOf(PICKQ)>=0 || String(g.brand||"").indexOf(PICKQ)>=0){
      g.variants.forEach(function(v){ if((v.stock_milli||0)>0) hits.push(v); });
    } else {
      g.variants.forEach(function(v){
        if(String(v.barcode||"").indexOf(PICKQ)>=0 && (v.stock_milli||0)>0) hits.push(v);
      });
    }
  });
  hits = hits.slice(0,12);
  $("resPick").innerHTML = hits.map(function(v){
    return '<button type="button" class="btn-ghost btn-sm" data-addv="'+esc(v.id)+'" style="margin:0 6px 6px 0">'
      + esc(v.name)+(v.size||v.color?' · '+esc([v.size,v.color].filter(Boolean).join(" / ")):'')
      + ' · متاح '+pieces(v.stock_milli)+'</button>';
  }).join("") || '<div class="mini">مفيش مقاس/لون متاح مطابق.</div>';
  document.querySelectorAll("[data-addv]").forEach(function(b){
    b.addEventListener("click", function(){
      var id = this.getAttribute("data-addv");
      var v = S.products.filter(function(p){ return p.id===id; })[0];
      if(!v) return;
      var ex = NEW.lines.filter(function(l){ return l.product_id===id; })[0];
      if(((ex?ex.qty:0)+1)*1000 > (v.stock_milli||0)){ toast("المخزون مش كافي في المتغيّر ده — المتاح "+pieces(v.stock_milli)); return; }
      if(ex){ ex.qty++; }
      else NEW.lines.push({ product_id:id, style_id:v.style_id||v.id, name:v.name, size:v.size||"", color:v.color||"", qty:1, price:v.sell_price||0 });
      $("resSearch").value=""; PICKQ=""; renderPick(); renderLines();
    });
  });
}

function renderLines(){
  if(!$("resLines")) return;
  if(!NEW.lines.length){ $("resLines").innerHTML = '<p class="mini">لسه مفيش أصناف.</p>'; return; }
  var total = 0;
  NEW.lines.forEach(function(l){ total += l.price * l.qty; });
  $("resLines").innerHTML = '<div class="table-wrap"><table class="matrix"><thead><tr><th class="rh">الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th><th></th></tr></thead><tbody>'
    + NEW.lines.map(function(l,i){
        return '<tr><td class="rh">'+esc(l.name)+(l.size||l.color?'<div class="mini">'+esc([l.size?"مقاس "+l.size:"",l.color||""].filter(Boolean).join(" • "))+'</div>':'')+'</td>'
          + '<td><input type="text" inputmode="numeric" value="'+l.qty+'" data-lqty="'+i+'" style="width:70px" /></td>'
          + '<td>'+fmtP(l.price)+'</td><td class="tot">'+fmtP(l.price*l.qty)+'</td>'
          + '<td><button type="button" class="btn-ghost btn-sm" data-ldel="'+i+'">حذف</button></td></tr>';
      }).join("")
    + '</tbody><tfoot><tr><td class="rh">الإجمالي</td><td colspan="4">'+fmtP(total)+'</td></tr></tfoot></table></div>';
  document.querySelectorAll("[data-lqty]").forEach(function(inp){
    inp.addEventListener("input", function(){
      var i = Number(this.getAttribute("data-lqty"));
      NEW.lines[i].qty = Math.max(1, parseIntNum(this.value)||1);
      renderLines();
    });
  });
  document.querySelectorAll("[data-ldel]").forEach(function(b){
    b.addEventListener("click", function(){ NEW.lines.splice(Number(this.getAttribute("data-ldel")),1); renderLines(); });
  });
}

var _resBusy = {};
async function saveNew(){
  if(_resBusy.save) return;
  _resBusy.save = true;
  var _btn = $("resSave"); if(_btn){ _btn.disabled = true; _btn.classList.add("busy"); }
  try{ await saveNewInner(); }
  catch(e){ toast((e && e.message) || "مقدرناش نحجز"); }
  finally{ _resBusy.save = false; if(_btn){ _btn.disabled = false; _btn.classList.remove("busy"); } }
}
async function saveNewInner(){
  if(!can("sell")) return toast("مالكش صلاحية البيع.");
  NEW.customer_name = ($("resCust").value||"").trim();
  NEW.customer_phone = ($("resPhone").value||"").trim();
  NEW.days = Math.min(90, Math.max(1, parseIntNum($("resDays").value)||7));
  NEW.deposit = parseMoney($("resDep").value);
  NEW.notes = ($("resNotes").value||"").trim();
  if(!NEW.lines.length) return toast("ضيف صنف واحد على الأقل.");
  var total = NEW.lines.reduce(function(a,l){ return a + l.price*l.qty; },0);
  if(NEW.deposit > total) return toast("العربون أكبر من إجمالي الحجز.");
  if(NEW.deposit > 0 && !S.shift) return toast("العربون بيتحسب نقدي في درج الوردية — افتح وردية الأول.");
  var now = new Date();
  var exp = new Date(now.getTime() + NEW.days*86400000);
  var rec = { id:uid(), store_id:S.store.id, code:codeOf(), customer_name:NEW.customer_name || "عميل",
    customer_phone:NEW.customer_phone, items:NEW.lines.slice(), total:total, deposit:NEW.deposit,
    notes:NEW.notes, status:"active", created_at:now.toISOString(), expires_at:exp.toISOString(),
    by:(S.user?S.user.name:""), updated_at:now.toISOString() };
  try{
    await idbTx(["products","reservations","audit","customer_ledger"], "readwrite", async function(t){
      for(var i=0;i<rec.items.length;i++){
        var it = rec.items[i];
        var p = await new Promise(function(res){ var rq=t.objectStore("products").get(it.product_id); rq.onsuccess=function(){res(rq.result);}; rq.onerror=function(){res(null);}; });
        if(!p) throw new Error("الصنف مش موجود: "+it.name);
        if((p.stock_milli||0) < it.qty*1000) throw new Error("المخزون مش كافي في "+it.name+" — المتاح "+pieces(p.stock_milli));
        p.stock_milli = (p.stock_milli||0) - it.qty*1000;
        p.updated_at = now.toISOString();
        t.objectStore("products").put(p);
      }
      t.objectStore("reservations").put(rec);
      if(rec.deposit > 0){
        /* العربون نقدي بيدخل درج الوردية اللي اتاخد فيها، ومش بيتحسب تاني وقت التحصيل */
        t.objectStore("customer_ledger").put({ id:"resdep_"+rec.id, store_id:S.store.id, customer_id:rec.customer_id||null,
          kind:"payment", amount:-rec.deposit, method:"cash", note:"عربون حجز "+rec.code,
          user_name:S.user?S.user.name:"", shift_id:S.shift?S.shift.id:null, created_at:now.toISOString() });
      }
      auditRecord(t, "reservation", "حجز "+rec.code+" — "+rec.items.length+" صنف — عربون "+fmtPnum(rec.deposit), "reservation:"+rec.id);
    });
  }catch(err){ toast(err.message||"مقدرناش نحجز"); return; }
  try{ var _c = await import("../cloud.js"); await _c.enqueue("reservation", rec); }catch(e){}
  $("resModal").classList.add("hidden");
  await loadProducts(); renderCats(); renderProducts(); renderCart();
  await renderReservations();
  toast("اتسجل الحجز "+rec.code+" — عربون "+fmtP(rec.deposit));
}

/* ---------------- تحصيل ---------------- */

function openCollect(id){
  var r = LIST.filter(function(x){ return x.id===id; })[0];
  if(!r) return;
  if(!S.shift) return toast("افتح وردية الأول عشان التحصيل يتسجل في الدرج.");
  var due = (r.total||0) - (r.deposit||0);
  var modal = document.createElement("div");
  modal.className = "modal-bg";
  modal.innerHTML = '<div class="modal" style="max-width:520px"><h3>تحصيل الحجز '+esc(r.code)+'</h3>'
    + '<div class="stat-line"><span>إجمالي الحجز</span><b>'+fmtP(r.total||0)+'</b></div>'
    + '<div class="stat-line"><span>العربون المدفوع</span><b>'+fmtP(r.deposit||0)+'</b></div>'
    + '<div class="stat-line"><span>المتبقي</span><b style="color:var(--green)">'+fmtP(due)+'</b></div>'
    + '<div class="field" style="margin-top:12px"><label>طريقة دفع المتبقي</label><select id="colPay">'
    + '<option value="cash">نقدي</option><option value="card">شبكة / كارت</option><option value="visa">فيزا</option><option value="wallet">محفظة</option></select></div>'
    + '<div class="actions"><button type="button" class="btn-green" id="colOk">تأكيد التحصيل وإنشاء الفاتورة</button>'
    + '<button type="button" class="btn-ghost" id="colNo">إلغاء</button></div></div>';
  document.body.appendChild(modal);
  modal.querySelector("#colNo").addEventListener("click", function(){ modal.remove(); });
  modal.querySelector("#colOk").addEventListener("click", async function(){
    if(this.disabled || _resBusy["col:"+r.id]) return;
    this.disabled = true; this.classList.add("busy");
    _resBusy["col:"+r.id] = true;
    try{ await collect(r, modal.querySelector("#colPay").value, modal); }
    finally{ _resBusy["col:"+r.id] = false; }
  });
}

async function collect(r, payMethod, modal){
  var now = new Date().toISOString();
  var reg = String(S.store.register_id||"1");
  var lines = (r.items||[]).map(function(it){
    return { product_id:it.product_id, name:it.name + (it.size||it.color ? " — "+[it.size?"مقاس "+it.size:"",it.color||""].filter(Boolean).join(" • ") : ""),
      unit:"piece", factor:1, milli:it.qty*1000, unit_price:it.price, line_total:it.price*it.qty };
  });
  var tot = calcTotals(lines.map(function(l){ return { unit_price:l.unit_price, milli:l.milli }; }), 0, 0, 0);
  var saleId = uid(), invoiceNo = 0;
  try{
    await idbTx(["sales","sale_items","counters","reservations","audit"], "readwrite", async function(t){
      var cKey = S.store.id+":"+reg;
      var c = await new Promise(function(res){ var rq=t.objectStore("counters").get(cKey); rq.onsuccess=function(){res(rq.result);}; rq.onerror=function(){res(null);}; });
      invoiceNo = c ? c.next : (S.store.invoice_start||1001);
      t.objectStore("counters").put(Object.assign({}, c||{}, { key:cKey, next:invoiceNo+1 }));
      var _dueNow = Math.max(0, tot.total - (r.deposit||0));
      var sale = { id:saleId, store_id:S.store.id, register_id:reg, invoice_no:invoiceNo, type:"sale",
        ref_invoice_id:null, shift_id:S.shift.id, cashier_id:S.user.id, cashier_name:S.user.name,
        pay_method:payMethod, payments:(_dueNow > 0 ? [{ method:payMethod, amount:_dueNow }] : []),
        subtotal:tot.subtotal, discount:0, vat:tot.vat, vat_bp:Math.round((S.store.vat_bp!=null?S.store.vat_bp:1400)),
        vat_mode:(S.store.vat_mode||"included"), total:tot.total, paid:_dueNow, change:0,
        created_at:now, void:false, synced:false, inv_disc:0, promo_disc:0,
        customer_id:r.customer_id||null, customer_name:r.customer_name||"",
        reservation_id:r.id, reservation_code:r.code, deposit_applied:r.deposit||0, credit_amount:0 };
      t.objectStore("sales").put(sale);
      lines.forEach(function(l){
        t.objectStore("sale_items").put({ id:uid(), sale_id:saleId, store_id:S.store.id, product_id:l.product_id,
          name:l.name, unit:l.unit, factor:l.factor, milli:l.milli, unit_price:l.unit_price, line_total:l.line_total,
          discount:0, promo:null, override:false });
      });
      var rec = Object.assign({}, r, { status:"collected", collected_at:now, sale_id:saleId, updated_at:now });
      t.objectStore("reservations").put(rec);
      auditRecord(t, "reservation", "تحصيل حجز "+r.code+" — فاتورة "+invoiceNo+" — "+fmtPnum(tot.total), "reservation:"+r.id);
    });
  }catch(err){ toast(err.message||"مقدرناش نخصل الحجز"); if(modal) modal.remove(); return; }
  try{
    var _c = await import("../cloud.js");
    var _rec = (await dbAll("reservations")).filter(function(x){ return x.id===r.id; })[0];
    if(_rec) await _c.enqueue("reservation", _rec);
    var _sale = (await dbAll("sales")).filter(function(x){ return x.id===saleId; })[0];
    if(_sale) await _c.enqueue("sale", _sale, lines.map(function(l){ return { sale_id:saleId, variant_id:l.product_id, name:l.name, milli:l.milli, unit_price:l.unit_price, line_total:l.line_total }; }));
  }catch(e){}
  if(modal) modal.remove();
  await renderReservations();
  toast("اتحصّل الحجز "+r.code+" — فاتورة رقم "+fmtN(invoiceNo)+" — المتبقي المدفوع "+fmtP(Math.max(0,tot.total-(r.deposit||0)))+(r.deposit?" (العربون "+fmtP(r.deposit)+" محسوب)":""));
}

/* ---------------- إلغاء ---------------- */

async function cancelRes(id){
  if(_resBusy["can:"+id]) return;
  var r = LIST.filter(function(x){ return x.id===id; })[0];
  if(!r) return;
  _resBusy["can:"+id] = true;
  try{ await cancelResInner(r); }
  finally{ _resBusy["can:"+id] = false; }
}
async function cancelResInner(r){
  if(!window.confirm("إلغاء الحجز "+r.code+"؟ المخزون هيرجع للمتاح للبيع.")) return;
  var now = new Date().toISOString();
  try{
    await idbTx(["products","reservations","audit","customer_ledger"], "readwrite", async function(t){
      if((r.deposit||0) > 0){
        t.objectStore("customer_ledger").put({ id:"resref_"+r.id, store_id:S.store.id, customer_id:r.customer_id||null,
          kind:"refund", amount:(r.deposit||0), method:"cash", note:"رد عربون حجز "+r.code,
          user_name:S.user?S.user.name:"", shift_id:S.shift?S.shift.id:null, created_at:now });
      }
      for(var i=0;i<(r.items||[]).length;i++){
        var it = r.items[i];
        var p = await new Promise(function(res){ var rq=t.objectStore("products").get(it.product_id); rq.onsuccess=function(){res(rq.result);}; rq.onerror=function(){res(null);}; });
        if(p){ p.stock_milli = (p.stock_milli||0) + it.qty*1000; p.updated_at = now; t.objectStore("products").put(p); }
      }
      t.objectStore("reservations").put(Object.assign({}, r, { status:"cancelled", updated_at:now }));
      auditRecord(t, "reservation", "إلغاء حجز "+r.code+" — رجع المخزون", "reservation:"+r.id);
    });
  }catch(err){ toast(err.message||"مقدرناش نلغي"); return; }
  await loadProducts(); renderCats(); renderProducts(); renderCart();
  await renderReservations();
  toast("اتلغى الحجز "+r.code+" ورجع المخزون"+((r.deposit||0)>0 ? " — اتسجل رد عربون "+fmtP(r.deposit)+" نقدي في الوردية" : ""));
}

function wire(){
  if(!$("resNewBtn")) return;
  $("resNewBtn").addEventListener("click", openNew);
  $("resSearch").addEventListener("input", function(){ renderReservations(); });
  $("resStatus").addEventListener("change", function(){ renderReservations(); });
}
wire();
