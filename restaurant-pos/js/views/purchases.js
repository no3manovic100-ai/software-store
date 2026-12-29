import { flushOutbox, isCloud, loadProducts, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { $, ensureSections, genModal, normAr, esc, fmtP, fmtPnum, pageState, paintPaged, parseMoney, parseQty, qtyLabel, toast, uid, dateStr, timeStr, dateTimeStr, docNo } from "../util.js";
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

if($("poSearch")) $("poSearch").addEventListener("input", renderPoPick);

if($("poSave")) $("poSave").addEventListener("click", async function(){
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

if($("recCancel")) $("recCancel").addEventListener("click", function(){ $("recPanel").classList.add("hidden"); recPO=null; recLines=[]; });

if($("recConfirm")) $("recConfirm").addEventListener("click", async function(){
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

if($("dirSearch")) $("dirSearch").addEventListener("input", function(){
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

if($("dirConfirm")) $("dirConfirm").addEventListener("click", async function(){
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



function closeGenModal(){ $("genModal").classList.add("hidden"); var m=document.querySelector("#genModal .modal"); if(m){m.style.maxWidth="460px";m.style.maxHeight="";m.style.padding="";} }
function wideGenModal(w){ var m=document.querySelector("#genModal .modal"); if(m)m.style.maxWidth=w+"px"; }
function exportRows(kind,name,head,rows){
  var esc2=function(v){return '"'+String(v==null?"":v).replace(/"/g,'""')+'"';};
  var csv="\ufeff"+[head].concat(rows).map(function(r){return r.map(esc2).join(",");}).join("\n");
  var a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  a.download=name+(kind==="xls"?".xls":".csv");a.click();setTimeout(function(){URL.revokeObjectURL(a.href);},500);
}
/* ===== المشتريات الجديدة: الفواتير | مرتجع المشتريات | أوامر شراء مقترحة ===== */
var purTab="invoices", purInvoices=[], purReturns=[], purPeriod="today", purSupplierF="", purCustom={from:"",to:""};
function purRange(){
  var now=new Date(), d=function(x){return x.toISOString().slice(0,10);}, from,to=d(now);
  if(purPeriod==="yesterday"){var y=new Date(now-864e5);from=to=d(y);}
  else if(purPeriod==="week"){from=d(new Date(now-6*864e5));}
  else if(purPeriod==="month"){from=to.slice(0,8)+"01";}
  else if(purPeriod==="lastmonth"){var m=new Date(now.getFullYear(),now.getMonth()-1,1);from=d(m);to=d(new Date(now.getFullYear(),now.getMonth(),0));}
  else if(purPeriod==="year"){from=to.slice(0,4)+"-01-01";}
  else if(purPeriod==="custom"){from=purCustom.from||to;to=purCustom.to||to;}
  else from=to;
  return {from:from,to:to};
}
function purPeriodSel(id){
  var opts=[["today","اليوم"],["yesterday","أمس"],["week","آخر 7 أيام"],["month","الشهر الحالي"],["lastmonth","الشهر الماضي"],["year","السنة الحالية"],["custom","فترة مخصصة"]];
  return '<select id="'+id+'" style="width:auto;min-width:170px">'+opts.map(function(o){return '<option value="'+o[0]+'"'+(purPeriod===o[0]?" selected":"")+'>'+o[1]+'</option>';}).join("")+'</select>'
   +(purPeriod==="custom"?'<input type="date" id="purFrom" value="'+purCustom.from+'"><input type="date" id="purTo" value="'+purCustom.to+'">':"");
}
function purBindPeriod(){
  var sel=$("purPeriod"); if(sel) sel.addEventListener("change",function(){purPeriod=this.value;renderPurchasesView();});
  ["purFrom","purTo"].forEach(function(id){var el=$(id);if(el)el.addEventListener("change",function(){purCustom[id==="purFrom"?"from":"to"]=this.value;renderPurchasesView();});});
}
async function renderPurchasesView(){
  var host=$("view-purchases"); if(!host) return;
  Array.prototype.forEach.call(host.children,function(c){ if(c.id!=="purNew") c.style.display="none"; });
  var box=$("purNew"); if(!box){box=document.createElement("div");box.id="purNew";host.appendChild(box);}
  if(!can("purchase_manage")){box.innerHTML='<div class="notice">مالكش صلاحية المشتريات.</div>';return;}
  if(!online()){box.innerHTML='<div class="notice">المشتريات بتحتاج اتصال بالإنترنت.</div>';return;}
  try{ await loadSuppliers(); }catch(e){}
  var tabs=[["invoices","الفواتير"],["returns","مرتجع المشتريات"],["suggested","أوامر شراء مقترحة"]];
  box.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><h3 style="margin:0">المشتريات</h3><button class="btn-green" id="purAdd">+ فاتورة شراء</button></div>'
   +'<div class="settings-nav" style="margin:12px 0">'+tabs.map(function(t){return '<button type="button" class="settings-nav-btn'+(purTab===t[0]?" active":"")+'" data-purtab="'+t[0]+'">'+t[1]+'</button>';}).join("")+'</div><div id="purBody">بيحمّل…</div>';
  box.querySelectorAll("[data-purtab]").forEach(function(b){b.addEventListener("click",function(){purTab=this.getAttribute("data-purtab");renderPurchasesView();});});
  $("purAdd").addEventListener("click",function(){purNewInvoice();});
  try{
    if(purTab==="invoices") await purInvoicesTab();
    else if(purTab==="returns") await purReturnsTab();
    else await purSuggestedTab();
  }catch(e){ $("purBody").innerHTML='<div class="notice">مقدرناش نجيب البيانات: '+esc(e.message||e)+'</div>'; }
}
async function purInvoicesTab(){
  var r=purRange();
  purInvoices=(await sbRpc("pos_purchase_invoices_list",{p_token:S.sbToken,p_from:r.from,p_to:r.to}))||[];
  var rows=purInvoices.filter(function(x){return !purSupplierF||x.supplier_id===purSupplierF;});
  var total=rows.reduce(function(a,x){return a+(x.total||0);},0), paid=rows.reduce(function(a,x){return a+(x.paid||0);},0);
  var bySup={}; rows.forEach(function(x){bySup[x.supplier_name]=(bySup[x.supplier_name]||0)+(x.total||0);});
  $("purBody").innerHTML='<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">'+purPeriodSel("purPeriod")
   +'<select id="purSupF" style="width:auto;min-width:190px"><option value="">كل الموردين</option>'+SUP.map(function(s){return '<option value="'+esc(s.id)+'"'+(purSupplierF===s.id?" selected":"")+'>'+esc(s.name)+'</option>';}).join("")+'</select>'
   +'<span style="flex:1"></span><button class="btn-ghost btn-sm" id="purXls">Excel</button><button class="btn-ghost btn-sm" id="purCsv">CSV</button><button class="btn-ghost btn-sm" id="purPrint">طباعة</button></div>'
   +'<div class="grid kpis" style="margin:12px 0">'
   +'<div class="card kpi"><div class="num">'+rows.length+'</div><div class="lbl">عدد الفواتير</div></div>'
   +'<div class="card kpi"><div class="num">'+fmtP(total)+'</div><div class="lbl">إجمالي المشتريات</div></div>'
   +'<div class="card kpi"><div class="num">'+fmtP(paid)+'</div><div class="lbl">المدفوع</div></div>'
   +'<div class="card kpi"><div class="num">'+fmtP(total-paid)+'</div><div class="lbl">المتبقي للموردين</div></div></div>'
   +'<div class="card" style="overflow:auto"><table style="width:100%"><thead><tr><th>رقم الفاتورة</th><th>التاريخ</th><th>المورد</th><th>مرجع المورد</th><th>القطع</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th></tr></thead><tbody>'
   +(rows.map(function(x){return '<tr data-purinv="'+esc(x.id)+'" style="cursor:pointer"><td>'+fmtPnum(x.invoice_no)+'</td><td>'+esc(String(x.date).slice(0,10))+'</td><td>'+esc(x.supplier_name)+'</td><td>'+esc(x.supplier_ref||"—")+'</td><td>'+(x.pieces/1000)+'</td><td>'+fmtP(x.total)+'</td><td>'+fmtP(x.paid)+'</td><td>'+fmtP(x.total-x.paid)+'</td></tr>';}).join("")||'<tr><td colspan="8" class="empty-note">مفيش فواتير شراء في الفترة دي.</td></tr>')
   +'</tbody><tfoot><tr><td colspan="5">الإجمالي</td><td>'+fmtP(total)+'</td><td>'+fmtP(paid)+'</td><td>'+fmtP(total-paid)+'</td></tr></tfoot></table><div class="mini">'+rows.length+' سجل</div></div>'
   +'<div class="card" style="overflow:auto;margin-top:12px"><h4 style="margin:0 0 8px">حسب المورد</h4><table style="width:100%"><thead><tr><th>المورد</th><th>الإجمالي</th></tr></thead><tbody>'
   +Object.keys(bySup).map(function(k){return '<tr><td>'+esc(k)+'</td><td>'+fmtP(bySup[k])+'</td></tr>';}).join("")+'</tbody></table></div>';
  purBindPeriod();
  $("purSupF").addEventListener("change",function(){purSupplierF=this.value;renderPurchasesView();});
  var exp=function(kind){exportRows(kind,"purchase-invoices",["رقم الفاتورة","التاريخ","المورد","مرجع المورد","القطع","الإجمالي","المدفوع","المتبقي"],rows.map(function(x){return [x.invoice_no,String(x.date).slice(0,10),x.supplier_name,x.supplier_ref||"",x.pieces/1000,x.total/100,x.paid/100,(x.total-x.paid)/100];}));};
  $("purXls").addEventListener("click",function(){exp("xls");}); $("purCsv").addEventListener("click",function(){exp("csv");});
  $("purPrint").addEventListener("click",function(){window.print();});
  document.querySelectorAll("[data-purinv]").forEach(function(tr){tr.addEventListener("click",function(){purInvoiceDetail(this.getAttribute("data-purinv"));});});
}
async function purInvoiceDetail(id){
  var d=await sbRpc("pos_purchase_invoice_detail",{p_token:S.sbToken,p_id:id});
  if(!d) return toast("الفاتورة مش موجودة");
  var inv=d.invoice, items=d.items||[];
  genModal("فاتورة شراء "+docNo('purchase', inv.invoice_no),
   '<div class="grid kpis"><div class="card kpi"><div class="num" style="font-size:15px">'+esc(inv.supplier_name)+'</div><div class="lbl">المورد</div></div>'
   +'<div class="card kpi"><div class="num" style="font-size:15px">'+esc(String(inv.date).slice(0,10))+'</div><div class="lbl">التاريخ</div></div>'
   +'<div class="card kpi"><div class="num">'+fmtP(inv.total)+'</div><div class="lbl">الإجمالي</div></div>'
   +'<div class="card kpi"><div class="num">'+fmtP(inv.total-inv.paid)+'</div><div class="lbl">المتبقي</div></div></div>'
   +'<div style="overflow:auto;margin-top:10px"><table style="width:100%"><thead><tr><th>الصنف</th><th>الكمية</th><th>مجاني</th><th>التكلفة</th><th>بعد المصاريف</th><th>الإجمالي</th><th>مرتجع</th></tr></thead><tbody>'
   +items.map(function(it){return '<tr><td>'+esc(it.name)+'</td><td>'+(it.milli/1000)+'</td><td>'+((it.free_milli||0)/1000)+'</td><td>'+fmtP(it.unit_cost)+'</td><td>'+fmtP(it.landed_cost)+'</td><td>'+fmtP(it.line_total)+'</td><td>'+((it.returned_milli||0)/1000)+'</td></tr>';}).join("")
   +'</tbody></table></div>'
   +'<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn-ghost" id="purDClose">إغلاق</button><button class="btn-ghost" id="purDReturn">مرتجع للمورد</button><button class="btn-green" id="purDPay">تسديد</button><button class="btn-ghost" id="purDCancel" style="color:#b3261e">إلغاء الفاتورة</button></div>');
  wideGenModal(820); $("purDClose").addEventListener("click",closeGenModal);
  $("purDPay").addEventListener("click",function(){
    genModal("تسديد للمورد",'<div class="field"><label>المبلغ (ج)</label><input id="purPayAmt" type="number" min="0" step="0.25" value="'+((inv.total-inv.paid)/100)+'"></div><div style="display:flex;gap:8px;margin-top:10px"><button class="btn-green" id="purPayGo">تسديد</button><button class="btn-ghost" id="purPayNo">إلغاء</button></div>');
    $("purPayNo").addEventListener("click",closeGenModal);
    $("purPayGo").addEventListener("click",async function(){
      try{await sbRpc("pos_purchase_invoice_pay",{p_token:S.sbToken,p_id:id,p_amount:parseMoney($("purPayAmt").value)});closeGenModal();toast("اتسجل التسديد");renderPurchasesView();}
      catch(e){toast("مقدرناش: "+(e.message||e));}
    });
  });
  $("purDReturn").addEventListener("click",function(){
    genModal("مرتجع للمورد",
     '<div style="overflow:auto"><table style="width:100%"><thead><tr><th>الصنف</th><th>المتاح</th><th>المرتجع</th></tr></thead><tbody>'
     +items.map(function(it,i){var avail=(it.milli+(it.free_milli||0)-(it.returned_milli||0))/1000;return '<tr><td>'+esc(it.name)+'</td><td>'+avail+'</td><td><input type="number" min="0" max="'+avail+'" step="1" value="0" data-purret="'+i+'" style="width:90px"></td></tr>';}).join("")
     +'</tbody></table></div><div class="field" style="margin-top:8px"><label>السبب</label><input id="purRetReason"></div>'
     +'<div style="display:flex;gap:8px;margin-top:10px"><button class="btn-green" id="purRetGo">تنفيذ المرتجع</button><button class="btn-ghost" id="purRetNo">إلغاء</button></div>');
    $("purRetNo").addEventListener("click",closeGenModal);
    $("purRetGo").addEventListener("click",async function(){
      var lines=[];document.querySelectorAll("[data-purret]").forEach(function(inp){var q=parseQty(inp.value);if(q>0)lines.push({item_id:items[Number(inp.getAttribute("data-purret"))].id,milli:q});});
      if(!lines.length)return toast("اكتب كمية مرتجع لصنف واحد على الأقل");
      try{await sbRpc("pos_purchase_return_save",{p_token:S.sbToken,p_payload:{invoice_id:id,reason:$("purRetReason").value,lines:lines}});closeGenModal();toast("اتنفذ المرتجع");await loadProducts();renderPurchasesView();}
      catch(e){toast("مقدرناش: "+(e.message||e));}
    });
  });
  $("purDCancel").addEventListener("click",function(){
    requireManager("إلغاء فاتورة شراء رقم "+docNo('purchase', inv.invoice_no)+" — هيتخصم مخزونها من الأصناف ويتلغي أثرها على حساب المورد. محتاج رقم سر المدير",async function(){
      try{await sbRpc("pos_purchase_invoice_cancel",{p_token:S.sbToken,p_id:id});closeGenModal();toast("اتلغت الفاتورة");await loadProducts();renderPurchasesView();}
      catch(e){toast("مقدرناش: "+(e.message||e));}
    });
  });
}
async function purReturnsTab(){
  var r=purRange();
  purReturns=(await sbRpc("pos_purchase_returns_list",{p_token:S.sbToken,p_from:r.from,p_to:r.to}))||[];
  var total=purReturns.reduce(function(a,x){return a+(x.total||0);},0);
  $("purBody").innerHTML='<div style="display:flex;gap:8px;flex-wrap:wrap">'+purPeriodSel("purPeriod")+'</div>'
   +'<div class="card" style="overflow:auto;margin-top:12px"><table style="width:100%"><thead><tr><th>الرقم</th><th>التاريخ</th><th>المورد</th><th>فاتورة الشراء</th><th>السبب</th><th>القيمة</th></tr></thead><tbody>'
   +(purReturns.map(function(x){return '<tr><td>'+fmtPnum(x.return_no)+'</td><td>'+esc(String(x.date).slice(0,10))+'</td><td>'+esc(x.supplier_name)+'</td><td>'+fmtPnum(x.invoice_no)+'</td><td>'+esc(x.reason||"—")+'</td><td>'+fmtP(x.total)+'</td></tr>';}).join("")||'<tr><td colspan="6" class="empty-note">مفيش مرتجعات مشتريات في الفترة دي.</td></tr>')
   +'</tbody><tfoot><tr><td colspan="5">الإجمالي</td><td>'+fmtP(total)+'</td></tr></tfoot></table><div class="mini">'+purReturns.length+' سجل</div></div>';
  purBindPeriod();
}
var purCoverDays=14;
async function purSuggestedTab(){
  var stats={};
  try{(await sbRpc("pos_warehouse_stats",{p_token:S.sbToken})||[]).forEach(function(x){stats[x.product_id]=x;});}catch(e){}
  var lastSup={};
  try{(await sbRpc("pos_purchase_last_suppliers",{p_token:S.sbToken})||[]).forEach(function(x){lastSup[x.product_id]=x.supplier_name;});}catch(e){}
  var rows=[];
  S.products.filter(function(p){return p.active!==false;}).forEach(function(p){
    var sold30=(stats[p.id]&&stats[p.id].sold30_milli)||0, daily=sold30/30;
    var need=Math.max((p.min_milli||0), Math.round(daily*purCoverDays))-(p.stock_milli||0);
    if(need>0) rows.push({p:p,daily:daily,need:need,supplier:lastSup[p.id]||"—",cost:Math.round(need*(p.buy_price||0)/1000)});
  });
  var total=rows.reduce(function(a,x){return a+x.cost;},0);
  $("purBody").innerHTML='<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="purSugSup" style="width:auto;min-width:190px"><option value="">كل الموردين</option>'+SUP.map(function(s){return '<option>'+esc(s.name)+'</option>';}).join("")+'</select>'
   +'<label>تغطية أيام: <input id="purCover" type="number" min="1" value="'+purCoverDays+'" style="width:70px"></label><button class="btn-ghost btn-sm" id="purCoverGo">تحديث</button>'
   +'<span style="flex:1"></span><button class="btn-ghost btn-sm" id="purSugXls">Excel</button><button class="btn-ghost btn-sm" id="purSugCsv">CSV</button><button class="btn-ghost btn-sm" onclick="window.print()">طباعة</button></div>'
   +'<div class="notice" style="margin:12px 0">الاقتراح بيجمع بين حد الطلب ومعدل البيع اليومي آخر 30 يومًا. التكلفة التقديرية '+fmtP(total)+'.</div>'
   +'<div class="card" style="overflow:auto"><table style="width:100%"><thead><tr><th></th><th>الصنف</th><th>المتوفر</th><th>حد الطلب</th><th>بيع يومي</th><th>الكمية المقترحة</th><th>التكلفة</th><th>المورد</th></tr></thead><tbody>'
   +(rows.map(function(x,i){return '<tr data-sugsup="'+esc(x.supplier)+'"><td><input type="checkbox" checked data-sug="'+i+'"></td><td>'+esc(x.p.name)+'</td><td>'+((x.p.stock_milli||0)/1000)+'</td><td>'+((x.p.min_milli||0)/1000)+'</td><td>'+(x.daily/1000).toFixed(3)+'</td><td><b>'+(x.need/1000)+'</b></td><td>'+fmtP(x.cost)+'</td><td>'+esc(x.supplier)+'</td></tr>';}).join("")||'<tr><td colspan="8" class="empty-note">مفيش أصناف محتاجة طلب دلوقتي.</td></tr>')
   +'</tbody><tfoot><tr><td colspan="6">الإجمالي</td><td>'+fmtP(total)+'</td><td></td></tr></tfoot></table><div class="mini">'+rows.length+' سجل</div></div>'
   +'<div style="display:flex;gap:8px;margin-top:12px"><button class="btn-green" id="purSugToInv">تحويلها لفاتورة شراء</button><button class="btn-ghost" id="purSugSavePo">حفظ كأمر شراء</button></div>';
  $("purCoverGo").addEventListener("click",function(){purCoverDays=Math.max(1,Number($("purCover").value)||14);renderPurchasesView();});
  $("purSugSup").addEventListener("change",function(){var v=this.value;document.querySelectorAll("[data-sugsup]").forEach(function(tr){tr.style.display=(!v||tr.getAttribute("data-sugsup")===v)?"":"none";});});
  var exp=function(kind){exportRows(kind,"suggested-orders",["الصنف","المتوفر","حد الطلب","بيع يومي","الكمية المقترحة","التكلفة","المورد"],rows.map(function(x){return [x.p.name,(x.p.stock_milli||0)/1000,(x.p.min_milli||0)/1000,(x.daily/1000).toFixed(3),x.need/1000,x.cost/100,x.supplier];}));};
  $("purSugXls").addEventListener("click",function(){exp("xls");});$("purSugCsv").addEventListener("click",function(){exp("csv");});
  function chosen(){var out=[];document.querySelectorAll("[data-sug]").forEach(function(c){if(c.checked)out.push(rows[Number(c.getAttribute("data-sug"))]);});return out;}
  $("purSugToInv").addEventListener("click",function(){var c=chosen();if(!c.length)return toast("علّم على صنف واحد على الأقل");purNewInvoice(c.map(function(x){return {product_id:x.p.id,name:x.p.name,unit:x.p.unit,factor:x.p.factor||1,milli:x.need,free_milli:0,unit_cost:x.p.buy_price||0,sell_price:x.p.sell_price||0};}));});
  $("purSugSavePo").addEventListener("click",async function(){
    var c=chosen();if(!c.length)return toast("علّم على صنف واحد على الأقل");
    var sup=SUP.filter(function(s){return s.name===c[0].supplier;})[0]||SUP[0];
    if(!sup)return toast("ضيف مورد الأول");
    try{await sbRpc("pos_po_save",{p_token:S.sbToken,p_payload:{supplier_id:sup.id,notes:"أمر شراء مقترح",lines:c.map(function(x){return {product_id:x.p.id,name:x.p.name,unit:x.p.unit,factor:x.p.factor||1,milli:x.need,expected_cost:x.p.buy_price||0};})}});toast("اتحفظ كأمر شراء");}
    catch(e){toast("مقدرناش: "+(e.message||e));}
  });
}
function purNewInvoice(prefill){
  var lines=(prefill||[]).slice(), expenses=[];
  function totals(){
    var items=lines.reduce(function(a,l){return a+Math.round(l.milli*l.unit_cost/1000);},0);
    var exp=expenses.reduce(function(a,e){return a+e.amount;},0);
    return {items:items,exp:exp,total:items+exp};
  }
  function paint(){
    var t=totals();
    genModal("فاتورة شراء جديدة",
     '<div style="display:flex;gap:10px;flex-wrap:wrap"><div class="field" style="flex:1;min-width:180px"><label>المورد</label><select id="purInvSup">'+SUP.map(function(s){return '<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>';}).join("")+'</select></div>'
     +'<div class="field" style="flex:1;min-width:150px"><label>رقم فاتورة المورد</label><input id="purInvRef"></div>'
     +'<div class="field" style="flex:1;min-width:150px"><label>التاريخ</label><input id="purInvDate" type="date" value="'+new Date().toISOString().slice(0,10)+'"></div></div>'
     +'<div class="field" style="margin-top:8px"><label>ابحث أو امسح باركود ثم Enter لإضافة الأصناف</label><input id="purInvSearch" placeholder="اسم الصنف أو الباركود"></div><div id="purInvPick"></div>'
     +'<div style="overflow-x:auto;margin-top:6px"><table style="width:100%"><thead><tr><th>الصنف</th><th>الكمية</th><th>مجاني</th><th>التكلفة (ج)</th><th>سعر البيع (ج)</th><th>الإجمالي</th><th></th></tr></thead><tbody>'
     +(lines.map(function(l,i){return '<tr><td>'+esc(l.name)+'</td><td><input type="number" min="0" step="1" value="'+(l.milli/1000)+'" data-pilqty="'+i+'" style="width:80px"></td><td><input type="number" min="0" step="1" value="'+((l.free_milli||0)/1000)+'" data-pilfree="'+i+'" style="width:70px"></td><td><input type="number" min="0" step="0.25" value="'+(l.unit_cost/100)+'" data-pilcost="'+i+'" style="width:90px"></td><td><input type="number" min="0" step="0.25" value="'+((l.sell_price||0)/100)+'" data-pilsell="'+i+'" style="width:90px"></td><td>'+fmtP(Math.round(l.milli*l.unit_cost/1000))+'</td><td><button type="button" class="btn-ghost btn-sm" data-pildel="'+i+'">حذف</button></td></tr>';}).join("")||'<tr><td colspan="7" class="empty-note">ضيف أصناف من البحث.</td></tr>')
     +'</tbody></table></div>'
     +'<h4 style="margin:8px 0 4px">مصاريف الشحنة</h4><div id="purExpList">'+expenses.map(function(e,i){return '<div style="display:flex;gap:8px;margin-bottom:6px"><input value="'+esc(e.name)+'" data-expname="'+i+'" placeholder="اسم المصروف" style="flex:1"><input type="number" min="0" step="0.25" value="'+(e.amount/100)+'" data-expamt="'+i+'" style="width:110px"><button type="button" class="btn-ghost btn-sm" data-expdel="'+i+'">حذف</button></div>';}).join("")+'</div>'
     +'<button type="button" class="btn-ghost btn-sm" id="purExpAdd">+ إضافة مصروف على الشحنة (يتوزع على تكلفة الأصناف)</button>'
     +'<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px"><div class="field" style="flex:1;min-width:140px"><label>المدفوع الآن (ج)</label><input id="purInvPaid" type="number" min="0" step="0.25" value="0"></div>'
     +'<div class="field" style="flex:1;min-width:140px"><label>طريقة الدفع</label><select id="purInvMethod"><option value="cash">نقدي</option><option value="card">شبكة</option><option value="wallet">محفظة</option></select></div>'
     +'<div class="field" style="flex:2;min-width:180px"><label>ملاحظة</label><input id="purInvNote"></div></div>'
     +'<label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="purInvUpdatePrices" checked> تحديث التكلفة وسعر البيع في بطاقة المنتج</label>'
     +'<div class="totals" style="margin-top:10px"><div class="row"><span>مجموع الأصناف</span><span>'+fmtP(t.items)+'</span></div><div class="row"><span>مصاريف الشحنة</span><span>'+fmtP(t.exp)+'</span></div><div class="row grand"><span>الإجمالي</span><span>'+fmtP(t.total)+'</span></div></div>'
     +'<div style="display:flex;gap:8px;margin-top:12px"><button class="btn-green" id="purInvSave" style="flex:1">حفظ الفاتورة</button><button class="btn-ghost" id="purInvCancel">إلغاء</button></div>');
    wideGenModal(900); var _m=document.querySelector('#genModal .modal'); if(_m){_m.style.maxHeight='96vh';_m.style.padding='16px 20px';}
    var keep={sup:$("purInvSup").value};
    function bindNum(attr,key,parse){document.querySelectorAll("["+attr+"]").forEach(function(inp){inp.addEventListener("change",function(){lines[Number(this.getAttribute(attr))][key]=parse(this.value);paint();});});}
    bindNum("data-pilqty","milli",parseQty);bindNum("data-pilfree","free_milli",parseQty);bindNum("data-pilcost","unit_cost",parseMoney);bindNum("data-pilsell","sell_price",parseMoney);
    document.querySelectorAll("[data-pildel]").forEach(function(b){b.addEventListener("click",function(){lines.splice(Number(this.getAttribute("data-pildel")),1);paint();});});
    document.querySelectorAll("[data-expname]").forEach(function(inp){inp.addEventListener("change",function(){expenses[Number(this.getAttribute("data-expname"))].name=this.value;});});
    document.querySelectorAll("[data-expamt]").forEach(function(inp){inp.addEventListener("change",function(){expenses[Number(this.getAttribute("data-expamt"))].amount=parseMoney(this.value);paint();});});
    document.querySelectorAll("[data-expdel]").forEach(function(b){b.addEventListener("click",function(){expenses.splice(Number(this.getAttribute("data-expdel")),1);paint();});});
    $("purExpAdd").addEventListener("click",function(){expenses.push({name:"",amount:0});paint();});
    $("purInvCancel").addEventListener("click",closeGenModal);
    var search=$("purInvSearch");
    search.addEventListener("input",function(){
      var q=(this.value||"").trim();if(!q){$("purInvPick").innerHTML="";return;}
      var nq=normAr(q),hits=S.products.filter(function(p){return normAr(p.name).indexOf(nq)>=0||normAr(p.barcode).indexOf(nq)>=0||normAr(p.item_code||"").indexOf(nq)>=0;}).slice(0,8);
      $("purInvPick").innerHTML=hits.map(function(p){return '<button type="button" class="btn-ghost btn-sm" data-purpick="'+esc(p.id)+'" style="margin:0 6px 6px 0">'+esc(p.name)+'</button>';}).join("")||'<div class="mini">مفيش أصناف مطابقة.</div>';
      document.querySelectorAll("[data-purpick]").forEach(function(b){b.addEventListener("click",function(){addProd(prodById(this.getAttribute("data-purpick")));});});
    });
    search.addEventListener("keydown",function(e){
      if(e.key!=="Enter")return;e.preventDefault();
      var q=(this.value||"").trim(),nq=normAr(q);
      var p=S.products.filter(function(x){return normAr(x.barcode)===nq||normAr(x.item_code||"")===nq;})[0]
        ||S.products.filter(function(x){return normAr(x.name).indexOf(nq)>=0;})[0];
      if(p)addProd(p);else toast("الصنف مش موجود");
    });
    function addProd(p){if(!p)return;var ex=lines.filter(function(l){return l.product_id===p.id;})[0];
      if(ex)ex.milli+=1000;else lines.push({product_id:p.id,name:p.name,unit:p.unit,factor:p.factor||1,milli:1000,free_milli:0,unit_cost:p.buy_price||0,sell_price:p.sell_price||0});
      paint();var s2=$("purInvSearch");if(s2)s2.focus();}
    $("purInvSave").addEventListener("click",async function(){
      if(!$("purInvSup").value)return toast("اختار المورد");
      if(!lines.length)return toast("ضيف صنف واحد على الأقل");
      var payload={supplier_id:$("purInvSup").value,supplier_ref:$("purInvRef").value,date:$("purInvDate").value,
        paid:parseMoney($("purInvPaid").value),pay_method:$("purInvMethod").value,note:$("purInvNote").value,
        update_prices:$("purInvUpdatePrices").checked,expenses:expenses.filter(function(e){return e.amount>0;}),
        lines:lines.map(function(l){return {product_id:l.product_id,name:l.name,unit:l.unit,factor:l.factor,milli:l.milli,free_milli:l.free_milli||0,unit_cost:l.unit_cost,sell_price:l.sell_price||0};})};
      try{var r=await sbRpc("pos_purchase_invoice_save",{p_token:S.sbToken,p_payload:payload});closeGenModal();toast("اتحفظت فاتورة الشراء رقم "+fmtPnum(r.invoice_no));await loadProducts();purTab="invoices";renderPurchasesView();}
      catch(e){toast("مقدرناش نحفظ: "+(e.message||e));}
    });
  }
  paint();
}

export { renderPurchasesView, purInvoiceDetail };
