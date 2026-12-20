/* ============================================================
   الأصناف والمخزون — صنف (ستايل) بمقاسات وألوان، ولكل متغيّر باركود ورصيد
   ============================================================ */

import { S, can } from "../config.js";
import { dbAll, dbDel, dbGet, dbPut, idbTx } from "../db.js";
import { $, esc, fmtN, fmtP, fmtPnum, normalizeDigits, parseIntNum, parseMoney, parseQty, qtyLabel, toast, uid } from "../util.js";
import { COLORS, colorHex, groupProducts, nextBarcode, nextStyleCode, sortSizes, varSuffix } from "../clothing.js";
import { loadProducts, auditRecord } from "../api.js";
import { renderCats, renderProducts } from "./cashier.js";
import { openImportModal } from "./import.js";
import { switchView } from "../router.js";

var STYLES = [];
var F = null;   // نموذج الصنف المفتوح
var CATS = [];

var SIZES_DEFAULT = ["XS","S","M","L","XL","2XL","3XL","4XL","5XL","36","38","40","42","44","46","48","50","52","54","56"];

/* مفيش أي حد لعدد المقاسات/الألوان: جاهز بالضغط أو مكتوب، واحد أو كذا واحد مرة واحدة */
function normSize(v){ return normalizeDigits(String(v==null?"":v)).trim().toUpperCase(); }
function addSizes(raw){
  var added = 0;
  String(raw==null?"":raw).split(/[,،;؛\/|\s]+/).forEach(function(tok){
    var v = normSize(tok); if(!v) return;
    if(!F.sizes.some(function(x){ return normSize(x)===v; })){ F.sizes.push(v); added++; }
  });
  if(added) F.sizes = sortSizes(F.sizes);
  return added;
}
function addColors(raw, hex){
  var added = 0;
  String(raw==null?"":raw).split(/[,،;؛\/|]+/).forEach(function(tok){
    var n = String(tok).trim(); if(!n) return;
    if(!F.colors.some(function(c){ return c.name===n; })){ F.colors.push({ name:n, hex:hex || colorHex(n) }); added++; }
  });
  return added;
}

function pieces(m){ return Math.round((m||0)/1000); }

async function refresh(){
  STYLES = (await dbAll("styles")).filter(function(s){ return s.store_id===S.store.id; });
  CATS = [];
  groupProducts(S.products).forEach(function(g){ if(g.category && CATS.indexOf(g.category)<0) CATS.push(g.category); });
}

/* ===================== الشاشة ===================== */

export async function renderItems(){
  await refresh();
  var groups = groupProducts(S.products);
  var q = normalizeDigits((($("itemsSearch")||{}).value||"").trim());
  var cat = (($("itemsCatFilter")||{}).value||"");

  if($("itemsCatFilter")){
    var cur = $("itemsCatFilter").value;
    $("itemsCatFilter").innerHTML = '<option value="">كل الأقسام</option>' + CATS.map(function(c){
      return '<option value="'+esc(c)+'"'+(c===cur?' selected':'')+'>'+esc(c)+'</option>';
    }).join("");
  }

  var totalPieces = 0, totalValue = 0, lowCount = 0;
  groups.forEach(function(g){
    totalPieces += g.stock;
    g.variants.forEach(function(v){ totalValue += Math.round((v.buy_price||0) * (v.stock_milli||0) / 1000); });
    if(g.stock <= 0) lowCount++;
  });

  if($("itemsStats")){
    $("itemsStats").innerHTML = [
      ['عدد الأصناف', fmtN(groups.length)],
      ['عدد القطع في المخزون', fmtN(pieces(totalPieces))],
      ['قيمة المخزون (بسعر الشراء)', fmtP(totalValue)],
      ['أصناف ناقصة', fmtN(lowCount)]
    ].map(function(k){ return '<div class="kpi"><div class="num">'+k[1]+'</div><div class="lbl">'+k[0]+'</div></div>'; }).join("");
  }

  var list = groups.filter(function(g){
    if(cat && g.category!==cat) return false;
    if(!q) return true;
    if(String(g.name).indexOf(q)>=0 || String(g.brand||"").indexOf(q)>=0) return true;
    return g.variants.some(function(v){ return String(v.barcode||"").indexOf(q)>=0; });
  });

  $("itemsBody").innerHTML = list.map(function(g){
    var style = STYLES.filter(function(s){ return s.id===g.key; })[0];
    var low = g.stock <= 0;
    return '<tr class="style-row" data-style="'+esc(g.key)+'">'
      + '<td><b>'+esc(g.name)+'</b>'+(g.brand?'<div class="mini">'+esc(g.brand)+'</div>':'')+'</td>'
      + '<td>'+(style?esc(style.code||"—"):"—")+'</td>'
      + '<td>'+esc(g.category||"—")+'</td>'
      + '<td style="white-space:nowrap">'+g.sizes.map(function(s){ return '<span class="unit-tag">'+esc(s)+'</span>'; }).join(" ") + '</td>'
      + '<td>'+fmtN(g.variants.length)+'</td>'
      + '<td><b'+(low?' style="color:var(--red)"':'')+'>'+fmtN(pieces(g.stock))+'</b></td>'
      + '<td>'+fmtP(g.price)+'</td>'
      + '<td style="white-space:nowrap">'
        + '<button class="btn-ghost btn-sm" data-vars="'+esc(g.key)+'">المتغيّرات</button> '
        + '<button class="btn-ghost btn-sm" data-edit="'+esc(g.key)+'">تعديل</button> '
        + '<button class="btn-ghost btn-sm" data-label="'+esc(g.key)+'">تيكت</button>'
      + '</td></tr>';
  }).join("") || '<tr><td colspan="8" class="empty-note">مفيش أصناف لسه — اضغط «+ صنف جديد».</td></tr>';

  document.querySelectorAll("[data-edit]").forEach(function(b){
    b.addEventListener("click", function(){ openStyle(this.getAttribute("data-edit")); });
  });
  document.querySelectorAll("[data-vars]").forEach(function(b){
    b.addEventListener("click", function(){ openVariants(this.getAttribute("data-vars")); });
  });
  document.querySelectorAll("[data-label]").forEach(function(b){
    b.addEventListener("click", function(){
      var k = this.getAttribute("data-label");
      try{ sessionStorage.setItem("label_style", k); }catch(e){}
      switchView("labels");
    });
  });

  renderAlerts(groups);
}

function renderAlerts(groups){
  if(!$("alertsBox")) return;
  var low = groups.filter(function(g){ return g.stock>0 && g.stock <= (1000*3); });
  var out = groups.filter(function(g){ return g.stock<=0; });
  var html = "";
  if(out.length) html += '<div class="alert-item">⚠️ '+out.length+' صنف خلص من المخزون: '+out.slice(0,6).map(function(g){ return esc(g.name); }).join(" · ")+'</div>';
  if(low.length) html += '<div class="alert-item warn">📉 '+low.length+' صنف قرب يخلص (أقل من ٣ قطع).</div>';
  $("alertsBox").innerHTML = html;
}

/* ===================== نافذة الصنف ===================== */

function ensureStyleModal(){
  if($("styleModal")) return;
  var d = document.createElement("div");
  d.id = "styleModal";
  d.className = "modal-bg hidden";
  d.innerHTML = '<div class="modal" style="max-width:820px"><h3 id="stTitle">صنف جديد</h3><div id="stBody"></div>'
    + '<div class="actions"><button type="button" class="btn-green" id="stSave">حفظ الصنف</button>'
    + '<button type="button" class="btn-ghost" id="stCancel">إلغاء</button></div></div>';
  document.body.appendChild(d);
  $("stCancel").addEventListener("click", function(){ d.classList.add("hidden"); });
  $("stSave").addEventListener("click", saveStyle);
}

async function openStyle(styleId){
  ensureStyleModal();
  await refresh();
  var st = styleId ? STYLES.filter(function(s){ return s.id===styleId; })[0] : null;
  var vars = styleId ? S.products.filter(function(p){ return (p.style_id||p.id)===styleId; }) : [];
  F = { id: styleId || "", sizes: [], colors: [], stock: {} };
  if(st){
    /* اتحاد المحفوظ على الصنف + متغيّراته، من غير تكرار (كان المقاس بيتكرر بعدد الألوان) */
    ((st.sizes||[]).concat(vars.map(function(v){ return v.size; })).filter(Boolean)).forEach(function(z){
      var v = normSize(z); if(v && !F.sizes.some(function(x){ return normSize(x)===v; })) F.sizes.push(v);
    });
    F.sizes = sortSizes(F.sizes);
    (st.colors||[]).forEach(function(c){ if(c) addColors(typeof c==="string" ? c : c.name, typeof c==="string" ? null : c.hex); });
    vars.forEach(function(v){ if(v.color) addColors(v.color, v.color_hex || colorHex(v.color)); });
  } else {
    F.sizes = ["S","M","L","XL"];
    F.colors = [{ name:"أسود", hex:"#14181F" }];
  }
  vars.forEach(function(v){ F.stock[(v.size||"")+"|"+(v.color||"")] = pieces(v.stock_milli); });

  $("stTitle").textContent = st ? ("تعديل صنف — "+st.name) : "صنف جديد";
  $("stBody").innerHTML =
      '<div class="form-grid">'
    + '<div><label>اسم الصنف</label><input id="stName" value="'+esc(st?st.name:"")+'" placeholder="تيشيرت قطن أوفرسايز" /></div>'
    + '<div><label>الماركة</label><input id="stBrand" value="'+esc(st?(st.brand||""):"")+'" placeholder="كوتون هاوس" /></div>'
    + '<div><label>القسم</label><input id="stCat" list="stCatList" value="'+esc(st?(st.category||""):"")+'" placeholder="رجالي" />'
      + '<datalist id="stCatList">'+CATS.map(function(c){ return '<option value="'+esc(c)+'">'; }).join("")+'</datalist></div>'
    + '<div><label>كود الصنف</label><input id="stCode" value="'+esc(st?(st.code||""):"")+'" placeholder="يتولد تلقائي" /></div>'
    + '<div><label>الموسم</label><input id="stSeason" list="stSeasonList" value="'+esc(st?(st.season||""):"")+'" placeholder="شتاء 2026" />'
      + '<datalist id="stSeasonList"><option value="شتاء 2026"><option value="صيف 2026"><option value="ربيع 2026"><option value="خريف 2026"><option value="طول الموسم"></datalist></div>'
    + '<div><label>سعر البيع (ج)</label><input id="stPrice" type="text" inputmode="decimal" value="'+(st?(st.price/100):"")+'" /></div>'
    + '<div><label>سعر الشراء (ج)</label><input id="stCost" type="text" inputmode="decimal" value="'+(st&&st.cost?(st.cost/100):"")+'" /></div>'
    + '</div>'
    + '<div class="setup-section"><h3 style="font-size:14px">المقاسات <span class="mini" id="stSizesCount"></span></h3>'
      + '<p class="mini" style="margin:0 0 8px">اضغط أي مقاس جاهز عشان تضيفه أو تشيله — تقدر تضيف أي عدد، مفيش حد أقصى.</p>'
      + '<div class="size-pills" id="stSizePresets" style="margin-bottom:8px"></div>'
      + '<div class="size-pills" id="stSizes"></div>'
      + '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><input id="stNewSize" placeholder="مقاس تاني (مثال 6XL أو 58) — أو كذا مقاس بفاصلة" style="max-width:300px;flex:1" />'
      + '<button type="button" class="btn-ghost btn-sm" id="stAddSize">+ ضيف مقاس</button></div></div>'
    + '<div class="setup-section"><h3 style="font-size:14px">الألوان <span class="mini" id="stColorsCount"></span></h3>'
      + '<p class="mini" style="margin:0 0 8px">اضغط أي لون جاهز عشان تضيفه أو تشيله — تقدر تضيف أي عدد، مفيش حد أقصى.</p>'
      + '<div class="color-pills" id="stColorPresets" style="margin-bottom:8px"></div>'
      + '<div class="color-pills" id="stColors"></div>'
      + '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><input id="stNewColor" placeholder="لون تاني — أو كذا لون بفاصلة" style="max-width:240px;flex:1" />'
      + '<input id="stNewColorHex" type="color" value="#888888" style="max-width:70px;padding:4px" />'
      + '<button type="button" class="btn-ghost btn-sm" id="stAddColor">+ ضيف لون</button></div></div>'
    + '<div class="setup-section"><h3 style="font-size:14px">الكميات الابتدائية (اختياري)</h3><div id="stMatrix"></div></div>';

  renderStyleChips();
  function doAddSize(){
    var v = $("stNewSize").value.trim();
    if(!v){ toast("اكتب المقاس الأول أو اضغط مقاس جاهز من فوق."); $("stNewSize").focus(); return; }
    if(!addSizes(v)) toast("المقاس ده موجود أصلاً: "+v);
    $("stNewSize").value=""; renderStyleChips(); $("stNewSize").focus();
  }
  function doAddColor(){
    var n = $("stNewColor").value.trim();
    if(!n){ toast("اكتب اللون الأول أو اضغط لون جاهز من فوق."); $("stNewColor").focus(); return; }
    if(!addColors(n, $("stNewColorHex").value)) toast("اللون ده موجود أصلاً: "+n);
    $("stNewColor").value=""; renderStyleChips(); $("stNewColor").focus();
  }
  $("stAddSize").addEventListener("click", doAddSize);
  $("stAddColor").addEventListener("click", doAddColor);
  $("stNewSize").addEventListener("keydown", function(e){ if(e.key==="Enter"){ e.preventDefault(); doAddSize(); } });
  $("stNewColor").addEventListener("keydown", function(e){ if(e.key==="Enter"){ e.preventDefault(); doAddColor(); } });
  $("styleModal").classList.remove("hidden");
}

function renderStyleChips(){
  if(!F || !$("stSizes")) return;
  var modal = $("styleModal");
  $("stSizes").innerHTML = F.sizes.map(function(s){
    return '<button type="button" class="size-pill sel" data-rmsize="'+esc(s)+'" title="شيل المقاس">'+esc(s)+' ✕</button>';
  }).join("") || '<span class="mini">لسه مفيش مقاسات — ضيف من الجاهز أو اكتب مقاس.</span>';
  $("stColors").innerHTML = F.colors.map(function(c){
    return '<button type="button" class="color-pill sel" data-rmcolor="'+esc(c.name)+'" title="شيل اللون"><span class="dot" style="background:'+esc(c.hex)+'"></span>'+esc(c.name)+' ✕</button>';
  }).join("") || '<span class="mini">لسه مفيش ألوان — ضيف من الجاهز أو اكتب لون.</span>';
  if($("stSizePresets")) $("stSizePresets").innerHTML = SIZES_DEFAULT.map(function(s){
    var on = F.sizes.some(function(x){ return normSize(x)===s; });
    return '<button type="button" class="size-pill'+(on?' sel':'')+'" data-presetsize="'+esc(s)+'">'+esc(s)+(on?' ✓':' +')+'</button>';
  }).join("");
  if($("stColorPresets")) $("stColorPresets").innerHTML = COLORS.map(function(c){
    var on = F.colors.some(function(x){ return x.name===c.name; });
    return '<button type="button" class="color-pill'+(on?' sel':'')+'" data-presetcolor="'+esc(c.name)+'"><span class="dot" style="background:'+esc(c.hex)+'"></span>'+esc(c.name)+(on?' ✓':' +')+'</button>';
  }).join("");
  if($("stSizesCount")) $("stSizesCount").textContent = "("+F.sizes.length+" مقاس)";
  if($("stColorsCount")) $("stColorsCount").textContent = "("+F.colors.length+" لون — "+(F.sizes.length*Math.max(1,F.colors.length))+" متغيّر)";
  modal.querySelectorAll("[data-rmsize]").forEach(function(b){
    b.addEventListener("click", function(){ var s=this.getAttribute("data-rmsize"); F.sizes = F.sizes.filter(function(x){ return x!==s; }); renderStyleChips(); });
  });
  modal.querySelectorAll("[data-rmcolor]").forEach(function(b){
    b.addEventListener("click", function(){ var n=this.getAttribute("data-rmcolor"); F.colors = F.colors.filter(function(c){ return c.name!==n; }); renderStyleChips(); });
  });
  modal.querySelectorAll("[data-presetsize]").forEach(function(b){
    b.addEventListener("click", function(){
      var s=this.getAttribute("data-presetsize");
      if(F.sizes.some(function(x){ return normSize(x)===s; })) F.sizes = F.sizes.filter(function(x){ return normSize(x)!==s; });
      else addSizes(s);
      renderStyleChips();
    });
  });
  modal.querySelectorAll("[data-presetcolor]").forEach(function(b){
    b.addEventListener("click", function(){
      var n=this.getAttribute("data-presetcolor");
      if(F.colors.some(function(c){ return c.name===n; })) F.colors = F.colors.filter(function(c){ return c.name!==n; });
      else addColors(n, colorHex(n));
      renderStyleChips();
    });
  });
  renderMatrix();
}

function renderMatrix(){
  var sizes = F.sizes, colors = F.colors.map(function(c){ return c.name; });
  if(!sizes.length){ $("stMatrix").innerHTML = '<p class="mini">ضيف مقاس واحد على الأقل.</p>'; return; }
  if(!colors.length) colors = [""];
  var head = '<tr><th class="rh">المقاس / اللون</th>' + colors.map(function(c){ return '<th>'+esc(c||"—")+'</th>'; }).join("") + '<th>الإجمالي</th></tr>';
  var body = sizes.map(function(s){
    var tot = 0;
    var cells = colors.map(function(c){
      var k = s+"|"+c, v = F.stock[k]||0; tot += v;
      return '<td><input type="text" inputmode="numeric" data-cell="'+esc(k)+'" value="'+(v||"")+'" /></td>';
    }).join("");
    return '<tr><td class="rh">'+esc(s)+'</td>'+cells+'<td class="tot">'+tot+'</td></tr>';
  }).join("");
  $("stMatrix").innerHTML = '<div class="table-wrap"><table class="matrix"><thead>'+head+'</thead><tbody>'+body+'</tbody></table></div>';
  document.querySelectorAll("[data-cell]").forEach(function(inp){
    inp.addEventListener("input", function(){
      F.stock[this.getAttribute("data-cell")] = Math.max(0, parseIntNum(this.value));
    });
  });
}

var _styleBusy = false;
async function saveStyle(){
  if(_styleBusy) return;
  _styleBusy = true;
  var _btn = $("stSave"); if(_btn){ _btn.disabled = true; _btn.classList.add("busy"); }
  try{ await saveStyleInner(); }
  catch(e){ toast((e && e.message) || "فشل حفظ الصنف"); }
  finally{ _styleBusy = false; if(_btn){ _btn.disabled = false; _btn.classList.remove("busy"); } }
}
async function saveStyleInner(){
  if(!can("inventory_edit")) return toast("مالكش صلاحية تعديل المخزون.");
  var name = $("stName").value.trim();
  var price = parseMoney($("stPrice").value);
  var cost = parseMoney($("stCost").value);
  if(!name) return toast("اسم الصنف مطلوب.");
  if(price<=0) return toast("سعر البيع لازم يكون أكبر من صفر.");
  /* مقاس/لون اتكتب ولسه ما اتضغطش «ضيف»: يدخل في الحفظ بدل ما يضيع */
  if($("stNewSize") && $("stNewSize").value.trim()) addSizes($("stNewSize").value);
  if($("stNewColor") && $("stNewColor").value.trim()) addColors($("stNewColor").value, $("stNewColorHex") ? $("stNewColorHex").value : null);
  F.sizes = sortSizes(F.sizes.filter(function(s,i,a){ return a.findIndex(function(x){ return normSize(x)===normSize(s); })===i; }));
  F.colors = F.colors.filter(function(c,i,a){ return a.findIndex(function(x){ return x.name===c.name; })===i; });
  if(!F.sizes.length) return toast("ضيف مقاس واحد على الأقل.");
  var now = new Date().toISOString();
  var code = $("stCode").value.trim() || (F.id ? "" : await nextStyleCode());
  var cat = $("stCat").value.trim() || "بدون قسم";
  var brand = $("stBrand").value.trim();
  var styleId = F.id || uid();
  var old = F.id ? STYLES.filter(function(s){ return s.id===F.id; })[0] : null;

  var st = Object.assign({}, old||{}, {
    id: styleId, store_id: S.store.id, name:name, brand:brand, category:cat,
    code: code || (old && old.code) || "",
    price: price, cost: cost, season: ($("stSeason").value||"").trim(),
    sizes: F.sizes.slice(), colors: F.colors.slice(),
    created_at: (old && old.created_at) || now, updated_at: now
  });

  var colors = F.colors.map(function(c){ return c.name; });
  var combos = [];
  F.sizes.forEach(function(s){ colors.forEach(function(c){ combos.push({ size:s, color:c }); }); });
  if(!combos.length) F.sizes.forEach(function(s){ combos.push({ size:s, color:"" }); });

  var existing = S.products.filter(function(p){ return (p.style_id||p.id)===styleId; });
  var barcodes = await nextBarcode(combos.length);

  await idbTx(["styles","products","audit"], "readwrite", async function(t){
    t.objectStore("styles").put(st);
    for(var i=0;i<combos.length;i++){
      var c = combos[i];
      var ex = existing.filter(function(p){ return (p.size||"")===c.size && (p.color||"")===c.color; })[0];
      var qtyPieces = F.stock[c.size+"|"+c.color];
      var rec = Object.assign({}, ex||{}, {
        id: (ex && ex.id) || uid(),
        store_id: S.store.id, style_id: styleId, code: st.code,
        name: name, brand: brand, category: cat,
        size: c.size, color: c.color, color_hex: (F.colors.filter(function(x){ return x.name===c.color; })[0]||{}).hex || colorHex(c.color),
        barcode: (ex && ex.barcode) || barcodes[i],
        sell_price: price, buy_price: cost,
        stock_milli: (qtyPieces!=null ? Math.max(0, qtyPieces)*1000 : (ex? ex.stock_milli||0 : 0)),
        min_milli: (ex && ex.min_milli) || 2000,
        unit: "piece", carton_factor: 1,
        active: true, created_at: (ex && ex.created_at) || now, updated_at: now
      });
      t.objectStore("products").put(rec);
    }
    /* متغيّر اتشال مقاسه/لونه من النموذج: بيتعطّل بدل ما يفضل قابل للبيع */
    existing.forEach(function(p){
      var kept = combos.some(function(c){ return (p.size||"")===c.size && (p.color||"")===c.color; });
      if(!kept && p.active!==false)
        t.objectStore("products").put(Object.assign({}, p, { active:false, updated_at:now }));
    });
    auditRecord(t, "price_edit", (old? "تعديل صنف " : "إضافة صنف ") + name + " — " + combos.length + " متغيّر", "style:"+styleId);
  });

  try{
    var _c = await import("../cloud.js");
    await _c.enqueue("style", st);
    var _fresh = (await dbAll("products")).filter(function(p){ return (p.style_id||p.id)===styleId; });
    for(var _k=0; _k<_fresh.length; _k++) await _c.enqueue("variant", _fresh[_k]);
  }catch(e){}
  $("styleModal").classList.add("hidden");
  await loadProducts();
  renderCats(); renderProducts();
  await renderItems();
  toast(old ? "اتعدل الصنف: "+name : "اتضاف الصنف: "+name+" — "+combos.length+" متغيّر");
}

/* ===================== نافذة المتغيّرات ===================== */

async function openVariants(styleId){
  var st = STYLES.filter(function(s){ return s.id===styleId; })[0];
  var vars = S.products.filter(function(p){ return (p.style_id||p.id)===styleId; });
  vars = vars.slice().sort(function(a,b){
    var sa = sortSizes([a.size,b.size]); return sa[0]===a.size ? -1 : 1;
  });
  var rows = vars.map(function(v){
    return '<tr data-vid="'+esc(v.id)+'">'
      + '<td>'+esc(v.size||"—")+'</td><td>'+esc(v.color||"—")+'</td>'
      + '<td><input data-vf="barcode" value="'+esc(v.barcode||"")+'" style="width:150px;direction:ltr;text-align:left" /></td>'
      + '<td><input data-vf="sell_price" type="text" inputmode="decimal" value="'+((v.sell_price||0)/100)+'" style="width:90px" /></td>'
      + '<td><input data-vf="buy_price" type="text" inputmode="decimal" value="'+((v.buy_price||0)/100)+'" style="width:90px" /></td>'
      + '<td><input data-vf="stock" type="text" inputmode="numeric" value="'+Math.round((v.stock_milli||0)/1000)+'" style="width:80px" /></td>'
      + '</tr>';
  }).join("");

  var html = '<div class="table-wrap"><table class="var-table"><thead><tr><th>المقاس</th><th>اللون</th><th>الباركود</th><th>سعر البيع</th><th>سعر الشراء</th><th>المخزون</th></tr></thead><tbody>'+rows+'</tbody></table></div>'
    + '<p class="mini" style="margin-top:8px">أي تعديل هنا بيتحفظ لما تدوس «حفظ التعديلات».</p>';

  var modal = document.createElement("div");
  modal.className = "modal-bg";
  modal.innerHTML = '<div class="modal" style="max-width:760px"><h3>متغيّرات '+esc(st?st.name:"")+'</h3>'+html
    + '<div class="actions"><button type="button" class="btn-green" id="vmSave">حفظ التعديلات</button>'
    + '<button type="button" class="btn-ghost" id="vmCancel">إغلاق</button></div></div>';
  document.body.appendChild(modal);

  modal.querySelector("#vmCancel").addEventListener("click", function(){ modal.remove(); });
  modal.querySelector("#vmSave").addEventListener("click", async function(){
    if(this.disabled) return;
    var trs = modal.querySelectorAll("tbody tr");
    /* باركود واحد لمتغيّر واحد: التكرار بيخلي البيع يروح لأول متغيّر */
    var seenBc = {}, dupBc = null;
    for(var bi=0; bi<trs.length && !dupBc; bi++){
      var bc0 = normalizeDigits(trs[bi].querySelector('[data-vf="barcode"]').value).trim();
      if(!bc0) continue;
      if(seenBc[bc0]) dupBc = bc0;
      seenBc[bc0] = trs[bi].getAttribute("data-vid");
    }
    if(!dupBc){
      var clash = S.products.filter(function(p){
        return p.barcode && seenBc[String(p.barcode)] && seenBc[String(p.barcode)]!==p.id;
      })[0];
      if(clash) dupBc = String(clash.barcode);
    }
    if(dupBc){ toast("الباركود "+dupBc+" مستخدم على متغيّر تاني — كل متغيّر لازم باركوده لوحده."); return; }
    this.disabled = true; this.classList.add("busy");
    var now = new Date().toISOString();
    var changes = 0;
    await idbTx(["products","audit"], "readwrite", async function(t){
      for(var i=0;i<trs.length;i++){
        var tr = trs[i];
        var id = tr.getAttribute("data-vid");
        var p = await new Promise(function(res){ var rq=t.objectStore("products").get(id); rq.onsuccess=function(){res(rq.result);}; rq.onerror=function(){res(null);}; });
        if(!p) continue;
        var bc = normalizeDigits(tr.querySelector('[data-vf="barcode"]').value).trim();
        var sp = parseMoney(tr.querySelector('[data-vf="sell_price"]').value);
        var bp = parseMoney(tr.querySelector('[data-vf="buy_price"]').value);
        var stk = Math.max(0, parseIntNum(tr.querySelector('[data-vf="stock"]').value))*1000;
        if(p.barcode!==bc || p.sell_price!==sp || p.buy_price!==bp || p.stock_milli!==stk){
          changes++;
          p.barcode = bc || p.barcode;
          p.sell_price = sp; p.buy_price = bp; p.stock_milli = stk; p.updated_at = now;
          t.objectStore("products").put(p);
        }
      }
      if(changes) auditRecord(t, "price_edit", "تعديل "+changes+" متغيّر في صنف "+(st?st.name:""), "style:"+styleId);
    });
    modal.remove();
    await loadProducts();
    renderCats(); renderProducts();
    await renderItems();
    toast(changes ? "اتحفظت "+changes+" تعديلات" : "مفيش تغييرات");
  });
}

/* ===================== ربط الشاشة ===================== */

function wireItems(){
  if(!$("addStyleBtn")) return;
  $("addStyleBtn").addEventListener("click", function(){ openStyle(null); });
  var impBtn = $("importItemsBtn");
  if(impBtn) impBtn.addEventListener("click", function(){ openImportModal(function(){ return renderItems(); }); });
  $("itemsSearch").addEventListener("input", function(){ renderItems(); });
  var sel = $("itemsCatFilter");
  if(sel) sel.addEventListener("change", function(){ renderItems(); });
}
wireItems();

/* ===================== تصدير ===================== */

export { openStyle, refresh as refreshItems };
