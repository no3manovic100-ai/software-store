import { isCloud, loadProducts, sbRpc } from "../api.js";
import { S, can } from "../config.js";
import { $, PAGE_SIZE, ensureSections, esc, fmtP, fmtPnum, isoDay, pageState, paintPaged, parseQty, plainQtyInput, qtyLabel, toast } from "../util.js";
import { prodById, renderProducts } from "./cashier.js";


/* ===================== حركة المخزون ===================== */

var MOVES = [], BATCHES = [], TRS = [], EXP = null;
var picked = null; var stkLines=[];
var movesPage = pageState(), trPage = pageState(), batchPage = pageState();
var trLines = [];

function online(){ return isCloud() && !!S.sbToken && navigator.onLine; }
function note(m){ $("stkNote").innerHTML = m ? '<div class="notice">'+esc(m)+'</div>' : ""; }

/* أقسام الشاشة: تسجيل حركة / سجل الحركات، قسم واحد باين والاختيار
   بيتفتكر على الجهاز. الكروت الثابتة في index.html بتتنقل لقسمها أول
   مرة (زي الإعدادات): نموذج الحركة والتشغيلات والتحويل لفرع تاني مع
   «تسجيل حركة»، وجدول السجل مع «سجل الحركات». */
var stkSections = null;
function ensureStockLayout(){
  var host = $("view-inventory");
  if(!host) return;
  var navBtns = host.querySelectorAll("[data-secbtn]");
  function pane(id){ return document.getElementById("invSec-"+id); }
  function moveCard(elId, secId){
    var el=$(elId); if(!el) return;
    var card=el.closest(".card")||el; card.style.maxWidth="100%";
    var target=pane(secId); if(target && card.parentNode!==target) target.appendChild(card);
  }
  moveCard("stkMoveForm","stkregister");
  moveCard("stkBatches","stkregister");
  moveCard("stkMoves","stklog");
}

/* كمية حركة المخزون بالقطع بس (حتى للأصناف اللي بتتوزن): عدد صحيح،
   من غير أسهم ولا تغيير بالسكرول، والافتراضي قطعة واحدة. */
function setupStkQty(){
  var el = $("stkQty");
  if(!el) return;
  el.setAttribute("step", "1");
  el.setAttribute("min", "1");
  if(!el.dataset.plainQty){ el.dataset.plainQty = "1"; plainQtyInput(el); }
  var lab = document.querySelector('label[for="stkQty"]');
  if(lab) lab.textContent = "الكمية (بالقطع)";
  if(!String(el.value || "").trim()) el.value = "1";
}

/* بيرجع عدد القطع أو null لو المدخل مش عدد صحيح أكبر من صفر
   (بيقبل الأرقام العربية ٠١٢٣ كمان). */
function parsePieces(v){
  var s = String(v == null ? "" : v).trim()
    .replace(/[٠-٩]/g, function(d){ return "٠١٢٣٤٥٦٧٨٩".indexOf(d); })
    .replace(/[۰-۹]/g, function(d){ return "۰۱۲۳۴۵۶۷۸۹".indexOf(d); });
  if(!/^\d+$/.test(s)) return null;
  var n = parseInt(s, 10);
  return n > 0 ? n : null;
}

function renderPick(){
  var q = ($("stkSearch").value||"").trim();
  if(!q){ $("stkPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){
    return p.name.indexOf(q)>=0 || String(p.barcode||"").indexOf(q)>=0;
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
  if(!stkLines.filter(function(l){return l.id===p.id;}).length)
    stkLines.push({id:p.id,name:p.name,unit:p.unit,stock_milli:p.stock_milli||0,qty:1,kind:"adjust_in",reason:""});
  renderStkLines();
  await loadBatches(id);
}

function renderStkLines(){
  var el=$("stkLines"); if(!el) return;
  el.innerHTML=stkLines.map(function(l,i){
    return '<tr><td><b>'+esc(l.name)+'</b></td><td>'+qtyLabel(l.stock_milli,l.unit)+'</td>'
    +'<td><input type="number" min="1" step="1" value="'+l.qty+'" data-stkqty="'+i+'" dir="ltr" style="width:80px"></td>'
    +'<td><select data-stkkind="'+i+'" style="width:auto"><option value="adjust_in"'+(l.kind==="adjust_in"?" selected":"")+'>إضافة للمخزون</option><option value="adjust_out"'+(l.kind==="adjust_out"?" selected":"")+'>خصم من المخزون</option><option value="waste"'+(l.kind==="waste"?" selected":"")+'>هالك</option><option value="count"'+(l.kind==="count"?" selected":"")+'>جرد (زيادة)</option></select></td>'
    +'<td><input value="'+esc(l.reason)+'" data-stkreason="'+i+'" placeholder="السبب" style="min-width:130px"></td>'
    +'<td><button type="button" class="btn-ghost btn-sm" data-stkdel="'+i+'">حذف</button></td></tr>';
  }).join("") || '<tr><td colspan="6" class="empty-note">ابحث بالاسم أو الباركود وضيف أصناف للحركة.</td></tr>';
  el.querySelectorAll("[data-stkqty]").forEach(function(x){x.addEventListener("input",function(){stkLines[+this.getAttribute("data-stkqty")].qty=this.value;});});
  el.querySelectorAll("[data-stkkind]").forEach(function(x){x.addEventListener("change",function(){stkLines[+this.getAttribute("data-stkkind")].kind=this.value;});});
  el.querySelectorAll("[data-stkreason]").forEach(function(x){x.addEventListener("input",function(){stkLines[+this.getAttribute("data-stkreason")].reason=this.value;});});
  el.querySelectorAll("[data-stkdel]").forEach(function(x){x.addEventListener("click",function(){stkLines.splice(+this.getAttribute("data-stkdel"),1);renderStkLines();});});
}
async function loadBatches(pid){
  batchPage.shown = PAGE_SIZE;
  if(!online()){ BATCHES = []; renderBatches(); return; }
  try{
    BATCHES = (await sbRpc("pos_stock_batches", { p_token:S.sbToken, p_product:pid })) || [];
  } catch(e){ BATCHES = []; }
  renderBatches();
}

function renderBatches(){
  paintPaged($("stkBatches"), BATCHES, function(b){
    return '<tr><td>'+esc(b.batch_no||"—")+'</td>'
      + '<td>'+qtyLabel(b.qty_milli,"piece")+'</td><td>'+fmtP(b.unit_cost)+'</td>'
      + '<td></td></tr>';
  }, { state:batchPage, colspan:4, unit:"تشغيلة", repaint:renderBatches,
       empty:'<tr><td colspan="4" class="empty-note">اختار صنف لعرض التشغيلات.</td></tr>' });
}

if($("stkSearch")) $("stkSearch").addEventListener("input", renderPick);

if($("stkMoveForm")) $("stkMoveForm").addEventListener("submit", async function(e){
  e.preventDefault();
  if(!online()) return toast("حركة المخزون بتحتاج اتصال بالإنترنت.");
  if(!stkLines.length) return toast("ضيف صنف واحد على الأقل");
  for(var i=0;i<stkLines.length;i++){
    if(parsePieces(stkLines[i].qty)===null) return toast("كمية "+stkLines[i].name+" لازم عدد صحيح أكبر من صفر");
    if((stkLines[i].kind==="waste"||stkLines[i].kind==="adjust_out") && !String(stkLines[i].reason||"").trim())
      return toast("لازم تكتب سبب "+stkLines[i].name);
  }
  var code;
  try{ code=(await sbRpc("pos_next_code",{p_token:S.sbToken,p_kind:"stock"})).code; }
  catch(err){ return toast("مقدرناش نجيب رقم الحركة من السيرفر: "+(err.message||err)); }
  try{
    for(var j=0;j<stkLines.length;j++){
      var l=stkLines[j];
      await sbRpc("pos_stock_move", { p_token:S.sbToken, p_payload:{
        product_id:l.id, kind:l.kind, milli:parsePieces(l.qty)*1000,
        reason:String(l.reason||"").trim()||null,
        note:code+(($("stkNoteField").value.trim())?" · "+$("stkNoteField").value.trim():"") } });
    }
    toast("اتسجلت حركة المخزون "+code+" ("+stkLines.length+" صنف)");
    stkLines=[]; renderStkLines(); $("stkNoteField").value="";
    await loadProducts(); renderProducts(); await loadMoves();
  }catch(err){ toast("مقدرناش: "+(err.message||err)); }
});

async function loadMoves(){
  movesPage.shown = PAGE_SIZE;
  if(!online()){ MOVES=[]; renderMoves(); return; }
  var per=($("stkPeriod")||{}).value||"month", now=new Date(), d0=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  var from=isoDay(new Date(now.getFullYear(),now.getMonth(),1)), to=isoDay(now);
  if(per==="today")from=to; else if(per==="yesterday"){from=isoDay(new Date(d0-86400000));to=from;}
  else if(per==="week")from=isoDay(new Date(d0-(d0.getDay()+1)%7*86400000));
  else if(per==="lastweek"){to=isoDay(new Date(d0-((d0.getDay()+1)%7+1)*86400000));from=isoDay(new Date(new Date(to)-6*86400000));}
  else if(per==="lastmonth"){from=isoDay(new Date(now.getFullYear(),now.getMonth()-1,1));to=isoDay(new Date(now.getFullYear(),now.getMonth(),0));}
  else if(per==="7")from=isoDay(new Date(d0-6*86400000));
  else if(per==="30")from=isoDay(new Date(d0-29*86400000));
  else if(per==="year")from=isoDay(new Date(now.getFullYear(),0,1));
  else if(per==="custom"){from=$("stkFrom").value||from;to=$("stkTo").value||to;}
  try{ MOVES = (await sbRpc("pos_moves_list", { p_token:S.sbToken, p_from:from, p_to:to })) || []; }
  catch(e){ MOVES = []; }
  renderMoves();
}

function kindName(k){
  return {adjust_in:"إضافة", adjust_out:"خصم", waste:"هالك", count:"جرد", transfer_out:"تحويل خارج",
          transfer_in:"تحويل داخل", expiry:"انتهاء صلاحية", sale:"بيع", return:"مرتجع"}[k] || k;
}

function renderMoves(){
  paintPaged($("stkMoves"), MOVES, function(m){
    return '<tr><td>'+String(m.created_at).slice(0,10)+'</td><td>'+esc(kindName(m.kind))+'</td>'
      + '<td>'+esc(m.product)+'</td><td>'+qtyLabel(m.qty_milli,"piece")+'</td>'
      + '<td>'+esc(m.reason||"—")+'</td><td>'+esc(m.user_name||"—")+'</td></tr>';
  }, { state:movesPage, colspan:6, unit:"حركة", repaint:renderMoves,
       empty:'<tr><td colspan="6" class="empty-note">مفيش حركات في الفترة دي.</td></tr>' });
}

if($("stkPeriod")) $("stkPeriod").addEventListener("change", function(){ var c=$("stkCustom"); if(c)c.style.display=this.value==="custom"?"inline-flex":"none"; loadMoves(); });
["stkFrom","stkTo"].forEach(function(id){ if($(id)) $(id).addEventListener("change", loadMoves); });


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

if($("trSearch")) $("trSearch").addEventListener("input", function(){
  var q = (this.value||"").trim();
  if(!q){ $("trPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){ return p.name.indexOf(q)>=0 || String(p.barcode||"").indexOf(q)>=0; }).slice(0,8);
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

if($("trSave")) $("trSave").addEventListener("click", async function(){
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
  trPage.shown = PAGE_SIZE;
  if(!online()){ TRS=[]; renderTransfers(); return; }
  try{ TRS = (await sbRpc("pos_transfers_list", { p_token:S.sbToken })) || []; }
  catch(e){ TRS = []; }
  renderTransfers();
}

function renderTransfers(){
  paintPaged($("trBody"), TRS, function(t){
    return '<tr><td>'+fmtPnum(t.transfer_no)+'</td><td>'+esc(t.to_branch)+'</td>'
      + '<td>'+(t.status==="sent"?'<span class="badge ok">متبعت</span>':'<span class="badge warn">مسودة</span>')+'</td>'
      + '<td>'+fmtN0(t.lines)+'</td><td>'+String(t.created_at).slice(0,10)+'</td>'
      + '<td>'+(t.status==="draft"?'<button class="btn-green btn-sm" data-trsend="'+esc(t.id)+'">إرسال</button>':'—')+'</td></tr>';
  }, { state:trPage, colspan:6, unit:"تحويل", repaint:renderTransfers,
       empty:'<tr><td colspan="6" class="empty-note">مفيش تحويلات.</td></tr>',
       after:function(){
         document.querySelectorAll("[data-trsend]").forEach(function(b){
           b.addEventListener("click", async function(){
             try{
               var r = await sbRpc("pos_transfer_send", { p_token:S.sbToken, p_transfer:this.getAttribute("data-trsend") });
               toast("اترسل التحويل "+fmtPnum(r.transfer_no)+" — خرج من المخزون بـ"+fmtP(r.total_cost));
               await loadProducts(); renderProducts(); await loadTransfers(); await loadMoves();
             } catch(e){ toast("مقدرناش نرسل: "+(e.message||e)); }
           });
         });
       } });
}

function fmtN0(n){ return String(n||0); }


async function renderStockView(){
  ensureStockLayout();
  setupStkQty();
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
  await loadTransfers();
  renderTrLines();
}

export { renderStockView };
