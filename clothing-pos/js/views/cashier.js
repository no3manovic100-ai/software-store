/* ============================================================
   شاشة البيع — أصناف (ستايلات) في الشبكة، والمقاس واللون من نافذة اختيار
   ============================================================ */

import { S } from "../config.js";
import { $, esc, fmtP, normalizeDigits, qtyLabel, toast } from "../util.js";
import { renderCart, setPayMethod, setSplitMode, updateChange } from "./cart.js";
import { groupProducts, varSuffix, sortSizes, variantsOf, styleKey } from "../clothing.js";

var GROUPS = [];
var PICK = { group:null, size:"", color:"", qty:1 };

function pieces(milli){ return Math.round((milli||0)/1000); }

export function renderCats(){
  var cats = ["الكل"];
  GROUPS = groupProducts(S.products);
  GROUPS.forEach(function(g){ if(g.category && cats.indexOf(g.category)<0) cats.push(g.category); });
  $("catChips").innerHTML = cats.map(function(c){
    return '<button class="cat-chip'+(c===S.cat?" active":"")+'" data-cat="'+esc(c)+'">'+esc(c)+'</button>';
  }).join("");
  var bs = document.querySelectorAll(".cat-chip");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){ S.cat = this.getAttribute("data-cat"); renderCats(); renderProducts(); });
  }
}

function matches(g, q){
  q = normalizeDigits(q||"");
  if(!q) return true;
  if(String(g.name||"").indexOf(q)>=0) return true;
  if(String(g.brand||"").indexOf(q)>=0) return true;
  if(String(g.category||"").indexOf(q)>=0) return true;
  return g.variants.some(function(v){
    return String(v.barcode||"").indexOf(q)>=0 || String(v.code||"").indexOf(q)>=0 || String(v.size||"").indexOf(q)>=0 || String(v.color||"").indexOf(q)>=0;
  });
}

export function renderProducts(){
  var q = ($("searchInput").value||"").trim() || ($("barcodeInput").value||"").trim();
  GROUPS = groupProducts(S.products);
  var list = GROUPS.filter(function(g){
    return (S.cat==="الكل" || g.category===S.cat) && matches(g,q);
  });
  $("prodGrid").innerHTML = list.map(function(g){
    var out = g.stock <= 0;
    var sizes = g.sizes.slice(0,6).map(function(s){ return '<span>'+esc(s)+'</span>'; }).join("");
    return '<button class="prod'+(out?" out":"")+'" data-style="'+esc(g.key)+'">'
      + '<span class="pimg"><svg viewBox="0 0 24 24" width="42" height="42" fill="none" stroke="#C9C4BB" stroke-width="1.4"><path d="M8 3.5 4 6v4l2-.8V21h12V9.2l2 .8V6l-4-2.5a3 3 0 0 1-6 0Z"/></svg></span>'
      + '<span class="pname">'+esc(g.name)+'</span>'
      + (g.brand ? '<span class="pbrand">'+esc(g.brand)+'</span>' : '')
      + '<span class="sizes">'+sizes+'</span>'
      + '<span class="pfoot"><span class="pprice">'+fmtP(g.price)+'</span>'
      + '<span class="pstock">'+(out?'نفد':'متاح '+pieces(g.stock))+'</span></span>'
      + '</button>';
  }).join("");
  $("noProd").classList.toggle("hidden", list.length>0);
  var bs = document.querySelectorAll(".prod");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){ openPicker(this.getAttribute("data-style")); });
  }
}

$("searchInput").addEventListener("input", renderProducts);
$("barcodeInput").addEventListener("input", renderProducts);

/* ---------------- الباركود ---------------- */

/* الباركود بيبيع متغيّر بعينه بس لو بيطابق متغيّر واحد بالظبط.
   كود الصنف (مشترك بين كل المقاسات/الألوان) أو باركود مكرر على أكتر من
   متغيّر ما يبيعش أول واحد يقابله — بيفتح اختيار المقاس واللون. */
function byBarcode(code){
  code = normalizeDigits(code).trim();
  var exact = S.products.filter(function(p){ return p.barcode && String(p.barcode)===code; });
  if(exact.length===1) return { product:exact[0] };
  if(exact.length>1) return { ambiguous:exact };
  var byCode = S.products.filter(function(p){ return p.code && String(p.code)===code; });
  if(byCode.length===1) return { product:byCode[0] };
  if(byCode.length>1) return { ambiguous:byCode };
  return {};
}

$("barcodeInput").addEventListener("keydown", function(e){
  if(e.key!=="Enter") return;
  e.preventDefault();
  var code = normalizeDigits(this.value).trim();
  this.value = ""; this.focus();
  renderProducts();
  if(!code) return;
  var hit = byBarcode(code);
  if(hit.product){
    var p = hit.product;
    if(addToCart(p.id, null)!==false) toast("اتضاف: "+p.name+(varSuffix(p)?" — "+varSuffix(p):""));
    return;
  }
  if(hit.ambiguous && hit.ambiguous.length){
    var st = hit.ambiguous[0].style_id || hit.ambiguous[0].id;
    toast("الكود ده مشترك بين أكتر من مقاس/لون — اختار المتغيّر.");
    openPicker(st);
    return;
  }
  var g = GROUPS.filter(function(x){ return String(x.key)===code; })[0];
  if(g){ openPicker(g.key); return; }
  toast("الباركود ده مش موجود في أصناف المحل.");
});

export function prodById(id){ return S.products.filter(function(p){ return p.id===id; })[0]; }

/* ---------------- نافذة اختيار المقاس واللون ---------------- */

function ensurePicker(){
  if($("vpick")) return;
  var d = document.createElement("div");
  d.id = "vpick";
  d.className = "modal-bg hidden";
  d.innerHTML = '<div class="modal vpick"><div class="vpick-head"><h3 id="vpTitle">اختيار المقاس واللون</h3>'
    + '<button type="button" class="vpick-close" id="vpClose">✕</button></div>'
    + '<div class="vpick-body"><div id="vpLeft"></div><div class="vpick-side" id="vpSide"></div></div>'
    + '<div class="vpick-foot"><button type="button" class="btn-ghost" id="vpCancel">إلغاء</button>'
    + '<button type="button" class="btn-green" id="vpAdd">أضف للفاتورة</button></div></div>';
  document.body.appendChild(d);
  $("vpClose").addEventListener("click", closePicker);
  $("vpCancel").addEventListener("click", closePicker);
  $("vpAdd").addEventListener("click", function(){ addPicked(); });
  d.addEventListener("click", function(e){ if(e.target===d) closePicker(); });
}

function closePicker(){ var m=$("vpick"); if(m) m.classList.add("hidden"); }

function openPicker(styleKey){
  ensurePicker();
  var g = GROUPS.filter(function(x){ return x.key===styleKey; })[0] || groupProducts(S.products).filter(function(x){ return x.key===styleKey; })[0];
  if(!g){ toast("الصنف مش موجود."); return; }
  PICK.group = g;
  PICK.qty = 1;
  PICK.size = g.sizes.length===1 ? g.sizes[0] : "";
  PICK.color = g.colors.length===1 ? g.colors[0].name : "";
  renderPicker();
  $("vpick").classList.remove("hidden");
}

function stockFor(g, size, color){
  return g.variants.filter(function(v){
    return (size? v.size===size : true) && (color? v.color===color : true);
  }).reduce(function(a,v){ return a + (v.stock_milli||0); },0);
}

/* المتغيّر بيتباع بس لو المقاس واللون مختارين فعلاً (لو الصنف متقسم بيهم)
   وبيطابقوا متغيّر واحد بالظبط. من غير اختيار مفيش «أول متغيّر». */
function variantFor(g, size, color){
  if(g.sizes.length && !size) return null;
  if(g.colors.length && !color) return null;
  var hits = g.variants.filter(function(v){
    return (v.size||"") === (size||"") && (v.color||"") === (color||"");
  });
  return hits.length===1 ? hits[0] : null;
}
function pickIncomplete(g){
  return (g.sizes.length && !PICK.size) || (g.colors.length && !PICK.color);
}

function renderPicker(){
  var g = PICK.group; if(!g) return;
  $("vpTitle").textContent = "اختيار المقاس واللون — " + g.name;

  var sizesHTML = g.sizes.map(function(s){
    var have = stockFor(g, s, PICK.color);
    return '<button type="button" class="size-pill'+(PICK.size===s?' sel':'')+'" data-size="'+esc(s)+'"'+(have<=0?' disabled':'')+'>'+esc(s)+'</button>';
  }).join("");

  var colorsHTML = g.colors.map(function(c){
    var have = stockFor(g, PICK.size, c.name);
    return '<button type="button" class="color-pill'+(PICK.color===c.name?' sel':'')+'" data-color="'+esc(c.name)+'"'+(have<=0?' disabled':'')+'>'
      + '<span class="dot" style="background:'+esc(c.hex)+'"></span>'+esc(c.name)+'</button>';
  }).join("");

  var vt = '<table class="var-table"><thead><tr><th>المقاس</th><th>اللون</th><th>متاح</th></tr></thead><tbody>'
    + g.variants.filter(function(v){ return (v.stock_milli||0) > 0; }).map(function(v){
        return '<tr><td>'+esc(v.size||"—")+'</td><td>'+esc(v.color||"—")+'</td><td>'+pieces(v.stock_milli)+' قطعة</td></tr>';
      }).join("")
    + '</tbody></table>';

  $("vpLeft").innerHTML =
      '<div class="vpick-row"><div class="vpick-lbl">المقاس</div><div class="size-pills">'+(sizesHTML||'<span class="mini">مفيش مقاسات مسجلة</span>')+'</div></div>'
    + '<div class="vpick-row"><div class="vpick-lbl">اللون</div><div class="color-pills">'+(colorsHTML||'<span class="mini">مفيش ألوان مسجلة</span>')+'</div></div>'
    + '<div class="vpick-row"><div class="vpick-lbl">الكمية</div><div class="qty-stepper">'
      + '<button type="button" id="vpMinus">−</button><b id="vpQty">'+PICK.qty+'</b><button type="button" id="vpPlus">+</button></div></div>'
    + (g.variants.length>1 ? vt : '');

  var v = variantFor(g, PICK.size, PICK.color);
  var avail = v ? pieces(v.stock_milli) : 0;
  $("vpSide").innerHTML = '<div class="img"><svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="#C9C4BB" stroke-width="1.4"><path d="M8 3.5 4 6v4l2-.8V21h12V9.2l2 .8V6l-4-2.5a3 3 0 0 1-6 0Z"/></svg></div>'
    + (g.brand ? '<div class="brand">'+esc(g.brand)+'</div>' : '')
    + '<div class="nm">'+esc(g.name)+'</div>'
    + (v && v.barcode ? '<div class="bc">'+esc(v.barcode)+'</div>' : '')
    + '<div class="pr">'+fmtP(v ? v.sell_price : g.price)+'</div>'
    + '<div class="avail">'+(v ? 'متاح '+avail+' قطعة'
        : pickIncomplete(g) ? 'اختار '+(g.sizes.length && !PICK.size ? 'المقاس' : '')+((g.sizes.length && !PICK.size && g.colors.length && !PICK.color) ? ' و' : '')+(g.colors.length && !PICK.color ? 'اللون' : '')+' الأول'
        : 'المقاس واللون دول مش متاحين مع بعض')+'</div>';

  document.querySelectorAll("#vpick [data-size]").forEach(function(b){
    b.addEventListener("click", function(){ PICK.size = this.getAttribute("data-size"); PICK.qty = 1; renderPicker(); });
  });
  document.querySelectorAll("#vpick [data-color]").forEach(function(b){
    b.addEventListener("click", function(){ PICK.color = this.getAttribute("data-color"); PICK.qty = 1; renderPicker(); });
  });
  var mi = $("vpMinus"), pl = $("vpPlus");
  if(mi) mi.addEventListener("click", function(){ if(PICK.qty>1){ PICK.qty--; renderPicker(); } });
  if(pl) pl.addEventListener("click", function(){
    var vv = variantFor(g, PICK.size, PICK.color);
    if(!vv){ toast("اختار المقاس واللون الأول."); return; }
    if(PICK.qty >= pieces(vv.stock_milli)){ toast("وصلت لآخر كمية متاحة من المتغيّر ده."); return; }
    PICK.qty++; renderPicker();
  });

  var addBtn = $("vpAdd");
  var can = !!(v && avail >= PICK.qty && PICK.qty>0);
  addBtn.disabled = !can;
  addBtn.textContent = v ? ('أضف للفاتورة — ' + fmtP((v.sell_price||0) * PICK.qty))
    : pickIncomplete(g) ? 'اختار المقاس واللون' : 'مش متاح بالمقاس واللون دول';
}

function addPicked(){
  var g = PICK.group; if(!g) return;
  var v = variantFor(g, PICK.size, PICK.color);
  if(!v) return toast(pickIncomplete(g) ? "اختار المقاس واللون الأول." : "المقاس واللون دول مش متاحين مع بعض.");
  var ok = addToCart(v.id, PICK.qty * 1000);
  if(ok !== false){ closePicker(); toast("اتضاف: "+v.name+(varSuffix(v)?" — "+varSuffix(v):"")); }
}

/* ---------------- الإضافة للسلة ---------------- */

export function addToCart(pid, milli){
  var p = prodById(pid);
  if(!p) return false;
  var add = milli || 1000;
  var factor = p.unit==="carton" ? (p.carton_factor||1) : 1;
  var line = S.cart.filter(function(l){ return l.pid===pid && l.unit_price===p.sell_price && !l.override; })[0];
  var have = S.cart.filter(function(l){ return l.pid===pid; })
    .reduce(function(a,l){ return a + (l.milli||0); }, 0);
  var needBase = (have + add) * factor;
  if(needBase > (p.stock_milli||0)){
    toast("المخزون مش كافي في "+(p.size||p.color ? (p.name+" — "+varSuffix(p)) : p.name)+" — المتاح "+qtyLabel(p.stock_milli||0,p.unit));
    return false;
  }
  if(line) line.milli += add;
  else S.cart.push({ pid:pid, name:(p.size||p.color ? (p.name+" — "+varSuffix(p)) : p.name), unit:p.unit, factor:factor, milli:add, unit_price:p.sell_price });
  renderCart();
  return true;
}

var payBtns = document.querySelectorAll(".pay-btn");
for(var pb=0;pb<payBtns.length;pb++){
  payBtns[pb].addEventListener("click", function(){ setPayMethod(this.getAttribute("data-pay")); });
}

var splitBtn = $("splitToggle");
if(splitBtn) splitBtn.addEventListener("click", function(){ setSplitMode(!S.split); });

var splitIns = document.querySelectorAll(".split-in");
for(var si=0;si<splitIns.length;si++) splitIns[si].addEventListener("input", function(){ updateChange(); });

export { payBtns, openPicker };
