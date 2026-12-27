import { auditRecord, deviceId, deviceSnapshotGet, deviceSnapshotTake, deviceSnapshots, effectiveMode, exportDayCsv, exportFullData, exportFullJson, parseBackupFile, flushOutbox, isCloud, lastSnapshot, loadCustomers, loadProducts, outboxPut, probeConnection, refreshPending, sbRpc, serverBackupGet, serverBackupRestore, serverBackups, snapshotNow } from "../api.js";
import { refreshRememberStore, requireManager, setPinCancel } from "../auth.js";
import { APP_VERSION, S, featureOn, FEATURE_UPGRADE_MSG } from "../config.js";
import { dbAll, dbGet, dbPut, idbTx, metaSet } from "../db.js";
import { vatBp, vatMode } from "../money.js";
import { renderPrintPanel } from "../print.js";
import { renderAll } from "../router.js";
import { $, esc, fmtN, fmtP, genModal, isoDay, makeHash, parseScaleBarcode, toast, uid } from "../util.js";
import { renderCart } from "./cart.js";
import * as PM from "../paymethods.js";
import * as SPM from "../supplierpaymethods.js";
import { posDesign, renderPayButtons, setPosDesign } from "./cashier.js";
import { renderShiftChip } from "./shift.js";
import { renderOnlinePanel } from "./delivery.js";



/* ------------------- أقسام الإعدادات -------------------
   الشاشة متقسمة أقسام بتنقّل فوق، وكل قسم باين لوحده عشان ما يبقاش
   نزول طويل. الكروت الثابتة في index.html بتتنقل لقسمها أول مرة،
   واللوحات اللي بتترسم بالجافاسكربت بتتحط في قسمها بـ settingsHost. */
/* أي تعديل/حذف/تشغيل/إيقاف على حاجة موجودة بيحتاج رقم سر المدير الأول
   (force) حتى لو اللي داخل مدير. الإضافة الجديدة بس من غير رقم سر.
   onCancel بيرجّع الشاشة لحالتها لو المدير لغى إدخال الرقم. */
function gateEdit(note, cb, onCancel){
  if(onCancel) setPinCancel(onCancel);
  requireManager(note, cb, true);
}

var SETTINGS_SECTIONS = [
  { id:"design",   label:"التصميم" },
  { id:"store",    label:"المحل والفاتورة" },
  { id:"pay",      label:"طرق الدفع" },
  { id:"machines", label:"الماكينات والميزان" },
  { id:"backup",   label:"المزامنة والنسخة الاحتياطية" },
  { id:"online",   label:"الدليفري والأونلاين" },
  { id:"security", label:"أرقام سرية" },
  { id:"numbering", label:"الترقيم" },
  { id:"branches", label:"الفروع" },
  { id:"shortcuts", label:"اختصارات الأصناف" }
];
var _settingsSection = null;
function settingsHost(id){
  return $("setSec-" + id) || $("view-settings");
}
function showSettingsSection(id){
  if(!SETTINGS_SECTIONS.some(function(s){ return s.id === id; })) id = "store";
  _settingsSection = id;
  try{ localStorage.setItem("pos_settings_section", id); }catch(e){}
  SETTINGS_SECTIONS.forEach(function(s){
    var sec = $("setSec-" + s.id);
    if(sec) sec.classList.toggle("hidden", s.id !== id);
  });
  document.querySelectorAll(".settings-nav-btn").forEach(function(b){
    var on = b.getAttribute("data-setsec") === id;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
}
function ensureSettingsLayout(){
  var host = $("view-settings");
  if(!host || $("settingsNav")) return;
  var nav = document.createElement("div");
  nav.id = "settingsNav";
  nav.className = "settings-nav";
  nav.setAttribute("role", "group");
  nav.setAttribute("aria-label", "أقسام الإعدادات");
  nav.innerHTML = SETTINGS_SECTIONS.map(function(s){
    return '<button type="button" class="settings-nav-btn" data-setsec="'+s.id+'" aria-pressed="false">'+s.label+'</button>';
  }).join("");
  host.insertBefore(nav, host.firstChild);
  SETTINGS_SECTIONS.forEach(function(s){
    var sec = document.createElement("div");
    sec.id = "setSec-" + s.id;
    sec.className = "settings-section";
    host.appendChild(sec);
  });
  /* الكروت الثابتة: بتتعرف بالعنصر اللي جواها وتتنقل لقسمها */
  function moveCard(elId, secId){
    var el = $(elId);
    if(!el) return;
    var card = el.closest(".card") || el;
    settingsHost(secId).appendChild(card);
  }
  moveCard("stName", "store");       /* بيانات المحل والفاتورة */
  moveCard("pinUserId", "security"); /* أرقام سرية */
  moveCard("modeHint", "backup");    /* وضع التشغيل مع النسخة الاحتياطية */
  moveCard("backupBtn", "backup");   /* تنزيل نسخة + كود المشروع */
  nav.querySelectorAll(".settings-nav-btn").forEach(function(b){
    b.addEventListener("click", function(){ showSettingsSection(b.getAttribute("data-setsec")); });
  });
  var dcard = document.createElement("div");
  dcard.className = "card"; dcard.id = "designPickerCard";
  dcard.innerHTML = '<h3 style="margin-top:0">تصميم الشاشة</h3>'
    + '<p class="hint-line">التصميم الأول هو الافتراضي، وتقدر تبدّل للتاني في أي وقت — التبديل بيتحفظ على الجهاز ده بس ومش بيأثر على البيانات.</p>'
    + '<div class="design-picker" role="radiogroup" aria-label="اختيار التصميم">'
    + [["1","التصميم الأول","الشكل الأصلي — الافتراضي"],["2","التصميم التاني","لوحة منتجات غامقة وفاتورة فاتحة"]].map(function(o){
        return '<button type="button" class="design-opt" data-design="'+o[0]+'" role="radio"><b>'+o[1]+'</b><small>'+o[2]+'</small></button>';
      }).join("")
    + '</div>';
  settingsHost("design").appendChild(dcard);
  function paintDesignPicker(){
    dcard.querySelectorAll(".design-opt").forEach(function(b){
      var on = b.getAttribute("data-design") === posDesign();
      b.classList.toggle("active", on); b.setAttribute("aria-checked", on ? "true" : "false");
    });
  }
  dcard.querySelectorAll(".design-opt").forEach(function(b){
    b.addEventListener("click", function(){ setPosDesign(b.getAttribute("data-design")); paintDesignPicker(); toast("اتبدل التصميم"); });
  });
  paintDesignPicker();
  var ncard=document.createElement("div"); ncard.className="card"; ncard.id="numberingCard";
  ncard.innerHTML='<h3 style="margin-top:0">الترقيم</h3><p class="hint-line">بادئة كل نوع ترقيم للمحل ده، والتسلسل واحد على السيرفر لكل الأجهزة. الشكل: البادئة-التاريخ-الرقم.</p>'
    +[["sale","فواتير المبيعات","INV"],["purchase","فواتير المشتريات","PUR"],["return","المرتجعات","RET"],["shift","الورديات","JZ"],["stock","حركات المخزون","SM"],["delivery","أوردرات الدليفري","DLV"]].map(function(o){
      return '<div class="field" style="max-width:320px"><label>'+o[1]+'</label><input id="num_'+o[0]+'" maxlength="6" dir="ltr" placeholder="'+o[2]+'" style="text-transform:uppercase"></div>';}).join("")
    +'<button type="button" class="btn-green" id="numSave">حفظ الترقيم</button> <span class="mini" id="numPreview"></span>';
  settingsHost("numbering").appendChild(ncard);
  (async function(){ try{ var n=await sbRpc("pos_numbering_get",{p_token:S.sbToken});
    ["sale","purchase","return","shift","stock","delivery"].forEach(function(k){ if(n&&n[k]) $("num_"+k).value=n[k]; }); try{localStorage.setItem("pos_numbering",JSON.stringify(n||{}));}catch(e){}
  }catch(e){} })();
  ncard.querySelector("#numSave").addEventListener("click", async function(){
    var n={}; ["sale","purchase","return","shift","stock","delivery"].forEach(function(k){ n[k]=($("num_"+k).value||"").trim().toUpperCase(); });
    try{ await sbRpc("pos_numbering_save",{p_token:S.sbToken,p_numbering:n}); try{localStorage.setItem("pos_numbering",JSON.stringify(n));}catch(e){} toast("اتحفظ الترقيم للمحل ده"); }
    catch(e){ toast("مقدرناش نحفظ: "+(e.message||e)); }
  });
  var bcard=document.createElement("div"); bcard.className="card"; bcard.id="branchesCard";
  bcard.innerHTML='<h3 style="margin-top:0">الفروع</h3><div id="branchList">جاري التحميل…</div><button type="button" class="btn-green" id="branchAdd" style="margin-top:12px">+ فرع جديد</button>';
  settingsHost("branches").appendChild(bcard);
  var scard=document.createElement("div");scard.className="card";
  var scIds=[];try{scIds=JSON.parse(localStorage.getItem("pos_shortcuts_"+(S.user&&S.user.id||"all"))||"[]");}catch(e){}
  scard.innerHTML='<h3 style="margin-top:0">اختصارات الأصناف</h3><p class="hint-line">علّم على الأصناف اللي عايزها قدامك على طول في شاشة الكاشير. لو مفيش ولا صنف متعلم، كل الأصناف هتظهر زي دلوقتي.</p><input id="scSearch" placeholder="ابحث بالاسم أو الباركود" style="margin-bottom:10px"><div id="scList" style="max-height:420px;overflow:auto"></div>';
  settingsHost("shortcuts").appendChild(scard);
  function paintSc(){
    var q=($("scSearch").value||"").trim();
    var list=(S.products||[]).filter(function(p){return !q||p.name.indexOf(q)>=0||String(p.barcode||"").indexOf(q)>=0;});
    $("scList").innerHTML=list.map(function(p){return '<label style="display:flex;gap:8px;align-items:center;padding:8px;border-bottom:1px solid var(--line)"><input type="checkbox" data-sc="'+esc(p.id)+'" '+(scIds.indexOf(p.id)>=0?"checked":"")+' style="width:auto"><span>'+esc(p.name)+'</span></label>';}).join("")||'<div class="mini">مفيش أصناف.</div>';
    $("scList").querySelectorAll("[data-sc]").forEach(function(c){c.onchange=function(){var id=c.getAttribute("data-sc");if(c.checked&&scIds.indexOf(id)<0)scIds.push(id);if(!c.checked)scIds=scIds.filter(function(x){return x!==id;});try{localStorage.setItem("pos_shortcuts_"+(S.user&&S.user.id||"all"),JSON.stringify(scIds));}catch(e){} toast("اتحفظت الاختصارات");};});
  }
  $("scSearch").addEventListener("input",paintSc); paintSc();
  async function loadBranchList(){try{var r=await sbRpc("pos_branches",{p_token:S.sbToken});var list=(r&&r.branches)||[];
    $("branchList").innerHTML=list.length?'<table class="tbl"><thead><tr><th>الفرع</th><th>الكود</th><th></th></tr></thead><tbody>'+list.map(function(b){return '<tr><td><b>'+esc(b.name)+'</b></td><td>'+esc(b.code||"")+'</td><td>'+(b.is_current?"الحالي":"")+'</td></tr>';}).join("")+'</tbody></table>':"مفيش فروع";
   }catch(e){$("branchList").textContent="مقدرناش نجيب الفروع: "+(e.message||e);}}
  loadBranchList();
  bcard.querySelector("#branchAdd").addEventListener("click",function(){
    genModal("فرع جديد",'<div class="form-grid"><div class="field"><label>اسم الفرع</label><input id="brName"></div><div class="field"><label>كود الفرع</label><input id="brCode" dir="ltr"></div><div class="field"><label>العنوان</label><input id="brAddress"></div><div class="field"><label>التليفون</label><input id="brPhone"></div></div>',
    [{label:"حفظ",cls:"btn-green",cb:async function(){if(!$("brName").value.trim()){toast("اكتب اسم الفرع");return false;}
      try{await sbRpc("pos_branch_add",{p_token:S.sbToken,p_name:$("brName").value.trim(),p_code:$("brCode").value.trim(),p_address:$("brAddress").value.trim(),p_phone:$("brPhone").value.trim()});
       await loadBranchList();toast("اتضاف الفرع");return true;}catch(e){toast("مقدرناش نضيف: "+(e.message||e));return false;}}}]);
  });
  var saved = null;
  try{ saved = localStorage.getItem("pos_settings_section"); }catch(e){}
  showSettingsSection(_settingsSection || saved || "store");
}

/* ------------------- لوحة النسخ الاحتياطية ------------------- */

function _bkSize(n){
  n = Number(n||0);
  if(n >= 1048576) return (n/1048576).toFixed(1)+" م.ب";
  if(n >= 1024) return Math.round(n/1024)+" ك.ب";
  return n+" بايت";
}
function _bkDownload(name, text, mime){
  try{
    var b = new Blob([text], {type:(mime||"application/json")+";charset=utf-8"});
    var a = document.createElement("a");
    a.href = URL.createObjectURL(b); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function(){ try{ URL.revokeObjectURL(a.href); a.remove(); }catch(e){} }, 4000);
    return true;
  }catch(e){ return false; }
}

async function renderBackupPanel(){
  var host = settingsHost("backup");
  if(!host) return;
  var old = $("backupPanel");
  if(old) old.remove();
  var card = document.createElement("div");
  card.className = "card";
  card.id = "backupPanel";
  card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">النسخ الاحتياطية</h3>'
    + '<p class="hint-line">السيرفر بيعمل نسخة لكل محل مرة كل يوم بعد منتصف الليل من غير ما يكون فيه جهاز مفتوح، وبتفضل ٣٠ يوم. الجهاز كمان بيعمل نسخة كاملة أول ما تفتح المحل في يوم جديد. تقدر تنزّل أي نسخة وتفتحها للعرض بس من زرار «عرض نسخة احتياطية» فوق. استرجاع نسخة على السيرفر مش من الشاشة دي — بيتم من خلال إدارة النظام بس، عشان ما يتمسحش شغل اتعمل بعد يوم النسخة بالغلط.</p>'
    + '<div class="mini"><b>نسخ السيرفر</b><div id="bkSrv">…</div></div>'
    + '<div class="mini" style="margin-top:10px"><b>نسخ الجهاز</b><div id="bkDev">…</div></div>'
    + '<div class="toolbar" style="margin-top:10px">'
    + '<button class="btn-ghost btn-sm" id="bkDayBtn">تصدير فواتير اليوم (CSV)</button>'
    + '<button class="btn-ghost btn-sm" id="bkNowBtn">نسخة على الجهاز دلوقتي</button>'
    + '</div>';
  host.appendChild(card);

  var srvEl = $("bkSrv");
  async function fillServer(){
    if(!srvEl) return;
    if(!isCloud()){ srvEl.textContent = "نسخ السيرفر بتشتغل في وضع Supabase بس."; return; }
    var rows;
    try{ rows = await serverBackups(); }
    catch(e){ srvEl.textContent = "مش قادر أجيب نسخ السيرفر: " + String((e&&e.message)||e); return; }
    if(!rows.length){ srvEl.textContent = "مفيش نسخ على السيرفر لسه."; return; }
    srvEl.innerHTML = rows.map(function(b){
      var c = b.row_counts || {};
      return '<div class="toolbar" style="margin:6px 0" data-bk="'+esc(b.id)+'" data-day="'+esc(b.day)+'">'
        + '<b style="min-width:110px">'+esc(b.day)+'</b>'
        + '<span style="flex:1;font-size:12px;opacity:.85">'+_bkSize(b.bytes)+' · فواتير '+fmtN(c.sales||0)+' · أصناف '+fmtN(c.products||0)+' · عملاء '+fmtN(c.customers||0)+'</span>'
        + '<button class="btn-ghost btn-sm bkDl">تنزيل</button>'
        + '</div>';
    }).join("");
    srvEl.querySelectorAll(".bkDl").forEach(function(btn){
      btn.addEventListener("click", async function(){
        var wrap = btn.closest("[data-bk]"); if(!wrap) return;
        btn.disabled = true;
        try{
          var payload = await serverBackupGet(wrap.getAttribute("data-bk"));
          if(!payload) throw new Error("النسخة مش موجودة");
          _bkDownload("pos-server-backup-"+wrap.getAttribute("data-day")+".json", JSON.stringify(payload,null,1));
          toast("اتنزلت النسخة");
        }catch(e){ toast("مش قادر أنزّل: " + String((e&&e.message)||e)); }
        btn.disabled = false;
      });
    });
  }

  var devEl = $("bkDev");
  async function fillDevice(){
    if(!devEl) return;
    var rows;
    try{ rows = await deviceSnapshots(); }catch(e){ devEl.textContent = "مش قادر أقرأ نسخ الجهاز."; return; }
    if(!rows.length){ devEl.textContent = "مفيش نسخة على الجهاز لسه — بتتعمل أول ما تفتح المحل في يوم جديد."; return; }
    devEl.innerHTML = rows.map(function(b){
      var c = b.counts || {};
      return '<div class="toolbar" style="margin:6px 0" data-dev="'+esc(b.day)+'">'
        + '<b style="min-width:110px">'+esc(b.day)+'</b>'
        + '<span style="flex:1;font-size:12px;opacity:.85">'+_bkSize(b.bytes)+' · فواتير '+fmtN(c.sales||0)+' · أصناف '+fmtN(c.products||0)+'</span>'
        + '<button class="btn-ghost btn-sm devDl">تنزيل</button>'
        + '</div>';
    }).join("");
    devEl.querySelectorAll(".devDl").forEach(function(btn){
      btn.addEventListener("click", async function(){
        var wrap = btn.closest("[data-dev]"); if(!wrap) return;
        btn.disabled = true;
        try{
          var d = await deviceSnapshotGet(wrap.getAttribute("data-dev"));
          if(!d) throw new Error("النسخة مش موجودة");
          _bkDownload("pos-device-backup-"+wrap.getAttribute("data-dev")+".json", JSON.stringify(d,null,1));
          toast("اتنزلت نسخة الجهاز");
        }catch(e){ toast("مش قادر أنزّل: " + String((e&&e.message)||e)); }
        btn.disabled = false;
      });
    });
  }

  await fillServer();
  await fillDevice();
  var d = $("bkDayBtn"); if(d) d.addEventListener("click", async function(){ var ok = await exportDayCsv(); toast(ok ? "اتصدّر ملف فواتير اليوم" : "التصدير مش متاح في المتصفح ده"); });
  var n = $("bkNowBtn"); if(n) n.addEventListener("click", async function(){
    n.disabled = true;
    var r = await deviceSnapshotTake();
    n.disabled = false;
    toast(r ? "اتعملت نسخة على الجهاز" : "مش قادر أعمل نسخة على الجهاز");
    await fillDevice();
  });
}

/* ------------------- لوحة الماكينات ------------------- */

async function renderRegistersPanel(){
  var host = settingsHost("machines");
  if(!host) return;
  var old = $("regPanel");
  if(old) old.remove();
  var card = document.createElement("div");
  card.className = "card";
  card.id = "regPanel";
  card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">الماكينات</h3>'
    + '<p class="hint-line">الماكينة هي كرسي الكاشير: بنبدأ بماكينة واحدة، ولو احتجت كاشير تاني ضيف ماكينة جديدة باسمها من هنا. الجهاز الجديد بيختار ماكينة موجودة، ومفيش ماكينات بتتعمل لوحدها. رقم الفواتير لكل ماكينة في نطاقها (ماكينة 1 من ١٠٠١، ماكينة 2 من ٢٠٠١)، والاسم بيظهر في تقرير Z وعلى الإيصال.</p>'
    + '<div id="regList" class="mini">—</div>'
    + '<div class="toolbar" style="margin-top:10px"><input type="text" id="regNewName" placeholder="اسم الماكينة الجديدة (مثال: كاشير الباب)" maxlength="40" style="flex:1" /><button class="btn-primary btn-sm" id="regAdd">+ إضافة ماكينة</button></div>';
  host.appendChild(card);
  var el = $("regList");
  if(!el) return;
  if(!isCloud()){ el.textContent = "الماكينات بتتسجل في وضع Supabase بس."; return; }
  var r;
  try{ r = await sbRpc("pos_machines_list", { p_token:S.sbToken, p_device_id:deviceId() }); }
  catch(e){ el.textContent = "مش قادر أجيب الماكينات — لو لسة ما طبّقتش تحديث قاعدة البيانات بتاع الماكينات، طبّقه الأول. (" + String((e&&e.message)||e) + ")"; return; }
  var rows = (r && r.machines) || [];
  if(!rows.length){ el.textContent = "مفيش ماكينات لسه — ضيف أول ماكينة من تحت."; }
  else el.innerHTML = rows.map(function(x){
    var status = !x.active ? '<span class="mini" style="color:var(--red)">متوقفة</span>'
      : x.open_live ? '<span class="mini" style="color:var(--amber,#b7791f)">مفتوحة دلوقتي'+(x.is_mine?' (الجهاز ده)':'')+'</span>'
      : '<span class="mini">شغالة</span>';
    return '<div class="toolbar" style="margin:6px 0;flex-wrap:wrap" data-reg="'+esc(x.id)+'">'
      + '<b style="min-width:90px">ماكينة '+fmtN(x.number)+'</b>'
      + '<input type="text" class="regName" value="'+esc(x.name||"")+'" maxlength="40" style="flex:1;min-width:140px" />'
      + status
      + '<button class="btn-ghost btn-sm regSave">حفظ الاسم</button>'
      + (x.active
          ? '<button class="btn-ghost btn-sm regRemove">إزالة</button>'
          : '<button class="btn-ghost btn-sm regActivate">تشغيل تاني</button>')
      + '</div>';
  }).join("");
  var addBtn = $("regAdd");
  if(addBtn) addBtn.addEventListener("click", async function(){
    if(rows.length >= 1 && !featureOn("multi_machine")){ toast(FEATURE_UPGRADE_MSG); return; }
    var nm = $("regNewName").value.trim();
    if(!nm){ toast("اكتب اسم الماكينة الجديدة"); return; }
    addBtn.disabled = true;
    try{ await sbRpc("pos_machine_add", { p_token:S.sbToken, p_name:nm }); toast("اتضافت الماكينة"); await renderRegistersPanel(); }
    catch(e){ toast("مش قادر أضيف: " + String((e&&e.message)||e)); }
    addBtn.disabled = false;
  });
  el.querySelectorAll(".regSave").forEach(function(b){
    b.addEventListener("click", function(){
      var wrap = b.closest("[data-reg]"); if(!wrap) return;
      var nm = wrap.querySelector(".regName").value.trim();
      var regId = wrap.getAttribute("data-reg");
      if(!nm){ toast("اكتب اسم الماكينة"); return; }
      gateEdit("تعديل اسم ماكينة — محتاج رقم سر المدير", async function(){
        b.disabled = true;
        try{ await sbRpc("pos_register_rename", { p_token:S.sbToken, p_register_id:regId, p_name:nm }); toast("اتحفظ اسم الماكينة"); await renderRegistersPanel(); }
        catch(e){ toast("مش قادر أحفظ: " + String((e&&e.message)||e)); }
        b.disabled = false;
      });
    });
  });
  el.querySelectorAll(".regRemove").forEach(function(b){
    b.addEventListener("click", function(){
      var wrap = b.closest("[data-reg]"); if(!wrap) return;
      var regId = wrap.getAttribute("data-reg");
      gateEdit("إزالة ماكينة — محتاج رقم سر المدير", async function(){
        if(!confirm("تشيل الماكينة دي؟ لو ليها فواتير قديمة هتتوقف بس ومش هتتمسح، عشان التقارير والإيصالات القديمة تفضل سليمة.")) return;
        b.disabled = true;
        try{
          var res = await sbRpc("pos_machine_remove", { p_token:S.sbToken, p_register_id:regId });
          toast(res && res.mode === "disabled" ? "الماكينة اتوقفت (ليها تاريخ فواتير فما اتمسحتش)" : "الماكينة اتشالت");
          await renderRegistersPanel();
        }catch(e){ toast("مش قادر أشيل: " + String((e&&e.message)||e)); }
        b.disabled = false;
      });
    });
  });
  el.querySelectorAll(".regActivate").forEach(function(b){
    b.addEventListener("click", function(){
      var wrap = b.closest("[data-reg]"); if(!wrap) return;
      var regId = wrap.getAttribute("data-reg");
      gateEdit("تشغيل ماكينة تاني — محتاج رقم سر المدير", async function(){
        b.disabled = true;
        try{ await sbRpc("pos_machine_activate", { p_token:S.sbToken, p_register_id:regId }); toast("الماكينة اشتغلت تاني"); await renderRegistersPanel(); }
        catch(e){ toast("مش قادر أشغّل: " + String((e&&e.message)||e)); }
        b.disabled = false;
      });
    });
  });
}

/* ------------------- لوحة باركود الميزان ------------------- */

/* إعدادات ملصق الميزان بتتحفظ على الجهاز ده مع cfg (زي رابط Supabase)،
   لأن كل ميزان بيطبع بصيغته. الكاشير بيقراها من S.cfg على طول. */
function renderScalePanel(){
  var host = settingsHost("machines");
  if(!host) return;
  var old = $("scalePanel");
  if(old) old.remove();
  var cfg = S.cfg || {};
  var enabled = cfg.scale_enabled !== false;
  var prefix = String(cfg.scale_prefix || "2");
  var format = cfg.scale_format === "price" ? "price" : "weight";
  var itemDigits = Number(cfg.scale_item_digits) || 5;
  var card = document.createElement("div");
  card.className = "card";
  card.id = "scalePanel";
  card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">باركود الميزان</h3>'
    + '<p class="hint-line">لو الميزان بيطبع ملصق باركود جواه كود الصنف والوزن أو السعر، الكاشير بيقراه ويضيف الصنف بالكمية الموزونة على طول. كوّد أصناف الميزان بكود الصنف اللي الميزان بيطبعه (في خانة الباركود أو كود الصنف)، وبسعر بيع الكيلو. الباركود العادي اللي متسجل زي ما هو ليه الأولوية دايماً.</p>'
    + '<label style="display:flex;align-items:center;gap:8px;margin:8px 0"><input type="checkbox" id="scEnabled"'+(enabled?" checked":"")+' /> تفعيل قراءة باركود الميزان</label>'
    + '<div class="form-grid">'
    + '<div><label for="scPrefix">بادئة الميزان (رقم أو رقمين)</label><input id="scPrefix" dir="ltr" style="text-align:left" maxlength="2" inputmode="numeric" value="'+esc(prefix)+'" /></div>'
    + '<div><label for="scFormat">القيمة اللي في الملصق</label><select id="scFormat">'
    + '<option value="weight"'+(format==="weight"?" selected":"")+'>الوزن بالجرام</option>'
    + '<option value="price"'+(format==="price"?" selected":"")+'>السعر الإجمالي</option>'
    + '</select></div>'
    + '<div><label for="scItemDigits">عدد أرقام كود الصنف</label><input id="scItemDigits" dir="ltr" style="text-align:left" type="number" min="1" max="10" step="1" value="'+esc(itemDigits)+'" /></div>'
    + '</div>'
    + '<p class="hint-line" id="scExample"></p>'
    + '<div class="toolbar" style="margin-top:10px"><button type="button" class="btn-green btn-sm" id="scSaveBtn">حفظ إعدادات الميزان</button></div>';
  host.appendChild(card);

  function readForm(){
    return {
      scale_enabled: $("scEnabled").checked,
      scale_prefix: $("scPrefix").value.trim(),
      scale_format: $("scFormat").value,
      scale_item_digits: Number($("scItemDigits").value)
    };
  }
  function drawExample(){
    var c = readForm();
    var el = $("scExample");
    if(!el) return;
    var vd = 13 - c.scale_prefix.length - c.scale_item_digits - 1;
    if(!/^\d{1,2}$/.test(c.scale_prefix) || !(c.scale_item_digits>=1) || vd<1){
      el.textContent = "راجع البادئة وعدد أرقام كود الصنف — لازم يفضل مكان للقيمة ورقم التحقق في الـ١٣ رقم.";
      return;
    }
    var item = ("00123").slice(-c.scale_item_digits).padStart(c.scale_item_digits, "0");
    var val = (c.scale_format==="price" ? "1250" : "1250").padStart(vd, "0").slice(-vd);
    var sample = c.scale_prefix + item + val + "0";
    var p = parseScaleBarcode(sample, Object.assign({}, c, { scale_enabled:true }));
    el.innerHTML = 'مثال: ملصق <b dir="ltr" style="font-family:monospace">'+esc(sample)+'</b> هيتقرا صنف كوده <b dir="ltr" style="font-family:monospace">'+esc(item)+'</b> '
      + (p && p.kind==="price" ? 'بسعر إجمالي '+(p.amount/100).toLocaleString("ar-EG-u-nu-latn",{minimumFractionDigits:2})+' ج، والكمية بتتحسب من سعر بيع الكيلو.'
                                : 'بوزن '+(p ? p.qty.toLocaleString("ar-EG-u-nu-latn",{maximumFractionDigits:3}) : "—")+' كجم.')
      + ' القيمة ' + vd + ' أرقام، وآخر رقم رقم تحقق.';
  }
  ["scEnabled","scPrefix","scFormat","scItemDigits"].forEach(function(id){
    var el = $(id);
    if(el){ el.addEventListener("input", drawExample); el.addEventListener("change", drawExample); }
  });
  drawExample();

  $("scSaveBtn").addEventListener("click", async function(){
    var c = readForm();
    if(!/^\d{1,2}$/.test(c.scale_prefix)){ toast("بادئة الميزان لازم رقم أو رقمين."); return; }
    if(!isFinite(c.scale_item_digits) || Math.floor(c.scale_item_digits)!==c.scale_item_digits || c.scale_item_digits<1
       || 13 - c.scale_prefix.length - c.scale_item_digits - 1 < 1){
      toast("عدد أرقام كود الصنف مش مظبوط — لازم يفضل مكان للقيمة ورقم التحقق.");
      return;
    }
    gateEdit("حفظ إعدادات الميزان — محتاج رقم سر المدير", async function(){
      Object.assign(S.cfg, c);
      await metaSet("cfg", S.cfg);
      toast("اتحفظت إعدادات باركود الميزان.");
    }, function(){ renderScalePanel(); });
  });
}

/* ===================== الإعدادات ===================== */


/* ------------------- شعار المحل -------------------
   الشعار بيتحفظ في سجل المحل نفسه (logo) فبيتزامن مع باقي بيانات
   المحل على السيرفر وبيوصل لكل الأجهزة، وبيتطبع فوق الفاتورة.
   الصورة بتتصغّر في المتصفح قبل الحفظ: أقصى ٤٠٠×٤٠٠ وحوالي ١٨٠ ك.ب. */
var LOGO_MAX_DIM = 400, LOGO_MAX_BYTES = 180 * 1024, LOGO_MAX_INPUT = 8 * 1024 * 1024;

async function saveStoreRecord(rec){
  await dbPut("stores", rec);
  S.store = rec;
  refreshRememberStore();
  if(isCloud()) await idbTx(["outbox"],"readwrite", function(t){ outboxPut(t,"store",Object.assign({},rec,{user_name:S.user?S.user.name:""}),rec.id); });
  $("sideStoreName").textContent = rec.name;
  renderCart(); renderShiftChip();
  await refreshPending(); flushOutbox(true);
}

function logoDataUrl(img){
  var scale = Math.min(1, LOGO_MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
  var w = Math.max(1, Math.round(img.naturalWidth * scale));
  var h = Math.max(1, Math.round(img.naturalHeight * scale));
  for(var attempt = 0; attempt < 4; attempt++){
    var cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    var g = cv.getContext("2d");
    g.drawImage(img, 0, 0, w, h);
    var png = cv.toDataURL("image/png");
    if(png.length <= LOGO_MAX_BYTES * 4 / 3) return png;
    var g2 = cv.getContext("2d");
    g2.globalCompositeOperation = "destination-over";
    g2.fillStyle = "#fff"; g2.fillRect(0, 0, w, h);
    var jpg = cv.toDataURL("image/jpeg", attempt === 0 ? 0.85 : 0.7);
    if(jpg.length <= LOGO_MAX_BYTES * 4 / 3) return jpg;
    w = Math.max(1, Math.round(w * 0.75)); h = Math.max(1, Math.round(h * 0.75));
  }
  return null;
}

function renderLogoPanel(){
  var host = settingsHost("store");
  if(!host) return;
  var old = $("logoPanel");
  if(old) old.remove();
  if(!(S.user && S.user.role === "manager")) return;   /* تعديل بيانات المحل للمدير بس */
  var card = document.createElement("div");
  card.className = "card";
  card.id = "logoPanel";
  card.style.marginBottom = "16px";
  var logo = S.store.logo || "";
  card.innerHTML = '<h3 style="margin-top:0">شعار المحل</h3>'
    + '<p class="hint-line">الشعار بيظهر فوق الفاتورة المطبوعة، وبيتحفظ مع بيانات المحل فبيوصل لكل الأجهزة. الصورة بتتصغّر تلقائياً قبل الحفظ.</p>'
    + (logo
        ? '<div style="text-align:center;padding:8px;background:#fff;border:1px solid var(--line);border-radius:8px;margin-bottom:10px"><img src="'+esc(logo)+'" alt="شعار المحل" style="height:80px;width:auto;max-width:80%;object-fit:contain" /></div>'
        : '<p class="hint-line">مفيش شعار محفوظ لسه.</p>')
    + '<div class="toolbar">'
    + '<label class="btn-ghost btn-sm" style="cursor:pointer">'+(logo ? "تغيير الشعار" : "رفع شعار")
    + '<input type="file" id="logoFile" accept="image/*" style="display:none" /></label>'
    + (logo ? '<button type="button" class="btn-ghost btn-sm" id="logoRemoveBtn">حذف الشعار</button>' : '')
    + '</div>';
  host.appendChild(card);
  $("logoFile").addEventListener("change", function(){
    var f = this.files && this.files[0];
    this.value = "";
    if(!f) return;
    /* أول رفع شعار = إضافة من غير رقم سر، تغيير شعار موجود = تعديل برقم سر المدير */
    if(logo) gateEdit("تغيير شعار المحل — محتاج رقم سر المدير", function(){ applyLogo(f); });
    else applyLogo(f);
  });
  async function applyLogo(f){
    if(!/^image\//.test(f.type || "")){ toast("الملف ده مش صورة — اختار صورة الشعار."); return; }
    if(f.size > LOGO_MAX_INPUT){ toast("الصورة كبيرة أوي — اختار صورة أصغر من ٨ ميجا."); return; }
    var url = URL.createObjectURL(f);
    try{
      var img = await new Promise(function(res, rej){
        var i = new Image();
        i.onload = function(){ res(i); };
        i.onerror = function(){ rej(new Error("bad")); };
        i.src = url;
      });
      var data = logoDataUrl(img);
      if(!data){ toast("مش قادر أصغّر الصورة دي — جرّب صورة أبسط أو أصغر."); return; }
      await saveStoreRecord(Object.assign({}, S.store, { logo:data }));
      renderLogoPanel();
  renderInvoiceShowToggles();
      toast("اتحفظ شعار المحل وهيتطبع فوق الفاتورة.");
    }catch(e){
      toast("مش قادر أقرأ الصورة دي — جرّب صورة تانية.");
    }finally{
      URL.revokeObjectURL(url);
    }
  }
  var rm = $("logoRemoveBtn");
  if(rm) rm.addEventListener("click", function(){
    gateEdit("حذف شعار المحل — محتاج رقم سر المدير", async function(){
      await saveStoreRecord(Object.assign({}, S.store, { logo:"" }));
      renderLogoPanel();
      toast("اتحذف شعار المحل.");
    });
  });
}


/* إظهار/إخفاء عناصر الفاتورة */
var INV_SHOW_EXTRA = [["logo","الشعار"],["invoice_no","رقم الفاتورة"],["date","التاريخ"],["time","الوقت"],["cashier","اسم الكاشير"],["subtotal","الإجمالي الفرعي"],["pay_method","طريقة الدفع"],["customer","اسم العميل"],["thanks","رسالة الشكر"]];
function invShowState(){
  if(!S._invShow) S._invShow = Object.assign({}, (S.store && S.store.invoice_show) || {});
  return S._invShow;
}
function paintInvShow(){
  var st = invShowState();
  document.querySelectorAll("[data-inv-show]").forEach(function(b){
    var on = st[b.getAttribute("data-inv-show")] !== false;
    b.classList.toggle("off", !on);
    b.textContent = on ? "👁" : "🚫";
    b.title = on ? "ظاهر في الفاتورة — دوس للإخفاء" : "مخفي من الفاتورة — دوس للإظهار";
  });
}
function renderInvoiceShowToggles(){
  S._invShow = Object.assign({}, (S.store && S.store.invoice_show) || {});
  var host = $("invShowExtra");
  if(host){
    host.innerHTML = '<p class="hint-line" style="margin:0 0 8px">عناصر تانية في الفاتورة — 👁 ظاهر، 🚫 مخفي:</p><div style="display:flex;flex-wrap:wrap;gap:8px">'
      + INV_SHOW_EXTRA.map(function(x){ return '<span class="inv-chip">'+x[1]+' <button type="button" class="eye-btn" data-inv-show="'+x[0]+'">👁</button></span>'; }).join("")
      + '</div>'
      + '<label style="display:flex;align-items:center;gap:8px;margin-top:12px;font-weight:700;cursor:pointer">'
      + '<input type="checkbox" id="prepInvoiceToggle"' + (S._invShow.prep_invoice === true ? ' checked' : '') + '>'
      + 'طباعة فاتورة تجهيز — لو مفعّلة هيظهر زرار «طباعة فاتورة تجهيز» تحت كل أوردر في أوردرات الدليفري</label>'
      + '<p class="hint-line" style="margin:4px 0 0">فاتورة التجهيز فيها الأصناف والكميات وبيانات العميل من غير أسعار، للي بيجهز الأوردر. بتتحفظ مع زرار «حفظ بيانات المحل».</p>';
    var pt = document.getElementById("prepInvoiceToggle");
    if(pt) pt.onchange = function(){ invShowState().prep_invoice = pt.checked; };
  }
  paintInvShow();
}
document.addEventListener("click", function(e){
  var b = e.target.closest ? e.target.closest("[data-inv-show]") : null;
  if(!b) return;
  var st = invShowState(), k = b.getAttribute("data-inv-show");
  st[k] = st[k] === false ? true : false;
  paintInvShow();
});

/* وضع التشغيل الفعلي: بيتحدد تلقائيًا من الاتصال الحقيقي بالسيرفر وحالة
   طابور المزامنة، وبيتحدث مع كل تغيير (نت قطع/رجع، مزامنة خلصت/بدأت) */
function paintMode(){
  var m = effectiveMode();
  var syncBtn = $("modeSyncBtn"), localBtn = $("modeLocalBtn"), st = $("modeAutoStatus");
  if(syncBtn) syncBtn.classList.toggle("active", m==="sync" || m==="syncing");
  if(localBtn) localBtn.classList.toggle("active", m!=="sync" && m!=="syncing");
  if(st){
    var pend = S.pending||0;
    if(m==="sync") st.innerHTML = "☁️ <b>وضع المزامنة</b> — متصل بالسيرفر وكل العمليات متزامنة ✓";
    else if(m==="syncing") st.innerHTML = "☁️ <b>وضع المزامنة</b> — متصل بالسيرفر، ولسه فيه " + fmtN(pend) + " عملية بتتزامن…";
    else if(m==="local-offline") st.innerHTML = "💾 <b>الوضع المحلي</b> — مفيش اتصال بالسيرفر دلوقتي، الشغل بيتحفظ على الجهاز" + (pend ? " وفيه " + fmtN(pend) + " عملية مستنية" : "") + ". أول ما النت يرجع هيتحول لوضع المزامنة ويزامن لوحده.";
    else if(m==="local-manual") st.innerHTML = "💾 <b>الوضع المحلي</b> — المزامنة موقوفة يدويًا من هنا" + (pend ? "، وفيه " + fmtN(pend) + " عملية مستنية" : "") + ". دوس «وضع المزامنة» عشان ترجعها.";
    else st.innerHTML = "💾 <b>الوضع المحلي</b> — المحل ده مش مربوط بسيرفر، كل البيانات على الجهاز ده بس.";
    st.className = "notice" + (m==="sync" ? " ok" : (m==="syncing" ? "" : " bad"));
  }
  if($("modeHint")) $("modeHint").textContent = S.mode==="supabase"
    ? "البيانات بتتكتب على الجهاز الأول عشان البيع ما يقفش لو النت قطع، وبعدين بتتزامن مع السيرفر. أي عملية لسه ما وصلتش بتفضل في طابور المزامنة وبتظهر في الشريط اللي فوق."
    : "المحل ده في الوضع المحلي أصلًا: كل حاجة في قاعدة بيانات المتصفح على الجهاز ده، ومفيش بيانات بتخرج منه. للربط بسيرفر املأ بيانات الاتصال تحت.";
}
window.addEventListener("pos-sync-mode", function(){ paintMode(); });

function renderSettings(){
  ensureSettingsLayout();
  paintMode();
  probeConnection().then(function(){ paintMode(); });
  $("sbBox").classList.toggle("hidden", S.mode!=="supabase");
  $("sbUrl").value = S.cfg.sb_url||"";
  $("sbKey").value = S.cfg.sb_key||"";
  var st = S.store;
  $("stName").value = st.name||""; $("stPhone").value = st.phone||""; $("stAddress").value = st.address||"";
  $("stTax").value = st.tax_reg_no||""; $("stRegister").value = st.register_id||"1";
  $("stVat").value = (vatBp()/100); $("stVatMode").value = vatMode();
  $("stQr").value = st.qr_payload||"";
  $("stLoyaltyEarn").value = ((st.loyalty_earn_per||0)/100);
  $("stLoyaltyValue").value = ((st.loyalty_point_value||0)/100);
  $("pinUserId").innerHTML = S.users.map(function(u){ return '<option value="'+esc(u.id)+'">'+esc(u.name)+' — '+(u.role==="manager"?"مدير":"كاشير")+'</option>'; }).join("");
  if($("buildStamp")) $("buildStamp").innerHTML = 'إصدار <span class="ver" dir="ltr">' + APP_VERSION + "</span>";
  $("sbStatus").innerHTML = isCloud() ? '<div class="notice ok">مربوط بـ '+esc(S.cfg.sb_url)+'</div>' : "";
  renderLogoPanel();
  renderPrintPanel();
  renderScalePanel();
  renderBackupPanel();
  renderRegistersPanel().catch(function(){});
  renderPayMethodsPanel().then(function(){ return renderSupplierPayMethodsPanel(); }).catch(function(){});
  var _onBtn = document.querySelector('.settings-nav-btn[data-setsec="online"]');
  if(_onBtn) _onBtn.classList.toggle("hidden", !featureOn("online_delivery"));
  if(featureOn("online_delivery")) renderOnlinePanel();
  else if($("setSec-online")) $("setSec-online").innerHTML = "";
}

/* زرارين الوضع: «المزامنة» بيرجع المزامنة ويزامن دلوقتي، و«المحلي» بيوقف
   المزامنة يدويًا لحد ما ترجعها أو تقفل وتفتح (الفتح بيحدد الوضع تلقائيًا).
   لو المحل محلي أصلًا من غير سيرفر، التبديل للمزامنة بيحتاج رقم المدير
   وبيانات اتصال السيرفر اللي تحت. */
if($("modeSyncBtn")) $("modeSyncBtn").addEventListener("click", function(){
  if(S.mode!=="supabase"){
    gateEdit("التحويل لوضع المزامنة — محتاج رقم سر المدير", async function(){
      S.mode = "supabase"; S.syncPaused = false;
      await metaSet("mode", S.mode);
      renderSettings();
      var ok = await probeConnection();
      paintMode();
      if(ok){ flushOutbox(false); } else toast("لسه مفيش اتصال بالسيرفر — اتأكد من بيانات الاتصال تحت والنت، وهيفضل محلي لحد ما يوصل.");
    });
    return;
  }
  S.syncPaused = false;
  paintMode();
  probeConnection().then(function(ok){
    paintMode();
    if(ok) flushOutbox(false);
    else toast("مفيش اتصال بالسيرفر دلوقتي — هيفضل في الوضع المحلي ويزامن أول ما النت يرجع.");
  });
});
if($("modeLocalBtn")) $("modeLocalBtn").addEventListener("click", function(){
  if(S.mode!=="supabase"){ paintMode(); return; }
  if(S.syncPaused){ paintMode(); return; }
  gateEdit("إيقاف المزامنة والتحويل للوضع المحلي — محتاج رقم سر المدير", async function(){
    S.syncPaused = true;
    await refreshPending();
    paintMode();
    toast("المزامنة وقفت — الشغل بيتحفظ على الجهاز بس لحد ما ترجع وضع المزامنة أو تقفل وتفتح.");
  });
});
if($("modeSyncNowBtn")) $("modeSyncNowBtn").addEventListener("click", function(){
  S.syncPaused = false;
  probeConnection().then(function(ok){
    paintMode();
    if(ok) flushOutbox(false);
    else toast("مفيش اتصال بالسيرفر دلوقتي — العمليات محفوظة على الجهاز وهتتزامن أول ما النت يرجع.");
  });
});
/* عمل نسخة كاملة: برقم سر المدير الأول، وبعدين اختيار حمايتها برقم سري
   من اختيار صاحب المحل (مش رقم المدير) أو من غير رقم سري */
if($("fullDataBtn")) $("fullDataBtn").addEventListener("click", function(){
  gateEdit("عمل نسخة كاملة من بيانات المحل — محتاج رقم سر المدير", function(){
    genModal("عمل نسخة كاملة من البيانات",
      '<p class="hint-line">النسخة فيها كل بيانات المحل على الجهاز ده: الأصناف والعملاء والفواتير والورديات وحركات الخزنة وطابور المزامنة. من غير كلمات سر دخول ولا أرقام سرية للمستخدمين.</p>'
      + '<label style="display:block;margin:10px 0"><input type="radio" name="bkProtect" value="yes" checked /> 🔒 برقم سري من اختياري (الملف يتشفر، ومحدش يقدر يفتحه أو يسترجعه من غير الرقم)</label>'
      + '<label style="display:block;margin:10px 0"><input type="radio" name="bkProtect" value="no" /> من غير رقم سري (أي حد معاه الملف يقدر يقرأ البيانات)</label>'
      + '<div id="bkPassBox">'
      + '<div class="form-grid"><div><label for="bkPass">الرقم السري للنسخة</label><input id="bkPass" type="password" autocomplete="new-password" /></div>'
      + '<div><label for="bkPass2">تأكيد الرقم السري</label><input id="bkPass2" type="password" autocomplete="new-password" /></div></div>'
      + '<p class="hint-line" style="color:var(--red)">الرقم ده مش رقم المدير ومش بيتحفظ في أي حتة. لو ضاع، النسخة دي مش هتتفتح تاني أبدًا — احفظه في مكان أمان بره الجهاز.</p>'
      + '</div>'
      + '<div class="notice bad hidden" id="bkErr" style="margin-top:8px"></div>',
      [{ label:"تنزيل النسخة", cls:"btn-green", cb:async function(){
        var protect = (document.querySelector('input[name="bkProtect"]:checked')||{}).value === "yes";
        var err = $("bkErr");
        function fail(msg){ err.textContent = msg; err.classList.remove("hidden"); return false; }
        var password = null;
        if(protect){
          password = $("bkPass").value;
          if(!password || password.length < 4) return fail("الرقم السري لازم 4 حروف أو أرقام على الأقل، والأحسن أطول من كده.");
          if(password !== $("bkPass2").value) return fail("الرقم السري وتأكيده مش زي بعض.");
        }
        try{
          var ok = await exportFullData(password);
          if(!ok) return fail("تنزيل النسخة مش متاح في المتصفح ده.");
          toast(protect ? "اتنزلت نسخة كاملة مشفرة برقمك السري — احفظ الرقم في مكان أمان." : "اتنزلت نسخة كاملة من غير رقم سري — خلي بالك، أي حد معاه الملف يقدر يقرأه.");
          return true;
        }catch(e){ return fail(e.message || String(e)); }
      }}]);
    document.querySelectorAll('input[name="bkProtect"]').forEach(function(r){
      r.addEventListener("change", function(){
        $("bkPassBox").classList.toggle("hidden", r.value!=="yes" || !r.checked);
      });
    });
  });
});

/* عرض نسخة: برقم سر المدير الأول، وبعدين اختيار الملف، ولو النسخة
   محمية بيطلب رقمها السري، وبعدين تتفتح للقراءة بس */
/* عرض نسخة احتياطية للقراءة بس: بتتفتح في شاشة كاملة فوق الكاشير،
   من غير ما تلمس بيانات الجهاز ولا السيرفر ولا المزامنة. الإغلاق
   بيرجعك لشغلك زي ما كان بالظبط. الاسترجاع الفعلي على السيرفر
   بيتم من خلال إدارة النظام بس، مش من الشاشة دي. */
function openBackupViewer(data){
  var old = $("bkViewer"); if(old) old.remove();
  var sales = (data.sales||[]).slice().sort(function(a,b){ return String(b.created_at||"")<String(a.created_at||"")?-1:1; });
  var itemsBySale = {};
  (data.sale_items||[]).forEach(function(i){ (itemsBySale[i.sale_id]=itemsBySale[i.sale_id]||[]).push(i); });
  var when = data.exported_at ? new Date(data.exported_at).toLocaleString("ar-EG") : "غير معروف";
  var storeName = (data.store && (data.store.name || data.store.code)) || "—";
  var salesTotal = sales.reduce(function(a,x){ return a + (x.type==="return" ? -1 : 1) * (Number(x.total)||0); }, 0);
  var tabs = [["summary","الملخص"],["sales","الفواتير"],["products","الأصناف"],["customers","العملاء"],["shifts","الورديات"],["outbox","عمليات مستنية"]];
  var cur = "summary", q = "";
  var box = document.createElement("div");
  box.id = "bkViewer";
  box.setAttribute("role","dialog");
  box.style.cssText = "position:fixed;inset:0;z-index:9999;background:var(--bg,#fff);color:var(--text,#111);overflow:auto;padding:14px";
  box.innerHTML =
    '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">'
    + '<h3 style="margin:0;flex:1">👁 عرض نسخة احتياطية — قراءة فقط</h3>'
    + '<button type="button" class="btn-red btn-sm" id="bkViewClose">✕ إغلاق العرض</button></div>'
    + '<div class="notice" style="margin:10px 0">دي بيانات نسخة محل <b>'+esc(storeName)+'</b>'
    + (data.store && data.store.code ? ' ('+esc(data.store.code)+')' : '')
    + ' زي ما كانت وقت عملها: <b>'+esc(when)+'</b>. بيانات الجهاز والسيرفر الحالية مش متأثرة، ومفيش أي تعديل أو استرجاع من الشاشة دي.</div>'
    + '<div class="tabs" id="bkViewTabs">' + tabs.map(function(t){
        return '<button type="button" class="tab" data-bktab="'+t[0]+'">'+t[1]+'</button>';
      }).join("") + '</div>'
    + '<div class="form-grid" style="margin:10px 0"><div class="full"><input id="bkViewSearch" type="search" placeholder="ابحث برقم فاتورة أو اسم عميل أو صنف أو باركود…" autocomplete="off" /></div></div>'
    + '<div id="bkViewBody"></div>';
  document.body.appendChild(box);
  function match(txt){ return !q || String(txt||"").toLowerCase().indexOf(q) >= 0; }
  function listNote(total, shown){
    return total>shown ? '<p class="hint-line">ظاهر أول '+fmtN(shown)+' من '+fmtN(total)+' — ضيّق البحث عشان توصل للي عايزه.</p>' : '';
  }
  function render(){
    box.querySelectorAll("[data-bktab]").forEach(function(b){
      b.classList.toggle("active", b.getAttribute("data-bktab")===cur);
    });
    var body = $("bkViewBody"), html = "";
    if(cur==="summary"){
      var c = data.counts || {};
      function n(k){ return fmtN(c[k]!==undefined ? c[k] : (Array.isArray(data[k]) ? data[k].length : 0)); }
      html = '<div class="notice">الأصناف: <b>'+n("products")+'</b> · العملاء: <b>'+n("customers")+'</b>'
        + ' · الفواتير: <b>'+n("sales")+'</b> بإجمالي <b>'+fmtP(salesTotal)+'</b>'
        + ' · الورديات: <b>'+n("shifts")+'</b> · عمليات كانت مستنية مزامنة وقت النسخة: <b>'+n("outbox")+'</b></div>'
        + '<p class="hint-line">اختار تبويب من فوق عشان تشوف التفاصيل، وابحث برقم الفاتورة أو اسم العميل. دوس على أي فاتورة عشان تشوف بنودها.</p>';
    } else if(cur==="sales"){
      var rows = sales.filter(function(x){
        return match(x.invoice_no) || match(x.customer_name) || match(x.cashier_name);
      });
      html = listNote(rows.length, Math.min(rows.length,200)) + rows.slice(0,200).map(function(x){
        var items = itemsBySale[x.id] || [];
        return '<div class="card" style="margin-bottom:8px"><button type="button" class="btn-ghost btn-sm bkInv" data-inv="'+esc(x.id)+'" style="width:100%;text-align:right">'
          + '<b>فاتورة '+fmtN(x.invoice_no||0)+'</b>' + (x.type==="return"?' (مرتجع)':'') + (x.void?' (ملغاة)':'')
          + ' · '+esc(String(x.created_at||"").replace("T"," ").slice(0,16))
          + ' · العميل: '+esc(x.customer_name||"—") + (x.cashier_name?' · الكاشير: '+esc(x.cashier_name):'')
          + ' · <b>'+fmtP(x.total||0)+'</b></button>'
          + '<div class="hidden bkInvBody" id="bkInv-'+esc(x.id)+'" style="margin-top:8px">'
          + (items.length ? items.map(function(i){
              return '<div class="mini">'+esc(i.name||"صنف")+' × '+fmtN((Number(i.milli)||0)/1000)
                + ' بسعر '+fmtP(i.unit_price||0)+' = <b>'+fmtP(i.line_total||0)+'</b></div>';
            }).join("") : '<div class="mini">مفيش بنود محفوظة للفاتورة دي في النسخة.</div>')
          + '<div class="mini" style="margin-top:6px">الإجمالي: <b>'+fmtP(x.total||0)+'</b>'
          + (x.discount?' · خصم: '+fmtP(x.discount):'') + (x.pay_method?' · الدفع: '+esc(x.pay_method):'') + '</div>'
          + '</div></div>';
      }).join("");
      if(!rows.length) html = '<p class="hint-line">مفيش فواتير مطابقة للبحث في النسخة دي.</p>';
    } else if(cur==="products"){
      var prods = (data.products||[]).filter(function(x){ return match(x.name) || match(x.barcode) || match(x.item_code); });
      html = listNote(prods.length, Math.min(prods.length,200)) + prods.slice(0,200).map(function(x){
        return '<div class="mini" style="padding:6px 0;border-bottom:1px solid var(--border,#ddd)"><b>'+esc(x.name||"—")+'</b>'
          + (x.barcode?' · باركود '+esc(x.barcode):'')
          + ' · سعر البيع '+fmtP(x.sell_price||0)
          + ' · المخزون وقت النسخة '+fmtN((Number(x.stock_milli)||0)/1000)+'</div>';
      }).join("");
      if(!prods.length) html = '<p class="hint-line">مفيش أصناف مطابقة للبحث في النسخة دي.</p>';
    } else if(cur==="customers"){
      var custs = (data.customers||[]).filter(function(x){ return match(x.name) || match(x.phone); });
      html = listNote(custs.length, Math.min(custs.length,200)) + custs.slice(0,200).map(function(x){
        var bal = (x.balance_cents!==undefined ? x.balance_cents : x.balance);
        return '<div class="mini" style="padding:6px 0;border-bottom:1px solid var(--border,#ddd)"><b>'+esc(x.name||"—")+'</b>'
          + (x.phone?' · <span dir="ltr">'+esc(x.phone)+'</span>':'')
          + (bal!==undefined && bal!==null ? ' · الرصيد وقت النسخة '+fmtP(Number(bal)||0) : '') + '</div>';
      }).join("");
      if(!custs.length) html = '<p class="hint-line">مفيش عملاء مطابقين للبحث في النسخة دي.</p>';
    } else if(cur==="shifts"){
      var shs = (data.shifts||[]).slice().sort(function(a,b){ return String(b.opened_at||b.created_at||"")<String(a.opened_at||a.created_at||"")?-1:1; });
      html = shs.slice(0,200).map(function(x){
        return '<div class="mini" style="padding:6px 0;border-bottom:1px solid var(--border,#ddd)">'
          + esc(String(x.opened_at||x.created_at||"").replace("T"," ").slice(0,16))
          + ' ← ' + esc(x.closed_at ? String(x.closed_at).replace("T"," ").slice(0,16) : "كانت مفتوحة وقت النسخة")
          + (x.cashier_name||x.user_name ? ' · '+esc(x.cashier_name||x.user_name) : '')
          + (x.status?' · '+esc(x.status):'') + '</div>';
      }).join("") || '<p class="hint-line">مفيش ورديات في النسخة دي.</p>';
    } else if(cur==="outbox"){
      var ops = data.outbox||[];
      html = ops.length ? ops.slice(0,200).map(function(x){
        return '<div class="mini" style="padding:6px 0;border-bottom:1px solid var(--border,#ddd)"><b>'+esc(x.kind||"عملية")+'</b>'
          + ' · '+esc(String(x.created_at||"").replace("T"," ").slice(0,16))
          + (x.error?' · <span style="color:var(--red)">'+esc(x.error)+'</span>':'') + '</div>';
      }).join("") : '<p class="hint-line">مكنش فيه عمليات مستنية مزامنة وقت عمل النسخة — كله كان متزامن.</p>';
    }
    body.innerHTML = html;
    body.querySelectorAll(".bkInv").forEach(function(b){
      b.addEventListener("click", function(){
        var el = $("bkInv-" + b.getAttribute("data-inv"));
        if(el) el.classList.toggle("hidden");
      });
    });
  }
  box.querySelectorAll("[data-bktab]").forEach(function(b){
    b.addEventListener("click", function(){ cur = b.getAttribute("data-bktab"); render(); });
  });
  $("bkViewSearch").addEventListener("input", function(){
    q = this.value.trim().toLowerCase();
    if(q && cur==="summary") cur = "sales";
    render();
  });
  $("bkViewClose").addEventListener("click", function(){ box.remove(); });
  render();
}
function askBackupPassword(text){
  genModal("النسخة دي محمية برقم سري",
    '<p class="hint-line">الملف اللي اخترته معمول برقم سري. اكتب الرقم السري بتاع النسخة عشان تتفك وتتعرض. ده الرقم اللي اخترته وقت عمل النسخة، مش رقم المدير.</p>'
    + '<div class="form-grid"><div class="full"><label for="bkRestorePass">الرقم السري للنسخة</label><input id="bkRestorePass" type="password" autocomplete="current-password" /></div></div>'
    + '<div class="notice bad hidden" id="bkPassErr" style="margin-top:8px"></div>',
    [{ label:"فك النسخة وكمل", cls:"btn-green", cb:async function(){
      try{
        var parsed = await parseBackupFile(text, $("bkRestorePass").value);
        openBackupViewer(parsed.data);
        return true;
      }catch(e){
        var err = $("bkPassErr");
        if(err){ err.textContent = e.message || String(e); err.classList.remove("hidden"); }
        return false;
      }
    }}]);
  setTimeout(function(){ var i = $("bkRestorePass"); if(i) i.focus(); }, 60);
}
if($("restoreDataBtn")) $("restoreDataBtn").addEventListener("click", function(){
  gateEdit("عرض نسخة احتياطية — محتاج رقم سر المدير", function(){
    var f = $("restoreDataFile");
    if(f){ f.value = ""; f.click(); }
  });
});
if($("restoreDataFile")) $("restoreDataFile").addEventListener("change", async function(){
  var file = this.files && this.files[0];
  this.value = "";
  if(!file) return;
  try{
    var text = await file.text();
    var parsed = await parseBackupFile(text, null);
    if(parsed.needsPassword){ askBackupPassword(text); return; }
    openBackupViewer(parsed.data);
  }catch(e){ toast(e.message || String(e)); }
});

if($("saveSbBtn")) $("saveSbBtn").addEventListener("click", function(){
  var sbUrl = $("sbUrl").value.trim(), sbKey = $("sbKey").value.trim();
  gateEdit("حفظ إعدادات الاتصال — محتاج رقم سر المدير", async function(){
  S.cfg.sb_url = sbUrl;
  S.cfg.sb_key = sbKey;
  await metaSet("cfg", S.cfg);
  $("sbStatus").innerHTML = '<div class="notice">جاري اختبار الاتصال…</div>';
  try {
    var r = await sbRpc("pos_ping", {});
    $("sbStatus").innerHTML = '<div class="notice ok">الاتصال شغال ✓ — دوال الـ RPC موجودة على المشروع.</div>';
    await refreshPending(); flushOutbox(true);
  } catch(e){
    $("sbStatus").innerHTML = '<div class="notice bad">الاتصال فشل: '+esc(e.message||e)+'<br>اتأكد إنك نفّذت ملف supabase-schema.sql على المشروع، وإن الرابط والمفتاح صح.</div>';
  }
  }, function(){ renderSettings(); });
});


if($("syncNowBtn")) $("syncNowBtn").addEventListener("click", function(){ S.syncPaused=false; probeConnection().then(function(){ paintMode(); flushOutbox(false); }); });


if($("saveStoreBtn")) $("saveStoreBtn").addEventListener("click", async function(){
  var rec = Object.assign({}, S.store, {
    name:$("stName").value.trim()||S.store.name, phone:$("stPhone").value.trim(), address:$("stAddress").value.trim(),
    tax_reg_no:$("stTax").value.trim(), register_id:$("stRegister").value.trim()||"1",
    vat_bp: Math.round((parseFloat($("stVat").value)||0)*100), vat_mode:$("stVatMode").value,
    qr_payload:$("stQr").value.trim(),
    loyalty_earn_per: Math.round((parseFloat($("stLoyaltyEarn").value)||0)*100),
    loyalty_point_value: Math.round((parseFloat($("stLoyaltyValue").value)||0)*100),
    invoice_show: invShowState()
  });
  gateEdit("حفظ بيانات المحل والفاتورة — محتاج رقم سر المدير", async function(){
    await saveStoreRecord(rec);
    toast("اتحفظت بيانات المحل.");
  }, function(){ renderSettings(); });
});


if($("setPinBtn")) $("setPinBtn").addEventListener("click", function(){
  var id = $("pinUserId").value, pin = $("pinNew").value.trim();
  if(!id) return;
  if(pin.length<4){ toast("الرقم السري لازم ٤ أرقام أو أكتر."); return; }
  gateEdit("تعيين رقم سري لمستخدم — محتاج رقم سر المدير", async function(){
    var rec = await dbGet("users", id);
    if(!rec) return;
    rec.pin = await makeHash(pin);
    await dbPut("users", rec);
    await idbTx(["audit"],"readwrite", function(t){ auditRecord(t,"login","تعيين رقم سري جديد للمستخدم "+rec.name,"user:"+rec.id); });
    $("pinNew").value="";
    toast("اتغير الرقم السري لـ "+rec.name);
  });
});


if($("backupBtn")) $("backupBtn").addEventListener("click", async function(){
  var data = { store:S.store, exported_at:new Date().toISOString(),
    stores:await dbAll("stores"), users:await dbAll("users"), products:await dbAll("products"),
    sales:await dbAll("sales"), sale_items:await dbAll("sale_items"), shifts:await dbAll("shifts"),
    audit:await dbAll("audit"), counters:await dbAll("counters") };
  var blob = new Blob([JSON.stringify(data, null, 2)], { type:"application/json" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "pos-backup-"+isoDay(new Date())+".json";
  document.body.appendChild(a); a.click(); a.remove();
  toast("اتنزلت النسخة الاحتياطية.");
});


if($("schemaBtn")) $("schemaBtn").addEventListener("click", function(){
  genModal("كود SQL للمشروع", '<p class="hint-line">افتح ملف <b>supabase-schema.sql</b> اللي جمب الملف ده، وانسخ محتواه في SQL Editor في مشروع Supabase واضغط Run مرة واحدة. الملف فيه كل الجداول وسياسات RLS والدوال (RPC) اللي التطبيق بيستخدمها.</p>'
    +'<p class="hint-line">بعد التنفيذ، ارجع هنا وادخل رابط المشروع ومفتاح anon في «وضع التشغيل» واضغط «حفظ واختبار الاتصال».</p>',
    [{ label:"تمام", cls:"btn-green", cb:function(){ return true; } }]);
});


/* ------------------- طرق دفع الموردين ------------------- */
async function renderSupplierPayMethodsPanel(){
  if(!(S.user && S.user.role === "manager")) return;   // السيرفر بيسمح للمدير بس
  await SPM.load();
  var host = settingsHost("pay");
  if(!host) return;
  var card = $("supPayMethodsPanel");
  if(!card){
    card = document.createElement("div");
    card.id = "supPayMethodsPanel";
    card.className = "card";
    card.style.marginBottom = "16px";
    host.appendChild(card);
  }
  function rowHtml(m,i,n){
    return '<div class="pm-row" data-i="'+i+'" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--line)">'
      + '<input class="spm-name" data-i="'+i+'" value="'+esc(m.name)+'" style="flex:1;min-width:140px" />'
      + '<button type="button" class="btn-ghost btn-sm spm-up" data-i="'+i+'"'+(i===0?" disabled":"")+'>↑</button>'
      + '<button type="button" class="btn-ghost btn-sm spm-down" data-i="'+i+'"'+(i===n-1?" disabled":"")+'>↓</button>'
      + '<button type="button" class="btn-ghost btn-sm spm-del" data-i="'+i+'" title="حذف">✕</button>'
      + '</div>';
  }
  function draw(){
    var ms = SPM.list();
    var live = [], stopped = [];
    ms.forEach(function(m,i){ if(m.active !== false) live.push({ m:m, i:i }); else stopped.push({ m:m, i:i }); });
    var rows = live.map(function(x){ return rowHtml(x.m, x.i, live.length); }).join("");
    var stoppedHtml = stopped.length
      ? '<div class="mini" style="margin-top:10px">موقوفة — مش بتظهر في فورم الدفع، بس لسه بتقرا في الدفعات القديمة: '
        + stopped.map(function(x){ return '<button type="button" class="btn-ghost btn-sm" data-spm-restore="'+x.i+'" style="margin:2px">↩ رجّع '+esc(x.m.name)+'</button>'
            + '<button type="button" class="btn-ghost btn-sm" data-spm-drop="'+x.i+'" style="margin:2px" title="حذف نهائي">✕ حذف</button>'; }).join("")
        + '</div>'
      : '';
    card.innerHTML = '<h3 style="margin-top:0">طرق دفع للموردين</h3>'
      + '<p class="hint-line">دي الطرق اللي بتظهر في فورم دفع المورد وفي كشف حساب المورد. قائمة مستقلة عن طرق دفع الكاشير، يعني ما بتحسبش في الدرج ولا في تقارير الوردية. تقدر تضيف طريقة وتغيّر اسمها وترتّبها أو تحذفها. لو طريقة اتستخدمت في دفعات قبل كده، الحذف بيوقفها بدل ما يمسحها عشان الدفعات القديمة تفضل مفهومة.</p>'
      + '<div id="spmRows">' + rows + '</div>'
      + stoppedHtml
      + '<div class="toolbar" style="margin-top:10px"><button type="button" class="btn-green btn-sm" id="spmAdd">+ طريقة دفع موردين جديدة</button></div>';
    bind();
  }
  function collect(){
    var ms = SPM.list().map(function(m){ return { key:m.key, name:m.name, icon:m.icon, sort:m.sort, active:m.active }; });
    card.querySelectorAll(".pm-row").forEach(function(r){
      var i = Number(r.getAttribute("data-i"));
      if(!ms[i]) return;
      ms[i].name = r.querySelector(".spm-name").value;
    });
    return ms;
  }
  async function commit(ms){
    try{ await SPM.save(ms); toast("اتحفظت طرق دفع الموردين"); }
    catch(err){ toast("مقدرناش نحفظ: "+(err.message||err)); }
    draw();
  }
  /* تعديل/حذف/تشغيل طريقة موجودة برقم سر المدير، والإضافة بس من غيره.
     الإلغاء بيرسم اللوحة من القايمة المحفوظة فبيرجع الاسم/الترتيب زي ما كان. */
  function gated(note, ms){ gateEdit(note, function(){ commit(ms); }, draw); }
  function move(i, dir){
    var ms = collect();
    var j = i + dir;
    if(j < 0 || j >= ms.length) return;
    var tmp = ms[i]; ms[i] = ms[j]; ms[j] = tmp;
    gated("ترتيب طرق دفع الموردين — محتاج رقم سر المدير", ms);
  }
  function bind(){
    card.querySelectorAll(".spm-name").forEach(function(inp){
      inp.addEventListener("change", function(){ gated("تعديل اسم طريقة دفع موردين — محتاج رقم سر المدير", collect()); });
    });
    card.querySelectorAll("[data-spm-restore]").forEach(function(b){
      b.addEventListener("click", function(){
        var ms = SPM.list().map(function(m){ return { key:m.key, name:m.name, icon:m.icon, sort:m.sort, active:m.active }; });
        var i = Number(this.getAttribute("data-spm-restore"));
        if(!ms[i]) return;
        ms[i].active = true;
        gated("تشغيل طريقة دفع موردين — محتاج رقم سر المدير", ms);
      });
    });
    card.querySelectorAll("[data-spm-drop]").forEach(function(b){
      b.addEventListener("click", function(){
        var ms = SPM.list().map(function(m){ return { key:m.key, name:m.name, icon:m.icon, sort:m.sort, active:m.active }; });
        var i = Number(this.getAttribute("data-spm-drop"));
        if(!ms[i]) return;
        gateEdit("حذف طريقة دفع موردين نهائياً — محتاج رقم سر المدير", function(){
          if(!confirm("حذف طريقة دفع المورد «"+ms[i].name+"» نهائياً؟")){ draw(); return; }
          ms.splice(i,1);
          commit(ms);
        }, draw);
      });
    });
    card.querySelectorAll(".spm-up").forEach(function(b){
      b.addEventListener("click", function(){ move(Number(this.getAttribute("data-i")), -1); });
    });
    card.querySelectorAll(".spm-down").forEach(function(b){
      b.addEventListener("click", function(){ move(Number(this.getAttribute("data-i")), 1); });
    });
    card.querySelectorAll(".spm-del").forEach(function(b){
      b.addEventListener("click", function(){
        var i = Number(this.getAttribute("data-i"));
        var ms = collect();
        var m = ms[i];
        if(!m) return;
        if(ms.filter(function(x){ return x.active !== false; }).length <= 1 && m.active !== false){
          return toast("لازم تفضل طريقة واحدة مفعّلة على الأقل.");
        }
        gateEdit("حذف طريقة دفع موردين — محتاج رقم سر المدير", function(){
          if(!confirm("حذف طريقة دفع المورد «"+m.name+"»؟")){ draw(); return; }
          ms.splice(i,1);
          commit(ms);
        }, draw);
      });
    });
    var add = $("spmAdd");
    if(add) add.addEventListener("click", function(){
      /* إضافة من غير رقم سر، ومن القايمة المحفوظة مش من خانات الشاشة
         عشان أي تعديل لسه ما اتحفظش ما يعديش مع الإضافة */
      var ms = SPM.list().map(function(m){ return { key:m.key, name:m.name, icon:m.icon, sort:m.sort, active:m.active }; });
      ms.push({ key:SPM.newKey(), name:"طريقة جديدة", icon:"•", sort:ms.length, active:true });
      commit(ms);
    });
  }
  draw();
}

export { renderSettings };


/* ------------------- طرق الدفع ------------------- */
var _PM_BUCKETS = PM.BUCKETS;

async function renderPayMethodsPanel(){
  await PM.loadMethods();
  var host = settingsHost("pay");
  if(!host) return;
  var card = $("payMethodsPanel");
  if(!card){
    card = document.createElement("div");
    card.id = "payMethodsPanel";
    card.className = "card";
    card.style.marginBottom = "16px";
    host.appendChild(card);
  }
  function rowHtml(m,i,n){
    var opts = _PM_BUCKETS.map(function(b){
      return '<option value="'+b.id+'"'+(m.bucket===b.id?" selected":"")+'>'+esc(b.name)+(b.credit?" (على حساب العميل)":(b.drawer?" (كاش في الدرج)":""))+'</option>';
    }).join("");
    var isCash = (m.is_cash != null) ? !!m.is_cash : (m.id === "cash");
    var isCredit = (m.is_credit != null) ? !!m.is_credit : (m.id === "credit");
    return '<div class="pm-row" data-i="'+i+'" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--line)">'
      + '<input class="pm-name" data-i="'+i+'" value="'+esc(m.name)+'" style="flex:1;min-width:140px" />'
      + '<label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" class="pm-cash" data-i="'+i+'"'+(isCash?" checked":"")+' /> كاش في الدرج</label>'
      + '<label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" class="pm-credit" data-i="'+i+'"'+(isCredit?" checked":"")+' /> آجل على العميل</label>'
      + '<button type="button" class="btn-ghost btn-sm pm-up" data-i="'+i+'"'+(i===0?" disabled":"")+'>↑</button>'
      + '<button type="button" class="btn-ghost btn-sm pm-down" data-i="'+i+'"'+(i===n-1?" disabled":"")+'>↓</button>'
      + '<button type="button" class="btn-ghost btn-sm pm-del" data-i="'+i+'" title="حذف">✕</button>'
      + '</div>';
  }
  function draw(){
    var ms = PM.list();
    var live = [];
    var stopped = [];
    ms.forEach(function(m,i){ if(m.active !== false) live.push({ m:m, i:i }); else stopped.push({ m:m, i:i }); });
    var rows = live.map(function(x, k){ return rowHtml(x.m, x.i, live.length); }).join("");
    var stoppedHtml = stopped.length
      ? '<div class="mini" style="margin-top:10px">موقوفة — مش بتظهر في الكاشير، بس لسه بتقرا في الفواتير القديمة: '
        + stopped.map(function(x){ return '<button type="button" class="btn-ghost btn-sm" data-pm-restore="'+x.i+'" style="margin:2px">↩ رجّع '+esc(x.m.name)+'</button>'
            + '<button type="button" class="btn-ghost btn-sm" data-pm-drop="'+x.i+'" style="margin:2px" title="حذف نهائي">✕ حذف</button>'; }).join("")
        + '</div>'
      : '';
    card.innerHTML = '<h3 style="margin-top:0">طرق دفع للعملاء</h3>'
      + '<p class="hint-line">دي الطرق اللي بتظهر للكاشير في شاشة الدفع. تقدر تضيف طريقة وتغيّر اسمها وترتّبها أو تحذفها. «كاش في الدرج» لو فلوسها بتتحسب في الدرج، و«آجل على العميل» لو بتتحمّل على حساب العميل. لو طريقة اتستخدمت في فواتير قبل كده، الحذف بيوقفها بدل ما يمسحها عشان تاريخ الفواتير يفضل مفهوم.</p>'
      + '<div id="pmRows">' + rows + '</div>'
      + stoppedHtml
      + '<div class="toolbar" style="margin-top:10px"><button type="button" class="btn-green btn-sm" id="pmAdd">+ طريقة دفع للعملاء جديدة</button></div>';
    bind();
  }
  function collect(){
    var ms = PM.list().slice();
    card.querySelectorAll(".pm-row").forEach(function(r){
      var i = Number(r.getAttribute("data-i"));
      if(!ms[i]) return;
      ms[i].name = r.querySelector(".pm-name").value;
      var cashBox = r.querySelector(".pm-cash"), creditBox = r.querySelector(".pm-credit");
      if(cashBox) ms[i].is_cash = cashBox.checked;
      if(creditBox) ms[i].is_credit = creditBox.checked;
    });
    return ms;
  }
  async function commit(ms){
    await PM.saveMethods(ms);
    renderPayButtons();
    try{ renderCart(); }catch(e){}
    draw();
  }
  /* collect بيعدّل عناصر القايمة نفسها، فبناخد نسخة من القيم قبل أي
     تعديل عشان إلغاء رقم السر يرجّع الاسم والأعلام زي ما كانت بالظبط */
  function snap(){
    return PM.list().map(function(m){ return { m:m, name:m.name, is_cash:m.is_cash, is_credit:m.is_credit, active:m.active }; });
  }
  function gated(note, ms, before){
    gateEdit(note, function(){ commit(ms); }, function(){
      before.forEach(function(x){ x.m.name = x.name; x.m.is_cash = x.is_cash; x.m.is_credit = x.is_credit; x.m.active = x.active; });
      draw();
    });
  }
  function bind(){
    card.querySelectorAll(".pm-name").forEach(function(inp){
      inp.addEventListener("change", function(){
        var before = snap();
        gated("تعديل اسم طريقة دفع — محتاج رقم سر المدير", collect(), before);
      });
    });
    card.querySelectorAll(".pm-cash").forEach(function(chk){
      chk.addEventListener("change", function(){
        var before = snap();
        var ms = collect(), idx = Number(chk.getAttribute("data-i"));
        if(ms[idx] && chk.checked){ ms[idx].is_credit = false; var c2 = card.querySelector('.pm-credit[data-i="'+idx+'"]'); if(c2) c2.checked = false; }
        gated("تعديل «كاش في الدرج» لطريقة دفع — محتاج رقم سر المدير", ms, before);
      });
    });
    card.querySelectorAll(".pm-credit").forEach(function(chk){
      chk.addEventListener("change", function(){
        var before = snap();
        var ms = collect(), idx = Number(chk.getAttribute("data-i"));
        if(ms[idx] && chk.checked){ ms[idx].is_cash = false; var c1 = card.querySelector('.pm-cash[data-i="'+idx+'"]'); if(c1) c1.checked = false; }
        gated("تعديل «آجل على العميل» لطريقة دفع — محتاج رقم سر المدير", ms, before);
      });
    });
    card.querySelectorAll(".pm-up").forEach(function(b){
      b.addEventListener("click", function(){
        var before = snap();
        var ms = collect(), i = Number(b.getAttribute("data-i"));
        if(i<=0) return; var t = ms[i-1]; ms[i-1] = ms[i]; ms[i] = t;
        gated("ترتيب طرق الدفع — محتاج رقم سر المدير", ms, before);
      });
    });
    card.querySelectorAll(".pm-down").forEach(function(b){
      b.addEventListener("click", function(){
        var before = snap();
        var ms = collect(), i = Number(b.getAttribute("data-i"));
        if(i>=ms.length-1) return; var t = ms[i+1]; ms[i+1] = ms[i]; ms[i] = t;
        gated("ترتيب طرق الدفع — محتاج رقم سر المدير", ms, before);
      });
    });
    card.querySelectorAll("[data-pm-restore]").forEach(function(b){
      b.addEventListener("click", function(){
        var before = snap();
        var ms = PM.list().map(function(m){ return Object.assign({}, m); }), i = Number(this.getAttribute("data-pm-restore"));
        if(!ms[i]) return;
        ms[i].active = true;
        gated("تشغيل طريقة دفع — محتاج رقم سر المدير", ms, before);
      });
    });
    card.querySelectorAll("[data-pm-drop]").forEach(function(b){
      b.addEventListener("click", function(){
        var before = snap();
        var ms = PM.list().map(function(m){ return Object.assign({}, m); }), i = Number(this.getAttribute("data-pm-drop"));
        if(!ms[i]) return;
        gateEdit("حذف طريقة دفع نهائياً — محتاج رقم سر المدير", function(){
          if(!confirm("حذف طريقة الدفع «"+ms[i].name+"» نهائياً؟ الفواتير القديمة هتفضل باسمها في السجل.")){ draw(); return; }
          ms.splice(i,1);
          commit(ms);
        }, function(){ draw(); });
      });
    });
    card.querySelectorAll(".pm-del").forEach(function(b){
      b.addEventListener("click", function(){
        var before = snap();
        var ms = collect(), i = Number(b.getAttribute("data-i"));
        var m = ms[i]; if(!m) return;
        if(ms.length<=1){ toast("لازم طريقة دفع واحدة على الأقل."); return; }
        gateEdit("حذف طريقة دفع — محتاج رقم سر المدير", function(){
          if(!confirm("حذف طريقة الدفع «"+m.name+"»؟ الفواتير القديمة مش هتتأثر.")){ draw(); return; }
          ms.splice(i,1);
          commit(ms);
        }, function(){
          before.forEach(function(x){ x.m.name = x.name; x.m.is_cash = x.is_cash; x.m.is_credit = x.is_credit; x.m.active = x.active; });
          draw();
        });
      });
    });
    var add = $("pmAdd");
    if(add) add.addEventListener("click", function(){
      /* إضافة من غير رقم سر، ومن القايمة المحفوظة مش من خانات الشاشة
         عشان أي تعديل لسه ما اتحفظش ما يعديش مع الإضافة */
      var ms = PM.list().map(function(m){ return Object.assign({}, m); });
      ms.push({ id:PM.newMethodId(), name:"طريقة جديدة", icon:"•", bucket:"visa", active:true });
      commit(ms);
    });
  }
  draw();
}
