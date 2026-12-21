import { isCloud, loadProducts, sbRpc } from "../api.js";
import { S, can } from "../config.js";
import { $, esc, fmtP, fmtPnum, isoDay, parseQty, qtyLabel, searchMatch, toast } from "../util.js";
import { prodById, renderProducts } from "./cashier.js";


/* ===================== حركة المخزون ===================== */

var MOVES = [], BATCHES = [], TRS = [], EXP = null;
var picked = null;
var trLines = [];

function online(){ return isCloud() && !!S.sbToken && navigator.onLine; }
function note(m){ $("stkNote").innerHTML = m ? '<div class="notice">'+esc(m)+'</div>' : ""; }

function renderPick(){
  var q = ($("stkSearch").value||"").trim();
  if(!q){ $("stkPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){
    return searchMatch(q, p.name, p.barcode, p.code, p.size, p.color, p.brand);
  }).slice(0,8);
  $("stkPick").innerHTML = hits.map(function(p){
    return '<button type="button" class="btn-ghost btn-sm" data-stkpick="'+esc(p.id)+'" style="margin:0 6px 6px 0">'
      + esc(p.name) + ' · متاح ' + qtyLabel(p.stock_milli||0,p.unit) + '</button>';
  }).join("") || '<div class="mini">مفيش أصناف مطابقة.</div>';
  document.querySelectorAll("[data-stkpick]").forEach(function(b){
    b.addEventListener("click", function(){ selectProduct(this.getAttribute("data-stkpick")); });
  });
}

async function selectProduct(id){
  var p = prodById(id);
  if(!p) return;
  picked = p;
  $("stkSearch").value = "";
  $("stkPick").innerHTML = "";
  $("stkPicked").innerHTML = '<div class="chip">الصنف: <b>'+esc(p.name)+'</b> · المتاح '+qtyLabel(p.stock_milli||0,p.unit)+'</div>';
  await loadBatches(id);
}

async function loadBatches(pid){
  if(!online()){ BATCHES = []; renderBatches(); return; }
  try{
    BATCHES = (await sbRpc("pos_stock_batches", { p_token:S.sbToken, p_product:pid })) || [];
  } catch(e){ BATCHES = []; }
  renderBatches();
}

function renderBatches(){
  $("stkBatches").innerHTML = BATCHES.map(function(b){
    var exp = b.expiry ? String(b.expiry).slice(0,10) : "—";
    var late = b.expiry && new Date(b.expiry) < new Date(isoDay(new Date()));
    return '<tr><td>'+esc(b.batch_no||"—")+'</td><td dir="ltr">'+exp+'</td>'
      + '<td>'+qtyLabel(b.qty_milli,"piece")+'</td><td>'+fmtP(b.unit_cost)+'</td>'
      + '<td>'+(late?'<span class="badge low">منتهي</span>':'')+'</td></tr>';
  }).join("") || '<tr><td colspan="5" class="empty-note">اختار صنف لعرض التشغيلات.</td></tr>';
}

$("stkSearch").addEventListener("input", renderPick);

$("stkMoveForm").addEventListener("submit", async function(e){
  e.preventDefault();
  if(!online()) return toast("حركة المخزون بتحتاج اتصال بالإنترنت.");
  if(!picked) return toast("اختار الصنف الأول");
  var kind = $("stkKind").value;
  var milli = parseQty($("stkQty").value);
  if(milli<=0) return toast("اكتب كمية صحيحة");
  var reason = $("stkReason").value.trim();
  if((kind==="waste"||kind==="adjust_out") && !reason) return toast("لازم تكتب السبب");
  try{
    var r = await sbRpc("pos_stock_move", { p_token:S.sbToken, p_payload:{
      product_id: picked.id, kind: kind, milli: milli, reason: reason || null,
      note: $("stkNoteField").value.trim() || null } });
    toast("اتسجلت الحركة — الرصيد بقى "+qtyLabel(r.stock_milli, picked.unit));
    $("stkQty").value=""; $("stkReason").value=""; $("stkNoteField").value="";
    await loadProducts(); renderProducts();
    await selectProduct(picked.id);
    await loadMoves();
  } catch(err){ toast("مقدرناش: "+(err.message||err)); }
});

async function loadMoves(){
  if(!online()){ MOVES=[]; renderMoves(); return; }
  var from = $("stkFrom").value || isoDay(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  var to = $("stkTo").value || isoDay(new Date());
  try{ MOVES = (await sbRpc("pos_moves_list", { p_token:S.sbToken, p_from:from, p_to:to })) || []; }
  catch(e){ MOVES = []; }
  renderMoves();
}

function kindName(k){
  return {adjust_in:"إضافة", adjust_out:"خصم", waste:"هالك", count:"جرد", transfer_out:"تحويل خارج",
          transfer_in:"تحويل داخل", expiry:"انتهاء صلاحية", sale:"بيع", return:"مرتجع"}[k] || k;
}

function renderMoves(){
  $("stkMoves").innerHTML = MOVES.map(function(m){
    return '<tr><td>'+String(m.created_at).slice(0,10)+'</td><td>'+esc(kindName(m.kind))+'</td>'
      + '<td>'+esc(m.product)+'</td><td>'+qtyLabel(m.qty_milli,"piece")+'</td>'
      + '<td>'+esc(m.reason||"—")+'</td><td>'+esc(m.user_name||"—")+'</td></tr>';
  }).join("") || '<tr><td colspan="6" class="empty-note">مفيش حركات في الفترة دي.</td></tr>';
}

$("stkRun").addEventListener("click", loadMoves);


/* ---- تقرير الصلاحية ---- */

async function loadExpiry(){
  if(!online()){ EXP=null; renderExpiry(); return; }
  try{ EXP = await sbRpc("pos_report_expiry", { p_token:S.sbToken, p_days:Number($("expDays").value)||30 }); }
  catch(e){ EXP = null; }
  renderExpiry();
}

function renderExpiry(){
  if(!EXP){
    $("expExpired").innerHTML = '<tr><td colspan="4" class="empty-note">محتاج اتصال.</td></tr>';
    $("expSoon").innerHTML = "";
    return;
  }
  var row = function(b){
    return '<tr><td>'+esc(b.product)+'</td><td>'+esc(b.batch_no||"—")+'</td>'
      + '<td dir="ltr">'+String(b.expiry||"—").slice(0,10)+'</td><td>'+qtyLabel(b.qty_milli,"piece")+'</td></tr>';
  };
  $("expExpired").innerHTML = (EXP.expired||[]).map(row).join("") || '<tr><td colspan="4" class="empty-note">مفيش منتهي.</td></tr>';
  $("expSoon").innerHTML = (EXP.soon||[]).map(row).join("") || '<tr><td colspan="4" class="empty-note">مفيش حاجة قريبة الانتهاء.</td></tr>';
}

$("expRun").addEventListener("click", loadExpiry);


/* ---- التحويلات ---- */

function renderTrLines(){
  $("trLines").innerHTML = trLines.map(function(l,i){
    return '<tr><td>'+esc(l.name)+'</td>'
      + '<td><input type="number" min="0" step="'+(l.unit==="kg"?"0.001":"1")+'" value="'+(l.milli/1000)+'" data-trqty="'+i+'" dir="ltr" style="width:90px"></td>'
      + '<td>'+qtyLabel(l.stock_milli,l.unit)+'</td>'
      + '<td><button type="button" class="btn-ghost btn-sm" data-trdel="'+i+'">حذف</button></td></tr>';
  }).join("") || '<tr><td colspan="4" class="empty-note">ضيف أصناف من البحث.</td></tr>';
  document.querySelectorAll("[data-trqty]").forEach(function(inp){
    inp.addEventListener("input", function(){
      var i = Number(this.getAttribute("data-trqty"));
      var m = parseQty(this.value);
      if(m<=0){ trLines.splice(i,1); renderTrLines(); return; }
      trLines[i].milli = m;
    });
  });
  document.querySelectorAll("[data-trdel]").forEach(function(b){
    b.addEventListener("click", function(){ trLines.splice(Number(this.getAttribute("data-trdel")),1); renderTrLines(); });
  });
}

$("trSearch").addEventListener("input", function(){
  var q = (this.value||"").trim();
  if(!q){ $("trPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){ return searchMatch(q, p.name, p.barcode, p.code, p.size, p.color, p.brand); }).slice(0,8);
  $("trPick").innerHTML = hits.map(function(p){
    return '<button type="button" class="btn-ghost btn-sm" data-trpick="'+esc(p.id)+'" style="margin:0 6px 6px 0">'
      + esc(p.name) + ' · متاح ' + qtyLabel(p.stock_milli||0,p.unit) + '</button>';
  }).join("") || '<div class="mini">مفيش أصناف مطابقة.</div>';
  document.querySelectorAll("[data-trpick]").forEach(function(b){
    b.addEventListener("click", function(){
      var p = prodById(this.getAttribute("data-trpick"));
      if(!p) return;
      trLines.push({ product_id:p.id, name:p.name, unit:p.unit, factor:p.factor||1, milli:1000,
                     unit_cost:p.buy_price||0, stock_milli:p.stock_milli||0 });
      $("trSearch").value=""; $("trPick").innerHTML=""; renderTrLines();
    });
  });
});

$("trSave").addEventListener("click", async function(){
  if(!online()) return toast("التحويلات بتحتاج اتصال.");
  var branch = $("trBranch").value.trim();
  if(!branch) return toast("اكتب اسم الفرع المستلم");
  if(!trLines.length) return toast("ضيف صنف واحد على الأقل");
  try{
    var r = await sbRpc("pos_transfer_save", { p_token:S.sbToken, p_payload:{
      to_branch: branch, notes: $("trNotes").value.trim() || null,
      lines: trLines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit,
        factor:l.factor, milli:l.milli, unit_cost:l.unit_cost }; }) } });
    toast("اتحفظ التحويل رقم "+fmtPnum(r.transfer_no)+" — مسودة. ابعته من الجدول تحت.");
    trLines = []; $("trNotes").value=""; renderTrLines();
    await loadTransfers();
  } catch(e){ toast("مقدرناش: "+(e.message||e)); }
});

async function loadTransfers(){
  if(!online()){ TRS=[]; renderTransfers(); return; }
  try{ TRS = (await sbRpc("pos_transfers_list", { p_token:S.sbToken })) || []; }
  catch(e){ TRS = []; }
  renderTransfers();
}

function renderTransfers(){
  $("trBody").innerHTML = TRS.map(function(t){
    return '<tr><td>'+fmtPnum(t.transfer_no)+'</td><td>'+esc(t.to_branch)+'</td>'
      + '<td>'+(t.status==="sent"?'<span class="badge ok">متبعت</span>':'<span class="badge warn">مسودة</span>')+'</td>'
      + '<td>'+fmtN0(t.lines)+'</td><td>'+String(t.created_at).slice(0,10)+'</td>'
      + '<td>'+(t.status==="draft"?'<button class="btn-green btn-sm" data-trsend="'+esc(t.id)+'">إرسال</button>':'—')+'</td></tr>';
  }).join("") || '<tr><td colspan="6" class="empty-note">مفيش تحويلات.</td></tr>';
  document.querySelectorAll("[data-trsend]").forEach(function(b){
    b.addEventListener("click", async function(){
      try{
        var r = await sbRpc("pos_transfer_send", { p_token:S.sbToken, p_transfer:this.getAttribute("data-trsend") });
        toast("اترسل التحويل "+fmtPnum(r.transfer_no)+" — خرج من المخزون بـ"+fmtP(r.total_cost));
        await loadProducts(); renderProducts(); await loadTransfers(); await loadMoves();
      } catch(e){ toast("مقدرناش نرسل: "+(e.message||e)); }
    });
  });
}

function fmtN0(n){ return String(n||0); }


async function renderStockView(){
  if(!can("inventory_edit")){
    note("مالكش صلاحية حركة المخزون.");
    return;
  }
  if(!online()){
    note("حركة المخزون والتشغيلات والتحويلات بتحتاج اتصال بالإنترنت.");
    return;
  }
  note("");
  renderBatches();
  await loadMoves();
  await loadExpiry();
  await loadTransfers();
  renderTrLines();
}

export { renderStockView };
