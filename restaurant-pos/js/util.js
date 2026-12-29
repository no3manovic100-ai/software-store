"use strict";


/* =====================================================================
   نظام كاشير السوبر ماركت — النسخة ٢
   - كل الفلوس أعداد صحيحة بالقروش (piasters). مفيش float في أي حساب.
   - الكميات بألف من الوحدة (milli): 1.250 كجم = 1250 ، 3 قطع = 3000.
   - التخزين: IndexedDB دايماً (مصدر الحقيقة على الجهاز)، وSupabase
     كهدف مزامنة + تحقق من كلمة السر والأرقام السرية على السيرفر.
   ===================================================================== */


/* ------------------------- أدوات عامة ------------------------- */

var $ = function(id){ return document.getElementById(id); };


var enc = new TextEncoder();



function fmtP(pi){ return ((pi||0)/100).toLocaleString("ar-EG-u-nu-latn",{minimumFractionDigits:2,maximumFractionDigits:2}) + " ج"; }

function fmtPnum(pi){ return ((pi||0)/100).toLocaleString("ar-EG-u-nu-latn",{minimumFractionDigits:2,maximumFractionDigits:2}); }

function fmtN(n){ return Number(n||0).toLocaleString("ar-EG-u-nu-latn"); }

function parseMoney(v){ var s=String(v==null?"":v).replace(/[^\d.\-]/g,""); if(!s) return 0; var f=parseFloat(s); if(!isFinite(f)) return 0; return Math.round(f*100); }

function parseQty(v){ var s=String(v==null?"":v).replace(/[^\d.\-]/g,""); if(!s) return 0; var f=parseFloat(s); if(!isFinite(f)) return 0; return Math.round(f*1000); }

function qtyLabel(milli, unit){
  if(unit==="kg") return (milli/1000).toLocaleString("ar-EG-u-nu-latn",{minimumFractionDigits:0,maximumFractionDigits:3})+" كجم";
  if(unit==="carton") return (milli/1000).toLocaleString("ar-EG-u-nu-latn")+" كرتونة";
  return (milli/1000).toLocaleString("ar-EG-u-nu-latn")+" قطعة";
}

function unitLabel(unit){ return unit==="kg" ? "كيلو" : unit==="carton" ? "كرتونة" : "قطعة"; }

function timeStr(d){ return new Date(d).toLocaleTimeString("ar-EG-u-nu-latn",{hour:"numeric",minute:"2-digit"}); }

function dateStr(d){ return new Date(d).toLocaleDateString("ar-EG-u-nu-latn",{year:"numeric",month:"long",day:"numeric"}); }

function dateTimeStr(d){ return dateStr(d)+" — "+timeStr(d); }

function isoDay(d){ var x=new Date(d); return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0"); }

/* تطبيع البحث العربي: البحث يلاقي الصنف رغم اختلاف ة/ه، ي/ى، الهمزات،
   التشكيل والتطويل، والأرقام العربية (٠١٢٣) والفارسية (۰۱۲۳). */
function normAr(v){
  return String(v==null?"":v)
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, function(d){ return "٠١٢٣٤٥٦٧٨٩".indexOf(d); })
    .replace(/[۰-۹]/g, function(d){ return "۰۱۲۳۴۵۶۷۸۹".indexOf(d); })
    .toLowerCase().trim();
}

function esc(s){ return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }

function uid(){
  // لازم UUID حقيقي: معرّفات الصفوف بتتبعت للسيرفر وأعمدة id نوعها uuid
  if(window.crypto && crypto.randomUUID) return crypto.randomUUID();
  var b = new Uint8Array(16);
  (window.crypto||{}).getRandomValues ? crypto.getRandomValues(b) : b.forEach(function(_,i){ b[i]=Math.floor(Math.random()*256); });
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  var h = Array.prototype.map.call(b, function(x){ return ("0"+x.toString(16)).slice(-2); }).join("");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
}

var toastTimer=null;


function toast(msg){
  var t=$("toast"); t.textContent=msg; t.classList.remove("hidden");
  var err=/مقدرناش|مش |مفيش|خطأ|غلط|فشل|لازم|اكتب|اختار|مالكش|انتهت|غير|مش موجود|مش متاح|اترفض|محظور|قافل|تعذر|تعذّر/.test(String(msg||""));
  t.style.background=err?"#c62828":"#1b7f4d"; t.style.zIndex="9999";
  clearTimeout(toastTimer); toastTimer=setTimeout(function(){ t.classList.add("hidden"); },3200);
}


/* ------------------------- التشفير ------------------------- */

function b64(buf){ var b=new Uint8Array(buf), s=""; for(var i=0;i<b.length;i++) s+=String.fromCharCode(b[i]); return btoa(s); }

function unb64(str){ var bin=atob(str), u=new Uint8Array(bin.length); for(var i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); return u; }

async function hashSecret(secret, saltB64, iter){
  iter = iter || 120000;
  var key = await crypto.subtle.importKey("raw", enc.encode(String(secret)), "PBKDF2", false, ["deriveBits"]);
  var bits = await crypto.subtle.deriveBits({name:"PBKDF2", salt:unb64(saltB64), iterations:iter, hash:"SHA-256"}, key, 256);
  return b64(bits);
}

async function makeHash(secret){
  var salt = crypto.getRandomValues(new Uint8Array(16));
  var s = b64(salt);
  return { algo:"PBKDF2-SHA256", iter:120000, salt:s, hash: await hashSecret(secret, s, 120000) };
}

async function verifyHash(secret, rec){
  if(!rec || !rec.hash) return false;
  var h = await hashSecret(secret, rec.salt, rec.iter||120000);
  if(h.length !== rec.hash.length) return false;
  var d=0;
  for(var i=0;i<h.length;i++) d |= h.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  return d===0;
}


/* ===================== نافذة عامة ===================== */

function genModal(title, bodyHTML, buttons){
  $("genTitle").textContent = title;
  $("genBody").innerHTML = bodyHTML;
  var acts = $("genActions");
  acts.innerHTML = "";
  (buttons||[]).forEach(function(b){
    var btn = document.createElement("button");
    btn.className = b.cls || "btn-ghost";
    btn.textContent = b.label;
    btn.addEventListener("click", async function(){
      var ok = b.cb ? await b.cb() : true;
      if(ok!==false) $("genModal").classList.add("hidden");
    });
    acts.appendChild(btn);
  });
  if((buttons||[]).some(function(b){return b.close||b.label==="إغلاق";})){ $("genModal").classList.remove("hidden"); return; }
  var cancel = document.createElement("button");
  cancel.className = "btn-ghost"; cancel.textContent = "إلغاء";
  cancel.addEventListener("click", function(){ $("genModal").classList.add("hidden"); });
  acts.appendChild(cancel);
  $("genModal").classList.remove("hidden");
}

/* ------------------------- رسم القوائم الطويلة على دفعات -------------------------
   القوائم اللي ممكن تكبر بلا حد (فواتير، حركات مخزون، سجل تعديلات...)
   بتترسم PAGE_SIZE سطر بس في الأول، وزرار «عرض المزيد» يزوّد دفعة.
   الإجماليات بتتحسب برّه على البيانات كلها — هنا بنقطع الرسم بس.
   الحالة (state) بتاعة كل قائمة لوحدها: { shown }، واللي بينادي بيرجعها
   لـ PAGE_SIZE لما الفلتر/البحث يتغير. repaint بيعيد رسم جسم الجدول بس
   من البيانات المحفوظة، من غير ما يجيب بيانات من الأول. */
var PAGE_SIZE = 100;

function pageState(){ return { shown: PAGE_SIZE }; }

function paintPaged(el, rows, rowHTML, o){
  if(!el) return;
  o = o || {};
  var list = rows.slice(0, o.state.shown);
  el.innerHTML = list.map(rowHTML).join("") || o.empty || "";
  if(rows.length > list.length){
    var moreBtn = '<button type="button" class="btn-ghost btn-sm" data-paged-more="1">عرض المزيد ('+fmtN(rows.length-list.length)+' متبقي)</button>'
      + '<div class="mini" style="margin-top:6px">ظاهر '+fmtN(list.length)+' من '+fmtN(rows.length)+(o.unit ? ' '+o.unit : '')+'</div>';
    var tr;
    if(o.moreTag === "div"){ /* شبكات الكروت (مش جدول): صف عرض كامل تحت الكروت */
      tr = document.createElement("div");
      tr.style.cssText = "grid-column:1/-1;text-align:center;padding:12px";
      tr.innerHTML = moreBtn;
    } else {
      tr = document.createElement("tr");
      tr.innerHTML = '<td colspan="'+(o.colspan||1)+'" style="text-align:center;padding:12px">' + moreBtn + '</td>';
    }
    el.appendChild(tr);
    var b = tr.querySelector("[data-paged-more]");
    if(b) b.addEventListener("click", function(){
      o.state.shown += (o.pageSize || PAGE_SIZE);
      if(o.repaint) o.repaint();
    });
  }
  if(o.after) o.after();
}

/* الكاشير بيشتغل بالباركود: المؤشر لازم يفضل في خانة الباركود طول الوقت،
   إلا لو فيه نافذة مفتوحة أو المستخدم بيكتب في خانة تانية. */
function focusBarcode(){
  try{
    setTimeout(function(){
      try{
        if(document.querySelector('.modal-bg:not(.hidden)')) return;
        var app = document.getElementById("app");
        if(!app || app.classList.contains("hidden")) return;
        var e = document.getElementById("searchInput");
        if(e && document.activeElement !== e) e.focus();
      }catch(err){}
    }, 60);
  }catch(err){}
}

/* صورة رمزية للصنف: حرف أول + تدرّج ثابت من الاسم (نفس الصنف = نفس اللون) */
var THUMB_GRADS=[["#f5a623","#ff7a59"],["#56ccf2","#2f80ed"],["#a8e063","#38a169"],["#eb5757","#c0392b"],["#f6d365","#d9a441"],["#a55eea","#6c3fc5"],["#26d0ce","#1a7f8c"],["#ffb347","#ff7b00"],["#43c6db","#1c7ed6"],["#fda085","#e2603f"]];
function prodThumb(name){
  var n=String(name||"؟").trim(), h=0;
  for(var i=0;i<n.length;i++) h=(h*31+n.charCodeAt(i))>>>0;
  var g=THUMB_GRADS[h%THUMB_GRADS.length];
  return { initial:(n.charAt(0)||"؟"), bg:"linear-gradient(135deg,"+g[0]+","+g[1]+")" };
}
export { prodThumb, focusBarcode, $, enc, fmtP, fmtPnum, fmtN, parseMoney, parseQty, qtyLabel, unitLabel, timeStr, dateStr, dateTimeStr, isoDay, esc, normAr, uid, toastTimer, toast, b64, unb64, hashSecret, makeHash, verifyHash, genModal, PAGE_SIZE, pageState, paintPaged };


/* ===================== باركود الميزان (EAN-13) ===================== */

/* تحليل ملصق ميزان: الكود ١٣ رقم = بادئة (١ أو ٢ رقم) + كود صنف
   (itemDigits رقم) + قيمة مضمّنة (باقي الأرقام) + رقم تحقق أخير
   (بيتتجاهل — مش بنتحقق منه، عشان موازين كتير بتحط رقم شكلي).
   الإعدادات بتتقبل بشكلين: مفاتيح S.cfg (scale_enabled / scale_prefix /
   scale_format / scale_item_digits) أو أسماء قصيرة (enabled / prefix /
   format / itemDigits). الافتراضي: مفعّل، بادئة "2"، وزن، كود صنف ٥ أرقام،
   والقيمة هي باقي الأرقام قبل رقم التحقق (١٣ − ١ − ٥ − ١ = ٦ أرقام
   بالافتراضي؛ ولو البادئة رقمين زي "20" وكود الصنف ٥ تبقى القيمة ٥).
   بيرجع null لو الكود مش ملصق ميزان صالح حسب الإعدادات، أو:
   - format "weight": { itemCode, kind:"weight", qty, milli, amount:null }
     القيمة بالجرام، qty بالكيلو (1250 جرام = 1.25)، وmilli = الجرام نفسه
     (نفس وحدة السلة لأصناف الكيلو).
   - format "price": { itemCode, kind:"price", qty:null, milli:null, amount }
     القيمة هي السعر الإجمالي بالقروش (01250 = 12.50 ج = 1250 قرش)،
     والكمية بتتحسب برّه بقسمة amount على سعر بيع الكيلو. */
function parseScaleBarcode(code, cfg){
  cfg = cfg || {};
  var enabled = cfg.scale_enabled !== undefined ? cfg.scale_enabled : cfg.enabled;
  if(enabled === false) return null;
  var s = String(code == null ? "" : code).trim();
  if(!/^\d{13}$/.test(s)) return null;
  var prefix = String(cfg.scale_prefix !== undefined ? cfg.scale_prefix : (cfg.prefix !== undefined ? cfg.prefix : "2")).trim();
  if(!/^\d{1,2}$/.test(prefix)) return null;
  if(s.slice(0, prefix.length) !== prefix) return null;
  var itemDigits = Number(cfg.scale_item_digits !== undefined ? cfg.scale_item_digits : (cfg.itemDigits !== undefined ? cfg.itemDigits : (cfg.item_digits !== undefined ? cfg.item_digits : 5)));
  if(!isFinite(itemDigits) || Math.floor(itemDigits) !== itemDigits || itemDigits < 1) return null;
  var valueDigits = 13 - prefix.length - itemDigits - 1;
  if(valueDigits < 1) return null;
  var itemCode = s.slice(prefix.length, prefix.length + itemDigits);
  var value = parseInt(s.slice(prefix.length + itemDigits, prefix.length + itemDigits + valueDigits), 10);
  if(!value || value <= 0) return null;
  var format = String(cfg.scale_format !== undefined ? cfg.scale_format : (cfg.format !== undefined ? cfg.format : "weight")).toLowerCase();
  if(format === "price"){
    return { itemCode: itemCode, kind: "price", qty: null, milli: null, amount: value };
  }
  if(format !== "weight") return null;
  return { itemCode: itemCode, kind: "weight", qty: value / 1000, milli: value, amount: null };
}

export { parseScaleBarcode };

/* ===================== حماية خلايا CSV ===================== */

/* تجهيز خلية واحدة لملف CSV: لو الخلية بتبدأ بـ = أو + أو - أو @
   (أو تاب/CR، أو مسافات قبل أي علامة من دول) برامج الجداول زي
   Excel وSheets ممكن تنفذها كمعادلة (CSV formula injection)، فبنسبقها
   بعلامة اقتباس مفردة تخليها نص عادي. ولو فيها فاصلة أو علامة اقتباس
   أو سطر جديد بنحطها بين علامتين اقتباس ونضاعف اللي جواها. */
export function csvCell(v){
  var s = String(v == null ? "" : v);
  if(/^[ \t\r]*[=+\-@]/.test(s) || /^[\t\r]/.test(s)) s = "'" + s;
  if(/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/* ===================== أقسام الشاشات (زي الإعدادات) =====================
   تنقّل فوق الشاشة، قسم واحد باين، والاختيار بيتفتكر على الجهاز.
   الاستخدام: ensureSections(hostEl, "inv", [{id:"items",label:"الأصناف"},...])
   بيرجع {host(id), show(id), current()} — host(id) هو العنصر اللي
   اللوحات بتتحط جواه. آمن يتنده كل مرة (مش بيكرر التنقّل). */
export function ensureSections(host, key, sections){
  if(!host) return null;
  var navId = key + "SecNav";
  function secEl(id){ return document.getElementById(key + "Sec-" + id); }
  function show(id){
    if(!sections.some(function(s){ return s.id === id; })) id = sections[0].id;
    try{ localStorage.setItem("rpos_section_" + key, id); }catch(e){}
    sections.forEach(function(s){
      var sec = secEl(s.id);
      if(sec) sec.classList.toggle("hidden", s.id !== id);
    });
    host.querySelectorAll("[data-secbtn]").forEach(function(b){
      var on = b.getAttribute("data-secbtn") === id;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    return id;
  }
  if(!document.getElementById(navId)){
    var nav = document.createElement("div");
    nav.id = navId;
    nav.className = "settings-nav";
    nav.setAttribute("role", "group");
    nav.innerHTML = sections.map(function(s){
      return '<button type="button" class="settings-nav-btn" data-secbtn="'+s.id+'" aria-pressed="false">'+s.label+'</button>';
    }).join("");
    host.insertBefore(nav, host.firstChild);
    sections.forEach(function(s){
      var sec = document.createElement("div");
      sec.id = key + "Sec-" + s.id;
      sec.className = "settings-section";
      host.appendChild(sec);
    });
    nav.querySelectorAll("[data-secbtn]").forEach(function(b){
      b.addEventListener("click", function(){ show(b.getAttribute("data-secbtn")); });
    });
    var saved = null;
    try{ saved = localStorage.getItem("rpos_section_" + key); }catch(e){}
    show(saved || sections[0].id);
  }
  return {
    host: function(id){ return secEl(id) || host; },
    show: show,
    current: function(){
      var cur = sections[0].id;
      sections.forEach(function(s){ var e = secEl(s.id); if(e && !e.classList.contains("hidden")) cur = s.id; });
      return cur;
    }
  };
}

/* خانة كمية بالقطع: مربع إدخال بس، من غير أسهم طالع/نازل،
   وما تتغيرش بscroll الماوس ولا بأسهم الكيبورد. */
export function plainQtyInput(el){
  if(!el) return el;
  el.classList.add("qty-plain");
  el.setAttribute("inputmode", "numeric");
  el.addEventListener("wheel", function(e){ e.preventDefault(); }, { passive:false });
  el.addEventListener("keydown", function(e){
    if(e.key === "ArrowUp" || e.key === "ArrowDown") e.preventDefault();
  });
  return el;
}

export function docNo(kind, no){
  var def={sale:"INV",purchase:"PUR",return:"RET",shift:"JZ",stock:"SM",delivery:"DLV"};
  var n={}; try{ n=JSON.parse(localStorage.getItem("rpos_numbering")||"{}"); }catch(e){}
  return (n[kind]||def[kind]||"DOC")+"-"+no;
}
