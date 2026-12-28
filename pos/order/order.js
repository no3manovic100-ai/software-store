/* ===================== متجر المحل للعملاء =====================
   صفحة عامة بيطلب منها العميل من غير حساب. بتتكلم مع السيرفر بدوال
   online_* بمفتاح anon، والسعر والضريبة والتوصيل بيتحسبوا على السيرفر.
   اللينك: order/?s=SLUG  — والسلاج بيتولد من إعدادات الدليفري في الكاشير. */
(function(){
  "use strict";

  var SB_URL = "https://usvjempuolhcfqokssby.supabase.co";
  var SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVzdmplbXB1b2xoY2Zxb2tzc2J5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MDAyOTIsImV4cCI6MjExMjA3NjI5Mn0.Qmhjcq_ePOehHr3XWpSpPDEqeESnb0MARSaCPv_R4aQ";

  var params = new URLSearchParams(location.search);
  var SLUG = (params.get("s") || params.get("slug") || "").trim();
  var MOCK = params.get("mock") === "1";

  var S = {
    info: null,
    items: [],
    cats: [],
    cart: [],
    cat: "الكل",
    q: "",
    payId: null,
    zoneId: null,
    view: "shop",
    busy: false,
    last: null
  };

  var app = document.getElementById("app");
  var sheetWrap = document.getElementById("sheetWrap");
  var sheet = document.getElementById("sheet");
  var toastEl = document.getElementById("toast");
  var toastT = null;

  var CART_SVG = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h2.2l2.2 11h12l1.8-7H6"/></svg>';

  function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
      return ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c];
    });
  }
  function money(pi){
    var n = (Number(pi) || 0) / 100;
    return n.toLocaleString("ar-EG-u-nu-latn", { minimumFractionDigits:2, maximumFractionDigits:2 }) + " ج";
  }
  function unitLabel(u){
    if(u === "kg") return "كيلو";
    if(u === "carton") return "كرتونة";
    return "قطعة";
  }
  function stepOf(unit){ return unit === "kg" ? 250 : 1000; }
  function qtyText(milli, unit){
    if(unit === "kg"){
      var k = milli / 1000;
      return (Math.round(k * 100) / 100).toLocaleString("ar-EG-u-nu-latn") + " كيلو";
    }
    return (milli / 1000).toLocaleString("ar-EG-u-nu-latn") + " " + unitLabel(unit);
  }
  function toast(msg){
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toastT);
    toastT = setTimeout(function(){ toastEl.classList.add("hidden"); }, 3200);
  }
  function storeKey(k){ return "online_" + k + "_" + (SLUG || "none"); }
  function saveCart(){ try{ localStorage.setItem(storeKey("cart"), JSON.stringify(S.cart)); }catch(e){} }
  function loadCart(){
    try{ var c = JSON.parse(localStorage.getItem(storeKey("cart")) || "[]"); if(Array.isArray(c)) S.cart = c; }catch(e){ S.cart = []; }
  }
  function saveLast(o){ try{ localStorage.setItem(storeKey("last"), JSON.stringify(o)); }catch(e){} }
  function loadLast(){
    try{ S.last = JSON.parse(localStorage.getItem(storeKey("last")) || "null"); }catch(e){ S.last = null; }
  }
  function prodOf(id){
    for(var i=0;i<S.items.length;i++){ if(S.items[i].id === id) return S.items[i]; }
    return null;
  }
  function cartMilli(id){
    for(var i=0;i<S.cart.length;i++){ if(S.cart[i].id === id) return S.cart[i].milli; }
    return 0;
  }
  function setCart(id, milli){
    for(var i=0;i<S.cart.length;i++){
      if(S.cart[i].id === id){ if(milli <= 0) S.cart.splice(i,1); else S.cart[i].milli = milli; saveCart(); return; }
    }
    if(milli > 0) S.cart.push({ id:id, milli:milli });
    saveCart();
  }
  function zoneOf(){
    var zs = (S.info && S.info.zones) || [];
    for(var i=0;i<zs.length;i++){ if(zs[i].id === S.zoneId) return zs[i]; }
    return null;
  }
  function payOf(){
    var ps = (S.info && S.info.pay_methods) || [];
    for(var i=0;i<ps.length;i++){ if(ps[i].id === S.payId) return ps[i]; }
    return null;
  }

  function promoDisc(p, milli, gross){
    var pr = p && p.promo; if(!pr) return 0;
    var d = 0;
    if(pr.kind === "percent") d = Math.round(gross * (pr.value_bp||0) / 10000);
    else if(pr.kind === "amount") d = Math.min(pr.value_amount||0, gross);
    else if(pr.kind === "qty_break" && pr.min_qty_milli > 0 && milli >= pr.min_qty_milli){
      var b = Math.floor(milli / pr.min_qty_milli);
      d = gross - (b * (pr.bundle_price||0) + Math.round((milli % pr.min_qty_milli) * p.price / 1000));
    }
    else if(pr.kind === "bxgy" && pr.buy_milli > 0 && pr.free_milli > 0){
      d = Math.round(Math.floor(milli / (pr.buy_milli + pr.free_milli)) * pr.free_milli * p.price / 1000);
    }
    return Math.max(0, Math.min(d, gross));
  }
  function promoLabel(p){
    var pr = p && p.promo; if(!pr) return "";
    if(pr.kind === "percent") return "خصم " + Math.round((pr.value_bp||0)/100) + "%";
    if(pr.kind === "amount") return "خصم " + money(pr.value_amount||0);
    return pr.name || "عرض";
  }
  function totals(){
    var sub = 0, disc = 0;
    S.cart.forEach(function(l){
      var p = prodOf(l.id); if(!p) return;
      var gross = Math.round(p.price * l.milli / 1000);
      sub += gross; disc += promoDisc(p, l.milli, gross);
    });
    sub -= disc;
    var z = zoneOf();
    var fee = (z && z.fee) || 0;
    var bp = (S.info && S.info.store && S.info.store.vat_bp) || 1400;
    var mode = (S.info && S.info.store && S.info.store.vat_mode) || "included";
    var vat, total;
    if(mode === "added"){ vat = Math.round(sub * bp / 10000); total = sub + vat + fee; }
    else { total = sub + fee; vat = Math.round(sub * bp / (10000 + bp)); }
    return { gross:sub+disc, sub:sub, disc:disc, vat:vat, fee:fee, total:total, count:S.cart.length };
  }
  function offersSummary(gross, disc, after, vat, fee, total){
    return '<div class="summary">'
      + '<div><span>الإجمالي قبل العروض</span><b>' + money(gross) + "</b></div>"
      + '<div><span>قيمة العروض والخصومات</span><b style="color:#c2410c">− ' + money(disc) + "</b></div>"
      + '<div class="total"><span>الإجمالي بعد العروض</span><b>' + money(after) + "</b></div>"
      + (vat != null ? '<div><span>الضريبة</span><b>' + money(vat) + "</b></div>" : "")
      + (fee != null ? '<div><span>التوصيل</span><b>' + money(fee) + "</b></div>" : "")
      + (total != null ? '<div class="total"><span>الإجمالي</span><b>' + money(total) + "</b></div>" : "")
      + "</div>";
  }
  function minOrder(){
    var z = zoneOf();
    if(z && z.min_order) return z.min_order;
    return (S.info && S.info.min_order) || 0;
  }

  function rpc(name, body){
    if(MOCK) return mockRpc(name, body);
    return fetch(SB_URL + "/rest/v1/rpc/" + name, {
      method:"POST",
      headers:{ "apikey":SB_KEY, "Authorization":"Bearer " + SB_KEY, "Content-Type":"application/json" },
      body: JSON.stringify(body || {})
    }).then(function(r){
      return r.text().then(function(t){
        var j = null;
        try{ j = JSON.parse(t); }catch(e){ j = null; }
        if(!r.ok){
          var msg = (j && (j.message || j.error_description || j.error)) || t || ("HTTP " + r.status);
          throw new Error(msg);
        }
        return j;
      });
    });
  }

  function loadStore(){
    if(!SLUG && !MOCK){
      app.innerHTML = '<div class="boot"><div class="boot-logo">🔗</div><p>اللينك ناقص — خد اللينك الكامل من المحل.</p></div>';
      return;
    }
    Promise.all([ rpc("online_store_info", { p_slug:SLUG }), rpc("online_catalog", { p_slug:SLUG }) ])
      .then(function(res){
        var info = res[0], cat = res[1];
        if(!info || info.ok === false){
          app.innerHTML = '<div class="boot"><div class="boot-logo">🙁</div><p>' + esc((info && info.error) || "المتجر مش متاح دلوقتي") + "</p></div>";
          return;
        }
        S.info = info;
        if(info.store && info.store.name) document.title = info.store.name + " — طلبات التوصيل";
        S.items = (cat && cat.items) || [];
        S.cats = (cat && cat.categories) || [];
        if(S.info.zones && S.info.zones.length) S.zoneId = S.info.zones[0].id;
        if(S.info.pay_methods && S.info.pay_methods.length === 1) S.payId = S.info.pay_methods[0].id;
        loadCart();
        loadLast();
        renderShop();
      })
      .catch(function(e){
        app.innerHTML = '<div class="boot"><div class="boot-logo">📴</div><p>مش قادر أوصل للمحل دلوقتي. اتأكد من النت وجرّب تاني.</p></div>';
      });
  }

  function filtered(){
    var q = S.q.trim().toLowerCase();
    return S.items.filter(function(p){
      if(S.cat !== "الكل" && p.category !== S.cat) return false;
      if(q && String(p.name).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  function itemCard(p){
    var inCart = cartMilli(p.id);
    var out = !p.in_stock;
    var img = p.image
      ? '<div class="item-img"><img src="' + esc(p.image) + '" alt="" loading="lazy"></div>'
      : '<div class="item-img">' + esc(String(p.name||"؟").trim().charAt(0)) + '</div>';
    var foot;
    if(out){
      foot = '<span class="item-unit" style="color:#b4451a;font-weight:800">خلصان</span>';
    } else if(inCart > 0){
      foot = '<div class="qty-pill"><button data-act="dec" data-id="' + p.id + '" aria-label="أقل">−</button><b>' + esc(qtyText(inCart, p.unit)) + '</b><button data-act="inc" data-id="' + p.id + '" aria-label="أكتر">+</button></div>';
    } else {
      foot = '<button class="add" data-act="add" data-id="' + p.id + '" aria-label="ضيف">أضف للسلة</button>';
    }
    return '<div class="item' + (out ? " out" : "") + '">' +
      '<div data-act="open" data-id="' + p.id + '" style="cursor:pointer">' + img +
      '<div class="item-name">' + esc(p.name) + '</div></div>' +
      (p.promo ? '<span class="promo-badge">🔥 ' + esc(promoLabel(p)) + '</span>' : '') +
      '<div><div class="item-price">' + money(p.price - promoDisc(p, 1000, p.price)) + (p.promo && promoDisc(p,1000,p.price) > 0 ? ' <s class="old-price">' + money(p.price) + '</s>' : '') + '</div>' +
      '<div class="item-unit">' + esc(unitLabel(p.unit)) + '</div></div>' +
      '<div class="item-foot">' + foot + '</div></div>';
  }

  function renderShop(){
    var info = S.info, st = info.store || {};
    var closed = info.open === false;
    var cats = ["الكل","العروض"].concat(S.cats || []);
    var offers = S.items.filter(function(p){ return p.in_stock && p.promo; });
    var list = S.cat === "العروض" ? offers : filtered();
    var t = totals();
    var html = "";
    html += '<header class="topbar"><div class="topbar-in">';
    html += '<div class="tb-logo">' + (st.logo ? '<img src="' + esc(st.logo) + '" alt="">' : CART_SVG) + '</div>';
    html += '<div class="tb-name"><b>' + esc(st.name || "المحل") + '</b><span>' + (closed ? "مقفول دلوقتي" : "مفتوح — التوصيل في حدود " + esc(info.prep_minutes || 30) + " دقيقة") + '</span></div>';
    html += '<span class="badge' + (closed ? " off" : "") + '">' + (closed ? "مقفول" : "مفتوح") + '</span>';
    html += '</div><div class="search"><span>🔍</span><input id="q" type="search" placeholder="دور على منتج…" value="' + esc(S.q) + '"></div></header>';
    html += '<div class="wrap">';
    if(closed && info.closed_message) html += '<div class="notice">' + esc(info.closed_message) + '</div>';
    html += '<section class="banner"><div><h2>طلباتك توصلك لحد البيت</h2><p>اختار أصنافك وادفع عند الاستلام' + (info.min_order ? " — حد أدنى " + money(info.min_order) : "") + '</p></div><div class="banner-ico">🛵</div></section>';
    html += '<nav class="cats">' + cats.map(function(c){
      return '<button class="cat' + (c === S.cat ? " on" : "") + '" data-act="cat" data-cat="' + esc(c) + '">' + (c === "العروض" ? "🔥 " : "") + esc(c) + '</button>';
    }).join("") + '</nav>';
    if(S.last && S.last.order_no){
      html += '<div class="notice last-order"><span>آخر أوردر ليك رقم ' + esc(S.last.order_no) + '</span><button class="btn sm ghost" data-act="track">تابعه</button></div>';
    }
    if(S.cat === "الكل" && !S.q && offers.length){
      html += '<div class="sec-head"><h3>🔥 عروض اليوم</h3><button class="link-btn" data-act="cat" data-cat="العروض">شوف الكل</button></div>';
      html += '<div class="offers-row">' + offers.map(itemCard).join("") + '</div>';
      html += '<div class="sec-head"><h3>كل الأصناف</h3><span>' + list.length + ' صنف</span></div>';
    }
    html += list.length
      ? '<div class="grid">' + list.map(itemCard).join("") + '</div>'
      : '<div class="empty">مفيش أصناف مطابقة.<br>جرّب كلمة تانية أو قسم تاني.</div>';
    html += '<div class="foot">الأسعار بالجنيه المصري' + (st.phone ? ' — <span dir="ltr">' + esc(st.phone) + '</span>' : '') + '<div style="font-size:9px;opacity:.55;margin-top:2px" dir="ltr">v2026-12-25.7</div></div>';
    html += '</div>';
    if(t.count > 0 && !closed){
      html += '<div class="cartbar"><div class="cartbar-in"><div class="info"><b>' + money(t.total) + '</b><span>' + esc(t.count) + ' صنف في السلة</span></div><button class="btn" data-act="cart">السلة ←</button></div></div>';
    }
    app.innerHTML = html;
    var qi = document.getElementById("q");
    if(qi){
      qi.addEventListener("input", function(){ S.q = this.value; var pos = this.selectionStart; renderShop(); var nq = document.getElementById("q"); if(nq){ nq.focus(); try{ nq.setSelectionRange(pos,pos); }catch(e){} } });
    }
  }

  function openSheet(html){
    sheet.innerHTML = '<button class="sheet-close" data-close="1" aria-label="قفل">✕</button>' + html;
    sheetWrap.classList.remove("hidden");
    sheetWrap.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }
  function closeSheet(){
    sheetWrap.classList.add("hidden");
    sheetWrap.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    sheet.innerHTML = "";
  }

  function openItem(id){
    var p = prodOf(id); if(!p) return;
    var have = cartMilli(p.id) || stepOf(p.unit);
    var html = '<h2>' + esc(p.name) + "</h2>";
    html += '<div class="row"><div class="grow"><div class="t">' + money(p.price) + '</div><div class="s">السعر للـ' + esc(unitLabel(p.unit)) + "</div></div></div>";
    if(!p.in_stock){
      html += '<div class="notice">الصنف ده خلص دلوقتي.</div>';
    } else {
      html += '<div class="field"><label>الكمية</label><div style="display:flex;align-items:center;gap:12px">' +
        '<button class="btn ghost" data-act="sdec" data-id="' + p.id + '">−</button>' +
        '<div id="sheetQty" style="font-weight:800;font-size:16px;min-width:110px;text-align:center">' + esc(qtyText(have, p.unit)) + "</div>" +
        '<button class="btn ghost" data-act="sinc" data-id="' + p.id + '">+</button></div>' +
        '<div class="hint">' + (p.unit === "kg" ? "الكيلو بيتقسم — ربع ونص كيلو." : "الكمية بالعدد.") + "</div></div>";
      html += '<button class="btn block" data-act="addqty" data-id="' + p.id + '">ضيف للسلة — <span id="sheetTotal">' + money(Math.round(p.price * have / 1000)) + "</span></button>";
    }
    openSheet(html);
    S._sheetItem = p;
    S._sheetMilli = p.in_stock ? have : 0;
  }

  function sheetStep(dir){
    var p = S._sheetItem; if(!p) return;
    var st = stepOf(p.unit);
    var next = (S._sheetMilli || 0) + dir * st;
    if(next < st) next = st;
    if(next > 50000) next = 50000;
    S._sheetMilli = next;
    var q = document.getElementById("sheetQty");
    var tot = document.getElementById("sheetTotal");
    if(q) q.textContent = qtyText(next, p.unit);
    if(tot) tot.textContent = money(Math.round(p.price * next / 1000));
  }

  function openCart(){
    var t = totals();
    var min = minOrder();
    var html = "<h2>السلة</h2>";
    if(!S.cart.length){
      html += '<div class="empty">السلة فاضية.</div>';
    } else {
      html += S.cart.map(function(l){
        var p = prodOf(l.id); if(!p) return '<div class="notice">تمت إزالة صنف من السلة لوصوله للحد الأدنى للطلب.</div>';
        var avail=p.qty_milli!=null?p.qty_milli:null; var over=avail!=null&&l.milli>avail;
        if(over){l.milli=Math.max(0,avail);saveCart();}
        var gross = Math.round(p.price * l.milli / 1000);
        var pd = promoDisc(p, l.milli, gross);
        return '<div class="crow"><div class="crow-top"><span class="t">' + esc(p.name) + '</span><b>' +
          money(gross - pd) + (pd > 0 ? ' <s class="old-price">' + money(gross) + '</s>' : '') + '</b></div>' +
          (p.promo ? '<div class="crow-promo">🔥 ' + esc(p.promo.name || promoLabel(p)) + ' — ' + esc(promoLabel(p)) + (pd > 0 ? ' (وفّرت ' + money(pd) + ')' : '') + '</div>' : '') +
          '<div class="crow-bot"><span class="s">' + esc(qtyText(l.milli, p.unit)) + " × " + money(p.price) + '</span>' +
          '<div class="qty-pill"><button data-act="cdec" data-id="' + p.id + '">−</button><b>' + esc(qtyText(l.milli, p.unit)) + '</b><button data-act="cinc" data-id="' + p.id + '">+</button></div></div></div>';
      }).join("");
      html += offersSummary(t.gross, t.disc, t.sub, null, null, null);
      if(min > 0) html += '<div class="summary"><div><span>الحد الأدنى للأوردر</span><b>' + money(min) + "</b></div></div>";
      if(t.sub < min){
        html += '<div class="notice">أقل من الحد الأدنى بـ ' + money(min - t.sub) + " — كمّل الأوردر الأول.</div>";
      } else {
        html += '<button class="btn block" data-act="checkout">كمّل بيانات التوصيل ←</button>';
      }
    }
    openSheet(html);
  }

  function openCheckout(){
    var t = totals();
    var zones = (S.info && S.info.zones) || [];
    var pays = (S.info && S.info.pay_methods) || [];
    var html = "<h2>بيانات التوصيل</h2>";
    html += '<div class="field"><label>الاسم</label><input id="cName" placeholder="اسمك" value="' + esc(S._name || "") + '"></div>';
    html += '<div class="field"><label>رقم الموبايل</label><input id="cPhone" inputmode="tel" dir="ltr" placeholder="01xxxxxxxxx" value="' + esc(S._phone || "") + '"></div>';
    if(zones.length){
      html += '<div class="field"><label>المنطقة</label><select id="cZone">';
      zones.forEach(function(z){
        html += '<option value="' + z.id + '"' + (z.id === S.zoneId ? " selected" : "") + ">" + esc(z.name) +
          " — توصيل " + money(z.fee) + (z.eta ? " (حوالي " + z.eta + " دقيقة)" : "") + "</option>";
      });
      html += "</select></div>";
    }
    html += '<div class="field"><label>العنوان بالتفصيل</label><textarea id="cAddr" placeholder="الشارع، رقم العمارة، الدور، علامة مميزة">' + esc(S._addr || "") + "</textarea></div>";
    html += '<div class="field"><label>ملاحظات (اختياري)</label><input id="cNotes" placeholder="مثلاً: من غير كيس، اتصل قبل الوصول" value="' + esc(S._notes || "") + '"></div>';
    if(pays.length){
      html += '<div class="field"><label>طريقة الدفع</label>';
      pays.forEach(function(m){
        html += '<label class="pay-opt' + (m.id === S.payId ? " on" : "") + '"><input type="radio" name="pay" value="' + m.id + '"' + (m.id === S.payId ? " checked" : "") + ">" +
          '<span><span class="t">' + esc(m.label) + "</span>" +
          (m.instructions ? '<span class="s">' + esc(m.instructions) + "</span>" : "") + "</span></label>";
      });
      html += "</div>";
    }
    html += offersSummary(t.gross, t.disc, t.sub, t.vat, t.fee, t.total);
    html += '<div style="margin-top:14px"><button class="btn block" id="placeBtn" data-act="place">تأكيد الأوردر — ' + money(t.total) + "</button></div>";
    html += '<div class="hint" style="text-align:center;margin-top:10px;font-size:12px;color:#93a19b">بالضغط على تأكيد الأوردر أنت بتطلب من المحل ويوصلك تأكيد.</div>';
    openSheet(html);
  }

  function readCheckout(){
    var v = function(id){ var el = document.getElementById(id); return el ? el.value.trim() : ""; };
    S._name = v("cName"); S._phone = v("cPhone"); S._addr = v("cAddr"); S._notes = v("cNotes");
    var z = document.getElementById("cZone"); if(z) S.zoneId = z.value;
    var r = document.querySelector('input[name="pay"]:checked'); if(r) S.payId = r.value;
  }

  function place(){
    readCheckout();
    if(!S._name) return toast("اكتب اسمك");
    if((S._phone || "").replace(/\D/g, "").length < 8) return toast("اكتب رقم موبايل صح");
    if(!S._addr) return toast("اكتب العنوان");
    var pays = (S.info && S.info.pay_methods) || [];
    if(pays.length && !S.payId) return toast("اختار طريقة الدفع");
    if(S.busy) return;
    S.busy = true;
    var btn = document.getElementById("placeBtn");
    if(btn){ btn.disabled = true; btn.textContent = "بتبعت الأوردر…"; }
    rpc("online_place_order", { p_slug:SLUG, p_payload:{
      name:S._name, phone:S._phone, address:S._addr, notes:S._notes,
      zone_id:S.zoneId, pay_method_id:S.payId,
      items:S.cart.map(function(l){ return { id:l.id, milli:l.milli }; })
    }}).then(function(res){
      S.busy = false;
      if(!res || res.ok === false){
        if(btn){ btn.disabled = false; btn.textContent = "تأكيد الأوردر"; }
        toast((res && res.error) || "مش قادر أبعت الأوردر");
        return;
      }
      S.last = { order_no:res.order_no, token:res.token };
      saveLast(S.last);
      S.cart = []; saveCart();
      openSuccess(res);
      renderShop();
    }).catch(function(e){
      S.busy = false;
      if(btn){ btn.disabled = false; btn.textContent = "تأكيد الأوردر"; }
      toast(e.message || "مش قادر أبعت الأوردر — جرّب تاني");
    });
  }

  function openSuccess(res){
    var html = '<div class="ok-card"><div class="big"><svg viewBox="0 0 24 24" width="52" height="52" fill="none" stroke="#0f7b4f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin:0 auto"><circle cx="12" cy="12" r="10"/><path d="m8 12.5 2.6 2.6L16 9.5"/></svg></div><h2>وصلك الأوردر</h2>' +
      '<div class="num" dir="ltr">#' + esc(res.order_no) + "</div>" +
      '<p style="margin:6px 0 0;font-size:13px;color:#3d5a4c">المحل هيكلمك على ' + esc(S._phone || "") + " لو محتاج حاجة.</p></div>";
    html += offersSummary(res.subtotal, res.discount||0, res.subtotal-(res.discount||0), res.vat, res.delivery_fee, res.total);
    if(res.pay_label) html += '<p style="font-size:13px;color:#6b7a74;margin:10px 2px 0">الدفع: ' + esc(res.pay_label) + "</p>";
    html += '<div style="margin-top:14px;display:flex;gap:8px"><button class="btn" style="flex:1" data-act="track">تابع الأوردر</button>' +
      '<button class="btn ghost" style="flex:1" data-act="closeall">رجوع للمتجر</button></div>';
    openSheet(html);
  }

  var STATUS = [
    { id:"new", label:"اتأكد واستلمناه" },
    { id:"accepted", label:"المحل قبله" },
    { id:"preparing", label:"بيتجهز" },
    { id:"on_way", label:"في الطريق" },
    { id:"done", label:"اتسلّم" }
  ];
  var ORDER_IDX = { new:0, accepted:1, preparing:2, on_way:3, done:4 };

  function openTrack(){
    var last = S.last;
    if(!last || !last.order_no) return toast("مفيش أوردر متابع");
    openSheet('<div class="loading"><div class="spin"></div></div>');
    rpc("online_order_track", { p_order_no:last.order_no, p_token:last.token }).then(function(o){
      if(!o || o.ok === false){ openSheet('<div class="empty">' + esc((o && o.error) || "الأوردر مش موجود") + "</div>"); return; }
      var idx = ORDER_IDX[o.status];
      var html = '<h2>أوردر رقم <span dir="ltr">#' + esc(o.order_no) + "</span></h2>";
      if(o.status === "cancelled"){
        html += '<div class="notice">الأوردر اتلغى' + (o.cancel_reason ? " — " + esc(o.cancel_reason) : "") + "</div>";
      } else {
        html += '<ul class="steps">' + STATUS.map(function(s, i){
          return '<li class="' + (i <= idx ? "on" : "") + '"><span class="dot"></span><span>' + esc(s.label) + "</span></li>";
        }).join("") + "</ul>";
      }
      if(o.driver_name) html += '<div class="row"><div class="grow"><div class="t">الطيار: ' + esc(o.driver_name) + "</div></div></div>";
      html += offersSummary(o.subtotal, o.discount||0, o.subtotal-(o.discount||0), o.vat, o.delivery_fee, o.total);
      html += '<div class="sec-title">الأصناف</div>' + (o.items || []).map(function(i){
        return '<div class="row"><div class="grow"><div class="t">' + esc(i.name) + '</div><div class="s">' + esc(qtyText(i.milli, i.unit)) + "</div></div>" +
          '<div style="font-weight:800">' + money(i.total) + "</div></div>";
      }).join("");
      html += '<div style="margin-top:14px"><button class="btn block ghost" data-act="closeall">رجوع للمتجر</button></div>';
      openSheet(html);
    }).catch(function(e){
      openSheet('<div class="empty">مش قادر أجيب حالة الأوردر — اتأكد من النت.</div>');
    });
  }

  document.addEventListener("click", function(e){
    var t = e.target.closest("[data-act],[data-close]");
    if(!t) return;
    if(t.getAttribute("data-close")){ closeSheet(); return; }
    var act = t.getAttribute("data-act");
    var id = t.getAttribute("data-id");

    if(act === "cat"){ S.cat = t.getAttribute("data-cat"); renderShop(); return; }
    if(act === "open"){ openItem(id); return; }
    if(act === "add" || act === "inc" || act === "dec"){
      var p = prodOf(id); if(!p) return;
      var cur = cartMilli(id);
      var st = stepOf(p.unit);
      if(act === "add") setCart(id, st);
      else if(act === "inc") setCart(id, cur + st);
      else setCart(id, cur - st);
      renderShop();
      return;
    }
    if(act === "sinc"){ sheetStep(1); return; }
    if(act === "sdec"){ sheetStep(-1); return; }
    if(act === "addqty"){
      if(S._sheetMilli) setCart(id, S._sheetMilli);
      closeSheet(); renderShop(); toast("اتضاف للسلة"); return;
    }
    if(act === "cart"){ openCart(); return; }
    if(act === "cinc" || act === "cdec"){
      var p2 = prodOf(id); if(!p2) return;
      var cur2 = cartMilli(id);
      setCart(id, cur2 + (act === "cinc" ? stepOf(p2.unit) : -stepOf(p2.unit)));
      openCart(); renderShop(); return;
    }
    if(act === "checkout"){ openCheckout(); return; }
    if(act === "place"){ place(); return; }
    if(act === "track"){ closeSheet(); openTrack(); return; }
    if(act === "closeall"){ closeSheet(); renderShop(); return; }
  });

  document.addEventListener("change", function(e){
    if(e.target && e.target.name === "pay"){
      S.payId = e.target.value;
      document.querySelectorAll(".pay-opt").forEach(function(el){
        el.classList.toggle("on", el.querySelector("input").value === S.payId);
      });
    }
    if(e.target && e.target.id === "cZone"){ readCheckout(); openCheckout(); }
  });

  document.addEventListener("keydown", function(e){ if(e.key === "Escape") closeSheet(); });

  function mockRpc(name, body){
    var MOCK_ITEMS = [
      { id:"m1", name:"لبن جهينة 1 لتر", category:"ألبان", unit:"piece", price:2500, in_stock:true, image:null },
      { id:"m2", name:"جبنة رومي كيلو", category:"ألبان", unit:"kg", price:28000, in_stock:true, image:null },
      { id:"m3", name:"موز", category:"خضار وفواكه", unit:"kg", price:3000, in_stock:true, image:null },
      { id:"m4", name:"طماطم", category:"خضار وفواكه", unit:"kg", price:1800, in_stock:true, image:null },
      { id:"m5", name:"زيت عافية 1 لتر", category:"بقالة", unit:"piece", price:14500, in_stock:true, image:null },
      { id:"m6", name:"أرز مصري 5 كيلو", category:"بقالة", unit:"carton", price:32000, in_stock:false, image:null }
    ];
    return new Promise(function(res){
      setTimeout(function(){
        if(name === "online_store_info") return res({
          ok:true,
          store:{ name:"سوبر ماركت النور", logo:null, cover:null, phone:"01000000000", whatsapp:null, address:"شارع الجمهورية", vat_bp:1400, vat_mode:"included" },
          open:true, closed_message:"قافلين دلوقتي — بنفتح 9 الصبح", min_order:5000, prep_minutes:30, show_qty:false,
          delivery_note:null,
          zones:[{ id:"z1", name:"وسط البلد", fee:1000, min_order:null, eta:30 },{ id:"z2", name:"الحي السابع", fee:1500, min_order:10000, eta:45 }],
          pay_methods:[{ id:"p1", label:"كاش عند الاستلام", kind:"cash", instructions:null, pos_method:"cash" },
                       { id:"p2", label:"فودافون كاش", kind:"wallet", instructions:"حول على 01000000000 وابعت رقم العملية", pos_method:"wallet" }]
        });
        if(name === "online_catalog") return res({ ok:true, items:MOCK_ITEMS, categories:["ألبان","خضار وفواكه","بقالة"] });
        if(name === "online_place_order"){
          var sub = 0;
          (body.p_payload.items || []).forEach(function(l){
            var p = MOCK_ITEMS.filter(function(x){ return x.id === l.id; })[0];
            if(p) sub += Math.round(p.price * l.milli / 1000);
          });
          return res({ ok:true, order_no:1042, token:"00000000-0000-0000-0000-000000000000",
            subtotal:sub, vat:Math.round(sub * 1400 / 11400), delivery_fee:1000, total:sub + 1000,
            pay_label:"كاش عند الاستلام", zone:"وسط البلد" });
        }
        if(name === "online_order_track") return res({ ok:true, order_no:1042, status:"preparing",
          subtotal:9500, vat:1167, delivery_fee:1000, total:10500, pay_label:"كاش عند الاستلام", zone:"وسط البلد",
          driver_name:"حسن", cancel_reason:null,
          items:[{ name:"لبن جهينة 1 لتر", unit:"piece", milli:2000, price:2500, total:5000 },
                 { name:"موز", unit:"kg", milli:1500, price:3000, total:4500 }] });
        res({ ok:false, error:"دالة مش موجودة" });
      }, 120);
    });
  }

  function mockScreen(){
    var sc = params.get("screen");
    if(!sc) return;
    if(sc === "cart" || sc === "checkout" || sc === "success" || sc === "track"){
      S.cart = [{ id:"m1", milli:2000 }, { id:"m3", milli:1500 }];
      saveCart();
    }
    if(sc === "cart") openCart();
    if(sc === "checkout") openCheckout();
    if(sc === "item") openItem("m2");
    if(sc === "success") openSuccess({ order_no:1042, subtotal:9500, vat:1167, delivery_fee:1000, total:10500, pay_label:"كاش عند الاستلام" });
    if(sc === "track"){ S.last = { order_no:1042, token:"00000000-0000-0000-0000-000000000000" }; openTrack(); }
  }

  var _renderShop = renderShop;
  renderShop = function(){ _renderShop(); if(MOCK && !S._done){ S._done = true; mockScreen(); } };

  loadStore();
})();
