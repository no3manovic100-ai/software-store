/* ===================== أوردرات الدليفري + إعداداتها =====================
   شاشة «أوردرات الدليفري» في القائمة الجانبية، وقسم «الدليفري والأونلاين»
   جوه الإعدادات. الشاشة بتقرأ من السيرفر (pos_online_*)، والأوردر بيتحول
   لفاتورة حقيقية بالمخزون والوردية والتقارير عن طريق pos_online_order_invoice. */

import { S } from "../config.js";
import { sbRpc } from "../api.js";
import { $, esc, toast, genModal, docNo } from "../util.js";
import { openPrintPreview, receiptHTML } from "../receipt.js";
import { requireManager } from "../auth.js";

var D = {
  orders: [],
  filter: "all",
  drivers: [],
  cfg: null,
  timer: null,
  newSeen: 0,
  busy: false
};

function money(pi){
  return (Number(pi||0)/100).toLocaleString("ar-EG-u-nu-latn", { minimumFractionDigits:2, maximumFractionDigits:2 }) + " ج";
}
function unitLabel(u){
  if(u === "kg") return "كيلو";
  if(u === "carton") return "كرتونة";
  if(u === "service") return "";
  return "قطعة";
}
function qtyText(milli, unit){
  var n = (Number(milli||0)/1000);
  var txt = n.toLocaleString("ar-EG-u-nu-latn", { maximumFractionDigits:3 });
  return unit === "kg" ? txt + " كيلو" : txt + " " + unitLabel(unit);
}
function timeOf(iso){
  try{
    var d = new Date(iso);
    return d.toLocaleTimeString("ar-EG-u-nu-latn", { hour:"2-digit", minute:"2-digit" });
  }catch(e){ return ""; }
}
var STATUS = {
  new:       { label:"جديد",     cls:"s-new" },
  accepted:  { label:"مقبول",    cls:"s-acc" },
  preparing: { label:"بيتجهز",   cls:"s-pre" },
  on_way:    { label:"في الطريق",cls:"s-way" },
  done:      { label:"اتسلّم",   cls:"s-done" },
  cancelled: { label:"ملغي",     cls:"s-can" }
};

/* ------------------------- ستايل الشاشة ------------------------- */

function injectCss(){
  if(document.getElementById("dlvCss")) return;
  var st = document.createElement("style");
  st.id = "dlvCss";
  st.textContent = [
    "#view-delivery .dlv-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}",
    "#view-delivery .dlv-head h2{margin:0;font-size:18px}",
    "#view-delivery .dlv-chips{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 14px}",
    "#view-delivery .dlv-chip{border:1px solid #dbe4df;background:#fff;border-radius:999px;padding:6px 14px;font-size:13px;cursor:pointer}",
    "#view-delivery .dlv-chip.on{background:#0f7b4f;border-color:#0f7b4f;color:#fff;font-weight:700}",
    "#view-delivery .dlv-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px;align-items:start}",
    "#view-delivery .dlv-card{background:#fff;border:1px solid #e3eae6;border-radius:14px;padding:12px 14px;box-shadow:0 1px 2px rgba(0,0,0,.03)}",
    "#view-delivery .dlv-top{display:flex;justify-content:space-between;align-items:center;gap:8px}",
    "#view-delivery .dlv-no{font-weight:800;font-size:16px}",
    "#view-delivery .dlv-time{font-size:12px;color:#6b7a74}",
    "#view-delivery .dlv-st{font-size:12px;font-weight:800;padding:3px 10px;border-radius:999px;background:#eef2f0;color:#33413b}",
    "#view-delivery .dlv-st.s-new{background:#fdf0ea;color:#a33f16}",
    "#view-delivery .dlv-st.s-acc{background:#e8f4ee;color:#0a5b39}",
    "#view-delivery .dlv-st.s-pre{background:#eef4ff;color:#1d4f9c}",
    "#view-delivery .dlv-st.s-way{background:#fff6e0;color:#8a6100}",
    "#view-delivery .dlv-st.s-done{background:#eef2f0;color:#4a5a53}",
    "#view-delivery .dlv-st.s-can{background:#fdecec;color:#a11f1f}",
    "#view-delivery .dlv-cust{margin:8px 0 4px;font-size:14px;font-weight:700}",
    "#view-delivery .dlv-line{font-size:13px;color:#4a5a53;margin:2px 0}",
    "#view-delivery .dlv-items{margin:8px 0;padding:8px 10px;background:#f7faf8;border-radius:10px;font-size:13px}",
    "#view-delivery .dlv-items div{display:flex;justify-content:space-between;padding:2px 0}",
    "#view-delivery .dlv-tot{display:flex;justify-content:space-between;font-weight:800;font-size:15px;margin-top:6px}",
    "#view-delivery .dlv-acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}",
    "#view-delivery .dlv-btn{border:1px solid #cfdad5;background:#fff;border-radius:10px;padding:8px 12px;font-size:13px;cursor:pointer;font-weight:700;color:#24352d}",
    "#view-delivery .dlv-btn.pri{background:#0f7b4f;border-color:#0f7b4f;color:#fff}",
    "#view-delivery .dlv-btn.warn{background:#fff;border-color:#e0b4a4;color:#a33f16}",
    "#view-delivery .dlv-btn:disabled{opacity:.5;cursor:not-allowed}",
    "#view-delivery .dlv-empty{grid-column:1/-1;text-align:center;color:#6b7a74;padding:40px 10px}",
    "#view-delivery .dlv-rep{background:#fff;border:1px solid #e3eae6;border-radius:14px;padding:12px 14px;margin-bottom:12px}",
    "#view-delivery .dlv-rep-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}",
    "#view-delivery .dlv-rep-head b{font-size:14.5px}",
    "#view-delivery .dlv-rep-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}",
    "#view-delivery .dlv-stat{background:#f7faf8;border-radius:10px;padding:8px 10px}",
    "#view-delivery .dlv-stat span{display:block;font-size:11.5px;color:#6b7a74}",
    "#view-delivery .dlv-stat b{font-size:15px}",
    "#view-delivery select.dlv-sel{border:1px solid #cfdad5;border-radius:10px;padding:7px 8px;font-size:13px;background:#fff;max-width:150px}",
    "#view-delivery a{color:inherit;text-decoration:none;border-bottom:1px dotted #9fb3aa}",
    "#setSec-online .on-card{background:#fff;border:1px solid #e3eae6;border-radius:14px;padding:14px;margin-bottom:12px}",
    "#setSec-online h3{margin:0 0 10px;font-size:15px}",
    "#setSec-online .on-row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px}",
    "#setSec-online .on-f{display:flex;flex-direction:column;gap:4px;min-width:140px;flex:1}",
    "#setSec-online .on-f label{font-size:12px;color:#4a5a53;font-weight:700}",
    "#setSec-online .on-f input,#setSec-online .on-f select,#setSec-online .on-f textarea{border:1px solid #dbe4df;border-radius:9px;padding:8px 10px;font-size:14px;font-family:inherit}",
    "#setSec-online .on-link{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px}",
    "#setSec-online .on-link input{flex:1;min-width:220px;border:1px solid #dbe4df;border-radius:9px;padding:8px 10px;direction:ltr;font-size:13px}",
    "#setSec-online .on-qr{background:#fff;border:1px solid #e3eae6;border-radius:10px;padding:6px}",
    "#setSec-online table.on-tbl{width:100%;border-collapse:collapse;font-size:13px}",
    "#setSec-online table.on-tbl th,#setSec-online table.on-tbl td{border-bottom:1px solid #eef2f0;padding:6px 4px;text-align:right}",
    "#setSec-online table.on-tbl input,#setSec-online table.on-tbl select{width:100%;border:1px solid #dbe4df;border-radius:8px;padding:6px 8px;font-size:13px;font-family:inherit}",
    "#setSec-online .on-btn{border:0;border-radius:10px;padding:9px 14px;font-size:13.5px;font-weight:800;cursor:pointer;background:#0f7b4f;color:#fff}",
    "#setSec-online .on-btn.ghost{background:#fff;color:#0a5b39;border:1px solid #0f7b4f}",
    "#setSec-online .on-btn.del{background:#fff;color:#a11f1f;border:1px solid #e0b4a4;padding:6px 10px}",
    "#setSec-online .on-note{font-size:12.5px;color:#6b7a74;margin:6px 0 0}",
    "#setSec-online .on-days{display:flex;gap:6px;flex-wrap:wrap}",
    "#setSec-online .on-day{border:1px solid #dbe4df;border-radius:8px;padding:6px 10px;font-size:13px;cursor:pointer;background:#fff}",
    "#setSec-online .on-day.on{background:#0f7b4f;border-color:#0f7b4f;color:#fff;font-weight:700}"
  ].join("\n");
  document.head.appendChild(st);
}

/* ------------------------- شاشة الأوردرات ------------------------- */

export function renderDelivery(){
  var host = $("view-delivery");
  if(!host) return;
  injectCss();
  host.innerHTML =
    '<div class="dlv-head"><h2>أوردرات الدليفري</h2>' +
      '<button class="dlv-btn" id="dlvRefresh">تحديث</button>' +
      '<span class="dlv-time" id="dlvHint"></span></div>' +
    '<div class="dlv-rep" id="dlvRep"><div class="dlv-rep-head"><b>تقرير الأوردرات</b><span id="dlvFilters"></span></div><div class="dlv-rep-grid" id="dlvRepGrid"></div></div>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0"><select id="dlvPer" style="width:auto;min-width:160px">'
    +[["today","اليوم"],["yesterday","أمس"],["week","الأسبوع الحالي"],["lastweek","الأسبوع الماضي"],["month","الشهر الحالي"],["lastmonth","الشهر الماضي"],["7","آخر 7 أيام"],["30","آخر 30 يوم"],["year","السنة الحالية"],["custom","فترة مخصصة"]].map(function(o){return '<option value="'+o[0]+'"'+(DLV_PER===o[0]?' selected':'')+'>'+o[1]+'</option>';}).join("")
    +'</select><span id="dlvCustom"></span><select id="dlvDrvF" style="width:auto;min-width:150px"><option value="">كل الطيارين</option></select>'
    +'<select id="dlvZoneF" style="width:auto;min-width:150px"><option value="">كل المناطق</option></select></div>'
    + '<div class="dlv-chips" id="dlvChips"></div>' +
    '<div class="dlv-list" id="dlvList"><div class="dlv-empty">جاري التحميل…</div></div>';
  var rb = document.getElementById("dlvRefresh");
  if(rb) rb.onclick = function(){ loadOrders(true); };
  paintChips();
  var flt=document.querySelector('#view-delivery > div[style*="flex-wrap"]');
  var fh=document.getElementById("dlvFilters");
  if(flt&&fh){ flt.style.margin="0"; fh.appendChild(flt); }
  var dp=document.getElementById("dlvPer"); if(dp) dp.onchange=function(){DLV_PER=this.value;paintDlvCustom();loadOrders(true);};
  var dd=document.getElementById("dlvDrvF"); if(dd) dd.onchange=function(){DLV_DRV=this.value;paintList();};
  var dz=document.getElementById("dlvZoneF"); if(dz) dz.onchange=function(){DLV_ZONE=this.value;paintList();};
  paintDlvCustom();
  loadOrders(false);
  loadReport();
  startTimer();
}

var REP_DAYS = 30; var DLV_PER="30", DLV_DRV="", DLV_ZONE="", DLV_FROM="", DLV_TO="";

function paintDlvCustom(){
  var c=document.getElementById("dlvCustom"); if(!c) return;
  c.innerHTML = DLV_PER==="custom" ? '<input id="dlvFrom" type="date" value="'+DLV_FROM+'" style="width:auto"> <input id="dlvTo" type="date" value="'+DLV_TO+'" style="width:auto">' : "";
  var f=document.getElementById("dlvFrom"), t=document.getElementById("dlvTo");
  if(f) f.onchange=function(){DLV_FROM=this.value;paintList();};
  if(t) t.onchange=function(){DLV_TO=this.value;paintList();};
}
function dlvDays(){ return {today:1,yesterday:2,week:7,lastweek:14,month:31,lastmonth:62,"7":7,"30":30,year:366,custom:366}[DLV_PER]||30; }
function loadReport(days){
  var grid=document.getElementById("dlvRepGrid"); if(!grid) return;
  var list=filteredBase().filter(function(o){return o.status!=="cancelled";});
  var all=filteredBase();
  var fees=list.reduce(function(a,o){return a+(o.delivery_fee||0);},0);
  var sales=list.reduce(function(a,o){return a+((o.total||0)-(o.delivery_fee||0));},0);
  var drv={}; list.forEach(function(o){var n=o.driver_name||"من غير طيار";drv[n]=(drv[n]||0)+1;});
  var top=Object.keys(drv).sort(function(a,b){return drv[b]-drv[a];}).slice(0,3).map(function(n){return n+" ("+drv[n]+")";}).join("، ");
  grid.innerHTML =
    stat("أوردرات", all.length) +
    stat("اتسلّم", all.filter(function(o){return o.status==="done";}).length) +
    stat("ملغي", all.filter(function(o){return o.status==="cancelled";}).length) +
    stat("مبيعات الأونلاين", money(sales)) +
    stat("رسوم التوصيل", money(fees)) +
    stat("الإجمالي", money(sales)) +
    (top ? stat("الطيارين", top) : "");
}

function stat(label, val){
  return '<div class="dlv-stat"><span>' + esc(label) + "</span><b>" + esc(String(val)) + "</b></div>";
}

function startTimer(){
  if(D.timer) return;
  D.timer = setInterval(function(){
    if(S.view !== "delivery") return;
    if(document.hidden) return;
    loadOrders(true, true);
  }, 20000);
}

function paintChips(){
  var chips = [
    { id:"new", label:"جديد" },
    { id:"done", label:"اتسلّم" },
    { id:"all", label:"الكل" }
  ];
  var el = document.getElementById("dlvChips");
  if(!el) return;
  el.innerHTML = chips.map(function(c){
    return '<button class="dlv-chip' + (D.filter === c.id ? " on" : "") + '" data-flt="' + c.id + '">' + c.label + "</button>";
  }).join("");
  el.querySelectorAll("[data-flt]").forEach(function(b){
    b.onclick = function(){ D.filter = b.getAttribute("data-flt"); paintChips(); paintList(); };
  });
}

function filteredBase(){
  return D.orders.filter(function(o){
    if(DLV_DRV && (o.driver_name||"")!==DLV_DRV) return false;
    if(DLV_ZONE && (o.zone_name||"")!==DLV_ZONE) return false;
    var day=String(o.created_at||"").slice(0,10), now=new Date(), d0=new Date(now.getFullYear(),now.getMonth(),now.getDate());
    var iso=function(d){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
    var f=null,tt=iso(d0);
    if(DLV_PER==="today")f=tt; else if(DLV_PER==="yesterday"){f=iso(new Date(d0-86400000));tt=f;}
    else if(DLV_PER==="week")f=iso(new Date(d0-(d0.getDay()+1)%7*86400000));
    else if(DLV_PER==="lastweek"){tt=iso(new Date(d0-((d0.getDay()+1)%7+1)*86400000));f=iso(new Date(new Date(tt)-6*86400000));}
    else if(DLV_PER==="month")f=iso(new Date(now.getFullYear(),now.getMonth(),1));
    else if(DLV_PER==="lastmonth"){f=iso(new Date(now.getFullYear(),now.getMonth()-1,1));tt=iso(new Date(now.getFullYear(),now.getMonth(),0));}
    else if(DLV_PER==="7")f=iso(new Date(d0-6*86400000));
    else if(DLV_PER==="30")f=iso(new Date(d0-29*86400000));
    else if(DLV_PER==="year")f=iso(new Date(now.getFullYear(),0,1));
    else if(DLV_PER==="custom"){f=DLV_FROM||null;tt=DLV_TO||tt;}
    if(f&&day<f)return false; if(day>tt)return false; return true;
  });
}
function filtered(){
  var base = filteredBase();
  if(D.filter === "all") return base;
  if(D.filter === "open") return base.filter(function(o){ return o.status !== "done" && o.status !== "cancelled"; });
  return base.filter(function(o){ return D.filter==="new" ? (o.status==="new"||o.status==="pending") : o.status === D.filter; });
}

function loadOrders(quiet, fromTimer){
  if(!S.sbToken){ paintError("محتاج تكون داخل في وضع Supabase عشان تستقبل أوردرات أونلاين."); return; }
  sbRpc("pos_online_orders", { p_token:S.sbToken, p_days:dlvDays() }).then(function(r){
    var list = (r && r.orders) || [];
    var newCount = list.filter(function(o){ return o.status === "new"||o.status==="pending"; }).length;
    if(fromTimer && newCount > D.newSeen) beep();
    D.newSeen = newCount;
    D.orders = list;
    if(!D.drivers.length) loadDrivers();
    paintList();
    loadReport();
    var hint = document.getElementById("dlvHint");
    if(hint) hint.textContent = "آخر تحديث " + new Date().toLocaleTimeString("ar-EG-u-nu-latn", { hour:"2-digit", minute:"2-digit" });
  }).catch(function(e){
    if(!quiet) paintError(e.message || "مش قادر أجيب الأوردرات");
  });
}

function paintError(msg){
  var l = document.getElementById("dlvList");
  if(l) l.innerHTML = '<div class="dlv-empty">' + esc(msg) + "</div>";
}

function loadDrivers(){
  if(!S.sbToken) return;
  sbRpc("pos_online_settings_get", { p_token:S.sbToken }).then(function(r){
    D.drivers = (r && r.drivers) || [];
    paintList();
  }).catch(function(){});
}

function paintList(){
  loadReport();
  var drv=document.getElementById("dlvDrvF"), zn=document.getElementById("dlvZoneF");
  if(drv){ var names={}; D.orders.forEach(function(o){if(o.driver_name)names[o.driver_name]=1;}); D.drivers.forEach(function(d){if(d.name)names[d.name]=1;});
    drv.innerHTML='<option value="">كل الطيارين</option>'+Object.keys(names).map(function(n){return '<option'+(DLV_DRV===n?' selected':'')+'>'+esc(n)+'</option>';}).join(""); }
  if(zn){ var zones={}; D.orders.forEach(function(o){if(o.zone_name)zones[o.zone_name]=1;});
    zn.innerHTML='<option value="">كل المناطق</option>'+Object.keys(zones).map(function(n){return '<option'+(DLV_ZONE===n?' selected':'')+'>'+esc(n)+'</option>';}).join(""); }
  var l = document.getElementById("dlvList");
  if(!l) return;
  var list = filtered();
  if(!list.length){
    l.innerHTML = '<div class="dlv-empty">مفيش أوردرات هنا دلوقتي. أول ما ييجي أوردر هيظهر هنا ومعاه تنبيه صوتي.</div>';
    return;
  }
  l.innerHTML = list.map(cardHTML).join("");
  l.querySelectorAll("[data-act]").forEach(function(b){
    b.onclick = function(){ act(b.getAttribute("data-act"), b.getAttribute("data-id"), b); };
  });
}

function cardHTML(o){
  var st = STATUS[o.status] || STATUS.new;
  var items = (o.items || []).map(function(i){
    return "<div><span>" + esc(i.name) + " — " + esc(qtyText(i.milli, i.unit)) + "</span><span>" + money(i.total) + "</span></div>";
  }).join("");
  var acts = "";
  if(o.status === "new"){
    acts += '<button class="dlv-btn pri" data-act="accept" data-id="' + o.id + '">قبول الأوردر</button>';
    acts += '<button class="dlv-btn warn" data-act="cancel" data-id="' + o.id + '">رفض</button>';
  }
  if(o.status === "accepted"){
    acts += '<button class="dlv-btn pri" data-act="preparing" data-id="' + o.id + '">بدأ التجهيز</button>';
  }
  if(o.status === "preparing"){
    acts += '<button class="dlv-btn pri" data-act="on_way" data-id="' + o.id + '">خرج للتوصيل</button>';
  }
  if(o.status === "accepted" || o.status === "preparing"){
    acts += '<button class="dlv-btn" data-act="invoice" data-id="' + o.id + '">تحويل لفاتورة</button>';
    acts += '<select class="dlv-sel" data-drv="' + o.id + '"><option value="">اختار طيار</option>' +
      D.drivers.filter(function(d){ return d.active !== false; }).map(function(d){
        return '<option value="' + d.id + '"' + (d.name === o.driver_name ? " selected" : "") + ">" + esc(d.name) + "</option>";
      }).join("") + "</select>";
  }
  if(o.status === "on_way"){
    acts += '<button class="dlv-btn pri" data-act="done" data-id="' + o.id + '">اتسلّم للعميل</button>';
    acts += '<button class="dlv-btn" data-act="invoice" data-id="' + o.id + '">تحويل لفاتورة</button>';
  }
  if(!o.invoice_no){
    acts += '<button class="dlv-btn" data-act="edit" data-id="' + o.id + '">تعديل الأوردر</button>';
    acts += '<button class="dlv-btn warn" data-act="delete" data-id="' + o.id + '">حذف الأوردر</button>';
  }
  acts += '<button class="dlv-btn" data-act="prep" data-id="' + o.id + '">طباعة الأوردر</button>';
  acts += '<button class="dlv-btn" data-act="print" data-id="' + o.id + '">طباعة الفاتورة</button>';
  if(o.invoice_no) acts += '<span class="dlv-time">فاتورة رقم ' + esc(o.invoice_no) + "</span>";
  return '<div class="dlv-card">' +
    '<div class="dlv-top"><span class="dlv-no" dir="ltr">#' + docNo("delivery", o.order_no) + '</span>' +
      '<span class="dlv-time">' + esc(timeOf(o.created_at)) + '</span>' +
      '<span class="dlv-st ' + st.cls + '">' + st.label + "</span></div>" +
    '<div class="dlv-cust">' + esc(o.customer_name || "عميل") + " — " + '<a href="tel:' + esc(o.phone) + '" dir="ltr">' + esc(o.phone) + "</a></div>" +
    '<div class="dlv-line">' + esc(o.address || "") + (o.zone_name ? " — " + esc(o.zone_name) : "") + "</div>" +
    (o.notes ? '<div class="dlv-line"><b>ملاحظات:</b> ' + esc(o.notes) + "</div>" : "") +
    '<div class="dlv-items">' + items + "</div>" +
    '<div class="dlv-line">الدفع: ' + esc(o.pay_label || "—") + (o.driver_name ? " — الطيار: " + esc(o.driver_name) : "") + "</div>" +
    '<div class="dlv-line" style="display:flex;justify-content:space-between"><span>الإجمالي قبل العروض</span><span>' + money(o.subtotal) + "</span></div>" +
    '<div class="dlv-line" style="display:flex;justify-content:space-between;color:#c2410c"><span>قيمة العروض والخصومات</span><span>− ' + money(o.discount || 0) + "</span></div>" +
    '<div class="dlv-tot" style="font-size:17px"><span>الإجمالي بعد العروض</span><span>' + money((o.subtotal||0) - (o.discount||0)) + "</span></div>" +
    '<div class="dlv-tot"><span>الإجمالي + التوصيل</span><span>' + money(o.total) + "</span></div>" +
    '<div class="dlv-acts">' + acts + "</div>" +
    "</div>";
}

function beep(){
  try{
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if(!Ctx) return;
    var ac = new Ctx();
    var o = ac.createOscillator(), g = ac.createGain();
    o.connect(g); g.connect(ac.destination);
    o.type = "sine"; o.frequency.value = 880;
    g.gain.setValueAtTime(0.001, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.45);
    o.start(); o.stop(ac.currentTime + 0.5);
  }catch(e){}
}

function act(a, id, btn){
  var o = null;
  for(var i=0;i<D.orders.length;i++){ if(D.orders[i].id === id) o = D.orders[i]; }
  if(!o) return;
  if(a === "accept" || a === "preparing" || a === "on_way" || a === "done"){
    setStatus(o, { status:(a === "accept" ? "accepted" : a) });
  } else if(a === "cancel"){
    var reason = prompt("سبب الرفض (هيوصل للعميل):", "صنف خلص");
    if(reason === null) return;
    setStatus(o, { status:"cancelled", cancel_reason:reason });
  } else if(a === "invoice"){
    if(btn) btn.disabled = true;
    if(!confirm("تحويل الأوردر رقم " + docNo("delivery", o.order_no) + " لفاتورة؟ هيخصم من المخزون ويتسجل في الوردية.")){ if(btn) btn.disabled = false; return; }
    sbRpc("pos_online_order_invoice", { p_token:S.sbToken, p_order_id:o.id, p_register:(S.store && S.store.register_id) || "1" })
      .then(function(r){
        toast("اتعملت فاتورة رقم " + ((r && r.invoice_no) || ""));
        loadOrders(true);
      })
      .catch(function(e){ toast("مش قادر أعمل الفاتورة: " + (e.message || e)); if(btn) btn.disabled = false; });
  } else if(a === "print"){
    openPrintPreview("فاتورة أوردر دليفري #" + docNo("delivery", o.order_no), orderReceipt(o), "receipt");
  } else if(a === "prep"){
    openPrintPreview("أوردر #" + docNo("delivery", o.order_no) + " — من غير أسعار", prepSlip(o), "receipt");
  } else if(a === "edit"){
    openEdit(o);
  } else if(a === "delete"){
    if(!confirm("حذف الأوردر رقم " + docNo("delivery", o.order_no) + " نهائياً بأصنافه؟ مش هيظهر تاني ولا في التقارير.")) return;
    sbRpc("pos_online_order_delete", { p_token:S.sbToken, p_order_id:o.id })
      .then(function(){ toast("اتحذف الأوردر رقم " + docNo("delivery", o.order_no)); loadOrders(true); })
      .catch(function(e){ toast(e.message || "مش قادر أحذف الأوردر"); });
  }
}

function setStatus(o, patch){
  sbRpc("pos_online_order_set", { p_token:S.sbToken, p_order_id:o.id, p_patch:patch })
    .then(function(){ loadOrders(true); })
    .catch(function(e){ toast(e.message || "مش قادر أعدل الأوردر"); });
}

/* طباعة الأوردر = نفس فاتورة الكاشير (receiptHTML) بإعدادات الظهور/الإخفاء
   من تاب «المحل والفاتورة»، وبيتزود عليها بيانات التوصيل تحت. */
function orderReceipt(o){
  var sale = {
    invoice_no: o.invoice_no || o.order_no, order_no: o.order_no,
    created_at: o.created_at,
    cashier_name: (S.user && S.user.name) || "",
    register_id: (S.store && S.store.register_id) || "1",
    type: "sale", void: o.status === "cancelled",
    subtotal: o.subtotal, discount: o.discount || 0, promo_disc: o.discount || 0,
    vat: o.vat, vat_bp: o.vat_bp || 0, vat_mode: o.vat_mode || "included",
    total: o.total, delivery: true, delivery_fee: o.delivery_fee || 0, pay_method: o.pos_method || "cash",
    customer_name: o.customer_name || "", paid: 0, change: 0
  };
  var items = (o.items || []).map(function(i){
    return { name:i.name, milli:i.milli, unit:i.unit, unit_price:i.price, line_total:i.total, discount:0 };
  });
  var extra = '<div class="receipt-v2"><div class="sep"></div>'
    + '<div class="c" style="font-weight:900">أوردر دليفري رقم ' + docNo("delivery", o.order_no) + " — " + esc((STATUS[o.status]||{}).label || "") + "</div>"
    + '<div class="r"><span>الموبايل</span><span dir="ltr">' + esc(o.phone || "") + "</span></div>"
    + '<div class="r"><span>العنوان</span><span>' + esc(o.address || "") + "</span></div>"
    + (o.zone_name ? '<div class="r"><span>المنطقة</span><span>' + esc(o.zone_name) + "</span></div>" : "")
    + (o.notes ? '<div class="r"><span>ملاحظات</span><span>' + esc(o.notes) + "</span></div>" : "")
    + '<div class="r"><span>الدفع</span><span>' + esc(o.pay_label || "") + "</span></div>"
    + (o.driver_name ? '<div class="r"><span>الطيار</span><span>' + esc(o.driver_name) + "</span></div>" : "")
    + "</div>";
  return receiptHTML(sale, items) + extra;
}

/* فاتورة التجهيز: أصناف وكميات بس من غير أسعار، للي بيجهز الأوردر */
function prepSlip(o){
  var items = (o.items || []).map(function(i){
    return '<div class="sl-row" style="font-size:15px;padding:4px 0"><span>☐ ' + esc(i.name) + '</span><b>' + esc(qtyText(i.milli, i.unit)) + "</b></div>";
  }).join("");
  return '<div class="receipt-v2 slip" style="text-align:center">' +
    '<img src="' + esc((S.store && S.store.logo) || 'assets/store-logo.png') + '" alt="" onerror="this.remove()" style="height:64px;width:auto;max-width:70%;object-fit:contain;display:block;margin:0 auto 4px">' +
    '<div class="slip-h"><b>' + esc((S.store && S.store.name) || "") + '</b><br><b>أوردر دليفري</b> رقم ' + docNo("delivery", o.order_no) + "<br>" + esc(timeOf(o.created_at)) + "</div></div>" +
    '<div class="receipt-v2 slip">' +
    '<div class="sl-row"><span>العميل</span><span>' + esc(o.customer_name || "") + "</span></div>" +
    '<div class="sl-row"><span>الموبايل</span><span dir="ltr">' + esc(o.phone || "") + "</span></div>" +
    '<div class="sl-row"><span>العنوان</span><span>' + esc(o.address || "") + "</span></div>" +
    (o.zone_name ? '<div class="sl-row"><span>المنطقة</span><span>' + esc(o.zone_name) + "</span></div>" : "") +
    (o.notes ? '<div class="sl-row"><span>ملاحظات</span><span>' + esc(o.notes) + "</span></div>" : "") +
    "<hr>" + items + "</div>";
}

/* تعديل الأوردر: كميات، حذف أصناف، بيانات العميل، الحالة */
async function openEdit(o){
  if(!D.cfg){ try{ D.cfg=await sbRpc("pos_online_settings_get",{p_token:S.sbToken}); D.drivers=(D.cfg&&D.cfg.drivers)||[]; }catch(e){} }
  var rows = (o.items || []).map(function(i, idx){
    return '<div style="display:flex;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #eef2f0" data-erow="' + idx + '">' +
      '<span style="flex:1">' + esc(i.name) + ' <small style="color:#6b7a74">(' + money(i.price) + ")</small></span>" +
      '<input data-eqty="' + idx + '" inputmode="decimal" value="' + (Number(i.milli||0)/1000) + '" style="width:80px;border:1px solid #dbe4df;border-radius:8px;padding:6px;text-align:center">' +
      '<span style="color:#6b7a74;font-size:12px">' + esc(unitLabel(i.unit)) + "</span>" +
      '<button type="button" class="dlv-btn warn" data-edel="' + idx + '">حذف</button></div>';
  }).join("");
  var body =
    '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">'
    + '<div><label>اسم العميل</label><input id="eoName" value="' + esc(o.customer_name || "") + '"></div>'
    + '<div><label>الموبايل</label><input id="eoPhone" dir="ltr" value="' + esc(o.phone || "") + '"></div>'
    + '<div><label>العنوان</label><input id="eoAddr" value="' + esc(o.address || "") + '"></div>'
    + '<div><label>الطيار</label><select id="eoDriver"><option value="">من غير طيار</option>'
      + D.drivers.filter(function(d){return d.active!==false;}).map(function(d){return '<option value="'+d.id+'"'+(d.name===o.driver_name?' selected':'')+'>'+esc(d.name)+'</option>';}).join("") + '</select></div>'
    + '<div><label>المنطقة</label><select id="eoZone"><option value="">من غير منطقة</option>'
      + ((D.cfg&&D.cfg.zones)||[]).map(function(z){return '<option value="'+z.id+'"'+(z.name===o.zone_name?' selected':'')+'>'+esc(z.name)+'</option>';}).join("") + '</select></div>'
    + '<div><label>الحالة</label><select id="eoStatus">'
      + Object.keys(STATUS).map(function(k){ return '<option value="' + k + '"' + (o.status === k ? " selected" : "") + ">" + STATUS[k].label + "</option>"; }).join("") + '</select></div>'
    + '<div><label>ملاحظات</label><input id="eoNotes" value="' + esc(o.notes || "") + '"></div>'
    + '</div>'
    + '<div style="margin-top:10px"><label>إضافة صنف بالباركود أو جزء من الاسم</label><input id="eoAddSearch" placeholder="ابحث وضيف صنف للفاتورة" style="width:100%"><div id="eoAddPick"></div></div>' +
    '<div style="margin-top:10px"><b>الأصناف</b> <small style="color:#6b7a74">— عدّل الكمية أو احذف صنف، والإجمالي هيتحسب من السيرفر</small>' + rows + "</div>";
  var _m=document.querySelector("#genModal .modal"); if(_m){_m.style.maxWidth="min(980px,96vw)";_m.style.width="min(980px,96vw)";}
  genModal("تعديل أوردر #" + docNo("delivery", o.order_no), body, [
    { label:"حفظ التعديل", cls:"btn-green", cb:function(){
        var items = [];
        (o.items || []).forEach(function(i, idx){
          var row = document.querySelector('[data-erow="' + idx + '"]');
          if(!row || row.style.display === "none") return;
          var q = parseFloat(document.querySelector('[data-eqty="' + idx + '"]').value);
          if(!(q > 0)) return;
          items.push({ id:i.id, product_id:i.product_id, milli:Math.round(q * 1000) });
        });
        if(!items.length){ toast("لازم يفضل صنف واحد على الأقل — أو احذف الأوردر كامل"); return false; }
        
        var patch = {
          customer_name: document.getElementById("eoName").value.trim(),
          phone: document.getElementById("eoPhone").value.trim(),
          address: document.getElementById("eoAddr").value.trim(),
          notes: document.getElementById("eoNotes").value.trim(),
          status: document.getElementById("eoStatus").value,
          driver_id: document.getElementById("eoDriver").value || null,
          zone_id: document.getElementById("eoZone").value || null
        };
        sbRpc("pos_online_order_edit", { p_token:S.sbToken, p_order_id:o.id, p_items:items, p_patch:patch })
          .then(function(){ toast("اتعدل الأوردر رقم " + docNo("delivery", o.order_no)); loadOrders(true); })
          .catch(function(e){ toast(e.message || "مش قادر أعدل الأوردر"); });
        return true;
      } }
  ]);
  var addInp=document.getElementById("eoAddSearch");
  if(addInp) addInp.addEventListener("input", function(){
    var q=this.value.trim(), pick=document.getElementById("eoAddPick");
    if(!q){pick.innerHTML="";return;}
    var hits=S.products.filter(function(p){return p.name.indexOf(q)>=0||String(p.barcode||"").indexOf(q)>=0;}).slice(0,8);
    pick.innerHTML=hits.map(function(p){return '<button type="button" class="btn-ghost btn-sm" data-eoadd="'+esc(p.id)+'" style="margin:4px 0 0 6px">'+esc(p.name)+'</button>';}).join("");
    pick.querySelectorAll("[data-eoadd]").forEach(function(b){b.onclick=function(){
      var prod=S.products.filter(function(x){return String(x.id)===b.getAttribute("data-eoadd");})[0]; if(!prod)return;
      o.items=o.items||[]; o.items.push({id:null,product_id:prod.id,name:prod.name,milli:1000,price:prod.sell_price,unit:prod.unit});
      openEdit(o);
    };});
  });
  document.querySelectorAll("[data-edel]").forEach(function(b){
    b.onclick = function(){
      var row = document.querySelector('[data-erow="' + b.getAttribute("data-edel") + '"]');
      if(row) row.style.display = "none";
    };
  });
}

/* ------------------------- قسم الإعدادات ------------------------- */

export function renderOnlinePanel(){
  var host = document.getElementById("setSec-online");
  if(!host) return;
  injectCss();
  if(!S.sbToken){
    host.innerHTML = '<div class="on-card"><h3>الدليفري والأونلاين</h3><p class="on-note">القسم ده بيشتغل في وضع Supabase بس، لأنه محتاج سيرفر يستقبل أوردرات العملاء.</p></div>';
    return;
  }
  host.innerHTML = '<div class="on-card"><h3>جاري تحميل إعدادات الدليفري…</h3></div>';
  sbRpc("pos_online_settings_get", { p_token:S.sbToken }).then(function(r){
    D.cfg = r || {};
    D.drivers = D.cfg.drivers || [];
    paintSettings(host);
  }).catch(function(e){
    host.innerHTML = '<div class="on-card"><h3>الدليفري والأونلاين</h3><p class="on-note">' + esc(e.message || "مش قادر أحمّل الإعدادات") + "</p></div>";
  });
}

function slugOf(){ return (D.cfg && D.cfg.settings && D.cfg.settings.slug) || ""; }
function shopLink(){
  var s = slugOf();
  if(!s) return "";
  try{ return new URL("order/?s=" + encodeURIComponent(s), location.href).href; }catch(e){ return "order/?s=" + s; }
}

function paintSettings(host){
  var st = (D.cfg && D.cfg.settings) || {};
  var zones = (D.cfg && D.cfg.zones) || [];
  var pays = (D.cfg && D.cfg.pay_methods) || [];
  var drivers = (D.cfg && D.cfg.drivers) || [];
  var days = ["الأحد","الاتنين","التلاتا","الأربعا","الخميس","الجمعة","السبت"];
  var openDays = st.open_days || [0,1,2,3,4,5,6];
  var link = shopLink();

  var html = "";

  html += '<div class="on-card"><h3>المتجر الأونلاين</h3>' +
    '<div class="on-row"><div class="on-f" style="max-width:220px"><label>تشغيل الطلبات</label>' +
      '<select id="onEnabled"><option value="1"' + (st.enabled ? " selected" : "") + '>مفتوح</option><option value="0"' + (!st.enabled ? " selected" : "") + '>مقفول</option></select></div>' +
      '<div class="on-f"><label>اسم المتجر اللي يظهر للعميل</label><input id="onName" value="' + esc(st.display_name || D.cfg.store_name || "") + '"></div></div>' +
    '<div class="on-row"><div class="on-f"><label>لينك اللوجو (اختياري)</label><input id="onLogo" dir="ltr" value="' + esc(st.logo_url || "") + '"></div>' +
      '<div class="on-f"><label>لينك صورة الغلاف (اختياري)</label><input id="onCover" dir="ltr" value="' + esc(st.cover_url || "") + '"></div></div>' +
    '<div class="on-row"><div class="on-f"><label>رقم التواصل</label><input id="onPhone" dir="ltr" value="' + esc(st.phone || "") + '"></div>' +
      '<div class="on-f"><label>واتساب (اختياري)</label><input id="onWa" dir="ltr" value="' + esc(st.whatsapp || "") + '"></div></div>' +
    '<div class="on-row"><div class="on-f"><label>الحد الأدنى للأوردر (جنيه)</label><input id="onMin" inputmode="decimal" value="' + esc((Number(st.min_order||0)/100).toFixed(2)) + '"></div>' +
      '<div class="on-f"><label>مدة التجهيز والتوصيل (دقيقة)</label><input id="onPrep" inputmode="numeric" value="' + esc(st.prep_minutes || 30) + '"></div>' +
      '<div class="on-f" style="max-width:180px"><label>الكمية للعميل</label><select id="onQty"><option value="0"' + (!st.show_qty ? " selected" : "") + '>متوفر بس</option><option value="1"' + (st.show_qty ? " selected" : "") + '>الكمية بالرقم</option></select></div></div>' +
    '<div class="on-row"><div class="on-f"><label>رسالة لما المحل يكون مقفول</label><input id="onClosed" value="' + esc(st.closed_message || "") + '"></div></div>' +
    '<div class="on-row"><div class="on-f"><label>أيام العمل</label><div class="on-days" id="onDays">' +
      days.map(function(d, i){ return '<button type="button" class="on-day' + (openDays.indexOf(i) >= 0 ? " on" : "") + '" data-day="' + i + '">' + d + "</button>"; }).join("") +
    "</div></div></div>" +
    '<div class="on-row"><div class="on-f" style="max-width:180px"><label>من الساعة</label><input id="onFrom" type="time" value="' + esc((st.open_from || "").slice(0,5)) + '"></div>' +
      '<div class="on-f" style="max-width:180px"><label>لحد الساعة</label><input id="onTo" type="time" value="' + esc((st.open_to || "").slice(0,5)) + '"></div>' +
      '<div class="on-f"><span class="on-note">سيبهم فاضيين لو المحل شغال 24 ساعة.</span></div></div>' +
    '<div class="on-row"><div class="on-f" style="max-width:220px"><label>إخفاء الصنف لما يبقى (قطعة)</label><input id="onHideQty" inputmode="numeric" value="5"></div><div class="on-f"><label>استثناءات أصناف</label><button type="button" class="on-btn ghost" id="onHideAdd">+ صنف برقم معين</button><div id="onHideList"></div></div></div>' +
    '<button class="on-btn" id="onSave">حفظ إعدادات المتجر</button></div>';

  html += '<div class="on-card"><h3>لينك المتجر للعملاء</h3>' +
    (link
      ? '<div class="on-link"><input id="onLink" readonly value="' + esc(link) + '"><button class="on-btn ghost" id="onCopy">نسخ</button>' +
        '<button class="on-btn ghost" id="onOpen">فتح</button></div>' +
        '<div style="margin-top:10px" class="on-qr"><img alt="QR" width="150" height="150" src="https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=' + encodeURIComponent(link) + '"></div>' +
        '<p class="on-note">اطبع الـ QR وحطه في المحل أو على صفحة الفيسبوك.</p>'
      : '<p class="on-note">اللينك بيتولد أول ما تحفظ إعدادات المتجر.</p>') +
    "</div>";

  html += '<div class="on-card"><h3>مناطق التوصيل</h3>' +
    '<table class="on-tbl" id="onZones"><thead><tr><th>المنطقة</th><th>الرسوم (ج)</th><th>أقل أوردر (ج)</th><th>المدة (دقيقة)</th><th>مفعّلة</th><th></th></tr></thead><tbody>' +
    (zones.length ? zones.map(zoneRow).join("") : "") +
    "</tbody></table>" +
    '<div class="on-row" style="margin-top:10px"><button class="on-btn ghost" id="onZoneAdd">+ ضيف منطقة</button>' +
    '<button class="on-btn" id="onZonesSave">حفظ المناطق</button></div></div>';

  html += '<div class="on-card"><h3>طرق الدفع في الدليفري</h3>' +
    '<p class="on-note">ضيف وامسح وقت ما تحب. كل طريقة بتتربط بحساب في الكاشير عشان الفاتورة والتقارير تفضل مظبوطة.</p>' +
    '<table class="on-tbl" id="onPays"><thead><tr><th>الاسم اللي يظهر للعميل</th><th>النوع</th><th>حساب الكاشير</th><th>تعليمات للعميل</th><th>مفعّلة</th><th></th></tr></thead><tbody>' +
    (pays.length ? pays.map(payRow).join("") : "") +
    "</tbody></table>" +
    '<div class="on-row" style="margin-top:10px"><button class="on-btn ghost" id="onPayAdd">+ ضيف طريقة</button>' +
    '<button class="on-btn" id="onPaysSave">حفظ طرق الدفع</button></div></div>';

  html += '<div class="on-card"><h3>الأصناف المتاحة أونلاين</h3>' +
    '<p class="on-note">أي صنف مش عليه علامة مش هيظهر للعميل في المتجر. المسح والباركود والبيع في المحل مالهمش علاقة.</p>' +
    '<input id="onItemSearch" placeholder="دور على صنف…" style="width:100%;border:1px solid #dbe4df;border-radius:9px;padding:8px 10px;margin:8px 0;font-family:inherit">' +
    '<div id="onItems" style="max-height:320px;overflow:auto;border:1px solid #eef2f0;border-radius:10px;padding:6px 10px">' +
      '<p class="on-note">جاري تحميل الأصناف…</p></div>' +
    '<div class="on-row" style="margin-top:10px"><button class="on-btn" id="onItemsSave">حفظ الأصناف</button>' +
      '<span class="on-note" id="onItemsCount"></span></div></div>';

  html += '<div class="on-card"><h3>الطيارين</h3>' +
    '<table class="on-tbl" id="onDrv"><thead><tr><th>الاسم</th><th>الموبايل</th><th>مفعّل</th><th></th></tr></thead><tbody>' +
    (drivers.length ? drivers.map(drvRow).join("") : "") +
    "</tbody></table>" +
    '<div class="on-row" style="margin-top:10px"><button class="on-btn ghost" id="onDrvAdd">+ ضيف طيار</button>' +
    '<button class="on-btn" id="onDrvSave">حفظ الطيارين</button></div></div>';

  host.innerHTML = html;
  wireSettings(host);
}

function zoneRow(z){
  return '<tr><td><input data-z="name" value="' + esc(z.name || "") + '"></td>' +
    '<td><input data-z="fee" inputmode="decimal" value="' + esc((Number(z.fee||0)/100).toFixed(2)) + '"></td>' +
    '<td><input data-z="min_order" inputmode="decimal" value="' + esc(z.min_order == null ? "" : (Number(z.min_order)/100).toFixed(2)) + '"></td>' +
    '<td><input data-z="eta" inputmode="numeric" value="' + esc(z.eta == null ? "" : z.eta) + '"></td>' +
    '<td><input data-z="active" type="checkbox"' + (z.active !== false ? " checked" : "") + "></td>" +
    '<td><button class="on-btn del" data-del="zone">مسح</button></td></tr>';
}
function payRow(p){
  var kinds = [["cash","نقدي عند الاستلام"],["card","كارت عند الاستلام"],["wallet","محفظة / تحويل"],["other","أخرى"]];
  var posm = [["cash","نقدي"],["card","شبكة"],["visa","فيزا"],["wallet","محفظة"]];
  return '<tr><td><input data-p="label" value="' + esc(p.label || "") + '"></td>' +
    '<td><select data-p="kind">' + kinds.map(function(k){ return '<option value="' + k[0] + '"' + (p.kind === k[0] ? " selected" : "") + ">" + k[1] + "</option>"; }).join("") + "</select></td>" +
    '<td><select data-p="pos_method">' + posm.map(function(k){ return '<option value="' + k[0] + '"' + (p.pos_method === k[0] ? " selected" : "") + ">" + k[1] + "</option>"; }).join("") + "</select></td>" +
    '<td><input data-p="instructions" value="' + esc(p.instructions || "") + '"></td>' +
    '<td><input data-p="enabled" type="checkbox"' + (p.enabled !== false ? " checked" : "") + "></td>" +
    '<td><button class="on-btn del" data-del="pay">مسح</button></td></tr>';
}
function drvRow(d){
  return '<tr><td><input data-d="name" value="' + esc(d.name || "") + '"></td>' +
    '<td><input data-d="phone" dir="ltr" value="' + esc(d.phone || "") + '"></td>' +
    '<td><input data-d="active" type="checkbox"' + (d.active !== false ? " checked" : "") + "></td>" +
    '<td><button class="on-btn del" data-del="drv">مسح</button></td></tr>';
}

function readTable(id, prefix){
  var tb = document.querySelector("#" + id + " tbody");
  if(!tb) return [];
  var out = [];
  tb.querySelectorAll("tr").forEach(function(tr){
    var o = {};
    tr.querySelectorAll("[data-" + prefix + "]").forEach(function(el){
      var k = el.getAttribute("data-" + prefix);
      if(el.type === "checkbox") o[k] = el.checked;
      else o[k] = el.value.trim();
    });
    out.push(o);
  });
  return out;
}
function parseMoney(v){
  var s = String(v == null ? "" : v).replace(/[^\d.\-]/g, "");
  if(!s) return 0;
  return Math.round(parseFloat(s) * 100);
}

function wireSettings(host){
  var daySet = (D.cfg.settings && D.cfg.settings.open_days) ? D.cfg.settings.open_days.slice() : [0,1,2,3,4,5,6];
  host.querySelectorAll("[data-day]").forEach(function(b){
    b.onclick = function(){
      var d = Number(b.getAttribute("data-day"));
      var i = daySet.indexOf(d);
      if(i >= 0) daySet.splice(i,1); else daySet.push(d);
      b.classList.toggle("on", daySet.indexOf(d) >= 0);
    };
  });

  var hideEx=[];try{hideEx=JSON.parse(localStorage.getItem("rpos_hide_ex")||"[]");}catch(e){}
  function paintHide(){var el=document.getElementById("onHideList");if(el)el.innerHTML=hideEx.map(function(x,i){return '<div>'+esc(x.name)+' — يختفي عند '+x.qty+' <button type="button" data-hide-del="'+i+'">×</button></div>';}).join("");
    if(el)el.querySelectorAll("[data-hide-del]").forEach(function(b){b.onclick=function(){hideEx.splice(Number(b.getAttribute("data-hide-del")),1);localStorage.setItem("rpos_hide_ex",JSON.stringify(hideEx));paintHide();};});}
  paintHide();
  var ha=document.getElementById("onHideAdd"); if(ha)ha.onclick=function(){
    genModal("صنف برقم معين",'<input id="hideSearch" placeholder="ابحث بالاسم أو الباركود"><div id="hideHits"></div><label>يختفي لما يبقى (قطعة)</label><input id="hideQty" inputmode="numeric" value="5">',
    [{label:"إضافة",cls:"btn-green",cb:function(){var sel=document.querySelector("[data-hide-pick].on");if(!sel){toast("اختار صنف");return false;}
      hideEx.push({id:sel.getAttribute("data-hide-pick"),name:sel.getAttribute("data-hide-name"),qty:Number(document.getElementById("hideQty").value)||5});
      localStorage.setItem("rpos_hide_ex",JSON.stringify(hideEx));paintHide();return true;}}]);
    var hs=document.getElementById("hideSearch");
    hs.addEventListener("input",function(){var q=hs.value.trim();var hits=(S.products||[]).filter(function(p){return p.name.indexOf(q)>=0||String(p.barcode||"").indexOf(q)>=0;}).slice(0,8);
      document.getElementById("hideHits").innerHTML=hits.map(function(p){return '<button type="button" data-hide-pick="'+esc(p.id)+'" data-hide-name="'+esc(p.name)+'">'+esc(p.name)+'</button>';}).join("");
      document.querySelectorAll("[data-hide-pick]").forEach(function(b){b.onclick=function(){document.querySelectorAll("[data-hide-pick]").forEach(function(x){x.classList.remove("on");});b.classList.add("on");};});});
  };
  var saveBtn = document.getElementById("onSave");
  if(saveBtn) saveBtn.onclick = function(){
    var payload = { settings:{
      enabled: document.getElementById("onEnabled").value === "1",
      display_name: document.getElementById("onName").value.trim(),
      logo_url: document.getElementById("onLogo").value.trim(),
      cover_url: document.getElementById("onCover").value.trim(),
      phone: document.getElementById("onPhone").value.trim(),
      whatsapp: document.getElementById("onWa").value.trim(),
      min_order: parseMoney(document.getElementById("onMin").value),
      prep_minutes: Number(document.getElementById("onPrep").value) || 30,
      show_qty: document.getElementById("onQty").value === "1",
      closed_message: document.getElementById("onClosed").value.trim(),
      open_days: daySet,
      open_from: document.getElementById("onFrom").value || "",
      open_to: document.getElementById("onTo").value || "",
      slug: slugOf()
    }};
    requireManager("حفظ إعدادات المتجر — محتاج رقم سر المدير", function(){
      sbRpc("pos_online_hide_save",{p_token:S.sbToken,p_hide:Number(document.getElementById("onHideQty").value)||5,p_items:hideEx}).catch(function(){}); sbRpc("pos_online_settings_save", { p_token:S.sbToken, p_payload:payload }).then(function(r){
        D.cfg = r || D.cfg;
        toast("اتحفظت إعدادات المتجر");
        renderOnlinePanel();
      }).catch(function(e){ toast(e.message || "مش قادر أحفظ"); });
    });
  };

  var copyBtn = document.getElementById("onCopy");
  if(copyBtn) copyBtn.onclick = function(){
    var i = document.getElementById("onLink");
    if(!i) return;
    i.select();
    try{ document.execCommand("copy"); toast("اتنسخ اللينك"); }catch(e){ toast("انسخ اللينك من الخانة"); }
  };
  var openBtn = document.getElementById("onOpen");
  if(openBtn) openBtn.onclick = function(){ window.open(shopLink(), "_blank"); };

  function addRow(tblId, html){
    var tb = document.querySelector("#" + tblId + " tbody");
    if(!tb) return;
    tb.insertAdjacentHTML("beforeend", html);
    wireDeletes();
  }
  function wireDeletes(){
    host.querySelectorAll("[data-del]").forEach(function(b){
      b.onclick = function(){ var tr = b.closest("tr"); if(tr) tr.remove(); };
    });
  }
  wireDeletes();

  var za = document.getElementById("onZoneAdd");
  if(za) za.onclick = function(){ addRow("onZones", zoneRow({ name:"", fee:0, active:true })); };
  var pa = document.getElementById("onPayAdd");
  if(pa) pa.onclick = function(){ addRow("onPays", payRow({ label:"", kind:"cash", pos_method:"cash", enabled:true })); };
  var da = document.getElementById("onDrvAdd");
  if(da) da.onclick = function(){ addRow("onDrv", drvRow({ name:"", phone:"", active:true })); };

  var zs = document.getElementById("onZonesSave");
  if(zs) zs.onclick = function(){
    var rows = readTable("onZones", "z").filter(function(r){ return r.name; }).map(function(r){
      return { name:r.name, fee:parseMoney(r.fee), min_order: r.min_order ? parseMoney(r.min_order) : null,
               eta: r.eta ? Number(r.eta) : null, active: !!r.active };
    });
    requireManager("حفظ مناطق التوصيل — محتاج رقم سر المدير", function(){
      sbRpc("pos_online_zones_save", { p_token:S.sbToken, p_items:rows }).then(function(r){
        D.cfg = r || D.cfg; toast("اتحفظت المناطق"); renderOnlinePanel();
      }).catch(function(e){ toast(e.message || "مش قادر أحفظ"); });
    });
  };

  var ps = document.getElementById("onPaysSave");
  if(ps) ps.onclick = function(){
    var rows = readTable("onPays", "p").filter(function(r){ return r.label; });
    requireManager("حفظ طرق الدفع — محتاج رقم سر المدير", function(){
      sbRpc("pos_online_pay_save", { p_token:S.sbToken, p_items:rows }).then(function(r){
        D.cfg = r || D.cfg; toast("اتحفظت طرق الدفع"); renderOnlinePanel();
      }).catch(function(e){ toast(e.message || "مش قادر أحفظ"); });
    });
  };

  var itemsHost = document.getElementById("onItems");
  if(itemsHost){
    sbRpc("pos_online_items_get", { p_token:S.sbToken }).then(function(r){
      var list = (r && r.items) || [];
      function paint(filter){
        var q = String(filter||"").trim().toLowerCase();
        var shown = list.filter(function(it){ return !q || String(it.name).toLowerCase().indexOf(q) >= 0; });
        itemsHost.innerHTML = shown.length ? shown.map(function(it){
          return '<label style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid #f4f7f5;font-size:13.5px">' +
            '<input type="checkbox" data-item="' + it.id + '"' + (it.online_ok !== false ? " checked" : "") + ">" +
            "<span style=\"flex:1\">" + esc(it.name) + '</span>' +
            '<span style="color:#6b7a74;font-size:12px">' + money(it.price) + "</span></label>";
        }).join("") : '<p class="on-note">مفيش أصناف مطابقة.</p>';
      }
      paint("");
      var si = document.getElementById("onItemSearch");
      if(si) si.oninput = function(){ paint(si.value); };
      var cnt = document.getElementById("onItemsCount");
      if(cnt) cnt.textContent = list.length + " صنف";
    }).catch(function(){ itemsHost.innerHTML = '<p class="on-note">مش قادر أحمّل الأصناف.</p>'; });
  }

  var isv = document.getElementById("onItemsSave");
  if(isv) isv.onclick = function(){
    var rows = [];
    document.querySelectorAll("#onItems [data-item]").forEach(function(cb){
      rows.push({ id:cb.getAttribute("data-item"), online_ok: cb.checked });
    });
    if(!rows.length) return;
    requireManager("حفظ أصناف المتجر — محتاج رقم سر المدير", function(){
      sbRpc("pos_online_items_save", { p_token:S.sbToken, p_items:rows }).then(function(){
        toast("اتحفظت أصناف المتجر");
      }).catch(function(e){ toast(e.message || "مش قادر أحفظ"); });
    });
  };

  var ds = document.getElementById("onDrvSave");
  if(ds) ds.onclick = function(){
    var rows = readTable("onDrv", "d").filter(function(r){ return r.name; });
    requireManager("حفظ الطيارين — محتاج رقم سر المدير", function(){
      sbRpc("pos_online_drivers_save", { p_token:S.sbToken, p_items:rows }).then(function(r){
        D.cfg = r || D.cfg; D.drivers = (r && r.drivers) || []; toast("اتحفظ الطيارين"); renderOnlinePanel();
      }).catch(function(e){ toast(e.message || "مش قادر أحفظ"); });
    });
  };
}
