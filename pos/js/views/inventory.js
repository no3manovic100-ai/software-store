import { auditRecord, flushOutbox, isCloud, loadProducts, outboxPut, refreshPending, sbRpc } from "../api.js";
import { S } from "../config.js";
import { dbGet, dbPut, idbTx } from "../db.js";
import { $, esc, fmtN, fmtP, fmtPnum, parseMoney, parseQty, qtyLabel, toast, uid, unitLabel } from "../util.js";
import { prodById, renderCats, renderProducts } from "./cashier.js";
import { printLabels } from "../print.js";


/* ===================== الأقسام ===================== */

var CATS = [];

function online(){ return isCloud() && navigator.onLine; }

async function loadCategories(){
  if(!isCloud()){ CATS = []; return CATS; }
  try{
    var r = await sbRpc("pos_categories_list", { p_token:S.sbToken });
    CATS = Array.isArray(r) ? r : [];
  }catch(e){ /* أوفلاين: بنكمل باللي عندنا */ }
  return CATS;
}

function fillCatSelect(selectedId){
  var sel = $("pfCat"); if(!sel) return;
  var cur = selectedId || sel.value || "";
  sel.innerHTML = '<option value="">— اختر القسم —</option>' + CATS.map(function(c){
    return '<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>';
  }).join("");
  if(cur && CATS.some(function(c){ return c.id===cur; })) sel.value = cur;
}

function renderCatTable(){
  var body = $("catBody"); if(!body) return;
  if(!CATS.length){
    body.innerHTML = '<tr><td colspan="3" class="empty-note">مفيش أقسام لسه — ضيف أول قسم من فوق.</td></tr>';
    return;
  }
  body.innerHTML = CATS.map(function(c){
    return '<tr><td><b>'+esc(c.name)+'</b></td><td>'+fmtN(c.products||0)+'</td>'
      +'<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-catren="'+esc(c.id)+'">تعديل الاسم</button> '
      +'<button class="btn-ghost btn-sm" data-catdel="'+esc(c.id)+'">مسح</button></td></tr>';
  }).join("");
  var rs = body.querySelectorAll("[data-catren]");
  for(var i=0;i<rs.length;i++) rs[i].addEventListener("click", function(){ renameCategory(this.getAttribute("data-catren")); });
  var ds = body.querySelectorAll("[data-catdel]");
  for(var k=0;k<ds.length;k++) ds[k].addEventListener("click", function(){ deleteCategory(this.getAttribute("data-catdel")); });
}

async function renameCategory(id){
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

async function deleteCategory(id){
  var c = CATS.filter(function(x){ return x.id===id; })[0]; if(!c) return;
  if(!window.confirm("تمسح قسم «"+c.name+"»؟")) return;
  try{
    await sbRpc("pos_category_delete", { p_token:S.sbToken, p_id:id });
    toast("اتمسح القسم «"+c.name+"»");
    await loadCategories(); renderCatTable(); fillCatSelect($("pfCat").value||null);
  }catch(e){ toast(e.message||"مقدرناش نمسح القسم"); }
}

$("catForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var name = ($("catName").value||"").trim();
  if(!name){ toast("اكتب اسم القسم."); return; }
  if(!isCloud()){ toast("الأقسام بتشتغل في الوضع السحابي."); return; }
  try{
    await sbRpc("pos_category_save", { p_token:S.sbToken, p_payload:{ name:name } });
    $("catName").value = "";
    toast("اتضاف القسم «"+name+"»");
    await loadCategories(); renderCatTable(); fillCatSelect(null);
  }catch(ex){ toast(ex.message||"مقدرناش نضيف القسم"); }
});


/* ===================== المخزون ===================== */

function expiryState(p){
  if(!p.expiry_date) return null;
  var d = Math.ceil((new Date(p.expiry_date+"T23:59:59") - new Date())/86400000);
  if(d<0) return { cls:"low", txt:"منتهية الصلاحية" };
  if(d<=30) return { cls:"warn", txt:"تنتهي خلال "+fmtN(d)+" يوم" };
  return null;
}

function renderInventory(){
  renderLabelPanel().catch(function(){});
  renderImportPanel().catch(function(){});
  var card = $("catCard");
  if(card) card.classList.toggle("hidden", !isCloud());
  if(online()){
    loadCategories().then(function(){ renderCatTable(); fillCatSelect($("pfCat").value||null); });
  } else {
    renderCatTable();
  }
  var alerts = [];
  S.products.forEach(function(p){
    if((p.stock_milli||0)<=0) alerts.push({ cls:"", txt:"<b>"+esc(p.name)+"</b> نفد من المخزون تماماً." });
    else if((p.stock_milli||0)<=(p.min_milli||0)) alerts.push({ cls:"warn", txt:"<b>"+esc(p.name)+"</b> قرب يخلص: المتبقي "+qtyLabel(p.stock_milli||0,p.unit)+"." });
    var ex = expiryState(p);
    if(ex) alerts.push({ cls: ex.cls==="low"?"":"warn", txt:"<b>"+esc(p.name)+"</b> — صلاحية: "+ex.txt+" ("+p.expiry_date+")." });
  });
  $("alertsBox").innerHTML = alerts.length
    ? '<div class="card" style="padding:14px 18px"><h3 style="margin:0 0 10px;font-size:16px">🔔 تنبيهات النواقص والصلاحية ('+fmtN(alerts.length)+')</h3>'
      + alerts.map(function(a){ return '<div class="alert-item '+a.cls+'"><span>'+a.txt+'</span></div>'; }).join("") + '</div>'
    : '<div class="card" style="padding:14px 18px">✅ مفيش تنبيهات — المخزون والصلاحيات تمام.</div>';
  var q = ($("invSearch").value||"").trim();
  var list = S.products.filter(function(p){ return !q || p.name.indexOf(q)>=0 || String(p.barcode).indexOf(q)>=0; });
  $("invBody").innerHTML = list.map(function(p){
    var ex = expiryState(p);
    var st = (p.stock_milli||0)<=0 ? '<span class="badge low">نافد</span>'
      : ((p.stock_milli||0)<=(p.min_milli||0) ? '<span class="badge warn">قرب يخلص</span>' : '<span class="badge ok">متاح</span>');
    if(ex) st += ' <span class="badge '+ex.cls+'">'+ex.txt+'</span>';
    return '<tr><td><b>'+esc(p.name)+'</b><br><span style="color:var(--ink2);font-size:12px">'+esc(p.category||"")+'</span></td>'
      +'<td style="direction:ltr;text-align:right">'+esc(p.barcode)+(p.item_code?'<br><span class="mini">كود: '+esc(p.item_code)+'</span>':'')+'</td>'
      +'<td>'+unitLabel(p.unit)+(p.unit==="carton"?' ×'+fmtN(p.carton_factor):'')+'</td>'
      +'<td>'+fmtP(p.buy_price)+'</td><td>'+fmtP(p.sell_price)+'</td>'
      +'<td><b>'+qtyLabel(p.stock_milli||0,p.unit)+'</b></td><td>'+qtyLabel(p.min_milli||0,p.unit)+'</td>'
      +'<td>'+(p.expiry_date||"—")+'</td><td>'+st+'</td>'
      +'<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-edit="'+esc(p.id)+'">تعديل</button>'
      +' <button class="btn-ghost btn-sm" data-label="'+esc(p.id)+'">باركود</button></td></tr>';
  }).join("") || '<tr><td colspan="10" class="empty-note">مفيش أصناف مطابقة.</td></tr>';
  var bs = document.querySelectorAll("[data-edit]");
  for(var i=0;i<bs.length;i++) bs[i].addEventListener("click", function(){ openProdModal(this.getAttribute("data-edit")); });
  var lb = document.querySelectorAll("[data-label]");
  for(var j=0;j<lb.length;j++) lb[j].addEventListener("click", function(){
    var p = prodById(this.getAttribute("data-label"));
    if(!p) return;
    printLabels([p], { w:40 }).catch(function(err){ toast("فشلت طباعة الباركود: "+(err.message||err)); });
  });
}

$("invSearch").addEventListener("input", renderInventory);


$("addProdBtn").addEventListener("click", function(){ openProdModal(null); });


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

$("pfUnit").addEventListener("change", function(){ applyUnitUI(this.value); });


function openProdModal(pid){
  var p = pid ? prodById(pid) : null;
  $("prodModalTitle").textContent = p ? "تعديل صنف — "+p.name : "إضافة صنف جديد";
  $("pfId").value = p ? p.id : "";
  $("pfName").value = p ? p.name : "";
  $("pfBarcode").value = p ? p.barcode : "";
  $("pfItemCode").value = p ? (p.item_code||"") : "";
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
  $("pfQty").value = p ? (p.stock_milli/1000) : "";
  $("pfMin").value = p ? (p.min_milli/1000) : 5;
  $("pfExpiry").value = p ? (p.expiry_date||"") : "";
  applyUnitUI($("pfUnit").value);
  $("prodModal").classList.remove("hidden");
}

$("prodCancel").addEventListener("click", function(){ $("prodModal").classList.add("hidden"); });


$("prodForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var id = $("pfId").value;
  var selCat = $("pfCat");
  var catId = (isCloud() && selCat && selCat.value) ? selCat.value : null;
  var catName = isCloud()
    ? (catId ? selCat.options[selCat.selectedIndex].text : "")
    : ($("pfCatText").value.trim());
  var data = {
    name: $("pfName").value.trim(), barcode: $("pfBarcode").value.trim(),
    category: catName || "باقي", category_id: catId,
    item_code: $("pfItemCode").value.trim(),
    unit: $("pfUnit").value, carton_factor: ($("pfUnit").value==="kg" ? 1 : Math.max(1, parseInt($("pfFactor").value,10)||1)),
    buy_price: parseMoney($("pfBuy").value), sell_price: parseMoney($("pfSell").value),
    stock_milli: parseQty($("pfQty").value), min_milli: parseQty($("pfMin").value),
    expiry_date: $("pfExpiry").value || null, active:true, updated_at:new Date().toISOString()
  };
  if(!data.name || !data.barcode){ toast("اسم الصنف والباركود مطلوبين."); return; }
  if(isCloud() && !catId){ toast("اختار القسم — لو مفيش أقسام ضيفها من كارت «الأقسام» الأول."); return; }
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
      if(isCloud()) outboxPut(t, "product", rec, rec.id);
    });
  } else if(isCloud()){
    await idbTx(["outbox"],"readwrite", function(t){ outboxPut(t,"product",rec,rec.id); });
  }
  $("prodModal").classList.add("hidden");
  await loadProducts();
  renderInventory(); renderCats(); renderProducts();
  await refreshPending(); flushOutbox(true);
  toast(id ? "اتعدل الصنف: "+rec.name : "اتضاف الصنف: "+rec.name);
});


/* ===================== استيراد الأصناف من ملف ===================== */
/* محلل ومتحقق الملف — دوال صافية */

function stripBom(s){ return s && s.charCodeAt(0) === 0xfeff ? s.slice(1) : s; }

function parseCsv(text){
  var t = stripBom(String(text == null ? "" : text)).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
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
      else if(ch === ",") { row.push(field); field = ""; }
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
  { key:"category", names:["category","تصنيف","التصنيف","قسم","القسم"] },
  { key:"unit",     names:["unit","وحدة","الوحدة"] },
  { key:"buy",      names:["buy","buy_price","سعر الشراء","شراء","التكلفة"] },
  { key:"sell",     names:["sell","sell_price","price","سعر البيع","بيع","السعر"] },
  { key:"stock",    names:["stock","opening_stock","رصيد","الرصيد","مخزون","الكمية"] }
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
    var errs = [];
    if(!name) errs.push("الاسم فاضي");
    if(name.length > 120) errs.push("الاسم أطول من ١٢٠ حرف");
    if(sell === null || sell <= 0) errs.push("سعر البيع مش رقم صحيح");
    if(buy === null || buy < 0) errs.push("سعر الشراء مش رقم صحيح");
    if(stock === null || stock < 0) errs.push("الرصيد مش رقم صحيح");
    if(cell("unit") !== "" && !IMP_UNITS[unitRaw]) errs.push("وحدة غير معروفة: " + cell("unit"));
    if(bc){
      if(!/^\d{6,20}$/.test(bc)) errs.push("الباركود لازم أرقام من ٦ لـ ٢٠");
      else if(seen[bc]) errs.push("باركود مكرر في الملف (سطر " + seen[bc] + ")");
      else if(existingBarcodes[bc]) errs.push("الباركود موجود في المحل بالفعل");
      if(!seen[bc]) seen[bc] = line;
    }
    var rec = { line:line, name:name, barcode:bc || null, category:cell("category") || "عام", unit:unit,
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

/* ---------------- الشاشة ---------------- */

var IMP = { res:null, name:"" };

function impOut(html){ var o = $("impOut"); if(o) o.innerHTML = html; }

async function renderImportPanel(){
  var host = $("view-inventory");
  if(!host) return;
  if($("importPanel")) return;
  var card = document.createElement("div");
  card.className = "card"; card.id = "importPanel"; card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">استيراد الأصناف من ملف</h3>'
    + '<p class="hint-line">ملف CSV بأعمدة: اسم، باركود، تصنيف، وحدة، سعر الشراء، سعر البيع، رصيد (أو الاسم الإنجليزي). الملف بيتقرأ على الجهاز، ومفيش حاجة بتتكتب قبل ما تدوس استيراد.</p>'
    + '<div class="toolbar"><input type="file" id="impFile" accept=".csv,text/csv" />'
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
  var lines = [head.join(",")].concat(rows.map(function(r){
    return r.map(function(c){ var s = String(c); return /[",\n]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s; }).join(",");
  }));
  var csv = "\ufeff" + lines.join("\r\n") + "\r\n";
  var blob = new Blob([csv], { type:"text/csv;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "نموذج-استيراد-الأصناف.csv";
  document.body.appendChild(a); a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  impOut('<div class="notice" style="margin-top:10px">اتنزل النموذج — املأه في Excel واحفظه CSV وارجع ارفعه هنا.</div>');
}

async function impPreview(){
  var f = $("impFile");
  if(!f || !f.files || !f.files[0]){ toast("اختار ملف الأول."); return; }
  impOut('<div class="mini">بنقرا الملف…</div>');
  var text = "";
  try{ text = await f.files[0].text(); }catch(e){ impOut('<div class="notice bad">مش قادر أقرا الملف.</div>'); return; }
  IMP.name = f.files[0].name || "";
  var rows = parseCsv(text);
  if(rows.length < 2){ impOut('<div class="notice bad">الملف فاضي أو فيه سطر العناوين بس.</div>'); IMP.res = null; return; }
  var existingBarcodes = {};
  S.products.forEach(function(p){ if(p.barcode) existingBarcodes[String(p.barcode)] = p.name; });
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
  impOut('<div class="mini">ملف: '+esc(IMP.name)+' · صفوف: '+fmtN(res.total)+' · سليمة: <b style="color:var(--green)">'+fmtN(res.ok.length)+'</b> · مرفوضة: <b style="color:var(--red)">'+fmtN(res.bad.length)+'</b></div>'
    + createHtml + badHtml
    + '<div style="margin-top:10px"><b>الصفوف اللي هتتضاف ('+fmtN(res.ok.length)+'):</b>'
    + '<table class="tbl" style="margin-top:6px"><thead><tr><th>سطر</th><th>الاسم</th><th>باركود</th><th>قسم</th><th>بيع</th><th>رصيد</th></tr></thead><tbody>'
    + okShown.map(function(r){ return '<tr><td>'+fmtN(r.line)+'</td><td>'+esc(r.name)+'</td><td dir="ltr">'+esc(r.barcode||"—")+'</td><td>'+esc(r.category)+'</td><td>'+fmtPnum(r.sell_price)+'</td><td>'+fmtN(Math.round(r.stock_milli/1000))+'</td></tr>'; }).join("")
    + '</tbody></table>' + (res.ok.length > okShown.length ? '<div class="mini">… و'+fmtN(res.ok.length - okShown.length)+' صف كمان</div>' : '') + '</div>');
}

async function impRun(){
  var res = IMP.res;
  if(!res || !res.ok.length){ toast("اعمل معاينة الأول."); return; }
  var run = $("impRunBtn"); if(run) run.disabled = true;
  var createdCats = [], made = {}, added = 0, failed = [];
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
      var rec = { id:uid(), store_id:S.store.id, name:r.name, barcode:r.barcode, category:r.category, category_id:catId,
        item_code:"", unit:r.unit, carton_factor:1, buy_price:r.buy_price, sell_price:r.sell_price,
        stock_milli:r.stock_milli, min_milli:0, expiry_date:null, active:true, updated_at:new Date().toISOString() };
      try{
        await dbPut("products", rec);
        if(isCloud()){ await idbTx(["outbox"], "readwrite", function(t){ outboxPut(t, "product", rec, rec.id); }); }
        added++;
      }catch(e){ failed.push("سطر "+r.line+" ("+r.name+"): "+(e.message||e)); }
    }
  }finally{
    await loadProducts(); renderInventory(); renderCats(); renderProducts();
    await refreshPending(); flushOutbox(true);
    IMP.res = null;
    var r2 = $("impRunBtn"); if(r2) r2.disabled = true;
  }
  impOut('<div class="notice" style="margin-top:10px"><b>خلص الاستيراد</b>'
    + '<div class="mini" style="margin-top:6px">اتضاف: <b style="color:var(--green)">'+fmtN(added)+'</b> صنف · مرفوض من الملف: '+fmtN(res.bad.length)
    + ' · فشل أثناء الاستيراد: '+fmtN(failed.length)+'</div>'
    + (createdCats.length ? '<div class="mini">أقسام اتعملت: '+esc(createdCats.join(" · "))+'</div>' : '<div class="mini">مفيش أقسام جديدة.</div>')
    + (failed.length ? '<div class="mini" style="color:var(--red)">'+esc(failed.slice(0,10).join(" | "))+'</div>' : '')
    + '</div>');
  toast("اتضاف "+fmtN(added)+" صنف من الملف");
}


/* ===================== طباعة ملصقات بالجملة ===================== */

async function renderLabelPanel(){
  var host = $("view-inventory");
  if(!host) return;
  if($("labelPanel")) return;
  var cats = Array.from(new Set(S.products.map(function(p){ return p.category || "باقي"; })));
  var card = document.createElement("div");
  card.className = "card"; card.id = "labelPanel"; card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">طباعة ملصقات بالجملة</h3>'
    + '<p class="hint-line">اختار قسم أو كل الأصناف، وحدد كام ملصق لكل صنف، وهتطبع على نفس مسار الطباعة المختار في الإعدادات.</p>'
    + '<div class="form-grid"><div><label for="lbCat">القسم</label><select id="lbCat"><option value="">كل الأصناف</option>'
    + cats.map(function(c){ return '<option value="'+esc(c)+'">'+esc(c)+'</option>'; }).join("")
    + '</select></div><div><label for="lbCopies">ملصقات لكل صنف</label><input id="lbCopies" type="number" min="1" max="50" step="1" value="2" dir="ltr" /></div></div>'
    + '<div class="toolbar" style="margin-top:10px"><button class="btn-green btn-sm" id="lbPrintBtn">اطبع الملصقات</button>'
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
    var info = $("lbInfo"); if(info) info.textContent = "بنجهّز "+fmtN(batch.length)+" ملصق…";
    try{
      await printLabels(batch, { w:40 });
      if(info) info.textContent = "اتفتح "+fmtN(batch.length)+" ملصق ✓";
    }catch(err){
      if(info) info.textContent = "";
      toast("فشلت طباعة الملصقات: "+(err.message||err));
    }
  });
}

export { expiryState, renderInventory, openProdModal, loadCategories, renderCatTable, renderImportPanel, renderLabelPanel };
