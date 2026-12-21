import { flushOutbox, isCloud, loadProducts, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { $, ensureSections, normAr, esc, fmtP, fmtPnum, pageState, paintPaged, parseMoney, parseQty, qtyLabel, toast, uid, dateStr, timeStr, dateTimeStr } from "../util.js";
import { prodById } from "./cashier.js";


/* ===================== المشتريات ===================== */

var SUP = [], POS = [];
var poLines = [];
var recLines = [];
var recPO = null;
var recOp = null;
/* تعديل أمر شراء مفتوح في فورم «أمر شراء جديد»: {id, po_no, status, oldLines}
   المسودة بتتحفظ بـ pos_po_save، والمستلم بـ pos_po_edit_received (عكس+تطبيق) */
var editPO = null;

/* حسابات صافية لفرق المخزون بين سطور قديمة وجديدة (ملي وحدة أساسية =
   milli*factor زي pos_receive) — بتستخدم في تأكيد تعديل المستلم ومتغطية بتيست */
function poLineNeed(l){ return (Number(l.milli)||0) * (Number(l.factor)||1); }
function poStockDeltas(oldLines, newLines){
  var by = {}, oldTotal = 0, newTotal = 0;
  function add(lines, sign){
    (lines||[]).forEach(function(l){
      var key = l.product_id || l.name || "?";
      if(!by[key]) by[key] = { product_id:l.product_id||null, name:l.name||"", delta:0 };
      by[key].delta += sign * poLineNeed(l);
      var cost = (l.expected_cost != null ? l.expected_cost : l.unit_cost) || 0;
      var total = Math.round(cost * (Number(l.milli)||0) / 1000);
      if(sign < 0) oldTotal += total; else newTotal += total;
    });
  }
  add(oldLines, -1); add(newLines, 1);
  var changed = 0;
  Object.keys(by).forEach(function(k){ if(by[k].delta !== 0) changed++; });
  return { deltas:by, oldTotal:oldTotal, newTotal:newTotal, changed:changed };
}

/* RPC لسه مش متنفذة على السيرفر (ملف SQL ما اتطبقش) */
function poRpcMissing(e){
  return /pos_po_(reject|delete|edit_received)|schema cache|PGRST202|could not find|does not exist/i
    .test(String((e && e.message) || e));
}
function poMissingToast(){
  toast("لسه مش مفعّل على السيرفر — لازم ملف db/2026-12-19-po-edit-delete.sql يتنفذ الأول.");
}

function online(){ return isCloud() && !!S.sbToken && navigator.onLine; }
function note(m){ $("purNote").innerHTML = m ? '<div class="notice">'+esc(m)+'</div>' : ""; }

/* أقسام الشاشة: أمر شراء جديد / أوامر الشراء / استلام مباشر، قسم واحد
   باين والاختيار بيتفتكر على الجهاز. الكروت الثابتة في index.html
   بتتنقل لقسمها أول مرة (زي الإعدادات) من غير ما الـ id أو التدفق
   يتغير: لوحة استلام أمر الشراء مع «أوامر الشراء» عشان الاستلام
   بيبدأ من زرار الاستلام اللي في القائمة. */
var purSections = null;
function ensurePurchasesLayout(){
  var host = $("view-purchases");
  if(!host) return;
  purSections = ensureSections(host, "purchases", [
    { id:"new", label:"أمر شراء جديد" },
    { id:"orders", label:"أوامر الشراء" },
    { id:"direct", label:"استلام مباشر" }
  ]);
  if(host.dataset.purMoved) return;
  host.dataset.purMoved = "1";
  function moveCard(elId, secId){
    var el = $(elId);
    if(!el) return;
    var card = el.closest(".card") || el;
    card.style.maxWidth = "100%";
    purSections.host(secId).appendChild(card);
  }
  moveCard("poSave", "new");
  moveCard("poBody", "orders");
  moveCard("recPanel", "orders");
  moveCard("dirConfirm", "direct");
}

async function loadSuppliers(){
  SUP = (await sbRpc("pos_suppliers_list", { p_token:S.sbToken })) || [];
  var opts = SUP.filter(function(s){ return s.active!==false; }).map(function(s){
    return '<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>';
  }).join("");
  $("poSupplier").innerHTML = opts;
  $("recSupplier").innerHTML = opts;
}

var poPage = pageState();
function paintPOs(){
  paintPaged($("poBody"), POS, function(o){
    return '<tr><td>'+fmtPnum(o.po_no)+'</td><td>'+esc(o.supplier_name)+'</td>'
      + '<td>'+(o.status==="received"?'<span class="badge ok">مستلم</span>':(o.status==="cancelled"?'<span class="badge low">مرفوض/ملغي</span>':'<span class="badge warn">مسودة</span>'))+'</td>'
      + '<td>'+fmtP(o.expected_total)+'</td><td>'+String(o.created_at).slice(0,10)+'</td>'
      + '<td><div style="display:flex;gap:6px;flex-wrap:wrap">'
      + (o.status==="draft"?'<button class="btn-green btn-sm" data-receive="'+esc(o.id)+'">استلام</button>' : '')
      + (o.status!=="cancelled"?'<button class="btn-ghost btn-sm" data-poedit="'+esc(o.id)+'">تعديل</button>' : '')
      + (o.status==="draft"?'<button class="btn-ghost btn-sm" data-poreject="'+esc(o.id)+'">رفض</button>' : '')
      + '<button class="btn-ghost btn-sm" data-podelete="'+esc(o.id)+'">حذف</button>'
      + '</div></td></tr>';
  }, { state:poPage, colspan:6, unit:"أمر شراء", repaint:paintPOs,
       empty:'<tr><td colspan="6" class="empty-note">مفيش أوامر شراء لسه.</td></tr>',
       after:function(){
         document.querySelectorAll("[data-receive]").forEach(function(b){
           b.addEventListener("click", function(){ startReceive(this.getAttribute("data-receive")); });
         });
         document.querySelectorAll("[data-poedit]").forEach(function(b){
           b.addEventListener("click", function(){ startEditPO(this.getAttribute("data-poedit")); });
         });
         document.querySelectorAll("[data-poreject]").forEach(function(b){
           b.addEventListener("click", function(){ rejectPO(this.getAttribute("data-poreject")); });
         });
         document.querySelectorAll("[data-podelete]").forEach(function(b){
           b.addEventListener("click", function(){ deletePO(this.getAttribute("data-podelete")); });
         });
       } });
}

async function loadPOs(){
  POS = (await sbRpc("pos_po_list", { p_token:S.sbToken })) || [];
  poPage = pageState(); /* بيانات جديدة: العداد يرجع للأول */
  paintPOs();
}


/* ---- تعديل / رفض / حذف أمر شراء (برقم سر المدير دايماً) ---- */

function paintEditBar(){
  var save = $("poSave"); if(!save) return;
  var bar = $("poEditBar");
  if(!bar){
    bar = document.createElement("div");
    bar.id = "poEditBar"; bar.className = "notice";
    bar.style.cssText = "display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px";
    save.parentNode.insertBefore(bar, save);
  }
  if(!editPO){
    bar.classList.add("hidden"); bar.innerHTML = "";
    save.textContent = "حفظ كمسودة";
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML = '<span style="flex:1">بتعدّل أمر شراء رقم ' + esc(fmtPnum(editPO.po_no))
    + (editPO.status==="received"
        ? ' (مستلم) — الحفظ هيعدّل المخزون وفاتورة/رصيد المورد بالفرق بس.'
        : ' (مسودة) — الحفظ هيعدّل المسودة.')
    + '</span><button type="button" class="btn-ghost btn-sm" id="poEditCancel">إلغاء التعديل</button>';
  $("poEditCancel").addEventListener("click", cancelEditPO);
  save.textContent = editPO.status==="received" ? "حفظ تعديل الاستلام" : "حفظ تعديل المسودة";
}

function cancelEditPO(){
  editPO = null; poLines = []; $("poNotes").value = "";
  renderPoLines(); paintEditBar();
}

function startEditPO(poId){
  var po = POS.filter(function(o){ return o.id===poId; })[0];
  if(!po) return;
  requireManager("تعديل أمر شراء رقم "+fmtPnum(po.po_no)+" — محتاج رقم سر المدير", async function(){
    if(!online()) return toast("التعديل بيحتاج اتصال بالإنترنت.");
    try{
      var r = await sbRpc("pos_po_detail", { p_token:S.sbToken, p_po:poId });
      var detail = (r && r.po) || {};
      /* المستلم بيفتح على سطور الاستلام الفعلية لو السيرفر رجّعها */
      var src = (po.status==="received" && r && r.receipt_lines && r.receipt_lines.length)
        ? r.receipt_lines : ((r && r.lines) || []);
      poLines = src.map(function(l){
        return { product_id:l.product_id, name:l.name, unit:l.unit, factor:l.factor||1,
                 milli:l.milli, expected_cost:(l.expected_cost != null ? l.expected_cost : l.unit_cost) || 0 };
      });
      var supId = detail.supplier_id || po.supplier_id;
      if(supId && !$("poSupplier").querySelector('option[value="'+supId+'"]')){
        var opt = document.createElement("option");
        opt.value = supId; opt.textContent = po.supplier_name || "المورد";
        $("poSupplier").appendChild(opt);
      }
      if(supId) $("poSupplier").value = supId;
      $("poNotes").value = detail.notes || "";
      editPO = { id:poId, po_no:po.po_no, status:po.status,
                 oldLines: poLines.map(function(l){ return Object.assign({}, l); }) };
      ensurePurchasesLayout();
      if(purSections) purSections.show("new");
      renderPoLines(); paintEditBar();
      toast("عدّل السطور أو المورد وبعدين احفظ.");
    } catch(e){ toast("مقدرناش نجيب أمر الشراء: "+(e.message||e)); }
  }, true);
}

function rejectPO(poId){
  var po = POS.filter(function(o){ return o.id===poId; })[0];
  if(!po) return;
  requireManager("رفض أمر شراء رقم "+fmtPnum(po.po_no)+" — محتاج رقم سر المدير", async function(){
    if(!online()) return toast("الرفض بيحتاج اتصال بالإنترنت.");
    if(!confirm("ترفض أمر الشراء رقم "+fmtPnum(po.po_no)+"؟ هيبقى مرفوض/ملغي ومش هيتستلم، من غير أي أثر على المخزون.")) return;
    try{
      await sbRpc("pos_po_reject", { p_token:S.sbToken, p_po:poId });
      if(editPO && editPO.id===poId) cancelEditPO();
      toast("اترفض أمر الشراء رقم "+fmtPnum(po.po_no)+".");
      await loadPOs();
    } catch(e){ if(poRpcMissing(e)) poMissingToast(); else toast("مقدرناش نرفض: "+(e.message||e)); }
  }, true);
}

function deletePO(poId){
  var po = POS.filter(function(o){ return o.id===poId; })[0];
  if(!po) return;
  requireManager("حذف أمر شراء رقم "+fmtPnum(po.po_no)+" — محتاج رقم سر المدير", async function(){
    if(!online()) return toast("الحذف بيحتاج اتصال بالإنترنت.");
    var msg = po.status==="received"
      ? "تحذف أمر الشراء المستلم رقم "+fmtPnum(po.po_no)+" نهائياً؟ الاستلام هيتعكس: المخزون هينقص بالكميات المستلمة، وفاتورة المورد (والدفع النقدي لو كان مدفوع) هتتلغي ورصيد المورد هيتعدل. لو البضاعة اتباعت المخزون ممكن يبقى بالسالب."
      : "تحذف أمر الشراء رقم "+fmtPnum(po.po_no)+" نهائياً؟";
    if(!confirm(msg)) return;
    try{
      var r = await sbRpc("pos_po_delete", { p_token:S.sbToken, p_po:poId });
      if(editPO && editPO.id===poId) cancelEditPO();
      toast("اتحذف أمر الشراء رقم "+fmtPnum(po.po_no)
        + (r && r.reversed_total ? " واتعكس استلام "+fmtP(r.reversed_total) : "")
        + (r && r.warnings && r.warnings.length ? " — تحذير: مخزون سالب في: "+r.warnings.join("، ") : "") + ".");
      if(po.status==="received") await loadProducts();
      await loadPOs();
    } catch(e){ if(poRpcMissing(e)) poMissingToast(); else toast("مقدرناش نحذف: "+(e.message||e)); }
  }, true);
}


/* ---- أمر شراء جديد ---- */

function renderPoPick(){
  var q = ($("poSearch").value||"").trim();
  if(!q){ $("poPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){
    var nq = normAr(q); return normAr(p.name).indexOf(nq)>=0 || normAr(p.barcode).indexOf(nq)>=0 || normAr(p.item_code||"").indexOf(nq)>=0;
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
  var lines = poLines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit,
    factor:l.factor, milli:l.milli, expected_cost:l.expected_cost }; });
  var payload = { supplier_id: $("poSupplier").value,
                  notes: $("poNotes").value.trim() || null, lines: lines };
  try{
    if(editPO && editPO.status==="received"){
      var d = poStockDeltas(editPO.oldLines, poLines);
      if(!confirm("تحفظ تعديل الاستلام؟ الإجمالي من "+fmtP(d.oldTotal)+" لـ "+fmtP(d.newTotal)
        +"، والمخزون وفاتورة/رصيد المورد هيتعدلوا بالفرق بس"
        +(d.changed ? " ("+d.changed+" صنف كميته اتغيرت)" : "")+".")) return;
      payload.id = editPO.id;
      var rr = await sbRpc("pos_po_edit_received", { p_token:S.sbToken, p_payload:payload });
      toast("اتعدّل الاستلام — الإجمالي "+fmtP(rr.total_cost)
        +(rr.supplier_balance!=null ? " · رصيد المورد "+fmtP(rr.supplier_balance) : "")
        +(rr.warnings && rr.warnings.length ? " — تحذير: مخزون سالب في: "+rr.warnings.join("، ") : ""));
      cancelEditPO();
      await loadProducts();
      await loadPOs();
      if(purSections) purSections.show("orders");
      return;
    }
    if(editPO) payload.id = editPO.id;
    var r = await sbRpc("pos_po_save", { p_token:S.sbToken, p_payload:payload });
    toast(editPO ? "اتحفظ تعديل المسودة رقم "+fmtPnum(r.po_no)
                 : "اتحفظ أمر الشراء رقم "+fmtPnum(r.po_no)+" — مسودة");
    var wasEdit = !!editPO;
    cancelEditPO();
    await loadPOs();
    if(wasEdit && purSections) purSections.show("orders");
  } catch(e){
    if(editPO && editPO.status==="received" && poRpcMissing(e)) poMissingToast();
    else toast("مقدرناش: "+(e.message||e));
  }
});


/* ---- استلام بضاعة ---- */

async function startReceive(poId){
  if(!online()) return toast("الاستلام بيحتاج اتصال.");
  var po = POS.filter(function(o){ return o.id===poId; })[0];
  if(!po) return;
  recPO = po;
  recOp = uid();
  recLines = await fetchPoLines(poId);
  ensurePurchasesLayout();
  if(purSections) purSections.show("orders");
  $("recPanel").classList.remove("hidden");
  var _now = new Date().toISOString();
  $("recTitle").innerHTML = "استلام أمر شراء رقم " + esc(fmtPnum(po.po_no)) + " — " + esc(po.supplier_name)
    + '<span class="mini" style="display:block;font-weight:600;margin-top:4px">'
    + 'أمر الشراء بتاريخ ' + esc(dateStr(po.created_at || _now)) + ' · استلام بتاريخ ' + esc(dateStr(_now)) + ' الساعة ' + esc(timeStr(_now))
    + '</span>';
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
                 milli:l.milli, unit_cost:l.unit_cost, expiry:null }; }) } });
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
      + '<td><button type="button" class="btn-ghost btn-sm" data-dirdel="'+i+'">حذف</button></td></tr>';
  }).join("") || '<tr><td colspan="4" class="empty-note">ضيف أصناف من البحث.</td></tr>';
  document.querySelectorAll("[data-dirqty]").forEach(function(inp){
    inp.addEventListener("input", function(){ dirLines[Number(this.getAttribute("data-dirqty"))].milli = parseQty(this.value); renderDirLines(); });
  });
  document.querySelectorAll("[data-dircost]").forEach(function(inp){
    inp.addEventListener("input", function(){ dirLines[Number(this.getAttribute("data-dircost"))].unit_cost = parseMoney(this.value); renderDirLines(); });
  });
  document.querySelectorAll("[data-dirdel]").forEach(function(b){
    b.addEventListener("click", function(){ dirLines.splice(Number(this.getAttribute("data-dirdel")),1); renderDirLines(); });
  });
}

$("dirSearch").addEventListener("input", function(){
  var q = (this.value||"").trim();
  if(!q){ $("dirPick").innerHTML=""; return; }
  var hits = S.products.filter(function(p){ var nq = normAr(q); return normAr(p.name).indexOf(nq)>=0 || normAr(p.barcode).indexOf(nq)>=0 || normAr(p.item_code||"").indexOf(nq)>=0; }).slice(0,8);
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
        factor:l.factor, milli:l.milli, unit_cost:l.unit_cost, expiry:null }; }) } });
    toast(r.duplicate ? "الاستلام ده اتسجل قبل كده — مفيش استلام مكرر." : "اتسجل استلام مباشر رقم "+fmtPnum(r.receipt_no)+" — "+fmtP(r.total_cost)+(r.supplier_balance!=null?" · رصيد المورد "+fmtP(r.supplier_balance):""));
    dirLines = []; renderDirLines();
    await loadProducts();
    await loadPOs();
  } catch(e){ toast("مقدرناش: "+(e.message||e)); }
  finally{ _d.disabled = false; }
});


async function renderPurchasesView(){
  ensurePurchasesLayout();
  if($("dirStamp")) $("dirStamp").textContent = "التاريخ " + dateStr(new Date()) + " · الساعة " + timeStr(new Date());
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
    renderPoLines(); paintEditBar();
    renderDirLines();
  } catch(e){ note("مقدرناش نجيب البيانات: "+(e.message||e)); }
}

export { renderPurchasesView };
