import { auditRecord, flushOutbox, isCloud, loadProducts, outboxPut, refreshPending, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, featureOn, FEATURE_UPGRADE_MSG } from "../config.js";
import { dbGet, dbPut, idbTx } from "../db.js";
import { $, csvCell, ensureSections, esc, fmtN, fmtP, fmtPnum, normAr, parseMoney, parseQty, qtyLabel, toast, uid, unitLabel, genModal } from "../util.js";
import { prodById, renderCats, renderProducts, addToCart } from "./cashier.js";
import { printLabels } from "../print.js";


/* ===================== الأقسام ===================== */

var CATS = [];

function online(){ return isCloud() && navigator.onLine; }

function catPath(c){
  var parts = [c.name], cur = c, guard = 0;
  while(cur && cur.parent_id && guard++ < 10){
    cur = CATS.filter(function(x){ return x.id === cur.parent_id; })[0];
    if(cur) parts.unshift(cur.name);
  }
  return parts.join(" / ");
}
async function loadCategories(){
  if(!isCloud()){ CATS = []; return CATS; }
  try{
    var r = await sbRpc("pos_categories_tree", { p_token:S.sbToken });
    CATS = Array.isArray(r) ? r : [];
    window.__CATS = CATS;
  }catch(e){
    try{
      var r2 = await sbRpc("pos_categories_list", { p_token:S.sbToken });
      CATS = Array.isArray(r2) ? r2 : [];
      window.__CATS = CATS;
    }catch(e2){}
  }
  return CATS;
}
function fillCatSelect(selectedId){
  var sel = $("pfCat"); if(!sel) return;
  var cur = selectedId || sel.value || "";
  sel.innerHTML = '<option value="">— اختر القسم —</option>' + CATS.map(function(c){
    return '<option value="'+esc(c.id)+'">'+esc(catPath(c))+'</option>';
  }).join("") + '<option value="__new__">+ إضافة قسم جديد</option>';
  if(cur && CATS.some(function(c){ return c.id===cur; })) sel.value = cur;
}
function renderCatTable(){
  var body = $("catBody"); if(!body) return;
  if(!CATS.length){
    body.innerHTML = '<tr><td colspan="3" class="empty-note">مفيش أقسام لسه — ضيف أول قسم من فوق.</td></tr>';
    return;
  }
  var ordered = [];
  (function walk(parentId, depth){
    CATS.filter(function(c){ return (c.parent_id || null) === parentId; })
      .sort(function(a,b){ return (a.sort_order||0)-(b.sort_order||0) || String(a.name).localeCompare(String(b.name),"ar"); })
      .forEach(function(c){ ordered.push({ c:c, depth:depth }); walk(c.id, depth+1); });
  })(null, 0);
  CATS.forEach(function(c){
    if(!ordered.some(function(o){ return o.c.id === c.id; })) ordered.push({ c:c, depth:0 });
  });
  body.innerHTML = ordered.map(function(o){
    var c = o.c;
    return '<tr><td style="padding-right:'+(12+o.depth*28)+'px">'
      + '<span style="display:inline-block;width:14px;height:14px;border-radius:50%;vertical-align:middle;margin-left:8px;background:'+esc(c.color||"#94a3b8")+'"></span>'
      + '<b>'+esc(c.name)+'</b>'
      + (c.parent_id ? ' <span class="mini">قسم فرعي</span>' : '')
      + '</td><td><span class="badge">'+fmtN(c.products||0)+' صنف</span></td>'
      +'<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-catsub="'+esc(c.id)+'" title="إضافة قسم فرعي">+</button> '
      +'<button class="btn-ghost btn-sm" data-catedit="'+esc(c.id)+'">تعديل</button> '
      +'<button class="btn-ghost btn-sm" data-catdel="'+esc(c.id)+'">مسح</button></td></tr>';
  }).join("");
  body.querySelectorAll("[data-catsub]").forEach(function(b){
    b.addEventListener("click", function(){ openCatModal(null, b.getAttribute("data-catsub")); });
  });
  body.querySelectorAll("[data-catedit]").forEach(function(b){
    b.addEventListener("click", function(){
      var c = CATS.filter(function(x){ return x.id === b.getAttribute("data-catedit"); })[0];
      if(c) requireManager("تعديل قسم «"+c.name+"» — محتاج رقم سر المدير", function(){ openCatModal(c.id, null); }, true);
    });
  });
  body.querySelectorAll("[data-catdel]").forEach(function(b){
    b.addEventListener("click", function(){ deleteCategory(b.getAttribute("data-catdel")); });
  });
}
function openCatModal(id, parentId){
  var c = id ? CATS.filter(function(x){ return x.id === id; })[0] : null;
  var parent = c ? (c.parent_id || "") : (parentId || "");
  genModal(c ? "تعديل قسم" : "قسم جديد",
    '<div class="field"><label>اسم القسم</label><input id="catMName" value="'+esc(c ? c.name : "")+'" /></div>'
    + '<div class="field"><label>يتبع القسم</label><select id="catMParent">'
    + '<option value="">قسم رئيسي</option>'
    + CATS.filter(function(x){ return !c || x.id !== c.id; }).map(function(x){
        return '<option value="'+esc(x.id)+'"'+(x.id === parent ? " selected" : "")+'>'+esc(catPath(x))+'</option>';
      }).join("") + '</select></div>'
    + '<div class="field"><label>الترتيب</label><input id="catMSort" type="number" step="1" dir="ltr" style="text-align:left" value="'+(c ? (c.sort_order||0) : 0)+'" /></div>'
    + '<div class="field"><label>لون القسم</label><input id="catMColor" type="color" value="'+esc(c && c.color ? c.color : "#1a7f4b")+'" style="width:64px;height:40px;padding:2px" /></div>',
    [{ label:"حفظ", cls:"btn-green", cb:function(){
      var name = $("catMName").value.trim();
      if(!name){ toast("اكتب اسم القسم."); return false; }
      var payload = { id:c ? c.id : null, name:name,
        parent_id:$("catMParent").value || null,
        color:$("catMColor").value, sort_order:parseInt($("catMSort").value,10)||0 };
      sbRpc("pos_category_save2", { p_token:S.sbToken, p_payload:payload }).then(async function(){
        toast("اتحفظ القسم «"+name+"»");
        await loadCategories(); renderCatTable(); fillCatSelect($("pfCat") ? $("pfCat").value : null);
        await loadProducts(); renderInventory(); renderCats(); renderProducts();
      }).catch(function(e){ toast(e.message || "مقدرناش نحفظ القسم"); });
      return true;
    } }]);
  setTimeout(function(){ try{ $("catMName").focus(); }catch(e){} }, 60);
}

/* تعديل/حذف أي حاجة موجودة برّه الكاشير برقم سر المدير الأول، حتى لو
   اللي داخل مدير (force). الإضافة الجديدة بس من غير رقم سر. */
function renameCategory(id){
  var c = CATS.filter(function(x){ return x.id===id; })[0]; if(!c) return;
  requireManager("تعديل اسم قسم «"+c.name+"» — محتاج رقم سر المدير", function(){ renameCategoryGo(id); }, true);
}

async function renameCategoryGo(id){
  var c = CATS.filter(function(x){ return x.id===id; })[0]; if(!c) return;
  var name = window.prompt("اسم القسم الجديد", c.name);
  if(name===null) return;
  name = String(name).trim();
  if(!name || name===c.name) return;
  try{
    await sbRpc("pos_category_save", { p_token:S.sbToken, p_payload:{ id:id, name:name } });
    toast("اتغير اسم القسم لـ «"+name+"»");
    await loadCategories(); renderCatTable(); fillCatSelect($("pfCat").value||null);
    await loadProducts(); renderInventory(); renderCats(); renderProducts();
  }catch(e){ toast(e.message||"مقدرناش نغيّر القسم"); }
}

function deleteCategory(id){
  var c = CATS.filter(function(x){ return x.id===id; })[0]; if(!c) return;
  requireManager("حذف قسم «"+c.name+"» — محتاج رقم سر المدير", function(){ deleteCategoryGo(id); }, true);
}

async function deleteCategoryGo(id){
  var c = CATS.filter(function(x){ return x.id===id; })[0]; if(!c) return;
  if(!window.confirm("تمسح قسم «"+c.name+"»؟")) return;
  try{
    await sbRpc("pos_category_delete", { p_token:S.sbToken, p_id:id });
    toast("اتمسح القسم «"+c.name+"»");
    await loadCategories(); renderCatTable(); fillCatSelect($("pfCat").value||null);
  }catch(e){ toast(e.message||"مقدرناش نمسح القسم"); }
}

if($("catForm")) $("catForm").addEventListener("submit", function(e){ e.preventDefault(); openCatModal(null, null); });


/* إضافة قسم جديد من جوه فورم الصنف: اختيار «+ إضافة قسم جديد» بيفتح خانة صغيرة،
   وبمجرد الحفظ القسم بيتعمل وبيتحدد في القائمة عشان يكمّل حفظ الصنف. */
function ensureNewCatRow(){
  var sel = $("pfCat");
  if(!sel || $("pfNewCatRow")) return;
  var row = document.createElement("div");
  row.id = "pfNewCatRow";
  row.className = "hidden";
  row.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:8px";
  row.innerHTML = '<input id="pfNewCatName" placeholder="اسم القسم الجديد" style="flex:1" />'
    + '<button type="button" class="btn-green btn-sm" id="pfNewCatSave">إضافة</button>'
    + '<button type="button" class="btn-ghost btn-sm" id="pfNewCatCancel">إلغاء</button>';
  sel.parentNode.appendChild(row);
  $("pfNewCatCancel").addEventListener("click", function(){
    row.classList.add("hidden"); $("pfNewCatName").value = ""; sel.value = "";
  });
  $("pfNewCatSave").addEventListener("click", createCatFromItemForm);
  $("pfNewCatName").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); createCatFromItemForm(); } });
}

async function createCatFromItemForm(){
  var inp = $("pfNewCatName"), name = (inp && inp.value || "").trim();
  if(!name){ toast("اكتب اسم القسم."); return; }
  if(!isCloud()){ toast("الأقسام بتشتغل في الوضع السحابي."); return; }
  try{
    var r = await sbRpc("pos_category_save", { p_token:S.sbToken, p_payload:{ name:name } });
    await loadCategories();
    var newId = (r && (r.id || (r.category && r.category.id))) || null;
    if(!newId){
      var found = CATS.filter(function(c){ return String(c.name).trim() === name; })[0];
      newId = found ? found.id : null;
    }
    fillCatSelect(newId || null);
    if($("pfNewCatRow")) $("pfNewCatRow").classList.add("hidden");
    if(inp) inp.value = "";
    renderCatTable();
    toast("اتضاف القسم «"+name+"»");
  }catch(ex){ toast(ex.message || "مقدرناش نضيف القسم"); }
}

/* ===================== المخزون ===================== */

/* مفيش تواريخ صلاحية في المشروع ده (محل إكسسوارات). الفانكشن باقية
   عشان أي كود قديم بينادي عليها ما يقعش، وبترجع null على طول. */
function expiryState(p){ return null; }

var INV_PAGE = 120;

/* ------------------- أقسام شاشة المخزون -------------------
   زي الإعدادات: تنقّل فوق، قسم واحد باين، والاختيار بيتفتكر على
   الجهاز (pos_section_inv). الكروت الثابتة في index.html بتتنقل
   لقسمها هنا أول مرة (من غير تعديل index.html، عشان نسخة pos
   مختلفة)، واللوحات اللي بتترسم بالجافاسكربت (الاستيراد وطباعة
   الباركود) بتتحط في قسم «الاستيراد والباركود» بـ invHost.
   إضافة/تعديل صنف وتكويد منتج بيفضلوا في «الأصناف» (أزرار الشريط
   فوق الجدول + النوافذ برّه الشاشة أصلاً). */
var INV_SECTIONS = [
  { id:"items", label:"الأصناف" },
  { id:"archived", label:"الأصناف المؤرشفة" },
  { id:"cats",  label:"الأقسام" },
  { id:"warehouse", label:"المخزن" },
  { id:"transfers", label:"تحويل بين الفروع" },
  { id:"stkregister", label:"تسجيل حركة" },
  { id:"stklog", label:"سجل الحركات" },
  { id:"tools", label:"الاستيراد والباركود" }
];
var _invSections = null;

function ensureInventoryLayout(){
  var host = $("view-inventory");
  if(!host) return null;
  _invSections = ensureSections(host, "inv", INV_SECTIONS);
  if(!_invSections) return null;
  if(!document.getElementById("trHost")){
    var tr = document.createElement("div"); tr.id = "trHost";
    var trPane = _invSections.host ? _invSections.host("transfers") : null;
    (trPane || host).appendChild(tr);
  }
  if(!document.getElementById("whHost")){
    var wh = document.createElement("div"); wh.id = "whHost";
    var whPane = _invSections.host ? _invSections.host("warehouse") : null;
    (whPane || host).appendChild(wh);
  }
  var nav = $("invSecNav");
  if(nav){
    nav.setAttribute("aria-label", "أقسام المخزون");
    if(!nav._invWired){
      nav._invWired = true;
      nav.addEventListener("click", function(e){
        var b = e.target.closest ? e.target.closest("[data-secbtn]") : null;
        if(b && b.getAttribute("data-secbtn") === "archived") renderArchived();
        if(b && b.getAttribute("data-secbtn") === "warehouse") renderWarehouse();
        if(b && b.getAttribute("data-secbtn") === "transfers") renderTransfersPage();
        if(b && (b.getAttribute("data-secbtn") === "stkregister" || b.getAttribute("data-secbtn") === "stklog")){
          import("./stock.js").then(function(m){ m.renderStockView(); });
        }
        if(b && b.getAttribute("data-secbtn") === "cats"){
          renderCatTable();
          if(online()) loadCategories().then(function(){ renderCatTable(); fillCatSelect($("pfCat") ? $("pfCat").value || null : null); });
        }
      });
    }
  }
  /* التنقّل القديم (invTabs) بيختفي وبيحل محله تنقّل الأقسام؛
     العناصر بتفضل في الصفحة بمعرّفاتها زي ما هي. */
  var oldTabs = $("invTabs");
  if(oldTabs) oldTabs.classList.add("hidden");
  function move(el, secId){
    if(!el) return;
    var target = _invSections.host(secId);
    if(target && el.parentNode !== target) target.appendChild(el);
  }
  /* الكروت الثابتة: غلاف الأصناف (التنبيهات + جدول الأصناف والبحث
     وأزرار الإضافة/التكويد) وغلاف الأقسام (كارت الأقسام). الظهور
     بقى مسؤولية قسم الشاشة، فالغلافين نفسهم مش مخفيين. */
  move($("invTabItems"), "items");
  move($("invTabCats"), "cats");
  if($("invTabItems")) $("invTabItems").classList.remove("hidden");
  if($("invTabCats")) $("invTabCats").classList.remove("hidden");
  /* اللوحات المرسومة بالجافاسكربت لو كانت اتعملت قبل تقسيم الشاشة */
  move($("importPanel"), "tools");
  move($("labelPanel"), "tools");
  /* جدول الأقسام: من غير عرض أدنى يفرض سكرول أفقي على الموبايل */
  var catTable = $("catBody") && $("catBody").closest ? $("catBody").closest("table") : null;
  if(catTable) catTable.style.minWidth = "0";
  return _invSections;
}

function invHost(secId){
  var secs = ensureInventoryLayout();
  return secs ? secs.host(secId) : $("view-inventory");
}

/* توافق مع النداء القديم: invTab("items"|"cats") ودلوقتي "tools" كمان */
function invTab(which){
  var secs = ensureInventoryLayout();
  if(!secs) return;
  secs.show(which === "cats" ? "cats" : which === "tools" ? "tools" : which === "archived" ? "archived" : "items");
  if(which === "cats") renderCatTable();
  if(which === "archived") renderArchived();
}

/* opts.light: إعادة رسم جدول الأصناف بس (بحث/عرض المزيد) من غير
   تنبيهات ولا تحميل أقسام من السيرفر مع كل حرف — البحث يفضل سريع
   حتى مع ٥٠٠ صنف، والترقيم (INV_PAGE) زي ما هو. */

var _invSel = {};
function invSelCount(){ return Object.keys(_invSel).length; }
function paintInvPrintBtn(){
  var b = $("invPrintBarcodesBtn"); if(!b) return;
  b.classList.toggle("hidden", !invSelCount());
  b.textContent = "طباعة باركود (" + fmtN(invSelCount()) + ")";
}
async function openProductCard(p){
  var profit = p.buy_price > 0 ? Math.round((p.sell_price - p.buy_price) / p.buy_price * 1000) / 10 : null;
  var row = function(k,v){ return '<div class="inv-pay-row"><span>'+k+'</span><b>'+v+'</b></div>'; };
  var ov = document.createElement("div");
  ov.className = "split-overlay";
  ov.innerHTML = '<div class="split-card" style="width:min(860px,100%)">'
    + '<div style="display:flex;justify-content:space-between;align-items:center">'
    + '<h3 style="margin:0">'+esc(p.name)+'</h3>'
    + '<button type="button" class="btn-ghost" id="pcClose">×</button></div>'
    + '<div class="inv-tabs" style="display:flex;gap:8px;margin:14px 0;border-bottom:1px solid var(--line,#ddd);padding-bottom:8px">'
    + ["البيانات","المخزون","الحركة","الأسعار"].map(function(t,i){
        return '<button type="button" class="btn-ghost pc-tab" data-tab="'+i+'">'+t+'</button>';
      }).join("") + '</div>'
    + '<div class="pc-pane" data-pane="0">'
    + row("الكود", '<span dir="ltr">'+esc(p.item_code || p.barcode || "—")+'</span>')
    + row("الباركود", '<span dir="ltr">'+esc(p.barcode || "—")+'</span>')
    + row("النوع", "منتج عادي")
    + row("القسم", esc(p.category || "—"))
    + row("الوحدة", unitLabel(p.unit) + (p.unit === "carton" ? " ×" + fmtN(p.carton_factor) : ""))
    + row("التكلفة", fmtP(p.buy_price))
    + row("سعر البيع", fmtP(p.sell_price))
    + row("سعر الجملة", fmtP(p.wholesale_price || 0))
    + row("نصف الجملة", fmtP(p.half_wholesale_price || 0))
    + row("نسبة الربح", profit == null ? "—" : fmtN(profit) + "٪")
    + row("حد الطلب", qtyLabel(p.min_milli || 0, p.unit))
    + row("الحالة", p.archived ? "مؤرشف" : "فعال")
    + '</div>'
    + '<div class="pc-pane hidden" data-pane="1">'
    + '<div class="table-wrap"><table><thead><tr><th>الفرع</th><th>الكمية</th></tr></thead><tbody>'
    + '<tr><td>'+esc((S.store && S.store.name) || "الفرع الحالي")+'</td><td><b>'+qtyLabel(p.stock_milli || 0, p.unit)+'</b></td></tr>'
    + '</tbody></table></div>'
    + '<div class="actions" style="margin-top:14px;display:flex;gap:10px">'
    + '<button type="button" class="btn-green" id="pcAdjust">تسوية الكمية</button>'
    + '<button type="button" class="btn-ghost" id="pcWaste">تسجيل تالف</button></div></div>'
    + '<div class="pc-pane hidden" data-pane="2"><div class="mini">جاري جلب الحركة…</div></div>'
    + '<div class="pc-pane hidden" data-pane="3"><div class="mini">جاري جلب سجل الأسعار…</div></div>'
    + '<div class="actions" style="margin-top:16px;display:flex;gap:10px">'
    + '<button type="button" class="btn-green" id="pcEdit">تعديل</button>'
    + '<button type="button" class="btn-ghost" id="pcLabel">ملصق باركود</button>'
    + '<button type="button" class="btn-ghost" id="pcClose2">إغلاق</button></div></div>';
  document.body.appendChild(ov);
  function close(){ ov.remove(); }
  ov.querySelector("#pcClose").addEventListener("click", close);
  ov.querySelector("#pcClose2").addEventListener("click", close);
  ov.addEventListener("click", function(e){ if(e.target === ov) close(); });
  ov.querySelector("#pcEdit").addEventListener("click", function(){ close(); openProdModal(p.id); });
  ov.querySelector("#pcLabel").addEventListener("click", function(){
    printLabels([p], { w:40 }).catch(function(err){ toast("فشلت طباعة الباركود: "+(err.message||err)); });
  });
  function showTab(i){
    ov.querySelectorAll(".pc-pane").forEach(function(x){
      x.classList.toggle("hidden", x.getAttribute("data-pane") !== String(i));
    });
    ov.querySelectorAll(".pc-tab").forEach(function(x){
      var on = x.getAttribute("data-tab") === String(i);
      x.style.fontWeight = on ? "800" : "";
      x.style.border = on ? "2px solid var(--green,#1a7f4b)" : "";
      x.style.background = on ? "var(--green,#1a7f4b)" : "";
      x.style.color = on ? "#fff" : "";
    });
  }
  ov.querySelectorAll(".pc-tab").forEach(function(b){
    b.addEventListener("click", function(){ showTab(Number(b.getAttribute("data-tab"))); });
  });
  showTab(0);
  function stockAction(waste){
    genModal(waste ? "تسجيل تالف — " + p.name : "تسوية الكمية — " + p.name,
      '<div class="field"><label>' + (waste ? "عدد التالف" : "الكمية الصحيحة دلوقتي")
      + ' (' + unitLabel(p.unit) + ')</label>'
      + '<input id="pcQty" type="number" min="0" step="0.001" dir="ltr" style="text-align:left" value="'
      + (waste ? "" : (p.stock_milli || 0) / 1000) + '" /></div>'
      + '<div class="field"><label>السبب / البيان</label><input id="pcReason" /></div>',
      [{ label:"حفظ", cls:"btn-green", cb:function(){
        var qty = parseQty($("pcQty").value);
        var reason = $("pcReason").value.trim();
        if(waste && qty <= 0){ toast("اكتب عدد التالف."); return false; }
        if(!reason){ toast("اكتب السبب."); return false; }
        requireManager((waste ? "تسجيل تالف " : "تسوية كمية ") + p.name + " — محتاج رقم سر المدير", async function(){
          if(!online()){ toast("الحركة دي محتاجة نت عشان تتسجل على السيرفر."); return; }
          try{
            var diff = waste ? qty : Math.abs(qty - (p.stock_milli || 0));
            if(!waste && diff === 0){ toast("الكمية زي ما هي، مفيش تسوية."); return; }
            var kind = waste ? "waste" : (qty > (p.stock_milli || 0) ? "adjust_in" : "adjust_out");
            var r = await sbRpc("pos_stock_move", { p_token:S.sbToken, p_payload:{
              product_id:p.id, kind:kind, milli:diff, reason:reason, note:null } });
            toast("اتسجلت — الرصيد بقى " + qtyLabel(r.stock_milli, p.unit));
            await loadProducts(); renderInventory(); renderProducts();
            close();
          }catch(e){ toast("مقدرناش: " + (e.message || e)); }
        }, true);
        return true;
      } }]);
  }
  ov.querySelector("#pcAdjust").addEventListener("click", function(){ stockAction(false); });
  ov.querySelector("#pcWaste").addEventListener("click", function(){ stockAction(true); });
  /* الحركة والأسعار من السيرفر */
  if(online()){
    try{
      var data = await sbRpc("pos_product_card", { p_token:S.sbToken, p_product_id:p.id });
      var moves = (data && data.moves) || [];
      var bal = p.stock_milli || 0;
      var rowsHtml = moves.map(function(m){
        var after = bal; bal -= m.qty_milli;
        var neg = m.qty_milli < 0;
        return '<tr><td>'+esc(String(m.created_at).slice(0,16).replace("T"," "))+'</td>'
          + '<td>'+esc(m.kind_label || m.kind)+'</td>'
          + '<td style="color:'+(neg ? "#c0392b" : "#1a7f4b")+';font-weight:800" dir="ltr">'
          + (neg ? "−" : "+") + fmtN(Math.abs(m.qty_milli) / 1000) + '</td>'
          + '<td>'+qtyLabel(after, p.unit)+'</td><td>'+esc(m.user_name || "—")+'</td></tr>';
      }).join("");
      ov.querySelector('[data-pane="2"]').innerHTML = moves.length
        ? '<div class="table-wrap" style="max-height:380px;overflow:auto"><table><thead><tr><th>التاريخ</th><th>الحركة</th><th>الكمية</th><th>الرصيد بعدها</th><th>الموظف</th></tr></thead><tbody>'
          + rowsHtml + '</tbody></table></div>'
        : '<div class="empty-note">مفيش حركات مسجلة على الصنف ده لسه.</div>';
      var prices = (data && data.prices) || [];
      ov.querySelector('[data-pane="3"]').innerHTML = prices.length
        ? '<div class="table-wrap" style="max-height:380px;overflow:auto"><table><thead><tr><th>التاريخ</th><th>السعر قبل</th><th>السعر بعد</th><th>بيان التغيير</th><th>مين عدّله</th></tr></thead><tbody>'
          + prices.map(function(x){
              var m = /بيع\s+([0-9.]+)\s*←\s*([0-9.]+)/.exec(x.details || "");
              return '<tr><td>'+esc(String(x.at).slice(0,16).replace("T"," "))+'</td>'
                + '<td>'+(m ? esc(m[1]) + ' ج' : "—")+'</td><td><b>'+(m ? esc(m[2]) + ' ج' : "—")+'</b></td>'
                + '<td>'+esc(x.details)+'</td><td>'+esc(x.user_name || "—")+'</td></tr>';
            }).join("") + '</tbody></table></div>'
        : '<div class="empty-note">السعر الحالي ' + fmtP(p.sell_price) + ' — مفيش تعديلات سعر مسجلة لسه.</div>';
    }catch(e){
      ov.querySelector('[data-pane="2"]').innerHTML = '<div class="empty-note">مقدرناش نجيب الحركة: ' + esc(e.message || e) + '</div>';
      ov.querySelector('[data-pane="3"]').innerHTML = '<div class="empty-note">السعر الحالي ' + fmtP(p.sell_price) + '</div>';
    }
  } else {
    ov.querySelector('[data-pane="2"]').innerHTML = '<div class="empty-note">الحركة بتتجاب من السيرفر — وصّل النت.</div>';
    ov.querySelector('[data-pane="3"]').innerHTML = '<div class="empty-note">السعر الحالي ' + fmtP(p.sell_price) + ' — سجل التعديلات بييجي من السيرفر.</div>';
  }
}
function openPrintBarcodes(){
  var list = S.products.filter(function(p){ return _invSel[p.id]; });
  if(!list.length){ toast("حدد أصناف الأول."); return; }
  genModal("طباعة باركود",
    list.map(function(p){
      return '<div class="field" style="display:flex;gap:10px;align-items:center;justify-content:space-between">'
        + '<span><b>'+esc(p.name)+'</b> <span class="mini" dir="ltr">'+esc(p.barcode || "")+'</span></span>'
        + '<input class="bc-count" data-pid="'+esc(p.id)+'" type="number" min="0" step="1" value="1" dir="ltr" style="width:90px;text-align:left" /></div>';
    }).join(""),
    [{ label:"طباعة", cls:"btn-green", cb:function(){
      var batch = [];
      document.querySelectorAll(".bc-count").forEach(function(inp){
        var p = prodById(inp.getAttribute("data-pid"));
        var n = Math.max(0, parseInt(inp.value, 10) || 0);
        for(var i=0;i<n;i++) batch.push(p);
      });
      if(!batch.length){ toast("حدد عدد باركود واحد على الأقل."); return false; }
      printLabels(batch, { w:40 }).catch(function(err){ toast("فشلت طباعة الباركود: "+(err.message||err)); });
      return true;
    } }]);
}
function renderInventory(opts){
  ensureInventoryLayout();
  var light = !!(opts && opts.light);
  if(!light){
    renderImportPanel().catch(function(){});
    renderLabelPanel().catch(function(){});
    var card = $("catCard");
    if(card) card.classList.toggle("hidden", !isCloud());
    if(online()){
      loadCategories().then(function(){ renderCatTable(); fillCatSelect($("pfCat").value||null); });
    } else {
      renderCatTable();
    }
  }
  if(!light){
    var alerts = [];
    S.products.forEach(function(p){
      if((p.stock_milli||0)<=0) alerts.push({ cls:"", txt:"<b>"+esc(p.name)+"</b> نفد من المخزون تماماً." });
      else if((p.stock_milli||0)<=(p.min_milli||0)) alerts.push({ cls:"warn", txt:"<b>"+esc(p.name)+"</b> قرب يخلص: المتبقي "+qtyLabel(p.stock_milli||0,p.unit)+"." });
    });
    $("alertsBox").innerHTML = alerts.length
      ? '<div class="card" style="padding:14px 18px"><h3 style="margin:0 0 10px;font-size:16px">🔔 تنبيهات النواقص ('+fmtN(alerts.length)+')</h3>'
        + alerts.map(function(a){ return '<div class="alert-item '+a.cls+'"><span>'+a.txt+'</span></div>'; }).join("") + '</div>'
      : '<div class="card" style="padding:14px 18px">✅ مفيش تنبيهات — المخزون تمام.</div>';
  }
  var q = ($("invSearch").value||"").trim();
  var nq = normAr(q);
  var all = S.products.filter(function(p){ return !nq || normAr(p.name).indexOf(nq)>=0 || normAr(p.barcode).indexOf(nq)>=0; });
  var shownCount = window.__invShown || INV_PAGE;
  var list = all.length > shownCount ? all.slice(0, shownCount) : all;
  $("invBody").innerHTML = list.map(function(p){
    var st = p.archived ? '<span class="badge">مؤرشف</span>'
      : (p.stock_milli||0)<=0 ? '<span class="badge low">نافد — فعال</span>'
      : ((p.stock_milli||0)<=(p.min_milli||0) ? '<span class="badge warn">قرب يخلص — فعال</span>' : '<span class="badge ok">متاح — فعال</span>');
    return '<tr data-prod="'+esc(p.id)+'" style="cursor:pointer"><td><input type="checkbox" class="inv-sel" data-sel="'+esc(p.id)+'"'+(_invSel[p.id]?' checked':'')+' /></td><td><b>'+esc(p.name)+'</b><br><span style="color:var(--ink2);font-size:12px">'+esc(p.category||"")+'</span></td>'
      +'<td style="direction:ltr;text-align:right">'+esc(p.barcode)+'</td>'
      +'<td>'+unitLabel(p.unit)+(p.unit==="carton"?' ×'+fmtN(p.carton_factor):'')+'</td>'
      +'<td>'+fmtP(p.buy_price)+'</td><td>'+fmtP(p.sell_price)+'</td>'
      +'<td><b>'+qtyLabel(p.stock_milli||0,p.unit)+'</b></td><td>'+qtyLabel(p.min_milli||0,p.unit)+'</td>'
      +'<td>'+st+'</td>'
      +'<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-edit="'+esc(p.id)+'">تعديل</button>'
      +' <button class="btn-ghost btn-sm" data-label="'+esc(p.id)+'">باركود</button>'
      +((p.stock_milli||0)<=0 ? ' <button class="btn-ghost btn-sm" data-archive="'+esc(p.id)+'">أرشفة</button>' : '')
      +'</td></tr>';
  }).join("") || '<tr><td colspan="10" class="empty-note">مفيش أصناف مطابقة.</td></tr>';
  if(all.length > list.length){
    var more = document.createElement("tr");
    more.innerHTML = '<td colspan="10" style="text-align:center;padding:12px">'
      + '<button type="button" class="btn-ghost btn-sm" id="invMore">عرض المزيد ('+fmtN(all.length - list.length)+' متبقي)</button>'
      + '<div class="mini" style="margin-top:6px">ظاهر '+fmtN(list.length)+' من '+fmtN(all.length)+' صنف</div></td>';
    $("invBody").appendChild(more);
    var mb = $("invMore");
    if(mb) mb.addEventListener("click", function(){ window.__invShown = (window.__invShown||INV_PAGE) + INV_PAGE; renderInventory({ light:true }); });
  }
  var bs = $("invBody").querySelectorAll("[data-edit]");
  for(var i=0;i<bs.length;i++) bs[i].addEventListener("click", function(){ openProdModal(this.getAttribute("data-edit")); });
  var lb = $("invBody").querySelectorAll("[data-label]");
  for(var j=0;j<lb.length;j++) lb[j].addEventListener("click", function(){
    var p = prodById(this.getAttribute("data-label"));
    if(!p) return;
    printLabels([p], { w:40 }).catch(function(err){ toast("فشلت طباعة الباركود: "+(err.message||err)); });
  });
  var ab = $("invBody").querySelectorAll("[data-archive]");
  for(var k=0;k<ab.length;k++) ab[k].addEventListener("click", function(){ archiveProduct(this.getAttribute("data-archive"), true); });
  $("invBody").querySelectorAll(".inv-sel").forEach(function(chk){
    chk.addEventListener("click", function(e){ e.stopPropagation(); });
    chk.addEventListener("change", function(){
      if(chk.checked) _invSel[chk.getAttribute("data-sel")] = true;
      else delete _invSel[chk.getAttribute("data-sel")];
      paintInvPrintBtn();
    });
  });
  $("invBody").querySelectorAll("tr[data-prod]").forEach(function(tr){
    tr.addEventListener("click", function(e){
      if(e.target.closest("button") || e.target.closest("input")) return;
      var p = prodById(tr.getAttribute("data-prod"));
      if(p) openProductCard(p);
    });
  });
  paintInvPrintBtn();
  if($("archivedJumpBtn")) $("archivedJumpBtn").textContent = "الأصناف المؤرشفة ("+fmtN((S.archivedProducts||[]).length)+") — استرجاع";
  renderArchived();
}

/* أرشفة صنف غير متاح (نافد): بيختفي من الكاشير والبحث والمخزون
   العادي وبيروح قسم «الأصناف المؤرشفة»، والتاريخ والفواتير القديمة
   زي ما هي. الاسترجاع بيرجّعه للمخزون. الاتنين برقم سر المدير. */
function archiveProduct(id, archived){
  var p = (archived ? S.products : (S.archivedProducts||[])).filter(function(x){ return x.id===id; })[0];
  if(!p) return;
  requireManager((archived ? "أرشفة صنف «" : "استرجاع صنف «") + p.name + "» — محتاج رقم سر المدير", function(){
    if(!window.confirm(archived
      ? "تأرشف «"+p.name+"»؟ هيختفي من الكاشير والمخزون ويروح «الأصناف المؤرشفة»، وتقدر تسترجعه من هناك في أي وقت."
      : "تسترجع «"+p.name+"» من الأرشيف؟ هيرجع يظهر في المخزون والكاشير.")) return;
    setProductArchived(p, archived);
  }, true);
}

async function setProductArchived(p, archived){
  var rec = Object.assign({}, p, { archived:!!archived, updated_at:new Date().toISOString() });
  await dbPut("products", rec);
  await idbTx(["audit","outbox"], "readwrite", function(t){
    auditRecord(t, archived ? "product_archive" : "product_restore",
      (archived ? "أرشفة صنف: " : "استرجاع صنف من الأرشيف: ") + rec.name, "product:"+rec.id);
    if(isCloud()) outboxPut(t, "product", rec, rec.id);
  });
  await loadProducts();
  renderInventory(); renderCats(); renderProducts();
  await refreshPending(); flushOutbox(true);
  toast(archived ? "اتأرشف الصنف: "+rec.name : "رجع الصنف من الأرشيف: "+rec.name);
}

function renderArchived(){
  var host = invHost("archived");
  if(!host) return;
  var card = $("archivedPanel");
  if(!card){
    card = document.createElement("div");
    card.className = "card"; card.id = "archivedPanel"; card.style.marginBottom = "16px";
    host.appendChild(card);
  }
  var list = S.archivedProducts || [];
  card.innerHTML = '<h3 style="margin-top:0">الأصناف المؤرشفة ('+fmtN(list.length)+')</h3>'
    + '<p class="hint-line">أصناف اتأرشفت عشان مش متاحة — مش ظاهرة في الكاشير ولا البحث ولا المخزون العادي، وفواتيرها القديمة زي ما هي. «استرجاع» بيرجّع الصنف للمخزون.</p>'
    + (list.length
      ? '<div class="table-wrap"><table><thead><tr><th>الصنف</th><th>الباركود</th><th>الوحدة</th><th>سعر البيع</th><th>الكمية</th><th></th></tr></thead><tbody>'
        + list.map(function(p){
            return '<tr><td><b>'+esc(p.name)+'</b><br><span style="color:var(--ink2);font-size:12px">'+esc(p.category||"")+'</span></td>'
              + '<td style="direction:ltr;text-align:right">'+esc(p.barcode)+'</td>'
              + '<td>'+unitLabel(p.unit)+'</td><td>'+fmtP(p.sell_price)+'</td>'
              + '<td>'+qtyLabel(p.stock_milli||0,p.unit)+'</td>'
              + '<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-restore="'+esc(p.id)+'">استرجاع</button></td></tr>';
          }).join("")
        + '</tbody></table></div>'
      : '<div class="empty-note">مفيش أصناف مؤرشفة.</div>');
  var rb = card.querySelectorAll("[data-restore]");
  for(var i=0;i<rb.length;i++) rb[i].addEventListener("click", function(){ archiveProduct(this.getAttribute("data-restore"), false); });
}

if($("invSearch")) $("invSearch").addEventListener("input", function(){ window.__invShown = INV_PAGE; renderInventory({ light:true }); });


if($("addProdBtn")) $("addProdBtn").addEventListener("click", function(){ openProdModal(null); });
if($("invPrintBarcodesBtn")) $("invPrintBarcodesBtn").addEventListener("click", openPrintBarcodes);
/* زرار واضح في شريط الأصناف يوصل لقسم المؤرشفة والاسترجاع في كل التصميمات */
if($("archivedJumpBtn")) $("archivedJumpBtn").addEventListener("click", function(){ invTab("archived"); });


/* الوحدة هي وحدة البيع للصنف: الكمية وحد التنبيه والاسعار كلها بنفس الوحدة.
   عدد القطع في الكرتونة بيخص المشتريات بس، ومالوش لازمة مع الكيلو. */
function applyUnitUI(unit){
  var lbl = unit==="kg" ? "كيلو" : unit==="carton" ? "كرتونة" : "قطعة";
  ["pfQtyUnit","pfMinUnit"].forEach(function(id){ if($(id)) $(id).textContent = lbl; });
  ["pfBuyUnit","pfSellUnit"].forEach(function(id){ if($(id)) $(id).textContent = "لل"+lbl; });
  var wrap = $("pfFactorWrap");
  if(wrap){
    var show = unit!=="kg";
    wrap.classList.toggle("hidden", !show);
    if(!show) $("pfFactor").value = 1;
  }
}

if($("pfUnit")) $("pfUnit").addEventListener("change", function(){ applyUnitUI(this.value); });


var _afterSaveAdd = null;
var _skipCatCheck = false;

/* فتح صنف موجود للتعديل برقم سر المدير الأول — وده بيغطي زرار «تعديل»
   في الجدول، واختيار صنف من الاقتراحات جوه الفورم، و«افتح المنتج ده»
   من التكويد لما الباركود يكون متسجل. الصنف الجديد (pid فاضي، ومنه
   اللي بييجي من الكاشير بباركود مش موجود) بيفتح على طول من غير رقم سر،
   والحفظ بعد الفتح مش بيطلب الرقم تاني. */
function openProdModal(pid, opts){
  var p = pid ? prodById(pid) : null;
  if(p){
    requireManager("تعديل صنف «"+p.name+"» — محتاج رقم سر المدير", function(){ openProdModalGo(pid, opts); }, true);
    return;
  }
  openProdModalGo(pid, opts);
}

function openProdModalGo(pid, opts){
  var p = pid ? prodById(pid) : null;
  opts = opts || {};
  _afterSaveAdd = null;
  _skipCatCheck = !!opts.thenAddToCart;
  $("prodModalTitle").textContent = p ? "تعديل صنف — "+p.name : "إضافة صنف جديد";
  $("pfId").value = p ? p.id : "";
  $("pfName").value = p ? p.name : "";
  $("pfBarcode").value = p ? p.barcode : "";

  var cloudCat = isCloud();
  if($("pfCat")) $("pfCat").classList.toggle("hidden", !cloudCat);
  if($("pfCatHint")) $("pfCatHint").classList.toggle("hidden", !cloudCat);
  if($("pfCatText")) $("pfCatText").classList.toggle("hidden", cloudCat);
  if(cloudCat){
    fillCatSelect(p ? (p.category_id||null) : null);
    if(!CATS.length) loadCategories().then(function(){ fillCatSelect(p ? (p.category_id||null) : null); });
  } else {
    $("pfCatText").value = p ? (p.category||"") : "";
  }
  $("pfUnit").value = p ? p.unit : "piece";
  $("pfFactor").value = p ? (p.carton_factor||1) : 1;
  $("pfBuy").value = p ? (p.buy_price/100) : "";
  $("pfSell").value = p ? (p.sell_price/100) : "";
  if($("pfWholesale")) $("pfWholesale").value = p ? ((p.wholesale_price||0)/100) : "";
  if($("pfHalf")) $("pfHalf").value = p ? ((p.half_wholesale_price||0)/100) : "";
  $("pfQty").value = p ? (p.stock_milli/1000) : "";
  $("pfMin").value = p ? (p.min_milli/1000) : 5;
  if($("pfImage")){ $("pfImage").value = p ? (p.image_url||"") : ""; paintPfImage(); }
  if($("pfExpiry")) $("pfExpiry").value = p && p.expiry_date ? String(p.expiry_date).slice(0,10) : "";

  if(opts && opts.barcode && !p){ $("pfBarcode").value = String(opts.barcode); }
  if($("pfCat")) $("pfCat").required = !_skipCatCheck;
  if(opts && opts.thenAddToCart){ _afterSaveAdd = { barcode: String(opts.barcode || "") }; }
  applyUnitUI($("pfUnit").value);
  ensureNewCatRow();
  wireProdSuggest();
  if($("pfNewCatRow")) $("pfNewCatRow").classList.add("hidden");
  if($("pfCat") && !$("pfCat")._newCatWired){
    $("pfCat")._newCatWired = true;
    $("pfCat").addEventListener("change", function(){
      var row = $("pfNewCatRow");
      if(!row) return;
      if(this.value === "__new__"){ row.classList.remove("hidden"); if($("pfNewCatName")) $("pfNewCatName").focus(); }
      else row.classList.add("hidden");
    });
  }
  $("prodModal").classList.remove("hidden");
  if(opts && opts.barcode && !p){ try{ $("pfName").focus(); }catch(e){} }
}

if($("prodCancel")) $("prodCancel").addEventListener("click", function(){ closeSug(); $("prodModal").classList.add("hidden"); });


if($("prodForm")) $("prodForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var id = $("pfId").value;
  var selCat = $("pfCat");
  var catId = (isCloud() && selCat && selCat.value && selCat.value !== "__new__") ? selCat.value : null;
  var catName = isCloud()
    ? (catId ? selCat.options[selCat.selectedIndex].text : "")
    : ($("pfCatText").value.trim());
  var data = {
    name: $("pfName").value.trim(), barcode: $("pfBarcode").value.trim(),
    category: catName || "باقي", category_id: catId,
    item_code: "",
    unit: $("pfUnit").value, carton_factor: ($("pfUnit").value==="kg" ? 1 : Math.max(1, parseInt($("pfFactor").value,10)||1)),
    buy_price: parseMoney($("pfBuy").value), sell_price: parseMoney($("pfSell").value),
    wholesale_price: $("pfWholesale") ? parseMoney($("pfWholesale").value) : 0,
    half_wholesale_price: $("pfHalf") ? parseMoney($("pfHalf").value) : 0,
    stock_milli: parseQty($("pfQty").value), min_milli: parseQty($("pfMin").value),
    expiry_date: ($("pfExpiry") && $("pfExpiry").value) || null, online_ok: true, image_url: ($("pfImage") ? $("pfImage").value.trim() : "") || null, active:true, updated_at:new Date().toISOString()
  };
  if(!data.name || !data.barcode){ toast("اسم الصنف والباركود مطلوبين."); return; }
  if(isCloud() && !catId && !_skipCatCheck){ toast("اختار القسم — لو مفيش أقسام ضيفها من كارت «الأقسام» الأول."); return; }
  if(isCloud() && !catId && _skipCatCheck){ catName = catName || "باقي"; }
  if(data.sell_price<=0){ toast("سعر البيع لازم يكون أكبر من صفر."); return; }
  var dup = S.products.filter(function(p){ return String(p.barcode)===data.barcode && p.id!==id; })[0];
  if(dup){ toast("الباركود مستخدم في صنف تاني: "+dup.name); return; }
  var old = id ? await dbGet("products", id) : null;
  var rec = Object.assign({ id: id||uid(), store_id:S.store.id }, old||{}, data);
  await dbPut("products", rec);
  if(old && (old.sell_price!==rec.sell_price || old.buy_price!==rec.buy_price)){
    await idbTx(["audit","outbox"],"readwrite", function(t){
      auditRecord(t, "price_edit", "تعديل سعر "+rec.name+": بيع "+fmtPnum(old.sell_price||0)+" ← "+fmtPnum(rec.sell_price)
        +" · شراء "+fmtPnum(old.buy_price||0)+" ← "+fmtPnum(rec.buy_price), "product:"+rec.id);
      if(isCloud()){ outboxPut(t, "product", rec, rec.id); outboxPut(t, "product_prices", rec, rec.id); }
    });
  } else if(isCloud()){
    await idbTx(["outbox"],"readwrite", function(t){ outboxPut(t,"product",rec,rec.id); outboxPut(t,"product_prices",rec,rec.id); });
  }
  $("prodModal").classList.add("hidden");
  await loadProducts();
  renderInventory(); renderCats(); renderProducts();
  await refreshPending(); flushOutbox(true);
  toast(id ? "اتعدل الصنف: "+rec.name : "اتضاف الصنف: "+rec.name);
  /* لو اتعمل من الكاشير بعد باركود مش موجود: بنضيفه للسلة على طول */
  if(!id && _afterSaveAdd){
    _afterSaveAdd = null; _skipCatCheck = false;
    try{
      addToCart(rec.id, null);
      var inCart = (S.cart||[]).some(function(l){ return l.pid===rec.id; });
      if(!inCart){
        /* رصيد صفر: بنضيفه للسلة برضه عشان الكاشير يكمّل البيع، مع تنبيه */
        S.cart.push({ pid:rec.id, name:rec.name, unit:rec.unit,
          factor:(rec.unit==="carton" ? (rec.carton_factor||1) : 1),
          milli:1000, unit_price:rec.sell_price });
        import("./cart.js").then(function(M){ if(M && M.renderCart) M.renderCart(); }).catch(function(){});
        toast("اتضاف للسلة: "+rec.name+" — الرصيد صفر، عدّل رصيده من المخزون.");
      } else {
        toast("اتضاف للسلة: "+rec.name);
      }
    }catch(e){}
    var nb = $("noProd"); if(nb){ nb.classList.add("hidden"); nb.innerHTML = ""; }
  } else {
    _afterSaveAdd = null;
  }
});


/* ===================== استيراد الأصناف من ملف ===================== */
/* محلل ومتحقق الملف — دوال صافية */

function stripBom(s){ return s && s.charCodeAt(0) === 0xfeff ? s.slice(1) : s; }

function parseCsv(text){
  var t = stripBom(String(text == null ? "" : text)).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  var firstLine = t.split("\n")[0] || "";
  var delim = (firstLine.split(";").length > firstLine.split(",").length) ? ";" : ",";
  var rows = [], row = [], field = "", q = false;
  for(var i = 0; i < t.length; i++){
    var ch = t[i];
    if(q){
      if(ch === '"'){
        if(t[i+1] === '"'){ field += '"'; i++; }
        else q = false;
      } else field += ch;
    } else {
      if(ch === '"') q = true;
      else if(ch === delim) { row.push(field); field = ""; }
      else if(ch === "\n"){ row.push(field); rows.push(row); row = []; field = ""; }
      else field += ch;
    }
  }
  if(field.length || row.length){ row.push(field); rows.push(row); }
  return rows.filter(function(r){ return r.some(function(c){ return String(c).trim() !== ""; }); });
}

var IMP_COLS = [
  { key:"name",     names:["name","اسم","الاسم","اسم الصنف","صنف"] },
  { key:"barcode",  names:["barcode","باركود","الباركود","كود"] },
  { key:"category", names:["category","تصنيف","التصنيف","قسم","القسم","الفئة","فئة"] },
  { key:"unit",     names:["unit","وحدة","الوحدة"] },
  { key:"buy",      names:["buy","buy_price","cost","سعر الشراء","شراء","تكلفة","التكلفة","سعر التكلفة"] },
  { key:"sell",     names:["sell","sell_price","price","سعر البيع","بيع","السعر"] },
  { key:"stock",    names:["stock","opening_stock","رصيد","الرصيد","مخزون","المخزون","كمية","الكمية","qty","quantity"] },
  { key:"factor",   names:["carton_factor","factor","معامل الكرتونة","المعامل","عدد القطع","قطع الكرتونة"] }
];

function impMapHeader(headerRow){
  var map = {}, missing = [];
  var norm = headerRow.map(function(h){ return String(h||"").trim().toLowerCase(); });
  IMP_COLS.forEach(function(c){
    var idx = -1;
    for(var i = 0; i < norm.length; i++){ if(c.names.indexOf(norm[i]) >= 0){ idx = i; break; } }
    if(idx >= 0) map[c.key] = idx; else missing.push(c.key);
  });
  return { map:map, missing:missing };
}

function impToMoney(v){
  var s = String(v == null ? "" : v).replace(/[٠-٩]/g, function(d){ return "٠١٢٣٤٥٦٧٨٩".indexOf(d); })
    .replace(/[,\s]/g, "").replace(/[^\d.\-]/g, "");
  if(s === "" || s === "." || s === "-") return null;
  var n = Number(s);
  if(!isFinite(n)) return null;
  return Math.round(n * 100);
}

var IMP_UNITS = { "قطعة":"piece", "piece":"piece", "كرتونة":"carton", "carton":"carton", "كيلو":"kg", "kg":"kg", "كجم":"kg", "لتر":"piece", "liter":"piece", "علبة":"piece", "pack":"piece", "pcs":"piece", "حبة":"piece" };

function impToQty(v){
  var s = String(v == null ? "" : v).replace(/[٠-٩]/g, function(d){ return "٠١٢٣٤٥٦٧٨٩".indexOf(d); }).replace(/[,\s]/g, "").replace(/[^\d.\-]/g, "");
  if(s === "" || s === "." || s === "-") return null;
  var n = Number(s);
  if(!isFinite(n)) return null;
  return Math.round(n * 1000);
}

function impValidate(rows, opts){
  opts = opts || {};
  var existingBarcodes = opts.existingBarcodes || {};
  var hdr = impMapHeader(rows[0] || []);
  if(hdr.missing.indexOf("name") >= 0) return { fatal:"مفيش عمود الاسم في الملف", map:hdr.map };
  if(hdr.missing.indexOf("sell") >= 0) return { fatal:"مفيش عمود سعر البيع في الملف", map:hdr.map };
  var ok = [], bad = [], seen = {};
  for(var r = 1; r < rows.length; r++){
    var raw = rows[r];
    var cell = function(k){ var i = hdr.map[k]; return i === undefined ? "" : String(raw[i] == null ? "" : raw[i]).trim(); };
    var line = r + 1, name = cell("name"), bc = cell("barcode").replace(/\s/g,"");
    var unitRaw = cell("unit").toLowerCase(), unit = IMP_UNITS[unitRaw] || "piece";
    var buy = cell("buy") === "" ? 0 : impToMoney(cell("buy"));
    var sell = impToMoney(cell("sell"));
    var stock = cell("stock") === "" ? 0 : impToQty(cell("stock"));
    var factor = cell("factor") === "" ? 1 : parseInt(String(cell("factor")).replace(/[^\d]/g,""), 10);
    var errs = [];
    if(!name) errs.push("الاسم فاضي");
    if(name.length > 120) errs.push("الاسم أطول من ١٢٠ حرف");
    if(sell === null || sell <= 0) errs.push("سعر البيع مش رقم صحيح");
    if(buy === null || buy < 0) errs.push("سعر الشراء مش رقم صحيح");
    if(stock === null || stock < 0) errs.push("الرصيد مش رقم صحيح");
    if(!(factor >= 1)) errs.push("معامل الكرتونة مش رقم صحيح");
    if(cell("unit") !== "" && !IMP_UNITS[unitRaw]) errs.push("وحدة غير معروفة: " + cell("unit"));
    if(bc){
      if(!/^\d{6,20}$/.test(bc)) errs.push("الباركود لازم أرقام من ٦ لـ ٢٠");
      else if(seen[bc]) errs.push("باركود مكرر في الملف (سطر " + seen[bc] + ")");
      /* باركود موجود = تحديث للصنف الحالي مش رفض */
      if(!seen[bc]) seen[bc] = line;
    }
    var exist = bc ? existingBarcodes[bc] : null;
    var rec = { line:line, name:name, barcode:bc || null, category:cell("category") || "عام", unit:unit,
      carton_factor:(unit === "kg" ? 1 : Math.max(1, factor || 1)),
      existingId:(exist && exist.id) || null, existingName:(exist && exist.name) || "",
      buy_price:buy === null ? 0 : buy, sell_price:sell === null ? 0 : sell, stock_milli:stock === null ? 0 : stock };
    if(errs.length) bad.push({ line:line, name:name, errors:errs, raw:raw });
    else ok.push(rec);
  }
  return { map:hdr.map, missing:hdr.missing, ok:ok, bad:bad, total:rows.length - 1 };
}

/* توحيد اسم القسم للمقارنة فقط — الاسم المخزّن بيفضل زي ما هو */
function impNormName(s){
  var t = String(s == null ? "" : s);
  try{ t = t.normalize("NFC"); }catch(e){}
  return t
    .replace(/[\u0640]/g, "")
    .replace(/[\u064B-\u0652\u0670]/g, "")
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function impResolveCats(recs, existing){
  var byNorm = {};
  (existing || []).forEach(function(c){
    var k = impNormName(c.name);
    if(k && byNorm[k] === undefined) byNorm[k] = c;
  });
  var toCreate = [], created = {}, out = [];
  recs.forEach(function(r){
    var k = impNormName(r.category);
    if(!k) k = impNormName("عام");
    var hit = byNorm[k];
    if(hit){ out.push({ rec:r, catId:hit.id, catName:hit.name, create:false }); return; }
    if(created[k] === undefined){ created[k] = toCreate.length; toCreate.push({ norm:k, name:String(r.category || "عام").trim() || "عام" }); }
    out.push({ rec:r, catId:null, catName:toCreate[created[k]].name, create:true });
  });
  return { rows:out, toCreate:toCreate.map(function(x){ return x.name; }) };
}


/* ---- قارئ xlsx بسيط من غير مكتبات: zip + DecompressionStream + DOMParser ---- */
async function impUnzip(buf){
  var dv = new DataView(buf), u8 = new Uint8Array(buf), files = {};
  var eocd = -1;
  for(var i = u8.length - 22; i >= 0 && i > u8.length - 66000; i--){
    if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
  }
  if(eocd < 0) throw new Error("مش ملف xlsx سليم");
  var count = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true);
  var dec = new TextDecoder();
  for(var n = 0; n < count; n++){
    if(dv.getUint32(off, true) !== 0x02014b50) break;
    var method = dv.getUint16(off + 10, true);
    var compSize = dv.getUint32(off + 20, true);
    var nameLen = dv.getUint16(off + 28, true), extraLen = dv.getUint16(off + 30, true), commentLen = dv.getUint16(off + 32, true);
    var localOff = dv.getUint32(off + 42, true);
    var name = dec.decode(u8.subarray(off + 46, off + 46 + nameLen));
    var lNameLen = dv.getUint16(localOff + 26, true), lExtraLen = dv.getUint16(localOff + 28, true);
    var dataStart = localOff + 30 + lNameLen + lExtraLen;
    files[name] = { method:method, data:u8.subarray(dataStart, dataStart + compSize) };
    off += 46 + nameLen + extraLen + commentLen;
  }
  async function read(name){
    var f = files[name]; if(!f) return null;
    if(f.method === 0) return new TextDecoder().decode(f.data);
    if(f.method !== 8 || typeof DecompressionStream === "undefined") throw new Error("المتصفح مش بيدعم فك ضغط xlsx — احفظ الملف CSV وارفعه");
    var stream = new Blob([f.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(stream).text();
  }
  return { names:Object.keys(files), read:read };
}

async function impParseXlsx(buf){
  var zip = await impUnzip(buf);
  var shared = [];
  var ssXml = await zip.read("xl/sharedStrings.xml");
  if(ssXml){
    var ssDoc = new DOMParser().parseFromString(ssXml, "text/xml");
    var sis = ssDoc.getElementsByTagName("si");
    for(var i = 0; i < sis.length; i++){
      var ts = sis[i].getElementsByTagName("t"), txt = "";
      for(var j = 0; j < ts.length; j++) txt += ts[j].textContent;
      shared.push(txt);
    }
  }
  var sheetName = zip.names.filter(function(n){ return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); }).sort()[0];
  if(!sheetName) throw new Error("مفيش ورقة بيانات في الملف");
  var doc = new DOMParser().parseFromString(await zip.read(sheetName), "text/xml");
  var rowEls = doc.getElementsByTagName("row"), rows = [];
  for(var r = 0; r < rowEls.length; r++){
    var cells = rowEls[r].getElementsByTagName("c"), row = [];
    for(var c = 0; c < cells.length; c++){
      var cell = cells[c], ref = cell.getAttribute("r") || "";
      var letters = ref.replace(/[^A-Z]/g, ""), col = 0;
      for(var k = 0; k < letters.length; k++) col = col * 26 + (letters.charCodeAt(k) - 64);
      col = Math.max(0, col - 1);
      var t = cell.getAttribute("t"), vEl = cell.getElementsByTagName("v")[0];
      var val = "";
      if(t === "s") val = shared[parseInt(vEl ? vEl.textContent : "0", 10)] || "";
      else if(t === "inlineStr"){ var its = cell.getElementsByTagName("t"); val = its.length ? its[0].textContent : ""; }
      else val = vEl ? vEl.textContent : "";
      row[col] = val;
    }
    for(var m = 0; m < row.length; m++) if(row[m] === undefined) row[m] = "";
    if(row.some(function(x){ return String(x).trim() !== ""; })) rows.push(row);
  }
  return rows;
}

/* ---------------- الشاشة ---------------- */

var IMP = { res:null, name:"" };

function impOut(html){
  var o = $("impOut"); if(!o) return;
  o.innerHTML = html;
  /* جداول المعاينة من غير عرض أدنى يفرض سكرول أفقي على الموبايل */
  o.querySelectorAll("table").forEach(function(t){ t.style.minWidth = "0"; });
}

async function renderImportPanel(){
  var host = invHost("tools");
  if(!host) return;
  if($("importPanel")){ $("importPanel").classList.toggle("hidden", !featureOn("excel_import")); return; }
  if(!featureOn("excel_import")) return;
  var card = document.createElement("div");
  card.className = "card"; card.id = "importPanel"; card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">استيراد الأصناف من ملف</h3>'
    + '<p class="hint-line">ملف Excel ‏(.xlsx) أو CSV بأعمدة: اسم، باركود، تصنيف، وحدة، سعر الشراء، سعر البيع، رصيد (عربي أو إنجليزي). الصنف اللي باركوده موجود هيتحدّث، والجديد هيتضاف. مفيش حاجة بتتكتب قبل ما تدوس استيراد. الحد الأقصى لحجم الملف 10 ميجا.</p>'
    + '<div class="toolbar"><input type="file" id="impFile" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />'
    + '<button class="btn-ghost btn-sm" id="impTplBtn">تحميل نموذج CSV</button>'
    + '<button class="btn-ghost btn-sm" id="impPreviewBtn">معاينة الملف</button>'
    + '<button class="btn-green btn-sm" id="impRunBtn" disabled>استيراد الصفوف السليمة</button></div>'
    + '<div id="impOut" style="margin-top:10px"></div>';
  host.appendChild(card);
  var pv = $("impPreviewBtn"), run = $("impRunBtn"), tpl = $("impTplBtn");
  if(tpl) tpl.addEventListener("click", impTemplate);
  if(pv) pv.addEventListener("click", impPreview);
  if(run) run.addEventListener("click", impRun);
}

function impTemplate(){
  var head = ["اسم","باركود","تصنيف","وحدة","سعر الشراء","سعر البيع","رصيد"];
  var rows = [
    ["لبن جهينة ١ لتر","6221031001234","ألبان","علبة","18.50","22.00","24"],
    ["شيبسي كبير","6223001234567","سناكس","قطعة","5.00","7.50","60"]
  ];
  var lines = [head.map(csvCell).join(",")].concat(rows.map(function(r){
    return r.map(csvCell).join(",");
  }));
  var csv = "\ufeff" + lines.join("\r\n") + "\r\n";
  var blob = new Blob([csv], { type:"text/csv;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "نموذج-استيراد-الأصناف.csv";
  document.body.appendChild(a); a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  impOut('<div class="notice" style="margin-top:10px">اتنزل النموذج — املأه في Excel واحفظه xlsx أو CSV وارجع ارفعه هنا.</div>');
}

async function impPreview(){
  if(!featureOn("excel_import")){ toast(FEATURE_UPGRADE_MSG); return; }
  var f = $("impFile");
  if(!f || !f.files || !f.files[0]){ toast("اختار ملف الأول."); return; }
  if(f.files[0].size > 10 * 1024 * 1024){
    IMP.res = null;
    var runBtn0 = $("impRunBtn"); if(runBtn0) runBtn0.disabled = true;
    toast("الملف كبير أوي — الحد الأقصى 10 ميجا.");
    impOut('<div class="notice bad">الملف أكبر من الحد الأقصى (10 ميجا). قسّمه أو صغّره وجرّب تاني.</div>');
    f.value = "";
    return;
  }
  impOut('<div class="mini">بنقرا الملف…</div>');
  IMP.name = f.files[0].name || "";
  var rows = null;
  try{
    if(/\.xlsx$/i.test(IMP.name)) rows = await impParseXlsx(await f.files[0].arrayBuffer());
    else rows = parseCsv(await f.files[0].text());
  }catch(e){ impOut('<div class="notice bad">'+esc(e.message || "مش قادر أقرا الملف")+'</div>'); IMP.res = null; return; }
  if(rows.length < 2){ impOut('<div class="notice bad">الملف فاضي أو فيه سطر العناوين بس.</div>'); IMP.res = null; return; }
  var existingBarcodes = {};
  S.products.forEach(function(p){ if(p.barcode) existingBarcodes[String(p.barcode)] = p; });
  var res = impValidate(rows, { existingBarcodes: existingBarcodes });
  if(res.fatal){ impOut('<div class="notice bad">'+esc(res.fatal)+'</div>'); IMP.res = null; return; }
  var rc = impResolveCats(res.ok, CATS);
  res.catRows = rc.rows; res.toCreate = rc.toCreate;
  IMP.res = res;
  var run = $("impRunBtn"); if(run) run.disabled = !res.ok.length;
  var createHtml = res.toCreate.length
    ? '<div class="notice" style="margin-top:8px"><b>أقسام هتتعمل جديدة ('+fmtN(res.toCreate.length)+'):</b> '+esc(res.toCreate.join(" · "))+'</div>'
    : '<div class="mini" style="margin-top:8px">كل الأقسام في الملف موجودة بالفعل.</div>';
  var badHtml = res.bad.length
    ? '<div style="margin-top:10px"><b style="color:var(--red)">صفوف مرفوضة ('+fmtN(res.bad.length)+'):</b>'
      + '<table class="tbl" style="margin-top:6px"><thead><tr><th>سطر</th><th>الاسم</th><th>السبب</th></tr></thead><tbody>'
      + res.bad.map(function(b){ return '<tr><td>'+fmtN(b.line)+'</td><td>'+esc(b.name||"—")+'</td><td>'+esc(b.errors.join(" · "))+'</td></tr>'; }).join("")
      + '</tbody></table></div>'
    : "";
  var okShown = res.ok.slice(0, 300);
  impOut('<div class="mini">ملف: '+esc(IMP.name)+' · صفوف: '+fmtN(res.total)+' · جديدة: <b style="color:var(--green)">'+fmtN(res.ok.filter(function(r){return !r.existingId;}).length)+'</b> · تحديث موجود: <b>'+fmtN(res.ok.filter(function(r){return r.existingId;}).length)+'</b> · مرفوضة: <b style="color:var(--red)">'+fmtN(res.bad.length)+'</b></div>'
    + createHtml + badHtml
    + '<div style="margin-top:10px"><b>الصفوف اللي هتستورد ('+fmtN(res.ok.length)+'):</b>'
    + '<table class="tbl" style="margin-top:6px"><thead><tr><th>سطر</th><th>الإجراء</th><th>الاسم</th><th>باركود</th><th>قسم</th><th>بيع</th><th>رصيد</th></tr></thead><tbody>'
    + okShown.map(function(r){ return '<tr><td>'+fmtN(r.line)+'</td><td>'+(r.existingId ? 'تحديث' : 'جديد')+'</td><td>'+esc(r.name)+'</td><td dir="ltr">'+esc(r.barcode||"—")+'</td><td>'+esc(r.category)+'</td><td>'+fmtPnum(r.sell_price)+'</td><td>'+fmtN(Math.round(r.stock_milli/1000))+'</td></tr>'; }).join("")
    + '</tbody></table>' + (res.ok.length > okShown.length ? '<div class="mini">… و'+fmtN(res.ok.length - okShown.length)+' صف كمان</div>' : '') + '</div>');
}

/* الاستيراد اللي هيحدّث أصناف موجودة برقم سر المدير الأول. المعاينة
   عارفة كل صف جديد ولا تحديث (existingId من مطابقة الباركود)، فالملف
   اللي كله جديد بيستورد على طول من غير رقم سر زي أي إضافة. */
function impRun(){
  var res = IMP.res;
  if(!res || !res.ok.length){ toast("اعمل معاينة الأول."); return; }
  var updates = res.ok.filter(function(r){ return r.existingId; }).length;
  if(updates){
    requireManager("استيراد هيحدّث "+fmtN(updates)+" صنف موجود — محتاج رقم سر المدير", function(){ impRunGo(); }, true);
    return;
  }
  impRunGo();
}

async function impRunGo(){
  var res = IMP.res;
  if(!res || !res.ok.length){ toast("اعمل معاينة الأول."); return; }
  var run = $("impRunBtn"); if(run) run.disabled = true;
  var createdCats = [], made = {}, added = 0, updated = 0, failed = [];
  try{
    if(isCloud() && S.sbToken){
      for(var i = 0; i < res.toCreate.length; i++){
        var nm = res.toCreate[i];
        try{
          var out = await sbRpc("pos_category_save", { p_token:S.sbToken, p_payload:{ name:nm } });
          var nid = (out && (out.id || (out.category && out.category.id))) || null;
          createdCats.push(nm);
          made[impNormName(nm)] = nid;
        }catch(e){ failed.push("قسم «"+nm+"»: "+(e.message||e)); }
      }
      await loadCategories();
    }
    for(var j = 0; j < res.ok.length; j++){
      var r = res.ok[j];
      var catId = null;
      if(isCloud()){
        var hit = CATS.filter(function(c){ return impNormName(c.name) === impNormName(r.category); })[0];
        catId = hit ? hit.id : (made[impNormName(r.category)] || null);
        if(!catId){ failed.push("سطر "+r.line+" ("+r.name+"): القسم «"+r.category+"» ما اتعملش"); continue; }
      }
      var old = r.existingId ? await dbGet("products", r.existingId) : null;
      var rec = Object.assign({}, old || {}, { id:(old && old.id) || uid(), store_id:S.store.id, name:r.name, barcode:r.barcode,
        category:r.category, category_id:catId || (old && old.category_id) || null,
        item_code:(old && old.item_code) || "", unit:r.unit, carton_factor:r.carton_factor || 1,
        buy_price:r.buy_price, sell_price:r.sell_price, stock_milli:r.stock_milli,
        min_milli:(old && old.min_milli) || 0, expiry_date:(old && old.expiry_date) || null,
        active:true, updated_at:new Date().toISOString() });
      try{
        await dbPut("products", rec);
        if(isCloud()){ await idbTx(["outbox"], "readwrite", function(t){ outboxPut(t, "product", rec, rec.id); }); }
        if(old) updated++; else added++;
      }catch(e){ failed.push("سطر "+r.line+" ("+r.name+"): "+(e.message||e)); }
      if((j + 1) % 25 === 0 || j === res.ok.length - 1)
        impOut('<div class="mini">بنستورد… '+fmtN(j + 1)+' من '+fmtN(res.ok.length)+'</div>');
    }
  }finally{
    await loadProducts(); renderInventory(); renderCats(); renderProducts();
    await refreshPending(); flushOutbox(true);
    IMP.res = null;
    var r2 = $("impRunBtn"); if(r2) r2.disabled = true;
  }
  impOut('<div class="notice" style="margin-top:10px"><b>خلص الاستيراد</b>'
    + '<div class="mini" style="margin-top:6px">اتضاف جديد: <b style="color:var(--green)">'+fmtN(added)+'</b> · اتحدّث موجود: <b>'+fmtN(updated)+'</b> · اتخطى (مرفوض من الملف): '+fmtN(res.bad.length)
    + ' · فشل أثناء الاستيراد: '+fmtN(failed.length)+'</div>'
    + (createdCats.length ? '<div class="mini">أقسام اتعملت: '+esc(createdCats.join(" · "))+'</div>' : '<div class="mini">مفيش أقسام جديدة.</div>')
    + (failed.length ? '<div class="mini" style="color:var(--red)">'+esc(failed.slice(0,10).join(" | "))+'</div>' : '')
    + '</div>');
  toast("الاستيراد خلص: "+fmtN(added)+" جديد و"+fmtN(updated)+" تحديث");
}


/* ===================== طباعة باركودات بالجملة ===================== */

async function renderLabelPanel(){
  var host = invHost("tools");
  if(!host) return;
  if($("labelPanel")){ $("labelPanel").classList.toggle("hidden", !featureOn("labels")); return; }
  if(!featureOn("labels")) return;
  var cats = Array.from(new Set(S.products.map(function(p){ return p.category || "باقي"; })));
  var card = document.createElement("div");
  card.className = "card"; card.id = "labelPanel"; card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">طباعة باركودات بالجملة</h3>'
    + '<p class="hint-line">اختار قسم أو كل الأصناف، وحدد كام باركود لكل صنف، وهتطبع على نفس مسار الطباعة المختار في الإعدادات.</p>'
    + '<div class="form-grid"><div><label for="lbCat">القسم</label><select id="lbCat"><option value="">كل الأصناف</option>'
    + cats.map(function(c){ return '<option value="'+esc(c)+'">'+esc(c)+'</option>'; }).join("")
    + '</select></div><div><label for="lbCopies">باركودات لكل صنف</label><input id="lbCopies" type="number" min="1" max="50" step="1" value="2" dir="ltr" /></div></div>'
    + '<div class="toolbar" style="margin-top:10px"><button class="btn-green btn-sm" id="lbPrintBtn">اطبع الباركودات</button>'
    + '<span class="mini" id="lbInfo" style="margin-inline-start:8px"></span></div>';
  host.appendChild(card);
  var b = $("lbPrintBtn");
  if(b) b.addEventListener("click", async function(){
    var cat = ($("lbCat")||{}).value || "";
    var n = Math.max(1, Math.min(50, parseInt(($("lbCopies")||{}).value, 10) || 1));
    var list = S.products.filter(function(p){ return p.active !== false && (!cat || (p.category || "باقي") === cat); });
    if(!list.length){ toast("مفيش أصناف في القسم ده."); return; }
    var batch = [];
    list.forEach(function(p){ for(var i = 0; i < n; i++) batch.push(p); });
    var info = $("lbInfo"); if(info) info.textContent = "بنجهّز "+fmtN(batch.length)+" باركود…";
    try{
      await printLabels(batch, { w:40 });
      if(info) info.textContent = "اتفتح "+fmtN(batch.length)+" باركود ✓";
    }catch(err){
      if(info) info.textContent = "";
      toast("فشلت طباعة الباركودات: "+(err.message||err));
    }
  });
}


/* ===================== اقتراحات أصناف في فورم الصنف =====================
   خانة الاسم وخانة الباركود بيفلتروا الأصناف الموجودة كل ما يكتب حرف،
   والاختيار بيحمّل الصنف بكل قيمه (الأسعار اللي اتكوّدت قبل كده). */
var _sugBox = null;

function closeSug(){
  if(_sugBox){ try{ _sugBox.remove(); }catch(e){} _sugBox = null; }
}

function showSug(input, items, pick){
  closeSug();
  if(!items.length) return;
  var w = Math.max(280, input.getBoundingClientRect().width);
  var r = input.getBoundingClientRect();
  var box = document.createElement("div");
  box.className = "sug-box";
  box.style.cssText = "position:fixed;z-index:9999;background:#fff;border:1px solid var(--line);"
    + "border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.18);max-height:260px;overflow:auto;width:" + w + "px;";
  box.style.top = (r.bottom + 4) + "px";
  var rtl = (document.documentElement.getAttribute("dir") || "rtl") === "rtl";
  box.style.left = (rtl ? Math.max(8, r.right - w) : r.left) + "px";
  items.forEach(function(p){
    var row = document.createElement("button");
    row.type = "button";
    row.className = "sug-row";
    row.style.cssText = "display:flex;gap:10px;justify-content:space-between;align-items:center;width:100%;"
      + "background:none;border:0;border-bottom:1px solid var(--line);padding:9px 10px;text-align:right;cursor:pointer;font-family:inherit";
    row.innerHTML = '<span style="min-width:0"><b>' + esc(p.name) + '</b><br>'
      + '<span class="mini" dir="ltr">' + esc(p.barcode || "") + '</span></span>'
      + '<span class="mini" style="white-space:nowrap">شراء ' + fmtPnum(p.buy_price || 0)
      + ' · بيع ' + fmtPnum(p.sell_price || 0) + '</span>';
    row.addEventListener("mousedown", function(e){ e.preventDefault(); pick(p); closeSug(); });
    box.appendChild(row);
  });
  document.body.appendChild(box);
  _sugBox = box;
}

function wireProdSuggest(){
  [["pfName"], ["pfBarcode"]].forEach(function(pair){
    var el = $(pair[0]);
    if(!el || el._sugWired) return;
    el._sugWired = true;
    el.addEventListener("input", function(){
      var q = (this.value || "").trim();
      if(!q){ closeSug(); return; }
      var nq = normAr(q);
      var items = (S.products || []).filter(function(p){
        return normAr(p.name || "").indexOf(nq) >= 0 || normAr(p.barcode || "").indexOf(nq) >= 0;
      }).slice(0, 8);
      showSug(this, items, function(p){ openProdModal(p.id); });
    });
    el.addEventListener("blur", function(){ setTimeout(closeSug, 180); });
    el.addEventListener("keydown", function(e){ if(e.key === "Escape") closeSug(); });
  });
}

/* تعديل سعر واحد من غير ما تخرج من الشاشة — بيتحفظ على طول وبيتسجل في السجل.
   ده حفظ فوري لصنف موجود، فبرقم سر المدير الأول قبل ما يطلب السعر الجديد. */
function quickPriceSave(field){
  var id = $("pfId").value;
  if(!id) return toast("اختار صنف من القايمة الأول، وبعدها عدّل سعره.");
  var p0 = prodById(id);
  requireManager("تعديل "+(field === "buy" ? "سعر الشراء" : "سعر البيع")+(p0 ? " لصنف «"+p0.name+"»" : "")+" — محتاج رقم سر المدير",
    function(){ quickPriceSaveGo(field).catch(function(e){ toast(e.message || "مقدرناش نعدّل السعر"); }); }, true);
}

async function quickPriceSaveGo(field){
  var id = $("pfId").value;
  if(!id) return toast("اختار صنف من القايمة الأول، وبعدها عدّل سعره.");
  var inp = $(field === "buy" ? "pfBuy" : "pfSell");
  var label = field === "buy" ? "سعر الشراء" : "سعر البيع";
  var cur = parseMoney(inp.value);
  var ans = prompt(label + " الجديد بالجنيه (الحالي " + (cur / 100).toFixed(2) + "):", (cur / 100).toFixed(2));
  if(ans === null) return;
  var val = parseMoney(ans);
  if(!(val > 0)) return toast("السعر لازم يكون أكبر من صفر.");
  var p = await dbGet("products", id);
  if(!p) return toast("الصنف مش موجود على الجهاز.");
  var oldVal = field === "buy" ? (p.buy_price || 0) : (p.sell_price || 0);
  if(oldVal === val){ inp.value = (val / 100).toFixed(2); return toast("السعر زي ما هو."); }
  if(field === "buy") p.buy_price = val; else p.sell_price = val;
  p.updated_at = new Date().toISOString();
  await dbPut("products", p);
  await idbTx(["audit", "outbox"], "readwrite", function(t){
    auditRecord(t, "price_edit", "تعديل سعر " + p.name + ": " + label + " " + fmtPnum(oldVal) + " ← " + fmtPnum(val), "product:" + p.id);
    if(isCloud()) outboxPut(t, "product", p, p.id);
  });
  inp.value = (val / 100).toFixed(2);
  await loadProducts();
  renderInventory(); renderProducts();
  await refreshPending(); flushOutbox(true);
  toast("اتعدل " + label + ": " + p.name + " — " + fmtP(val));
}

(function(){
  var b1 = document.getElementById("pfBuyEdit");
  if(b1 && !b1._wired){ b1._wired = true; b1.addEventListener("click", function(){ quickPriceSave("buy"); }); }
  var b2 = document.getElementById("pfSellEdit");
  if(b2 && !b2._wired){ b2._wired = true; b2.addEventListener("click", function(){ quickPriceSave("sell"); }); }
})();

export { expiryState, renderInventory, renderArchived, openProdModal, loadCategories, renderCatTable, renderImportPanel, renderLabelPanel, openQuickCode };


/* ===================== تكويد منتج (شاشة سريعة) =====================
   الباركود الأول، وبعدها أقل حاجة: اسم، قسم، وحدة، سعر بيع. لو الباركود
   موجود بالفعل بنقول له ونوديه للمنتج القديم بدل ما نعمل نسخة تانية. */
var _qcAfter = null;

function qcFillCats(selId){
  var sel = $("qcCat"); if(!sel) return;
  sel.innerHTML = '<option value="">— بدون قسم —</option>' + (CATS||[]).map(function(c){
    return '<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>';
  }).join("") + '<option value="__new__">+ إضافة قسم جديد</option>';
  if(selId && (CATS||[]).some(function(c){ return c.id === selId; })) sel.value = selId;
}

/* قسم جديد من جوه شاشة التكويد: بنفتح خانة صغيرة، والقسم بيتعمل وبيتحدد، وبعدها بنكمّل الحفظ. */
function qcShowNewCatRow(show){
  var row = $("qcNewCatRow");
  if(!row) return;
  row.style.display = show ? "" : "none";
  if(show){ var i = $("qcNewCatName"); if(i){ i.value = ""; setTimeout(function(){ try{ i.focus(); }catch(e){} }, 30); } }
}

async function qcCreateCategory(){
  var inp = $("qcNewCatName");
  var name = ((inp && inp.value) || "").trim();
  if(!name){ toast("اكتب اسم القسم."); return null; }
  if(!isCloud()){ toast("الأقسام بتشتغل في الوضع السحابي."); return null; }
  try{
    var r = await sbRpc("pos_category_save", { p_token:S.sbToken, p_payload:{ name:name } });
    await loadCategories();
    var newId = (r && (r.id || (r.category && r.category.id))) || null;
    if(!newId){
      var found = (CATS||[]).filter(function(c){ return String(c.name).trim() === name; })[0];
      newId = found ? found.id : null;
    }
    qcFillCats(newId || null);
    qcShowNewCatRow(false);
    renderCats();
    toast("اتضاف القسم: " + name);
    return newId;
  } catch(e){ toast("مقدرناش نضيف القسم: "+(e.message||e)); return null; }
}

function qcCheckDup(){
  var code = ($("qcBarcode").value||"").trim();
  var box = $("qcDup");
  if(!box) return null;
  if(!code){ box.style.display="none"; box.innerHTML=""; return null; }
  var found = S.products.filter(function(p){ return String(p.barcode)===code; })[0];
  if(found){
    box.style.display="";
    box.innerHTML = '<div class="notice" style="border-color:var(--orange)">'
      + 'الباركود ده متسجل بالفعل للمنتج <b>'+esc(found.name)+'</b> — حد الطلب بتاعه '+qtyLabel(found.min_milli||0,found.unit)+'. '
      + '<button type="button" class="btn-ghost btn-sm" id="qcOpenExisting">افتح المنتج ده</button></div>';
    var b = $("qcOpenExisting");
    if(b) b.addEventListener("click", function(){
      $("quickCodeModal").classList.add("hidden");
      openProdModal(found.id);
    });
    return found;
  }
  box.style.display="none"; box.innerHTML="";
  return null;
}

function openQuickCode(opts){
  opts = opts || {};
  _qcAfter = opts.thenAddToCart ? { addToCart:true } : null;
  if(!$("quickCodeModal")) return;
  qcFillCats(null);
  $("qcBarcode").value = opts.barcode || "";
  $("qcName").value = "";
  $("qcUnit").value = "piece";
  if($("qcQty")) $("qcQty").value = "";
  if($("qcWeight")) $("qcWeight").checked = false;
  $("qcSell").value = "";
  if($("qcBuy")) $("qcBuy").value = "";
  if($("qcMin")) $("qcMin").value = "";
  qcShowNewCatRow(false);
  $("qcDup").style.display = "none"; $("qcDup").innerHTML = "";
  $("quickCodeModal").classList.remove("hidden");
  if(isCloud()) loadCategories().then(function(){ qcFillCats($("qcCat") ? $("qcCat").value : null); }).catch(function(){});
  setTimeout(function(){ try{ $("qcBarcode").focus(); }catch(e){} }, 80);
  qcCheckDup();
}

async function qcSave(){
  var code = ($("qcBarcode").value||"").trim();
  var name = ($("qcName").value||"").trim();
  var catId = ($("qcCat") && $("qcCat").value) || null;
  if(catId === "__new__"){
    catId = await qcCreateCategory();
    if(!catId) return;   // القسم ما اتعملش — بنوقف بدل ما نحفظ من غير قسم
  }
  var unit = ($("qcWeight") && $("qcWeight").checked) ? "kg" : (($("qcUnit") && $("qcUnit").value) || "piece");
  var qtyMilli = $("qcQty") ? parseQty($("qcQty").value) : 0;
  var sell = parseMoney($("qcSell").value);
  var buy = $("qcBuy") ? parseMoney($("qcBuy").value) : 0;
  if(!code) code = "Q" + Date.now().toString(36).toUpperCase(); /* باركود داخلي لو مفيش باركود */
  if(!name){ toast("اسم المنتج مطلوب."); return; }
  if(!(sell > 0)){ toast("سعر البيع لازم يكون أكبر من صفر."); return; }
  var dup = S.products.filter(function(p){ return String(p.barcode)===code; })[0];
  if(dup){ qcCheckDup(); toast("الباركود ده متسجل بالفعل: "+dup.name); return; }
  var catName = "";
  if(isCloud() && catId && $("qcCat")){
    var opt = $("qcCat").options[$("qcCat").selectedIndex];
    catName = opt ? opt.text : "";
  }
  var rec = { id: uid(), store_id:S.store.id, name:name, barcode:code, category:catName || "باقي", category_id:catId,
    item_code:"", unit:unit, carton_factor:1, buy_price:buy, sell_price:sell,
    stock_milli:qtyMilli, min_milli:($("qcMin") ? parseQty($("qcMin").value) : 0), expiry_date:null, active:true, updated_at:new Date().toISOString() };
  await dbPut("products", rec);
  if(isCloud()){ await idbTx(["outbox"],"readwrite", function(t){ outboxPut(t,"product",rec,rec.id); }); }
  $("quickCodeModal").classList.add("hidden");
  await loadProducts();
  renderInventory(); renderCats(); renderProducts();
  await refreshPending(); flushOutbox(true);
  toast("اتحفظ المنتج: "+rec.name);
  if(_qcAfter && _qcAfter.addToCart){
    _qcAfter = null;
    try{
      addToCart(rec.id, null);
      var inCart = (S.cart||[]).some(function(l){ return l.pid===rec.id; });
      if(!inCart){
        S.cart.push({ pid:rec.id, name:rec.name, unit:rec.unit,
          factor:(rec.unit==="carton" ? (rec.carton_factor||1) : 1),
          milli:1000, unit_price:rec.sell_price });
        import("./cart.js").then(function(M){ if(M && M.renderCart) M.renderCart(); }).catch(function(){});
      }
      toast("اتضاف للفاتورة: "+rec.name);
    }catch(e){}
    var pr = $("encodePrompt"); if(pr) pr.remove();
  } else { _qcAfter = null; }
}

(function(){
  var btn = document.getElementById("qcOpenBtn");
  if(btn && !btn._wired){ btn._wired = true; btn.addEventListener("click", function(){ openQuickCode(); }); }
  var bar = document.getElementById("qcBarcode");
  if(bar && !bar._wired){ bar._wired = true; bar.addEventListener("input", qcCheckDup); bar.addEventListener("blur", qcCheckDup); }
  var sv = document.getElementById("qcSave");
  if(sv && !sv._wired){ sv._wired = true; sv.addEventListener("click", function(){ qcSave().catch(function(e){ toast(e.message||"مقدرناش نحفظ"); }); }); }
  var cn = document.getElementById("qcCancel");
  if(cn && !cn._wired){ cn._wired = true; cn.addEventListener("click", function(){ _qcAfter = null; $("quickCodeModal").classList.add("hidden"); }); }
  var catSel = document.getElementById("qcCat");
  if(catSel && !catSel._newCatWired){
    catSel._newCatWired = true;
    catSel.addEventListener("change", function(){ qcShowNewCatRow(this.value === "__new__"); });
  }
  var ncSave = document.getElementById("qcNewCatSave");
  if(ncSave && !ncSave._wired){ ncSave._wired = true; ncSave.addEventListener("click", function(){ qcCreateCategory().catch(function(e){ toast(e.message||"مقدرناش"); }); }); }
  var ncCancel = document.getElementById("qcNewCatCancel");
  if(ncCancel && !ncCancel._wired){ ncCancel._wired = true; ncCancel.addEventListener("click", function(){ qcShowNewCatRow(false); if($("qcCat")) $("qcCat").value = ""; }); }
  var ncName = document.getElementById("qcNewCatName");
  if(ncName && !ncName._wired){ ncName._wired = true; ncName.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); qcCreateCategory().catch(function(err){ toast(err.message||"مقدرناش"); }); } }); }
})();

function paintPfImage(){
  var inp=$("pfImage"), img=$("pfImagePrev"); if(!inp||!img) return;
  var v=inp.value.trim();
  if(v){ img.src=v; img.style.display="block"; img.onerror=function(){ img.style.display="none"; }; }
  else img.style.display="none";
}
if($("pfImage")) $("pfImage").addEventListener("input", paintPfImage);

if($("pfBarcode") && !$("pfBarcode")._lookupWired){
  $("pfBarcode")._lookupWired = true;
  $("pfBarcode").addEventListener("change", function(){
    var code = this.value.trim(); if(!code) return;
    var found = S.products.filter(function(p){ return String(p.barcode) === code; })[0];
    if(found && $("pfId").value !== found.id) openProdModal(found.id);
  });
}

/* ===================== المخزن ===================== */
var WH_TABS = [
  { id:"all", label:"كل الكميات" }, { id:"short", label:"النواقص" },
  { id:"out", label:"خلصان" }, { id:"expiry", label:"الصلاحية" },
  { id:"stagnant", label:"الراكد" }, { id:"fast", label:"الأسرع دورانًا" },
  { id:"value", label:"التقييم" }, { id:"move", label:"حركة صنف" }
];
var _whTab = "all", _whStats = null, _whFastN = 10, _whStagnantDays = null;
function whSetting(key, def){
  var v = parseInt(localStorage.getItem(key), 10);
  return v > 0 ? v : def;
}
async function whLoadStats(){
  if(_whStats || !online()) return _whStats || {};
  try{
    var sd = await sbRpc("pos_stagnant_days_get", { p_token:S.sbToken });
    if(sd && sd.days) _whStagnantDays = sd.days;
  }catch(e){}
  try{
    var r = await sbRpc("pos_warehouse_stats", { p_token:S.sbToken });
    _whStats = {};
    (Array.isArray(r) ? r : []).forEach(function(x){ _whStats[x.product_id] = x; });
  }catch(e){ _whStats = {}; }
  return _whStats;
}
function whTable(head, rows, foot, count){
  return '<div class="table-wrap"><table><thead><tr>'
    + head.map(function(h){ return '<th>'+h+'</th>'; }).join("")
    + '</tr></thead><tbody>'
    + (rows.length ? rows.join("") : '<tr><td colspan="'+head.length+'" class="empty-note">مفيش أصناف هنا.</td></tr>')
    + (foot ? '<tr style="font-weight:800;background:var(--surface2,#f3f4f6)">'+foot+'</tr>' : '')
    + '</tbody></table></div>'
    + '<div class="mini" style="margin-top:8px">'+fmtN(count)+' سجل</div>';
}
function whAdjust(p, personal){
  genModal((personal ? "استعمال شخصي — " : "تسوية الكمية — ") + p.name,
    '<div class="field"><label>' + (personal ? "الكمية اللي اتاخدت" : "الكمية الصحيحة دلوقتي")
    + ' (' + unitLabel(p.unit) + ')</label>'
    + '<input id="whQty" type="number" min="0" step="0.001" dir="ltr" style="text-align:left" value="'
    + (personal ? "" : (p.stock_milli || 0) / 1000) + '" /></div>'
    + '<div class="field"><label>السبب / البيان</label><input id="whReason" value="'
    + (personal ? "استعمال شخصي" : "") + '" /></div>',
    [{ label:"حفظ", cls:"btn-green", cb:function(){
      var qty = parseQty($("whQty").value);
      var reason = $("whReason").value.trim();
      if(personal && qty <= 0){ toast("اكتب الكمية."); return false; }
      if(!reason){ toast("اكتب السبب."); return false; }
      requireManager("حركة مخزن " + p.name + " — محتاج رقم سر المدير", async function(){
        if(!online()){ toast("الحركة دي محتاجة نت."); return; }
        try{
          var diff = personal ? qty : Math.abs(qty - (p.stock_milli || 0));
          if(!personal && diff === 0){ toast("الكمية زي ما هي."); return; }
          var kind = personal ? "waste" : (qty > (p.stock_milli || 0) ? "adjust_in" : "adjust_out");
          var r = await sbRpc("pos_stock_move", { p_token:S.sbToken, p_payload:{
            product_id:p.id, kind:kind, milli:diff, reason:reason, note:null } });
          toast("اتسجلت — الرصيد بقى " + qtyLabel(r.stock_milli, p.unit));
          await loadProducts(); renderInventory(); renderProducts(); renderWarehouse();
        }catch(e){ toast("مقدرناش: " + (e.message || e)); }
      }, true);
      return true;
    } }]);
}
async function renderWarehouse(){
  var host = $("whHost"); if(!host) return;
  var stats = await whLoadStats();
  var prods = S.products.filter(function(p){ return p.active !== false; });
  var nav = '<div style="display:flex;gap:6px;flex-wrap:wrap;border-bottom:1px solid var(--line,#ddd);padding-bottom:8px;margin-bottom:14px">'
    + WH_TABS.map(function(t){
        var on = t.id === _whTab;
        return '<button type="button" class="btn-ghost btn-sm wh-tab" data-wh="'+t.id+'" style="'
          + (on ? 'background:var(--green,#1a7f4b);color:#fff;font-weight:800;border:2px solid var(--green,#1a7f4b)' : '')
          + '">'+t.label+'</button>';
      }).join("") + '</div>';
  var body = "";
  if(_whTab === "all"){
    body = '<div class="toolbar" style="margin-bottom:12px"><input id="whSearch" placeholder="ابحث…" style="max-width:260px" />'
      + '<div class="spacer"></div>'
      + '<button class="btn-ghost btn-sm" id="whExcel">Excel</button>'
      + '<button class="btn-ghost btn-sm" id="whCsv">CSV</button>'
      + '<button class="btn-ghost btn-sm" id="whPrint">طباعة</button></div>'
      + '<div id="whAllTable"></div>';
  } else if(_whTab === "short"){
    var list = prods.filter(function(p){ return (p.min_milli||0) > 0 && (p.stock_milli||0) <= (p.min_milli||0); });
    var totShort = 0, totCost = 0;
    var rows = list.map(function(p){
      var short = Math.max(0, (p.min_milli||0) - (p.stock_milli||0));
      var cost = short / 1000 * (p.buy_price||0);
      totShort += short; totCost += cost;
      return '<tr><td dir="ltr">'+esc(p.item_code || p.barcode || "—")+'</td><td><b>'+esc(p.name)+'</b></td>'
        + '<td><b>'+qtyLabel(p.stock_milli||0,p.unit)+'</b></td><td>'+qtyLabel(p.min_milli||0,p.unit)+'</td>'
        + '<td><b>'+fmtN(short/1000)+'</b></td><td>'+fmtP(Math.round(cost))+'</td></tr>';
    });
    body = whTable(["الكود","الصنف","المتوفر","حد الطلب","النقص","تكلفة الشراء المتوقعة"], rows,
      '<td colspan="4"></td><td>'+fmtN(totShort/1000)+'</td><td>'+fmtP(Math.round(totCost))+'</td>', list.length);
  } else if(_whTab === "out"){
    var list2 = prods.filter(function(p){ return (p.stock_milli||0) <= 0; });
    body = whTable(["الكود","الصنف","الوحدة","حد الطلب","التكلفة"],
      list2.map(function(p){
        return '<tr><td dir="ltr">'+esc(p.item_code || p.barcode || "—")+'</td><td><b>'+esc(p.name)+'</b></td>'
          + '<td>'+unitLabel(p.unit)+'</td><td>'+qtyLabel(p.min_milli||0,p.unit)+'</td><td>'+fmtP(p.buy_price)+'</td></tr>';
      }), null, list2.length);
  } else if(_whTab === "expiry"){
    var days = whSetting("pos_expiry_days", 30);
    var now = Date.now();
    var list3 = prods.filter(function(p){
      return p.expiry_date && (new Date(p.expiry_date).getTime() - now) <= days * 86400000;
    }).sort(function(a,b){ return String(a.expiry_date).localeCompare(String(b.expiry_date)); });
    var totVal = 0;
    var rows3 = list3.map(function(p){
      var left = Math.ceil((new Date(p.expiry_date).getTime() - now) / 86400000);
      var val = (p.stock_milli||0) / 1000 * (p.buy_price||0); totVal += val;
      return '<tr><td><b>'+esc(p.name)+'</b></td><td>—</td><td>'+esc(String(p.expiry_date).slice(0,10))+'</td>'
        + '<td style="color:'+(left < 0 ? "#c0392b" : left <= 7 ? "#c0392b" : "")+';font-weight:800">'
        + (left < 0 ? "منتهي من " + fmtN(-left) + " يوم" : fmtN(left) + " يوم") + '</td>'
        + '<td>'+qtyLabel(p.stock_milli||0,p.unit)+'</td><td>'+fmtP(Math.round(val))+'</td></tr>';
    });
    body = '<div class="notice" style="margin-bottom:12px">تنبيهات الصلاحية مضبوطة على '
      + fmtN(days) + ' يومًا. غيّرها من الإعدادات.</div>'
      + whTable(["الصنف","التشغيلة","تاريخ الصلاحية","المتبقي","الكمية","القيمة"], rows3,
        '<td colspan="5"></td><td>'+fmtP(Math.round(totVal))+'</td>', list3.length);
  } else if(_whTab === "stagnant"){
    var sdays = _whStagnantDays || whSetting("rpos_stagnant_days", 90);
    var list4 = prods.filter(function(p){
      if((p.stock_milli||0) <= 0) return false;
      var st = stats[p.id];
      if(!st || !st.last_sale) return true;
      return (now - new Date(st.last_sale).getTime()) >= sdays * 86400000;
    });
    var totFrozen = 0;
    var rows4 = list4.map(function(p){
      var st = stats[p.id];
      var last = st && st.last_sale ? String(st.last_sale).slice(0,10) : "—";
      var idle = st && st.last_sale ? Math.floor((now - new Date(st.last_sale).getTime()) / 86400000) : null;
      var val = (p.stock_milli||0) / 1000 * (p.buy_price||0); totFrozen += val;
      return '<tr><td dir="ltr">'+esc(p.item_code || p.barcode || "—")+'</td><td><b>'+esc(p.name)+'</b></td>'
        + '<td>'+qtyLabel(p.stock_milli||0,p.unit)+'</td><td>'+esc(last)+'</td>'
        + '<td>'+(idle == null ? "ما اتباعش" : fmtN(idle))+'</td><td>'+fmtP(Math.round(val))+'</td></tr>';
    });
    body = '<div class="toolbar" style="margin-bottom:12px"><label>الراكد: أصناف ما اتباعتش من </label>'
      + '<input id="whStagnantDays" type="number" min="1" step="1" dir="ltr" value="'+sdays+'" style="width:90px;text-align:left" />'
      + '<label> يوم</label><button class="btn-green btn-sm" id="whStagnantSave">حفظ</button></div>'
      + '<div class="notice" style="margin-bottom:12px">أصناف لم تُبع منذ ' + fmtN(sdays)
      + ' يومًا — رأس مال مجمّد قيمته ' + fmtP(Math.round(totFrozen))
      + ' — فكّر في تخفيضها أو إرجاعها للمورّد.</div>'
      + whTable(["الكود","الصنف","الكمية","آخر بيع","أيام الركود","القيمة المجمّدة"], rows4,
        '<td colspan="5"></td><td>'+fmtP(Math.round(totFrozen))+'</td>', list4.length);
  } else if(_whTab === "fast"){
    var ranked = prods.map(function(p){
      var st = stats[p.id] || {};
      return { p:p, sold:(st.sold30_milli||0) / 1000 };
    }).filter(function(x){ return x.sold > 0; })
      .sort(function(a,b){ return b.sold - a.sold; }).slice(0, _whFastN);
    body = '<div class="toolbar" style="margin-bottom:12px"><label>أكتر أصناف بتتباع (آخر 30 يوم): </label>'
      + '<select id="whFastN">' + [10,20,30,50,100].map(function(n){
          return '<option value="'+n+'"'+(n === _whFastN ? " selected" : "")+'>'+n+' صنف</option>';
        }).join("") + '</select></div>'
      + whTable(["الصنف","المباع","يوميًا","المتوفر","يكفي (يوم)","معدل الدوران"],
        ranked.map(function(x){
          var daily = x.sold / 30;
          var avail = (x.p.stock_milli||0) / 1000;
          var enough = daily > 0 ? avail / daily : 0;
          var turn = avail > 0 ? x.sold / avail : 0;
          return '<tr><td><b>'+esc(x.p.name)+'</b></td><td>'+fmtN(Math.round(x.sold*100)/100)+'</td>'
            + '<td>'+fmtN(Math.round(daily*1000)/1000)+'</td><td>'+fmtN(avail)+'</td>'
            + '<td style="'+(enough < 7 ? "color:#c0392b;font-weight:800" : "")+'">'+fmtN(Math.round(enough*10)/10)+'</td>'
            + '<td>'+fmtN(Math.round(turn*100)/100)+'</td></tr>';
        }), null, ranked.length);
  } else if(_whTab === "value"){
    var totBuy = 0, totSell = 0;
    var rows5 = prods.map(function(p){
      var q = (p.stock_milli||0) / 1000;
      var bv = q * (p.buy_price||0), sv = q * (p.sell_price||0);
      totBuy += bv; totSell += sv;
      return '<tr><td><b>'+esc(p.name)+'</b></td><td>'+qtyLabel(p.stock_milli||0,p.unit)+'</td>'
        + '<td>'+fmtP(p.buy_price)+'</td><td>'+fmtP(Math.round(bv))+'</td>'
        + '<td>'+fmtP(p.sell_price)+'</td><td>'+fmtP(Math.round(sv))+'</td></tr>';
    });
    body = '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:14px">'
      + '<div class="card" style="flex:1;min-width:200px"><div class="mini">قيمة المخزون بالتكلفة</div><b style="font-size:22px">'+fmtP(Math.round(totBuy))+'</b></div>'
      + '<div class="card" style="flex:1;min-width:200px"><div class="mini">قيمة المخزون بالبيع</div><b style="font-size:22px">'+fmtP(Math.round(totSell))+'</b></div>'
      + '<div class="card" style="flex:1;min-width:200px"><div class="mini">الربح المتوقع</div><b style="font-size:22px">'+fmtP(Math.round(totSell-totBuy))+'</b></div></div>'
      + whTable(["الصنف","الكمية","التكلفة","قيمة بالتكلفة","سعر البيع","قيمة بالبيع"], rows5,
        '<td colspan="3"></td><td>'+fmtP(Math.round(totBuy))+'</td><td></td><td>'+fmtP(Math.round(totSell))+'</td>', prods.length);
  } else if(_whTab === "move"){
    body = '<div class="toolbar" style="margin-bottom:12px"><input id="whMoveSearch" placeholder="ابحث عن صنف بالاسم أو الباركود…" style="max-width:340px" /></div>'
      + '<div id="whMoveList"></div>';
  }
  host.innerHTML = '<div class="card"><h3 style="margin:0 0 12px;font-size:18px">المخزن</h3>' + nav + body + '</div>';
  host.querySelectorAll(".wh-tab").forEach(function(b){
    b.addEventListener("click", function(){ _whTab = b.getAttribute("data-wh"); renderWarehouse(); });
  });
  if(_whTab === "all"){
    var paintAll = function(){
      var q = normAr(($("whSearch").value || "").trim());
      var list = prods.filter(function(p){
        return !q || normAr(p.name).indexOf(q) >= 0 || normAr(p.barcode).indexOf(q) >= 0;
      });
      $("whAllTable").innerHTML = whTable(
        ["الكود","الصنف","الوحدة","الكمية","حد الطلب","التكلفة","قيمة بالتكلفة","قيمة بالبيع",""],
        list.map(function(p){
          var qty = (p.stock_milli||0) / 1000;
          return '<tr><td dir="ltr">'+esc(p.item_code || p.barcode || "—")+'</td><td><b>'+esc(p.name)+'</b></td>'
            + '<td>'+unitLabel(p.unit)+'</td><td><b>'+fmtN(qty)+'</b></td>'
            + '<td>'+((p.min_milli||0) ? fmtN(p.min_milli/1000) : "—")+'</td>'
            + '<td>'+fmtP(p.buy_price)+'</td><td>'+fmtP(Math.round(qty*(p.buy_price||0)))+'</td>'
            + '<td>'+fmtP(Math.round(qty*(p.sell_price||0)))+'</td>'
            + '<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-whadj="'+esc(p.id)+'">تسوية</button> '
            + '<button class="btn-ghost btn-sm" data-whpers="'+esc(p.id)+'">شخصي</button></td></tr>';
        }), null, list.length);
      $("whAllTable").querySelectorAll("[data-whadj]").forEach(function(b){
        b.addEventListener("click", function(){ var p = prodById(b.getAttribute("data-whadj")); if(p) whAdjust(p, false); });
      });
      $("whAllTable").querySelectorAll("[data-whpers]").forEach(function(b){
        b.addEventListener("click", function(){ var p = prodById(b.getAttribute("data-whpers")); if(p) whAdjust(p, true); });
      });
      return list;
    };
    var current = paintAll();
    $("whSearch").addEventListener("input", function(){ current = paintAll(); });
    var exportCsv = function(){
      var lines = [["الكود","الصنف","الوحدة","الكمية","حد الطلب","التكلفة","قيمة بالتكلفة","قيمة بالبيع"].join(",")];
      current.forEach(function(p){
        var qty = (p.stock_milli||0) / 1000;
        lines.push([p.item_code || p.barcode || "", p.name, unitLabel(p.unit), qty,
          (p.min_milli||0)/1000, (p.buy_price||0)/100,
          Math.round(qty*(p.buy_price||0))/100, Math.round(qty*(p.sell_price||0))/100]
          .map(csvCell).join(","));
      });
      var blob = new Blob(["\ufeff" + lines.join("\n")], { type:"text/csv;charset=utf-8" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "كل-الكميات.csv"; a.click();
      setTimeout(function(){ URL.revokeObjectURL(a.href); }, 500);
    };
    $("whCsv").addEventListener("click", exportCsv);
    $("whExcel").addEventListener("click", exportCsv);
    $("whPrint").addEventListener("click", function(){ window.print(); });
  }
  if(_whTab === "stagnant"){
    $("whStagnantSave").addEventListener("click", async function(){
      var d = parseInt($("whStagnantDays").value, 10);
      if(!(d > 0)){ toast("اكتب عدد أيام أكبر من صفر."); return; }
      try{
        await sbRpc("pos_stagnant_days_set", { p_token:S.sbToken, p_days:d });
        _whStagnantDays = d;
        try{ localStorage.setItem("rpos_stagnant_days", String(d)); }catch(e){}
        toast("اتحفظ عدد أيام الراكد: " + fmtN(d));
        renderWarehouse();
      }catch(e){ toast("مقدرناش نحفظ: " + (e.message || e)); }
    });
  }
  if(_whTab === "fast"){
    $("whFastN").addEventListener("change", function(){ _whFastN = parseInt(this.value,10)||10; renderWarehouse(); });
  }
  if(_whTab === "move"){
    var paintMove = function(){
      var q = normAr(($("whMoveSearch").value || "").trim());
      var list = prods.filter(function(p){
        return !q || normAr(p.name).indexOf(q) >= 0 || normAr(p.barcode).indexOf(q) >= 0;
      }).slice(0, 50);
      $("whMoveList").innerHTML = whTable(["الكود","الصنف","الكمية",""],
        list.map(function(p){
          return '<tr><td dir="ltr">'+esc(p.item_code || p.barcode || "—")+'</td><td><b>'+esc(p.name)+'</b></td>'
            + '<td>'+qtyLabel(p.stock_milli||0,p.unit)+'</td>'
            + '<td><button class="btn-ghost btn-sm" data-whmove="'+esc(p.id)+'">حركة الصنف</button></td></tr>';
        }), null, list.length);
      $("whMoveList").querySelectorAll("[data-whmove]").forEach(function(b){
        b.addEventListener("click", function(){
          var p = prodById(b.getAttribute("data-whmove"));
          if(p) openProductCard(p);
        });
      });
    };
    paintMove();
    $("whMoveSearch").addEventListener("input", paintMove);
  }
}

/* ===================== تحويل بين الفروع ===================== */
async function renderTransfersPage(){
  var host = $("trHost"); if(!host) return;
  var branches = [], log = [];
  if(online()){
    try{ var r = await sbRpc("pos_branches", { p_token:S.sbToken }); branches = (r && r.branches) || []; }catch(e){}
    try{ log = (await sbRpc("pos_transfers_log", { p_token:S.sbToken })) || []; }catch(e){}
  }
  window.__branches = branches;
  host.innerHTML = '<div class="card"><div class="toolbar"><h3 style="margin:0;font-size:18px">تحويل بين الفروع</h3>'
    + '<div class="spacer"></div><button class="btn-green" id="trNewBtn">تحويل جديد</button></div>'
    + '<div class="table-wrap" style="margin-top:14px"><table><thead><tr>'
    + '<th>من فرع</th><th>إلى فرع</th><th>التاريخ</th><th>الصنف</th><th>القيمة</th><th>الحالة</th><th></th>'
    + '</tr></thead><tbody>'
    + (log.length ? log.map(function(t){
        var st = t.received_at ? '<span class="badge ok">استلم</span>'
          : t.status === "sent" ? '<span class="badge warn">لسه ما استلمش</span>'
          : '<span class="badge">مسودة</span>';
        return '<tr><td>'+esc(t.from_branch || (S.store && S.store.name) || "—")+'</td>'
          + '<td>'+esc(t.to_branch)+'</td><td>'+esc(String(t.created_at).slice(0,16).replace("T"," "))+'</td>'
          + '<td>'+esc(t.items || "—")+'</td><td>'+fmtP(t.total_cost || 0)+'</td><td>'+st+'</td>'
          + '<td>'+(!t.received_at && t.status === "sent"
              ? '<button class="btn-ghost btn-sm" data-trrecv="'+esc(t.id)+'">تأكيد الاستلام</button>' : '')+'</td></tr>';
      }).join("") : '<tr><td colspan="7" class="empty-note">مفيش تحويلات لسه.</td></tr>')
    + '</tbody></table></div></div>';
  $("trNewBtn").addEventListener("click", openTransferModal);
  host.querySelectorAll("[data-trrecv]").forEach(function(b){
    b.addEventListener("click", async function(){
      try{
        await sbRpc("pos_transfer_receive", { p_token:S.sbToken, p_transfer:b.getAttribute("data-trrecv") });
        toast("اتأكد الاستلام.");
        renderTransfersPage();
      }catch(e){ toast("مقدرناش: " + (e.message || e)); }
    });
  });
}
function openTransferModal(){
  var branches = window.__branches || [];
  var names = branches.map(function(b){ return b.name; });
  var cur = (S.store && S.store.name) || "";
  if(cur && names.indexOf(cur) < 0) names.unshift(cur);
  var lines = [];
  var ov = document.createElement("div");
  ov.className = "split-overlay";
  ov.innerHTML = '<div class="split-card" style="width:min(720px,100%)">'
    + '<div style="display:flex;justify-content:space-between;align-items:center">'
    + '<h3 style="margin:0">تحويل بضاعة</h3><button type="button" class="btn-ghost" id="trClose">×</button></div>'
    + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:16px">'
    + '<div class="field"><label>من فرع</label><select id="trFrom">'
    + names.map(function(n){ return '<option'+(n === cur ? " selected" : "")+'>'+esc(n)+'</option>'; }).join("")
    + '</select></div>'
    + '<div class="field"><label>إلى فرع</label><select id="trTo">'
    + names.filter(function(n){ return n !== cur; }).map(function(n){ return '<option>'+esc(n)+'</option>'; }).join("")
    + '</select></div></div>'
    + '<div class="field" style="margin-top:12px"><input id="trSearch" placeholder="ابحث عن صنف وأضفه…" autocomplete="off" /></div>'
    + '<div id="trHits"></div><div id="trLines" class="mini" style="margin-top:10px">لم تُضف أصناف بعد</div>'
    + '<div class="actions" style="margin-top:16px;display:flex;gap:10px">'
    + '<button type="button" class="btn-green" id="trExec">تنفيذ التحويل</button>'
    + '<button type="button" class="btn-ghost" id="trCancel">إلغاء</button></div></div>';
  document.body.appendChild(ov);
  function close(){ ov.remove(); }
  ov.querySelector("#trClose").addEventListener("click", close);
  ov.querySelector("#trCancel").addEventListener("click", close);
  function paintLines(){
    ov.querySelector("#trLines").innerHTML = lines.length
      ? lines.map(function(l,i){
          return '<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--line,#eee)">'
            + '<span><b>'+esc(l.name)+'</b> <span class="mini">متاح '+qtyLabel(l.stock_milli,l.unit)+'</span></span>'
            + '<span><input type="number" min="0" step="0.001" dir="ltr" value="'+(l.milli/1000)+'" data-trqty="'+i+'" style="width:100px;text-align:left" /> '
            + '<button type="button" class="btn-ghost btn-sm" data-trdel="'+i+'">حذف</button></span></div>';
        }).join("")
      : "لم تُضف أصناف بعد";
    ov.querySelectorAll("[data-trqty]").forEach(function(inp){
      inp.addEventListener("input", function(){
        lines[Number(inp.getAttribute("data-trqty"))].milli = parseQty(inp.value);
      });
    });
    ov.querySelectorAll("[data-trdel]").forEach(function(b){
      b.addEventListener("click", function(){
        lines.splice(Number(b.getAttribute("data-trdel")), 1); paintLines();
      });
    });
  }
  ov.querySelector("#trSearch").addEventListener("input", function(){
    var q = normAr(this.value.trim());
    var hits = !q ? [] : S.products.filter(function(p){
      return normAr(p.name).indexOf(q) >= 0 || normAr(p.barcode).indexOf(q) >= 0;
    }).slice(0, 8);
    ov.querySelector("#trHits").innerHTML = hits.map(function(p){
      return '<button type="button" class="btn-ghost btn-sm" data-trhit="'+esc(p.id)+'" style="margin:4px 0 4px 6px">'
        + esc(p.name) + ' · متاح ' + qtyLabel(p.stock_milli||0,p.unit) + '</button>';
    }).join("");
    ov.querySelectorAll("[data-trhit]").forEach(function(b){
      b.addEventListener("click", function(){
        var p = prodById(b.getAttribute("data-trhit")); if(!p) return;
        if(!lines.some(function(l){ return l.product_id === p.id; })){
          lines.push({ product_id:p.id, name:p.name, unit:p.unit, factor:p.carton_factor||1,
            milli:1000, unit_cost:p.buy_price||0, stock_milli:p.stock_milli||0 });
        }
        ov.querySelector("#trSearch").value = "";
        ov.querySelector("#trHits").innerHTML = "";
        paintLines();
      });
    });
  });
  ov.querySelector("#trExec").addEventListener("click", async function(){
    var to = ov.querySelector("#trTo").value;
    if(!to){ toast("اختار الفرع اللي هيستلم — لو مفيش فروع تانية ضيف فرع الأول."); return; }
    if(!lines.length){ toast("ضيف صنف واحد على الأقل."); return; }
    if(lines.some(function(l){ return !(l.milli > 0); })){ toast("اكتب كمية أكبر من صفر لكل صنف."); return; }
    if(!online()){ toast("التحويل محتاج نت."); return; }
    try{
      var r = await sbRpc("pos_transfer_save", { p_token:S.sbToken, p_payload:{
        to_branch:to, notes:null,
        lines:lines.map(function(l){ return { product_id:l.product_id, name:l.name, unit:l.unit,
          factor:l.factor, milli:l.milli, unit_cost:l.unit_cost }; }) } });
      var sent = await sbRpc("pos_transfer_send", { p_token:S.sbToken, p_transfer:r.id || r.transfer_id });
      toast("اتنفذ التحويل لفرع " + to + " — خرج من المخزون بـ" + fmtP(sent.total_cost || 0));
      close();
      await loadProducts(); renderInventory(); renderProducts(); renderTransfersPage();
    }catch(e){ toast("مقدرناش ننفذ التحويل: " + (e.message || e)); }
  });
  setTimeout(function(){ try{ ov.querySelector("#trSearch").focus(); }catch(e){} }, 60);
}
