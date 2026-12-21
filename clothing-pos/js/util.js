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



var NUM = "en-US";

function fmtP(pi){ return ((pi||0)/100).toLocaleString(NUM,{minimumFractionDigits:2,maximumFractionDigits:2}) + " ج"; }

function fmtPnum(pi){ return ((pi||0)/100).toLocaleString(NUM,{minimumFractionDigits:2,maximumFractionDigits:2}); }

function fmtN(n){ return Number(n||0).toLocaleString(NUM); }

/* أرقام عربية (١٢٣) وفارسية (۱۲۳) وفاصلة عشرية (12,5 أو ١٢٫٥) -> أرقام لاتينية.
   فاصلة الآلاف (1,250) بتتشال، والفاصلة العشرية بتتحول لنقطة. */
function normalizeDigits(v){
  return String(v==null?"":v)
    .replace(/[\u0660-\u0669]/g, function(d){ return String(d.charCodeAt(0)-0x0660); })
    .replace(/[\u06F0-\u06F9]/g, function(d){ return String(d.charCodeAt(0)-0x06F0); })
    .replace(/\u066B/g, ".").replace(/\u066C/g, "").replace(/\u2212/g, "-");
}
/* بحث الأصناف الموحّد: بالباركود أو جزء من الاسم في أي شاشة.
   بنوحّد شكل النص قبل المقارنة: أرقام عربية -> لاتينية، تشكيل وتطويل
   يتشالوا، وة/ه وى/ي والهمزات تتساوى، عشان جزء من الاسم أو الباركود
   يلاقي الصنف مهما اتكتب إزاي. */
function normalizeSearch(v){
  return normalizeDigits(v)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .trim();
}
/* searchMatch(query, field1, field2, ...) — الحقول ممكن تكون مصفوفات.
   فاضي = يطابق الكل. كل كلمة في البحث لازم تظهر في أي حقل. */
function searchMatch(q){
  var nq = normalizeSearch(q);
  if(!nq) return true;
  var hay = [];
  for(var i=1;i<arguments.length;i++){
    var f = arguments[i];
    if(Array.isArray(f)) f.forEach(function(x){ hay.push(normalizeSearch(x)); });
    else hay.push(normalizeSearch(f));
  }
  var joined = hay.join(" ");
  return nq.split(/\s+/).every(function(w){ return joined.indexOf(w) >= 0; });
}
function parseNum(v){
  if(typeof v === "number") return isFinite(v) ? v : 0;
  var s = normalizeDigits(v).replace(/[\s\u00A0%\u066A]/g, "");
  if(!s) return 0;
  if(s.indexOf(".") < 0 && s.indexOf(",") >= 0){
    /* 12,5 و 12,50 عشرية؛ 1,250 و 1,250,000 فواصل آلاف */
    if(/^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, "");
    else s = s.replace(",", ".").replace(/,/g, "");
  } else {
    s = s.replace(/,/g, "");
  }
  s = s.replace(/[^\d.\-]/g, "");
  var parts = s.split(".");
  if(parts.length > 2) s = parts[0] + "." + parts.slice(1).join("");
  if(!s || s === "-" || s === "." || s === "-.") return 0;
  var f = parseFloat(s);
  return isFinite(f) ? f : 0;
}
function parseIntNum(v){ var f = parseNum(v); return f < 0 ? Math.ceil(f) : Math.floor(f); }

function parseMoney(v){ return Math.round(parseNum(v)*100); }

function parseQty(v){ return Math.round(parseNum(v)*1000); }

function qtyLabel(milli, unit){
  if(unit==="kg") return (milli/1000).toLocaleString(NUM,{minimumFractionDigits:0,maximumFractionDigits:3})+" كجم";
  if(unit==="carton") return (milli/1000).toLocaleString(NUM)+" كرتونة";
  return (milli/1000).toLocaleString(NUM)+" قطعة";
}

function unitLabel(unit){ return unit==="kg" ? "كيلو" : unit==="carton" ? "كرتونة" : "قطعة"; }

function timeStr(d){ return new Date(d).toLocaleTimeString("ar-EG-u-nu-latn",{hour:"numeric",minute:"2-digit"}); }

function dateStr(d){ return new Date(d).toLocaleDateString("ar-EG-u-nu-latn",{year:"numeric",month:"long",day:"numeric"}); }

function dateTimeStr(d){ return dateStr(d)+" — "+timeStr(d); }

function isoDay(d){ var x=new Date(d); return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0"); }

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
  var t=$("toast"); if(!t) return; t.textContent=msg; t.classList.remove("hidden");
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
      if(btn.disabled) return;
      btn.disabled = true;
      try{
        var ok = b.cb ? await b.cb() : true;
        if(ok!==false) $("genModal").classList.add("hidden");
      } finally { btn.disabled = false; }
    });
    acts.appendChild(btn);
  });
  var cancel = document.createElement("button");
  cancel.className = "btn-ghost"; cancel.textContent = "إلغاء";
  cancel.addEventListener("click", function(){ $("genModal").classList.add("hidden"); });
  acts.appendChild(cancel);
  $("genModal").classList.remove("hidden");
}

/* الكاشير: المؤشر يروح لخانة البحث (بالاسم والباركود) عند دخول الشاشة
   وبعد العمليات، إلا لو فيه نافذة مفتوحة أو المستخدم بيكتب في خانة تانية. */
function focusBarcode(){
  try{
    setTimeout(function(){
      try{
        if(document.querySelector('.modal-bg:not(.hidden)')) return;
        var app = document.getElementById("app");
        if(!app || app.classList.contains("hidden")) return;
        var e = document.getElementById("searchInput");
        if(!e || document.activeElement === e) return;
        var a = document.activeElement;
        if(a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable)) return;
        e.focus();
      }catch(err){}
    }, 60);
  }catch(err){}
}

export { focusBarcode, normalizeSearch, searchMatch, $, enc, fmtP, fmtPnum, fmtN, normalizeDigits, parseNum, parseIntNum, parseMoney, parseQty, qtyLabel, unitLabel, timeStr, dateStr, dateTimeStr, isoDay, esc, uid, toastTimer, toast, b64, unb64, hashSecret, makeHash, verifyHash, genModal };
