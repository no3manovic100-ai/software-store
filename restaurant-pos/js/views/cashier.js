import { S, featureOn, FEATURE_UPGRADE_MSG } from "../config.js";
import * as PM from "../paymethods.js";
import { $, esc, fmtN, fmtP, genModal, normAr, paintPaged, parseQty, parseScaleBarcode, prodThumb, qtyLabel, toast, unitLabel } from "../util.js";
import { deleteSelectedLine, ensureCarts, openDiscountModal, renderCart, selectedLineIndex, setPayMethod, setSplitMode, updateChange } from "./cart.js";

/* ===================== شكل شاشة الكاشير: الأول / التاني =====================
   الشكل الأول هو الحالي وافتراضي. الشكل التاني شاشة مقسومة: لوحة منتجات
   غامقة (بحث + أقسام + كروت سعرها كبير) ولوحة فاتورة فاتحة (سطور جدول +
   إجمالي كبير + دفع). التبديل من زرار في الشريط العلوي وبيتحفظ على الجهاز،
   ونفس المنطق والعناصر شغالة في الشكلين. */
/* التصميم الجديد اتشال بطلب صاحب النظام — المتاح الأول والتاني بس،
   والأول هو الافتراضي. أي جهاز كان على "new" بيتحول للأول. */
function posDesign(){ return "1"; }
function posLayout2(){ return posDesign() !== "1"; }
function applyPosLayout(){
  var d = posDesign();
  document.body.classList.toggle("pos2", d !== "1");
  document.body.classList.remove("design-new");
  document.body.setAttribute("data-design", d);
  var b = $("layoutBtn");
  if(b){
    b.textContent = d==="1" ? "⇄ التصميم التاني" : "⇄ التصميم الأول";
    b.setAttribute("title", "تبديل تصميم الشاشة");
    b.setAttribute("aria-pressed", d!=="1" ? "true" : "false");
  }
  return d !== "1";
}
function setPosDesign(d){
  try{ localStorage.setItem("rpos_design", d); localStorage.setItem("rpos_layout", d==="1"?"1":"2"); }catch(e){}
  applyPosLayout(); renderCats(); renderProducts(); renderCart();
}
applyPosLayout();

function renderCats(){
  var cats = ["الكل"];
  S.products.forEach(function(p){ if(p.category && cats.indexOf(p.category)<0) cats.push(p.category); });
  $("catChips").innerHTML = cats.map(function(c){
    var n = c==="الكل" ? S.products.length : S.products.filter(function(p){ return p.category===c; }).length;
    var cc = (window.__CATS||[]).filter(function(x){ return x.name===c; })[0];
    var dot = cc && cc.color ? '<span style="display:inline-block;width:10px;height:10px;border-radius:50%;margin-left:6px;background:'+esc(cc.color)+'"></span>' : '';
    return '<button class="cat-chip'+(c===S.cat?" active":"")+'" data-cat="'+esc(c)+'">'+dot+esc(c)+'<small class="cat-count">'+n+'</small></button>';
  }).join("");
  var bs = document.querySelectorAll(".cat-chip");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){ S.cat = this.getAttribute("data-cat"); renderCats(); renderProducts(); });
  }
}

var PROD_PAGE = 60;
var prodPage = { shown: PROD_PAGE }, _prodLastKey = null;
function renderProducts(){
  // البحث والباركود بيضيّقوا القائمة المحلية كل ما يتكتب حرف — من غير أي اتصال بالسيرفر
  var q = ($("searchInput").value||"").trim(); /* خانة موحدة: باركود أو جزء من الاسم */
  // الشكل الأول: مفيش أصناف غير لما يكتب أو يختار قسم. الشكل التاني:
  // شبكة المنتجات باينة على طول زي شاشات نقاط البيع المقسومة.
  var browsing = true; /* شبكة الأصناف باينة على طول زي شاشات الكاشير الهادية */
  if($("posIdle")) $("posIdle").classList.toggle("hidden", browsing);
  if($("prodGrid")) $("prodGrid").classList.toggle("hidden", !browsing);
  if($("catChips")) $("catChips").classList.toggle("hidden", !browsing);
  if(!browsing){
    $("prodGrid").innerHTML = "";
    $("noProd").classList.add("hidden");
    return;
  }
  var nq = normAr(q);
  var scIds=[];try{scIds=JSON.parse(localStorage.getItem("rpos_shortcuts_"+(S.user&&S.user.id||"all"))||"[]");}catch(e){}
  var list = S.products.filter(function(p){
    return (!scIds.length || nq || scIds.indexOf(p.id)>=0) &&
      (S.cat==="الكل" || p.category===S.cat) &&
      (!nq || normAr(p.name).indexOf(nq)>=0 || normAr(p.barcode).indexOf(nq)>=0 || normAr(p.item_code||"").indexOf(nq)>=0);
  });
  var key = (S.cat||"") + "|" + nq;
  if(key !== _prodLastKey){ _prodLastKey = key; prodPage = { shown: PROD_PAGE }; } /* بحث/قسم جديد: العداد يرجع للأول */
  paintPaged($("prodGrid"), list, function(p){
    var low = (p.stock_milli||0) <= (p.min_milli||0);
    var out = (p.stock_milli||0) <= 0;
    if(posLayout2()){
      /* كارت الشكل التاني: الاسم فوق، شريط سعر كبير، والمخزون تحته */
      return '<button class="prod prod2'+(out?" out":"")+'" data-pid="'+esc(p.id)+'">'
        +'<span class="pname">'+esc(p.name)+'</span>'
        +'<span class="pprice2">'+fmtP(p.sell_price)+'</span>'
        +'<span class="pstock2'+(low?" low":"")+'">'+qtyLabel(p.stock_milli||0, p.unit)+'</span></button>';
    }
    /* كارت نصي مضغوط زي Madix: اسم / سعر / متوفر — من غير صورة في الكاشير */
    return '<button class="prod prod-text'+(out?" out":"")+'" data-pid="'+esc(p.id)+'">'
      +'<span class="pname">'+esc(p.name)+'</span>'
      +'<span class="pprice">'+fmtP(p.sell_price)+'</span>'
      +'<span class="pstock'+(low?" low":"")+'">'+(out?"نفد":qtyLabel(p.stock_milli||0, p.unit))+'</span></button>';
  }, { state:prodPage, pageSize:PROD_PAGE, moreTag:"div", unit:"صنف", repaint:renderProducts,
       after:function(){
         var bs = document.querySelectorAll(".prod");
         for(var i=0;i<bs.length;i++){
           bs[i].addEventListener("click", function(){ addToCart(this.getAttribute("data-pid"), null); });
         }
       } });
  $("noProd").classList.toggle("hidden", list.length>0);
}

if($("searchInput")) $("searchInput").addEventListener("input", renderProducts);



/* باركود عادي: القارئ بيكتب الكود وينتهي بـ Enter */

if($("searchInput")) $("searchInput").addEventListener("keydown", function(e){
  if(e.key!=="Enter") return;
  e.preventDefault();
  var code = this.value.trim();
  this.value = ""; this.focus();
  renderProducts();   // القارئ بيكتب بسرعة وينتهي بـ Enter: بعد المسح القائمة بترجع كاملة
  if(!code) return;
  var prod = S.products.filter(function(x){ return String(x.barcode)===code || String(x.item_code||"")===code; })[0];
  if(prod){ hideEncodePrompt(); if(addToCart(prod.id, null)) toast("اتضاف: "+prod.name); return; }
  /* ملصق ميزان: الكود نفسه مش باركود صنف، جواه كود الصنف والوزن أو السعر.
     المطابقة العادية فوق ليها الأولوية، ولو الصنف مش موجود بنرجع لرسالة
     الباركود غير المعروف زي ما هي. */
  var sc = parseScaleBarcode(code, S.cfg);
  if(sc && !featureOn("scale_barcode")){ toast(FEATURE_UPGRADE_MSG); return; }
  if(sc){
    var sp = findScaleProduct(sc.itemCode);
    if(sp){
      hideEncodePrompt();
      var milli = sc.kind==="weight" ? sc.milli
        : (sp.sell_price>0 ? Math.round(sc.amount*1000/sp.sell_price) : 0);
      if(milli<=0){ toast("مش قادر أحسب كمية "+sp.name+" من ملصق الميزان — راجع سعر البيع."); return; }
      if(addToCart(sp.id, milli)) toast("اتضاف: "+sp.name+" — "+qtyLabel(milli, sp.unit));
      return;
    }
  }
  /* باركود رقمي بأصفار زيادة أو ناقصة على الشمال: مطابقة رقمية لو وحيدة */
  if(/^\d+$/.test(code)){
    var numCode = code.replace(/^0+/, "") || "0";
    var numHits = S.products.filter(function(x){
      return [x.barcode, x.item_code].some(function(v){
        v = String(v || "");
        return /^\d+$/.test(v) && (v.replace(/^0+/, "") || "0") === numCode;
      });
    });
    if(numHits.length === 1){ hideEncodePrompt(); if(addToCart(numHits[0].id, null)) toast("اتضاف: "+numHits[0].name); return; }
  }
  var nq = normAr(code);
  var hits = S.products.filter(function(x){
    return normAr(x.name).indexOf(nq)>=0 || normAr(x.barcode).indexOf(nq)>=0 || normAr(x.item_code||"").indexOf(nq)>=0;
  });
  if(hits.length === 1){ if(addToCart(hits[0].id, null)) toast("اتضاف: "+hits[0].name); return; }
  if(/^\d{4,}$/.test(code)){ showUnknownBarcode(code); return; }
  this.value = code; this.focus(); renderProducts();
});

/* صنف ملصق الميزان: كود الصنف اللي في الملصق ممكن يكون متسجل في المحل
   زي ما هو، أو من غير أصفار على الشمال، أو بأصفار زيادة، أو بالبادئة قبله
   (زي "200123"). بنجرّب المطابقة الحرفية الأول وبعدين الرقمية. */
function findScaleProduct(itemCode){
  var prefix = String((S.cfg && S.cfg.scale_prefix) || "2");
  var tries = [itemCode, prefix+itemCode];
  for(var i=0;i<tries.length;i++){
    var hit = S.products.filter(function(x){ return String(x.barcode)===tries[i] || String(x.item_code||"")===tries[i]; })[0];
    if(hit) return hit;
  }
  var num = itemCode.replace(/^0+/,"") || "0";
  return S.products.filter(function(x){
    return [String(x.barcode||""), String(x.item_code||"")].some(function(v){
      return /^\d+$/.test(v) && (v.replace(/^0+/,"") || "0")===num;
    });
  })[0];
}



/* باركود مش موجود: بنعرض زرار تكويد صنف جديد بنفس الباركود، ومن غير ما نسيب الفاتورة.
   بنستخدم كارت مستقل فوق شبكة الأصناف عشان رسم الأصناف ما يمسحهوش. */
function hideEncodePrompt(){
  var el = $("encodePrompt");
  if(el){ el.remove(); }
}

function showUnknownBarcode(code){
  hideEncodePrompt();
  var grid = $("prodGrid");
  if(!grid || !grid.parentNode){ toast("الباركود ده مش موجود في أصناف المحل."); return; }
  var box = document.createElement("div");
  box.id = "encodePrompt";
  box.className = "card";
  box.style.cssText = "margin:0 0 12px;border:1px solid var(--green);background:var(--surface2)";
  box.innerHTML = '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">'
    + '<div style="flex:1;min-width:180px">الباركود <b dir="ltr" style="font-family:monospace">'+esc(code)+'</b> مش موجود في أصناف المحل.</div>'
    + '<button type="button" class="btn-green btn-sm" id="newFromBarcode">+ تكويد صنف جديد</button>'
    + '<button type="button" class="btn-ghost btn-sm" id="dismissEncode">إلغاء</button>'
    + '</div>';
  grid.parentNode.insertBefore(box, grid);
  var b = $("newFromBarcode");
  if(b) b.addEventListener("click", function(){
    import("./inventory.js").then(function(M){
      if(M && M.openQuickCode) M.openQuickCode({ barcode: code, thenAddToCart: true });
      else if(M && M.openProdModal) M.openProdModal(null, { barcode: code, thenAddToCart: true });
    }).catch(function(){ toast("مش قادر أفتح شاشة الصنف."); });
  });
  var d = $("dismissEncode");
  if(d) d.addEventListener("click", hideEncodePrompt);
}

function prodById(id){ return S.products.filter(function(p){ return p.id===id; })[0]; }

function addToCart(pid, milli){
  ensureCarts(); /* الإضافة على سطور الفاتورة النشطة نفسها، مش مصفوفة منفصلة بعد إعادة الدخول */
  var p = prodById(pid);
  if(!p) return false;
  var add = milli || 1000;
  var factor = p.unit==="carton" ? (p.carton_factor||1) : 1;
  var line = S.cart.filter(function(l){ return l.pid===pid && l.unit_price===p.sell_price; })[0];
  var have = line ? line.milli : 0;
  var needBase = (have + add) * factor;
  if(needBase > (p.stock_milli||0)){ toast("المخزون مش كافي في "+p.name+" — المتاح "+qtyLabel(p.stock_milli||0,p.unit)); return false; }
  if(line){ line.milli += add; line._checked = false; }
  else { line = { pid:pid, name:p.name, unit:p.unit, factor:factor, milli:add, unit_price:p.sell_price }; S.cart.push(line); }
  S.cartSelIdx = S.cart.indexOf(line);
  renderCart();
  return true;
}


var payBtns = document.querySelectorAll(".pay-btn");

/* أزرار الدفع بتترسم من قائمة طرق الدفع المحفوظة، والضغط بيتفهم بالتفويض
   عشان الأزرار الجديدة تشتغل من غير ما نربط كل زرار لوحده. */
var payWrap = document.getElementById("payMethods");
if(payWrap){
  payWrap.addEventListener("click", function(e){
    var b = e.target.closest(".pay-btn");
    if(!b) return;
    setPayMethod(b.getAttribute("data-pay"));
  });
}

var _pmSynced = false;

function renderPayButtons(){
  var wrap = document.getElementById("payMethods");
  if(!wrap) return;
  var ms = PM.activeMethods();
  wrap.innerHTML = ms.map(function(m){
    return '<button type="button" class="pay-btn'+(S.pay===m.id?" active":"")+'" data-pay="'+esc(m.id)+'">'
      + (m.icon||"•") + ' ' + esc(m.name) + '</button>';
  }).join("");
  payBtns = wrap.querySelectorAll(".pay-btn");
  if(!_pmSynced && PM.syncFromServer){
    _pmSynced = true;
    PM.syncFromServer().then(function(){
      var w2 = document.getElementById("payMethods");
      if(!w2) return;
      var ms2 = PM.activeMethods();
      w2.innerHTML = ms2.map(function(m){
        return '<button type="button" class="pay-btn'+(S.pay===m.id?" active":"")+'" data-pay="'+esc(m.id)+'">'
          + (m.icon||"•") + ' ' + esc(m.name) + '</button>';
      }).join("");
      payBtns = w2.querySelectorAll(".pay-btn");
    }).catch(function(e){ console.warn("[cashier:renderPayButtons:sync-methods]", e); });
  }
}

var splitBtn = $("splitToggle");
if(splitBtn) splitBtn.addEventListener("click", function(){ setSplitMode(!S.split); });

var splitIns = document.querySelectorAll(".split-in");
for(var si=0;si<splitIns.length;si++) splitIns[si].addEventListener("input", function(){ updateChange(); });


/* ===================== سرعة الكاشير: اختصارات + كاميرا ===================== */

/* زرار الكاميرا وسطر الاختصارات بيتحقنوا من هنا عشان ما نعدّلش HTML
   في كل نسخة، ويفضلوا جنب خانة الباركود على طول. */
(function(){
  /* زرار تبديل شكل الكاشير في الشريط العلوي + رأس جدول الفاتورة وعدد
     الأصناف في صندوق الإجمالي (بيظهروا في الشكل التاني بس بالـCSS) */
  var actions = document.querySelector(".top-actions");
  if(actions && !$("layoutBtn")){
    var lb = document.createElement("button");
    lb.type = "button"; lb.id = "layoutBtn"; lb.className = "chip";
    lb.addEventListener("click", function(){
      var cur = posDesign();
      setPosDesign(cur==="1" ? "2" : "1");
    });
    var theme = $("themeBtn");
    if(theme && theme.parentNode === actions) actions.insertBefore(lb, theme);
    else actions.appendChild(lb);
    applyPosLayout();
  }
  var lines = $("cartLines");
  if(lines && lines.parentNode && !$("cartHead")){
    var head = document.createElement("div");
    head.id = "cartHead"; head.className = "cart-head";
    head.innerHTML = '<span class="ch-nm">الصنف</span><span class="ch-qty">الكمية</span><span class="ch-total">الإجمالي</span><span class="ch-act"></span>';
    lines.parentNode.insertBefore(head, lines);
  }
  var grand = document.querySelector("#salePane .totals .grand");
  if(grand && !$("pos2Count")){
    var cnt = document.createElement("span");
    cnt.id = "pos2Count"; cnt.className = "pos2-count";
    grand.insertBefore(cnt, grand.lastElementChild);
  }
  var srow = document.querySelector(".search-row");
  if(srow && !$("camScanBtn")){
    var b = document.createElement("button");
    b.type = "button"; b.id = "camScanBtn"; b.className = "pos-icon-btn";
    b.title = "مسح بالكاميرا"; b.setAttribute("aria-label", "مسح بالكاميرا");
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.2"/></svg>';
    if(!featureOn("camera_barcode")) b.classList.add("hidden");
    b.addEventListener("click", openCamScan);
    srow.appendChild(b);
  }
  /* اسم المحل في الشريط العلوي جنب زرار القايمة، بيتبع اسم المحل في السايدبار */
  var topStore = $("topStoreName"), sideStore = $("sideStoreName");
  if(topStore && sideStore){
    var syncTopStore = function(){ topStore.textContent = sideStore.textContent || ""; };
    syncTopStore();
    try{ new MutationObserver(syncTopStore).observe(sideStore, { childList:true, characterData:true, subtree:true }); }catch(e){}
  }
  var row = document.querySelector(".search-row");
  if(row && row.parentNode && !$("shortcutHint")){
    var h = document.createElement("div");
    h.id = "shortcutHint"; h.className = "mini";
    h.style.cssText = "margin-top:8px;color:var(--ink2)";
    h.textContent = "اختصارات: اكتب الباركود وEnter أو اسكان فينزل في السلة · F5 تعديل كمية الصنف المتعلّم عليه · F8 مسح الصنف المتعلّم عليه · F9 أو Ctrl+Enter إتمام البيع · F2 بحث · +/− كمية آخر صنف · Esc مسح البحث";
    row.parentNode.insertBefore(h, row.nextSibling);
  }
})();

var _camStream = null, _camTimer = null;
function closeCamScan(){
  if(_camTimer){ clearInterval(_camTimer); _camTimer = null; }
  if(_camStream){ _camStream.getTracks().forEach(function(t){ t.stop(); }); _camStream = null; }
  var ov = $("camScanOverlay"); if(ov) ov.remove();
}

async function openCamScan(){
  if(!featureOn("camera_barcode")){ toast(FEATURE_UPGRADE_MSG); return; }
  if(!("BarcodeDetector" in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    toast("مسح الباركود بالكاميرا مش مدعوم في المتصفح ده — اكتب الباركود يدوي أو استخدم قارئ الباركود.");
    return;
  }
  closeCamScan();
  var ov = document.createElement("div");
  ov.id = "camScanOverlay"; ov.className = "modal-bg";
  ov.innerHTML = '<div class="modal" style="max-width:520px;text-align:center">'
    + '<h3 style="margin:0 0 10px">وجّه الكاميرا على الباركود</h3>'
    + '<video id="camScanVideo" playsinline muted style="width:100%;border-radius:12px;background:#000"></video>'
    + '<div style="margin-top:12px"><button type="button" class="btn-ghost" id="camScanCancel">إلغاء</button></div></div>';
  document.body.appendChild(ov);
  $("camScanCancel").addEventListener("click", closeCamScan);
  ov.addEventListener("click", function(e){ if(e.target === ov) closeCamScan(); });
  try{
    _camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
  }catch(e){
    closeCamScan();
    toast("مش قادر أفتح الكاميرا — اتأكد من إذن الكاميرا للموقع.");
    return;
  }
  var video = $("camScanVideo");
  if(!video){ closeCamScan(); return; }
  video.srcObject = _camStream;
  try{ await video.play(); }catch(e){ console.warn("[cashier:camScan:video-play]", e); }
  var detector;
  try{ detector = new BarcodeDetector({formats:["ean_13","ean_8","upc_a","upc_e","code_128","code_39"]}); }
  catch(e){ closeCamScan(); toast("مسح الباركود بالكاميرا مش مدعوم في المتصفح ده — اكتب الباركود يدوي."); return; }
  _camTimer = setInterval(async function(){
    if(!_camStream || !video || video.readyState < 2) return;
    try{
      var codes = await detector.detect(video);
      if(codes && codes.length && codes[0].rawValue){
        var code = String(codes[0].rawValue).replace(/[^0-9A-Za-z-]/g,"").trim(); if(!code) return;
        closeCamScan();
        var inp = $("searchInput");
        inp.value = code; inp.focus();
        inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      }
    }catch(e){ /* إطار مش واضح: بنكمّل المحاولة */ }
  }, 250);
}

function posVisible(){
  var v = $("view-pos"), app = $("app");
  return v && !v.classList.contains("hidden") && app && !app.classList.contains("hidden");
}

function adjustLastQty(delta){
  ensureCarts();
  if(!S.cart.length){ toast("السلة فاضية."); return; }
  var l = S.cart[S.cart.length - 1];
  if(delta > 0){
    var p = prodById(l.pid);
    if(p && ((l.milli + 1000) * (l.factor || 1)) > (p.stock_milli || 0)){ toast("وصلت لآخر كمية متاحة."); return; }
    l.milli += 1000;
  }else{
    l.milli -= 1000;
    if(l.milli <= 0) S.cart.splice(S.cart.length - 1, 1);
  }
  renderCart();
}

var _scanBuf = "", _scanAt = 0;

/* F5: شاشة صغيرة لتعديل كمية الصنف المتعلّم عليه في السلة */
function openQtyEditor(){
  ensureCarts();
  var i = selectedLineIndex();
  if(i < 0){ toast("السلة فاضية — ضيف صنف الأول وبعدين دوس F5."); return; }
  var l = S.cart[i];
  var p = prodById(l.pid);
  var avail = p ? Math.floor((p.stock_milli || 0) / (l.factor || 1)) : null;
  genModal("تعديل الكمية — " + l.name,
    '<div class="form-grid"><div class="full"><label for="qtyEditIn">الكمية (' + esc(unitLabel(l.unit)) + ')</label>'
    + '<input id="qtyEditIn" type="number" min="0" step="' + (l.unit === "kg" ? "0.001" : "1") + '" value="' + (l.milli / 1000) + '" dir="ltr" style="text-align:left;font-size:20px" /></div></div>'
    + '<p class="hint-line">سعر الوحدة ' + fmtP(l.unit_price)
    + (avail !== null ? ' · المتاح في المخزون ' + qtyLabel(avail, l.unit) : '')
    + ' · صفر يمسح الصنف من السلة. Enter للحفظ.</p>'
    + '<div class="notice bad hidden" id="qtyEditErr" style="margin-top:8px"></div>',
    [{ label: "حفظ الكمية", cls: "btn-green", cb: function(){
      var err = $("qtyEditErr");
      function fail(msg){ err.textContent = msg; err.classList.remove("hidden"); return false; }
      var m = parseQty($("qtyEditIn").value);
      if(m < 0) return fail("الكمية مش صالحة.");
      if(m === 0){
        S.cart.splice(i, 1);
        S.cartSelIdx = Math.min(i, S.cart.length - 1);
        renderCart();
        toast("اتمسح من السلة: " + l.name);
      }else{
        if(p && m * (l.factor || 1) > (p.stock_milli || 0))
          return fail("المخزون مش كافي — المتاح " + qtyLabel(avail, l.unit) + ".");
        l.milli = m;
        l._checked = false;
        S.cartSelIdx = i;
        renderCart();
        toast("كمية " + l.name + " بقت " + qtyLabel(m, l.unit));
      }
      var si = $("searchInput"); if(si) si.focus();
      return true;
    }}]);
  setTimeout(function(){
    var inp = $("qtyEditIn");
    if(!inp) return;
    inp.focus(); inp.select();
    inp.addEventListener("keydown", function(ev){
      if(ev.key !== "Enter") return;
      ev.preventDefault();
      var btns = document.querySelectorAll("#genActions button");
      if(btns.length) btns[0].click();
    });
  }, 60);
}

document.addEventListener("keydown", function(e){
  if(!posVisible()) return;
  var t = e.target;
  var typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
  var modalOpen = !!document.querySelector(".modal-bg:not(.hidden)");
  if(e.key === "F2" || (!typing && e.key === "/")){
    e.preventDefault(); var si = $("searchInput"); si.focus(); si.select(); return;
  }
  if(e.key === "F3"){
    e.preventDefault(); if(!modalOpen) openDiscountModal(); return;
  }
  if(e.key === "F6"){
    e.preventDefault(); var tc = $("tgCustomer"); if(tc) tc.click(); return;
  }
  if(e.key === "F4"){
    e.preventDefault(); var bi = $("searchInput"); bi.focus(); bi.select(); return;
  }
  if(e.key === "Escape"){
    if($("camScanOverlay")){ closeCamScan(); return; }
    if(modalOpen) return; /* النوافذ بتتقفل بطريقتها المعتادة */
    if($("searchInput").value){
      $("searchInput").value = "";
      renderProducts(); $("searchInput").focus();
    }
    return;
  }
  if(modalOpen) return;
  if(e.key === "F5"){
    e.preventDefault();
    openQtyEditor();
    return;
  }
  if(e.key === "F8"){
    e.preventDefault();
    var removed = deleteSelectedLine();
    if(removed) toast("اتمسح من السلة: " + removed.name);
    else toast("السلة فاضية — مفيش صنف متعلّم عليه يتمسح.");
    var si2 = $("searchInput"); if(si2) si2.focus();
    return;
  }
  if(e.key === "F9" || (e.ctrlKey && e.key === "Enter")){
    e.preventDefault();
    var cb = $("checkoutBtn"); if(cb) cb.click();
    return;
  }
  /* قارئ الباركود بيكتب بسرعة وينتهي بـ Enter حتى لو التركيز مش في خانة
     البحث: بنلقط الكتابة السريعة بره الخانات ونبعتها لخانة البحث كأنها
     اتكتبت فيها، فالصنف ينزل في السلة على طول. الكتابة البطيئة العادية
     ما بتتلقطش عشان ما تتعارضش مع الاختصارات. */
  if(!typing && !e.ctrlKey && !e.altKey && !e.metaKey){
    /* كتابة يدوية والتركيز بره خانة البحث: ننقل التركيز للخانة عشان
       الحرف يظهر فيها على طول بدل ما يضيع */
    if(/^[0-9A-Za-z\u0600-\u06FF]$/.test(e.key)){
      var _si = $("searchInput");
      if(_si && document.activeElement !== _si) _si.focus();
    }
    var now = Date.now();
    if(e.key === "Enter" && _scanBuf.length >= 3 && now - _scanAt < 300){
      e.preventDefault();
      var code = _scanBuf; _scanBuf = "";
      var inp = $("searchInput");
      inp.value = code; inp.focus();
      inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      return;
    }
    if(/^[0-9A-Za-z-]$/.test(e.key)){
      if(now - _scanAt > 120) _scanBuf = "";
      _scanBuf += e.key;
      _scanAt = now;
      return;
    }
    _scanBuf = "";
  }
  if(typing) return;
  if(e.key === "+" || e.key === "="){ e.preventDefault(); adjustLastQty(1); return; }
  if(e.key === "-" || e.key === "_"){ e.preventDefault(); adjustLastQty(-1); return; }
});

/* ===== بحث عن منتج من غير إضافة + إضافة سريعة + أزرار وظايف ===== */
function renderLookup(){
  var box = $("lookupList"); if(!box) return;
  var q = normAr(($("lookupInput").value||"").trim());
  var list = S.products.filter(function(p){
    return !q || normAr(p.name).indexOf(q)>=0 || normAr(p.barcode).indexOf(q)>=0 || normAr(p.item_code||"").indexOf(q)>=0;
  }).slice(0, 60);
  box.innerHTML = list.length ? list.map(function(p){
    var out = (p.stock_milli||0) <= 0;
    return '<div class="lookup-row"><span class="lk-name">'+esc(p.name)+'<small>'+esc(p.category||"")+'</small></span>'
      +'<span class="lk-price">'+fmtP(p.sell_price)+'</span>'
      +'<span class="lk-stock'+(out?" out":"")+'">'+(out?"نفد":qtyLabel(p.stock_milli||0, p.unit))+'</span></div>';
  }).join("") : '<div class="empty-note">مفيش أصناف مطابقة.</div>';
}
(function(){
  var lb = $("lookupBtn");
  if(lb) lb.addEventListener("click", function(){
    $("lookupModal").classList.remove("hidden");
    $("lookupInput").value = ($("searchInput").value||"");
    renderLookup();
    setTimeout(function(){ try{ $("lookupInput").focus(); $("lookupInput").select(); }catch(e){} }, 60);
  });
  var li = $("lookupInput");
  if(li) li.addEventListener("input", renderLookup);
  var lc = $("lookupClose");
  if(lc) lc.addEventListener("click", function(){ $("lookupModal").classList.add("hidden"); var si=$("searchInput"); if(si) si.focus(); });
  var lm = $("lookupModal");
  if(lm) lm.addEventListener("click", function(e){ if(e.target===lm) lm.classList.add("hidden"); });
  var qa = $("quickAddBtn");
  if(qa) qa.addEventListener("click", function(){
    import("./inventory.js").then(function(M){
      if(M && M.openQuickCode) M.openQuickCode({ thenAddToCart:true });
    }).catch(function(){ toast("مش قادر أفتح الإضافة السريعة."); });
  });
  var fns = document.querySelectorAll(".fn-bar button");
  for(var i=0;i<fns.length;i++) fns[i].addEventListener("click", function(){
    var fn = this.getAttribute("data-fn");
    if(fn==="discount"){ openDiscountModal(); }
    else if(fn==="customer"){ var b=$("tgCustomer"); if(b) b.click(); }
    else if(fn==="qty") openQtyEditor();
    else if(fn==="del"){ var r=deleteSelectedLine(); toast(r ? "اتمسح من السلة: "+r.name : "السلة فاضية — مفيش صنف متعلّم عليه يتمسح."); }
    else if(fn==="pay"){ var c=$("checkoutBtn"); if(c) c.click(); }
    else if(fn==="paymethod"){ var pm=$("tgPay"); if(pm) pm.click(); }
    else if(fn==="clear"){ var cl=$("clearCartBtn"); if(cl) cl.click(); }
  });
})();

export { renderCats, renderProducts, prodById, addToCart, payBtns, renderPayButtons, posDesign, setPosDesign };
