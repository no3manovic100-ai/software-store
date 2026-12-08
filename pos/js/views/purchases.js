import { flushOutbox, isCloud, loadProducts, sbRpc } from "../api.js";
import { S, can } from "../config.js";
import { $, esc, fmtP, fmtPnum, parseMoney, parseQty, qtyLabel, toast, uid } from "../util.js";
import { prodById } from "./cashier.js";


/* ===================== المشتريات ===================== */

var SUP = [], POS = [];
var poLines = [];
var recLines = [];
var recPO = null;
var recOp = null;

function online(){ return isCloud() && !!S.sbToken && navigator.onLine; }
function note(m){ $("purNote").innerHTML = m ? '<div class="notice">'+esc(m)+'</div>' : ""; }

async function loadSuppliers(){
  SUP = (await sbRpc("pos_suppliers_list", { p_token:S.sbToken })) || [];
  var opts = SUP.filter(function(s){ return s.active!==false; }).map(function(s){
    return '<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>';
  }).join("");
  $("poSupplier").innerHTML = opts;
  $("recSupplier").innerHTML = opts;
}

async function loadPOs(){
  POS = (await sbRpc("pos_po_list", { p_token:S.sbToken })) || [];
  $("poBody").innerHTML = POS.map(function(o){
    return '<tr><td>'+fmtPnum(o.po_no)+'</td><td>'+esc(o.supplier_name)+'</td>'
      + '<td>'+(o.status==="received"?'<span class="badge ok">مستلم</span>':(o.status==="cancelled"?'<span class="badge low">ملغي</span>':'<span class="badge warn">مسودة</span>'))+'</td>'
      + '<td>'+fmtP(o.expected_total)+'</td><td>'+String(o.created_at).slice(0,10)+'</td>'
      + '<td>'+(o.status==="draft"?'<button class="btn-green btn-sm" data-receive="'+esc(o.id)+'">استلام</button>':'—')+'</td></tr>';
  }).join("") || '<tr><td colspan="6" class="empty-note">مفيش أوامر شراء لسه.</td></tr>';

  document.querySelectorAll("[data-receive]").forEach(function(b){
    b.addEventListener("click", function(){ startReceive(this.getAttribute("data-receive")); });
  });
}


/* ---- أمر شراء جديد ---- */

function renderPoPick(){
  var q = ($("poSearch").value||"").trim();
  if(!q){ $("poPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){
    return p.name.indexOf(q)>=0 || String(p.barcode||"").indexOf(q)>=0;
  }).slice(0,8);
  $("poPick").innerHTML = hits.map(function(p){
    return '<button type="button" class="btn-ghost btn-sm" data-popick="'+esc(p.id)+'" style="margin:0 6px 6px 0">'
      + esc(p.name) + ' · متاح ' + qtyLabel(p.stock_milli||0,p.unit) + '</button>';
  }).join("") || '<div class="mini">مفيش أصناف مطابقة.</div>';
  document.querySelectorAll("[data-popick]").forEach(function(b){
    b.addEventListener("click", function(){
      var p = prodById(this.getAttribute("data-popick"));
      if(!p) return;
      var ex = poLines.filter(function(l){ return l.product_id===p.id; })[0];
      if(ex) ex.milli += 1000;
      else poLines.push({ product_id:p.id, name:p.name, unit:p.unit, factor:p.factor||1, milli:1000,
                          expected_cost: p.buy_price||0 });
      $("poSearch").value=""; renderPoLines();
    });
  });
}

function renderPoLines(){
  $("poLines").innerHTML = poLines.map(function(l,i){
    return '<tr><td>'+esc(l.name)+'</td>'
      + '<td><input type="number" min="0" step="'+(l.unit==="kg"?"0.001":"1")+'" value="'+(l.milli/1000)+'" data-poqty="'+i+'" dir="ltr" style="width:90px"></td>'
      + '<td><input type="number" min="0" step="0.25" value="'+(l.expected_cost/100)+'" data-pocost="'+i+'" dir="ltr" style="width:100px"></td>'
      + '<td>'+fmtP(Math.round(l.expected_cost*l.milli/1000))+'</td>'
      + '<td><button type="button" class="btn-ghost btn-sm" data-podel="'+i+'">حذف</button></td></tr>';
  }).join("") || '<tr><td colspan="5" class="empty-note">ضيف أصناف من البحث فوق.</td></tr>';

  document.querySelectorAll("[data-poqty]").forEach(function(inp){
    inp.addEventListener("input", function(){
      var i = Number(this.getAttribute("data-poqty"));
      var m = parseQty(this.value);
      if(m<=0){ poLines.splice(i,1); renderPoLines(); return; }
      poLines[i].milli = m; renderPoLines();
    });
  });
  document.querySelectorAll("[data-pocost]").forEach(function(inp){
    inp.addEventListener("input", function(){
      var i = Number(this.getAttribute("data-pocost"));
      poLines[i].expected_cost = parseMoney(this.value);
      renderPoLines();
    });
  });
  document.querySelectorAll("[data-podel]").forEach(function(b){
    b.addEventListener("click", function(){ poLines.splice(Number(this.getAttribute("data-podel")),1); renderPoLines(); });
  });
  var total = 0;
  poLines.forEach(function(l){ total += Math.round(l.expected_cost*l.milli/1000); });
  $("poTotal").textContent = fmtP(total);
}

$("poSearch").addEventListener("input", renderPoPick);

$("poSave").addEventListener("click", async function(){
  if(!online()) return toast("أوامر الشراء بتحتاج اتصال بالإنترنت.");
  if(!$("poSupplier").value) return toast("اختار المورد");
  if(!poLines.length) return toast("ضيف صنف واحد على الأقل");
  try{
    var r = await sbRpc("pos_po_save", { p_token:S.sbToken, p_payload:{
      supplier_id: $("poSupplier").value, notes: $("poNotes").value.trim() || null,
      lines: poLines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit,
        factor:l.factor, milli:l.milli, expected_cost:l.expected_cost }; }) } });
    toast("اتحفظ أمر الشراء رقم "+fmtPnum(r.po_no)+" — مسودة");
    poLines = []; $("poNotes").value=""; renderPoLines();
    await loadPOs();
  } catch(e){ toast("مقدرناش: "+(e.message||e)); }
});


/* ---- استلام بضاعة ---- */

async function startReceive(poId){
  if(!online()) return toast("الاستلام بيحتاج اتصال.");
  var po = POS.filter(function(o){ return o.id===poId; })[0];
  if(!po) return;
  recPO = po;
  recOp = uid();
  recLines = await fetchPoLines(poId);
  $("recPanel").classList.remove("hidden");
  $("recTitle").textContent = "استلام أمر شراء رقم " + fmtPnum(po.po_no) + " — " + po.supplier_name;
  renderRecLines();
}

async function fetchPoLines(poId){
  // أمر الشراء بيترجع من قائمة أوامر الشراء بلا سطور؛ بنقرأها من RPC التفاصيل لو متاحة
  try{
    var r = await sbRpc("pos_po_detail", { p_token:S.sbToken, p_po:poId });
    return (r.lines||[]).map(function(l){
      return { product_id:l.product_id, name:l.name, unit:l.unit, factor:l.factor,
               milli:l.milli, unit_cost:l.expected_cost };
    });
  } catch(e){ return []; }
}

function renderRecLines(){
  $("recLines").innerHTML = recLines.map(function(l,i){
    return '<tr><td>'+esc(l.name)+'</td>'
      + '<td><input type="number" min="0" step="'+(l.unit==="kg"?"0.001":"1")+'" value="'+(l.milli/1000)+'" data-recqty="'+i+'" dir="ltr" style="width:90px"></td>'
      + '<td><input type="number" min="0" step="0.25" value="'+(l.unit_cost/100)+'" data-reccost="'+i+'" dir="ltr" style="width:100px"></td>'
      + '<td><input type="date" value="'+(l.expiry||"")+'" data-recexp="'+i+'" style="width:140px"></td>'
      + '<td>'+fmtP(Math.round(l.unit_cost*l.milli/1000))+'</td></tr>';
  }).join("") || '<tr><td colspan="4" class="empty-note">مفيش سطور في أمر الشراء.</td></tr>';

  document.querySelectorAll("[data-recqty]").forEach(function(inp){
    inp.addEventListener("input", function(){
      var i = Number(this.getAttribute("data-recqty"));
      recLines[i].milli = parseQty(this.value); renderRecLines();
    });
  });
  document.querySelectorAll("[data-reccost]").forEach(function(inp){
    inp.addEventListener("input", function(){
      var i = Number(this.getAttribute("data-reccost"));
      recLines[i].unit_cost = parseMoney(this.value); renderRecLines();
    });
  });
  document.querySelectorAll("[data-recexp]").forEach(function(inp){
    inp.addEventListener("change", function(){
      recLines[Number(this.getAttribute("data-recexp"))].expiry = this.value || null;
    });
  });
  var total = 0;
  recLines.forEach(function(l){ total += Math.round(l.unit_cost*l.milli/1000); });
  $("recTotal").textContent = fmtP(total);
}

$("recCancel").addEventListener("click", function(){ $("recPanel").classList.add("hidden"); recPO=null; recLines=[]; });

$("recConfirm").addEventListener("click", async function(){
  if(!recPO) return;
  var _b = this; if(_b.disabled) return; _b.disabled = true;
  try{
    var r = await sbRpc("pos_receive_v2", { p_token:S.sbToken, p_payload:{
      pay_mode: ($("recPay") ? $("recPay").value : "credit"), op_id: recOp || uid(),
      supplier_id: recPO.supplier_id, po_id: recPO.id,
      lines: recLines.filter(function(l){ return l.milli>0; }).map(function(l){
        return { product_id:l.product_id, name:l.name, unit:l.unit, factor:l.factor,
                 milli:l.milli, unit_cost:l.unit_cost, expiry:l.expiry||null }; }) } });
    toast(r.duplicate ? "الاستلام ده اتسجل قبل كده — مفيش استلام مكرر." : "اتسجل الاستلام رقم "+fmtPnum(r.receipt_no)+" — تكلفة "+fmtP(r.total_cost)+(r.supplier_balance!=null?" · رصيد المورد "+fmtP(r.supplier_balance):""));
    $("recPanel").classList.add("hidden"); recPO=null; recLines=[];
    await loadProducts();
    await loadPOs();
  } catch(e){ toast("مقدرناش نستلم: "+(e.message||e)); }
  finally{ _b.disabled = false; }
});


/* ---- استلام مباشر ---- */

var dirLines = [];

function renderDirLines(){
  $("dirLines").innerHTML = dirLines.map(function(l,i){
    return '<tr><td>'+esc(l.name)+'</td>'
      + '<td><input type="number" min="0" step="'+(l.unit==="kg"?"0.001":"1")+'" value="'+(l.milli/1000)+'" data-dirqty="'+i+'" dir="ltr" style="width:90px"></td>'
      + '<td><input type="number" min="0" step="0.25" value="'+(l.unit_cost/100)+'" data-dircost="'+i+'" dir="ltr" style="width:100px"></td>'
      + '<td><input type="date" value="'+(l.expiry||"")+'" data-direxp="'+i+'" style="width:140px"></td>'
      + '<td><button type="button" class="btn-ghost btn-sm" data-dirdel="'+i+'">حذف</button></td></tr>';
  }).join("") || '<tr><td colspan="4" class="empty-note">ضيف أصناف من البحث.</td></tr>';
  document.querySelectorAll("[data-dirqty]").forEach(function(inp){
    inp.addEventListener("input", function(){ dirLines[Number(this.getAttribute("data-dirqty"))].milli = parseQty(this.value); renderDirLines(); });
  });
  document.querySelectorAll("[data-dircost]").forEach(function(inp){
    inp.addEventListener("input", function(){ dirLines[Number(this.getAttribute("data-dircost"))].unit_cost = parseMoney(this.value); renderDirLines(); });
  });
  document.querySelectorAll("[data-direxp]").forEach(function(inp){
    inp.addEventListener("change", function(){ dirLines[Number(this.getAttribute("data-direxp"))].expiry = this.value || null; });
  });
  document.querySelectorAll("[data-dirdel]").forEach(function(b){
    b.addEventListener("click", function(){ dirLines.splice(Number(this.getAttribute("data-dirdel")),1); renderDirLines(); });
  });
}

$("dirSearch").addEventListener("input", function(){
  var q = (this.value||"").trim();
  if(!q){ $("dirPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){ return p.name.indexOf(q)>=0 || String(p.barcode||"").indexOf(q)>=0; }).slice(0,8);
  $("dirPick").innerHTML = hits.map(function(p){
    return '<button type="button" class="btn-ghost btn-sm" data-dirpick="'+esc(p.id)+'" style="margin:0 6px 6px 0">'+esc(p.name)+'</button>';
  }).join("") || '<div class="mini">مفيش أصناف مطابقة.</div>';
  document.querySelectorAll("[data-dirpick]").forEach(function(b){
    b.addEventListener("click", function(){
      var p = prodById(this.getAttribute("data-dirpick"));
      if(!p) return;
      dirLines.push({ product_id:p.id, name:p.name, unit:p.unit, factor:p.factor||1, milli:1000, unit_cost:p.buy_price||0 });
      $("dirSearch").value=""; $("dirPick").innerHTML=""; renderDirLines();
    });
  });
});

$("dirConfirm").addEventListener("click", async function(){
  if(!online()) return toast("الاستلام بيحتاج اتصال.");
  if(!$("recSupplier").value) return toast("اختار المورد");
  if(!dirLines.length) return toast("ضيف صنف واحد على الأقل");
  var _d = this; if(_d.disabled) return; _d.disabled = true;
  var dirOp = uid();
  try{
    var r = await sbRpc("pos_receive_v2", { p_token:S.sbToken, p_payload:{
      pay_mode: ($("recDirPay") ? $("recDirPay").value : "credit"), op_id: dirOp,
      supplier_id: $("recSupplier").value,
      lines: dirLines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit,
        factor:l.factor, milli:l.milli, unit_cost:l.unit_cost, expiry:l.expiry||null }; }) } });
    toast(r.duplicate ? "الاستلام ده اتسجل قبل كده — مفيش استلام مكرر." : "اتسجل استلام مباشر رقم "+fmtPnum(r.receipt_no)+" — "+fmtP(r.total_cost)+(r.supplier_balance!=null?" · رصيد المورد "+fmtP(r.supplier_balance):""));
    dirLines = []; renderDirLines();
    await loadProducts();
    await loadPOs();
  } catch(e){ toast("مقدرناش: "+(e.message||e)); }
  finally{ _d.disabled = false; }
});


async function renderPurchasesView(){
  if(!can("purchase_manage")){
    note("مالكش صلاحية المشتريات.");
    $("poBody").innerHTML = '<tr><td colspan="6" class="empty-note">—</td></tr>';
    return;
  }
  if(!online()){
    note("المشتريات بتحتاج اتصال بالإنترنت.");
    $("poBody").innerHTML = '<tr><td colspan="6" class="empty-note">مفيش اتصال.</td></tr>';
    return;
  }
  note("");
  try{
    await loadSuppliers();
    await loadPOs();
    renderPoLines();
    renderDirLines();
  } catch(e){ note("مقدرناش نجيب البيانات: "+(e.message||e)); }
}

export { renderPurchasesView };
