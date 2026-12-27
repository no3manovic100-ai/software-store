import { deviceBackupDaily, pickMachineAtEntry, resetMachineEntry, ensureInvoiceBlock, flushOutbox, isCloud, isNetworkError, loadBranches, loadCustomers, loadPerms, loadProducts, loadPromos, loadShift, refreshPending, sbRpc, scopeLocalStore, switchBranch } from "./api.js";
import { S, can } from "./config.js";
import { dbAll, metaSet } from "./db.js";
import { renderAll, switchView, applyFeatureUI } from "./router.js";
import { $, esc, focusBarcode, toast, verifyHash } from "./util.js";
import { openUserLogin, showStoreLogin } from "./views/setup.js";



/* نظهر بس الأزرار اللي المستخدم عنده صلاحيتها */
function applyPermUI(){
  var els = document.querySelectorAll("[data-perm]");
  for(var i=0;i<els.length;i++){
    els[i].classList.toggle("hidden", !can(els[i].getAttribute("data-perm")));
  }
}


function isManagerNow(){ return S.user && S.user.role==="manager" && Date.now() < S.managerUntil; }



/* ---- بدء الجلسة ---- */


async function checkPlatformLicense(){
 if(!navigator.onLine||!S.store||!S.store.code) return;
 try{ var r=await fetch("https://usvjempuolhcfqokssby.supabase.co/rest/v1/rpc/platform_license_status",{method:"POST",headers:{apikey:"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVzdmplbXB1b2xoY2Zxb2tzc2J5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MDAyOTIsImV4cCI6MjExMjA3NjI5Mn0.Qmhjcq_ePOehHr3XWpSpPDEqeESnb0MARSaCPv_R4aQ",Authorization:"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVzdmplbXB1b2xoY2Zxb2tzc2J5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MDAyOTIsImV4cCI6MjExMjA3NjI5Mn0.Qmhjcq_ePOehHr3XWpSpPDEqeESnb0MARSaCPv_R4aQ","Content-Type":"application/json"},body:JSON.stringify({p_system_slug:"supermarket",p_tenant_ref:S.store.code})});
  if(!r.ok) return; var lic=await r.json(); S.license=lic; S.features=lic.features||{}; try{ localStorage.setItem("jahiz_license_features", JSON.stringify(S.features)); }catch(e){} applyFeatureUI();
  if(lic.status!=="unknown"&&!lic.active){ document.body.innerHTML='<div style="min-height:100vh;display:grid;place-items:center;background:var(--bg,#eef6f5);font-family:system-ui;padding:20px;direction:rtl"><div style="background:#fff;border-radius:20px;padding:36px;max-width:480px;text-align:center;box-shadow:0 20px 50px #0002"><div style="font-size:52px">⏰</div><h1 style="color:var(--teal,#0f766e)">انتهى الاشتراك</h1><p>اشتراك المحل انتهى يوم <b>'+(lic.ends_at||'')+'</b></p><p>لتجديد الاشتراك تواصل معنا على <b dir="ltr">01000064045</b></p><button onclick="location.reload()" style="background:var(--teal,#0f766e);color:#fff;border:0;border-radius:12px;padding:12px 28px;font-weight:700;cursor:pointer">إعادة المحاولة بعد التجديد</button></div></div>'; return; }
 }catch(e){}
}
function paintStoreLogo(){ var logo=(S.store&&S.store.logo)||""; document.querySelectorAll(".store-mark").forEach(function(el){ if(logo){ el.innerHTML='<img src="'+logo+'" alt="شعار المحل">'; } }); }
async function startSession(){
  S.cart = []; S.ret = null; S.retSel = {}; S.ex = null; S.pay="cash"; S.split=false; S.cat="الكل";
  ["bootScreen","setupScreen","storeLogin","userLogin","recoverScreen","lockScreen"].forEach(function(id){ var el=$(id); if(el) el.classList.add("hidden"); });
  $("app").classList.remove("hidden");
  $("sideStoreName").textContent = S.store.name; if($("topStoreName")) $("topStoreName").textContent = S.store.name; paintStoreLogo();
  $("sideUserName").textContent = S.user.name + " · " + (S.user.role==="manager"?"مدير المحل":"كاشير");
  $("userChip").textContent = "👤 " + S.user.name + (S.user.role==="manager"?" (مدير)":" (كاشير)") + (S.store.code ? " · " + S.store.code : "");
  /* التطبيق ظاهر خلاص بالبيانات المحفوظة: أي نداء سيرفر هنا بسقف زمني
     عشان شبكة بطيئة أو سيرفر واقع مايسيبش الشاشة فاضية */
  /* الأصناف والصلاحيات بالتوازي ومن غير سقف ٦ ثواني: طلب الأصناف نفسه
     سقفه ١٢ ثانية في sbRpc، والسقف الأقصر كان بيعلن «السيرفر واقع» غلط
     لو الرد اتأخر عن ٦ ثواني (نت بطيء/بداية باردة) وهو لسه جاي.
     لو فشل فعلاً والنت شغال، محاولة تانية واحدة بعد ثانية ونص. */
  await Promise.all([
    loadProducts().catch(function(e){ console.warn("[auth:startSession:load-products]", e); }),
    loadPerms().catch(function(e){ console.warn("[auth:startSession:load-perms]", e); })
  ]);
  if(isCloud() && S.online === false && navigator.onLine){
    await new Promise(function(r){ setTimeout(r, 1500); });
    try { await loadProducts(); } catch(e){ console.warn("[auth:startSession:load-products-retry]", e); }
  }
  var cloudDown = isCloud() && S.online === false;
  try { await withTimeout(loadShift(), 3000); } catch(e){ console.error("[auth:startSession:load-shift]", e); toast("مش قادر أقرأ الوردية المفتوحة على الجهاز — راجع صفحة الوردية قبل البيع."); }
  /* الماكينة: عند الدخول بنعرض الماكينات الشغالة بالترتيب وحالتها، وأول
     ماكينة فاضية مختارة مبدئياً (مش الماكينة اللي الجهاز كان مربوط بيها).
     أوفلاين بنكمل بالماكينة المحفوظة. وبعدها بنمسح أي صف محلي لمحل تاني */
  try { await pickMachineAtEntry(); }
  catch(e){ console.error("[auth:startSession:machine-picker]", e); }
  try { await withTimeout(scopeLocalStore(), 4000); } catch(e){ console.error("[auth:startSession:scope-local-store]", e); }
  try { setTimeout(function(){ deviceBackupDaily(); }, 3000); } catch(e){ console.warn("[auth:startSession:schedule-device-backup]", e); }
  /* جلسة مستعادة من «تذكرني»: S.store بيكون نسخة مختصرة — بنجيب صف المحل كامل من السيرفر
     عشان الضريبة والنقاط وإعدادات الطباعة تفضل صح بعد أي تحديث للصفحة */
  if(isCloud() && S.sbToken && S.store && S.store.vat_bp === undefined){
    try {
      var _st = await withTimeout(sbRpc("pos_store_get", { p_token:S.sbToken }), 5000);
      if(_st && _st.id){ S.store = Object.assign({}, S.store, _st); $("sideStoreName").textContent = S.store.name; if($("topStoreName")) $("topStoreName").textContent = S.store.name; paintStoreLogo(); }
    } catch(e){ console.error("[auth:startSession:refresh-store-row]", e); }
  }
  applyPermUI();
  applyFeatureUI();
  renderAll();
  switchView("pos");
  focusBarcode();
  await refreshBranchUI();
  wireBranchSwitch();
  /* أرقام الفواتير: بناخد بلوك للجهاز من السيرفر أول ما ندخل والنت شغال — عشان لو النت قطع بعد كده يفضل يبيع */
  if(isCloud() && S.sbToken && S.store){ try{ await withTimeout(ensureInvoiceBlock(false), 5000); }catch(e){ console.warn("[auth:startSession:invoice-block]", e); } }
  await refreshPending();
  if(cloudDown || (isCloud() && S.online === false)) toast("مش قادر أوصل للسيرفر — شغال بالبيانات المحفوظة");
  flushOutbox(true); checkPlatformLicense();
}


/* ---- الفروع: اختيار الفرع من الشريط العلوي ---- */

async function refreshBranchUI(){
  var sel = $("branchSel"); if(!sel) return;
  if(!isCloud()){ sel.classList.add("hidden"); sel.innerHTML = ""; return; }
  var bs = await loadBranches();
  if(!bs.length){ sel.classList.add("hidden"); sel.innerHTML = ""; return; }
  /* الفرع المحفوظ ممكن يكون اتمسح أو اتغير: نرجع لفرع أول نظيف بدل شاشة فاضية */
  if(S.store && !bs.some(function(b){ return b.id === S.store.id; })){
    try { await switchBranch(bs[0].id); rememberStore(); $("sideStoreName").textContent = S.store.name; if($("topStoreName")) $("topStoreName").textContent = S.store.name; paintStoreLogo(); } catch(e){ console.error("[auth:refreshBranchUI:auto-switch-branch]", e); toast("الفرع المحفوظ مش متاح، ومش قادر أنقلك لفرع تاني — اختار الفرع يدوي."); }
  }
  if(bs.length < 2){ sel.classList.add("hidden"); sel.innerHTML = ""; return; }
  sel.innerHTML = bs.map(function(b){ return '<option value="'+b.id+'"'+(b.is_current?" selected":"")+'>'+esc(b.name)+'</option>'; }).join("");
  sel.classList.remove("hidden");
}

function wireBranchSwitch(){
  var sel = $("branchSel"); if(!sel || sel._wired) return; sel._wired = true;
  sel.addEventListener("change", async function(){
    var id = sel.value;
    if(!id || (S.store && id === S.store.id)) return;
    sel.disabled = true;
    try {
      S.cart = []; S.ret = null; S.retSel = {}; S.ex = null;
      await switchBranch(id);
      rememberStore();
      $("sideStoreName").textContent = S.store.name; if($("topStoreName")) $("topStoreName").textContent = S.store.name; paintStoreLogo();
      switchView("pos");
      focusBarcode();
      toast("اتحوّل للفرع: " + S.store.name);
    } catch(e){ toast(e.message || "تبديل الفرع فشل"); }
    finally { sel.disabled = false; await refreshBranchUI(); }
  });
}


/* ---- «تذكرني»: بنحفظ توكن الجلسة ومعرّف المستخدم بس — مفيش كلمة سر ولا PIN ---- */

var RM_KEY = "pos_remember_v1";

function readRemember(){
  try{ var raw = localStorage.getItem(RM_KEY); return raw ? JSON.parse(raw) : null; }catch(e){ return null; }
}

function writeRemember(obj){
  try{ localStorage.setItem(RM_KEY, JSON.stringify(obj)); }catch(e){ console.warn("[auth:writeRemember:localstorage]", e); }
}

function clearRemember(){
  try{ localStorage.removeItem(RM_KEY); }catch(e){ console.error("[auth:clearRemember:localstorage]", e); toast("مش قادر أمسح بيانات الدخول المحفوظة من الجهاز."); }
}

function rememberStore(){
  var r = readRemember() || {};
  delete r.userId; delete r.userName; delete r.userRole; delete r.view;
  r.storeId = S.store && S.store.id;
  r.storeName = S.store && S.store.name;
  r.storeCode = S.store && S.store.code;
  r.storeFull = S.store || null;
  r.token = S.sbToken || null;
  r.users = (S.users||[]).map(function(u){ return { id:u.id, name:u.name, role:u.role }; });
  writeRemember(r);
}

/* تحديث نسخة المحل في «تذكرني» بعد أي تعديل (لوجو/بيانات) عشان
   تحديث الصفحة ما يرجعش نسخة قديمة من غير اللوجو */
function refreshRememberStore(){
  var r = readRemember();
  if(!r || !S.store || r.storeId !== S.store.id) return;
  r.storeName = S.store.name; r.storeCode = S.store.code; r.storeFull = S.store;
  writeRemember(r);
}

function rememberUser(){
  var r = readRemember() || {};
  r.storeId = S.store && S.store.id;
  r.storeName = S.store && S.store.name;
  r.storeCode = S.store && S.store.code;
  r.token = S.sbToken || null;
  r.users = (S.users||[]).map(function(u){ return { id:u.id, name:u.name, role:u.role }; });
  r.userId = S.user && S.user.id;
  r.userName = S.user && S.user.name;
  r.userRole = S.user && S.user.role;
  writeRemember(r);
}

/* تحديث قايمة المستخدمين المحفوظة في «تذكرني» بعد إضافة/تشغيل/إيقاف
   مستخدم، عشان تبديل المستخدم ما يقراش نسخة قديمة */
function refreshRememberUsers(){
  var r = readRemember();
  if(!r) return;
  r.users = (S.users||[]).map(function(u){ return { id:u.id, name:u.name, role:u.role }; });
  writeRemember(r);
}

function rememberView(v){
  var r = readRemember();
  if(!r || !r.userId) return;
  r.view = v;
  writeRemember(r);
}

/* الرجوع لجلسة محفوظة بعد تحديث الصفحة أو إعادة فتح التطبيق */
async function restoreRemember(){
  var r = readRemember();
  if(!r || !r.storeId || !r.userId) return false;
  S.store = r.storeFull || { id:r.storeId, name:r.storeName || "المحل", code:r.storeCode || "" };
  try{
    var _localStore = (await dbAll("stores")).filter(function(x){ return x.id === r.storeId; })[0];
    if(_localStore) S.store = Object.assign({}, _localStore, S.store, { logo: S.store.logo || _localStore.logo || "" });
  }catch(e){ console.warn("[auth:restoreRemember:local-store]", e); }
  S.users = (r.users||[]).map(function(u){ return { id:u.id, store_id:r.storeId, name:u.name, role:u.role, active:true }; });
  S.user = { id:r.userId, store_id:r.storeId, name:r.userName || "", role:r.userRole || "cashier", active:true };
  S.sbToken = r.token || null;
  if(S.sbToken){ S.cfg.sb_token = S.sbToken; try{ await metaSet("cfg", S.cfg); }catch(e){ console.warn("[auth:restoreRemember:persist-cfg]", e); } }
  S.managerUntil = S.user.role==="manager" ? Date.now()+10*60000 : 0;
  /* بنفتح على طول من البيانات المحفوظة. فحص التوكن بيحصل في الخلفية بعد ما الشاشة تفتح،
     عشان شبكة بطيئة أو سيرفر واقع مايخليش شاشة التحميل واقفة للأبد. */
  try { await startSession(); } catch(e){ clearRemember(); return false; }
  if(isCloud() && S.sbToken && navigator.onLine){
    sbRpc("pos_me_perms", { p_token:S.sbToken }, { timeout:8000 }).catch(function(e){
      var m = String((e && e.message) || e);
      if(isNetworkError(e) || /مهلة/.test(m)) return;      // شبكة: بنكمل بالكاش
      clearRemember();
      toast("انتهت الجلسة — سجّل الدخول من جديد");
      try{ doLogout(); }catch(_){ console.warn("[auth:restoreRemember:logout-after-session-expired]", _); }
    });
  }
  /* الواجهة الرئيسية بعد الدخول أو إعادة التحميل هي الكاشير دايماً،
     مش آخر صفحة كان مفتوح عليها */
  try{ switchView("pos"); }catch(e){ console.warn("[auth:restoreRemember:switch-view-pos]", e); }
  return true;
}


function doLogout(){
  resetMachineEntry(); /* خروج كامل: الدخول الجاي يعرض المنتقي من جديد */
  // إلغاء الجلسة على السيرفر كمان، مش مسحها من الجهاز بس
  try { if(S.sbToken && isCloud()) sbRpc("pos_logout", { p_token:S.sbToken }).catch(function(e){ console.warn("[auth:doLogout:server-logout]", e); }); } catch(e){ console.warn("[auth:doLogout:server-logout-call]", e); }
  // قفل الجلسة بالكامل: المستخدم والصلاحيات والكاش والسلة، ومسح «تذكرني»
  clearRemember();
  S.store=null; S.user=null; S.users=[]; S.cart=[]; S.shift=null; S.sbToken=null;
  S.perms=[]; S.permSet=null; S.approval=null; S.managerUntil=0;
  S.ret=null; S.retSel={}; S.ex=null; S.pay="cash"; S.split=false;
  try{ sessionStorage.clear(); }catch(e){ console.warn("[auth:doLogout:session-storage-clear]", e); }
  try{ $("paidInput").value=""; }catch(e){ console.warn("[auth:doLogout:reset-inputs]", e); }
  $("app").classList.add("hidden");
  showStoreLogin();
  $("storePass").value="";
}

var _lb = $("logoutBtn"); if(_lb) _lb.addEventListener("click", doLogout);
var _lt = $("logoutTopBtn"); if(_lt) _lt.addEventListener("click", doLogout);


/* قبل تبديل المستخدم بنحدّث القايمة: S.users بتتعبّى وقت دخول المحل
   (أو من «تذكرني»)، فالمستخدم الجديد أو اللي اتشغّل بعد إيقاف ما كانش
   بيظهر غير بعد دخول جديد. بنجيب من السيرفر لو متاح، ونكمّل بالمستخدمين
   المحليين اللي مش على السيرفر، ولو السيرفر رفض/مفيش نت بنقرأ المحلي. */
async function refreshUsersForSwitch(){
  if(!S.store) return;
  var local = [];
  try{ local = (await dbAll("users")).filter(function(u){ return u.store_id===S.store.id; }); }catch(e){ /* نكمل باللي في الذاكرة */ }
  var server = null;
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      var rows = await sbRpc("pos_users_list", { p_token:S.sbToken });
      if(Array.isArray(rows)) server = rows;
    }catch(e){ /* صلاحية إدارة المستخدمين مش مع الكل — نكمل محلي */ }
  }
  if(server){
    var serverIds = {};
    server.forEach(function(u){ serverIds[u.id] = 1; });
    S.users = server.filter(function(u){ return u.active; }).map(function(u){
      return { id:u.id, store_id:S.store.id, name:u.name, role:u.role, active:true };
    }).concat(local.filter(function(u){ return u.active!==false && !serverIds[u.id]; })
      .map(function(u){ return { id:u.id, store_id:S.store.id, name:u.name, role:u.role, active:true }; }));
  } else if(local.length){
    S.users = local.filter(function(u){ return u.active!==false; })
      .map(function(u){ return { id:u.id, store_id:S.store.id, name:u.name, role:u.role, active:true }; });
  }
  refreshRememberUsers();
}

if($("switchUserBtn")) $("switchUserBtn").addEventListener("click", async function(){
  await refreshUsersForSwitch();
  S.user=null; S.cart=[]; S.managerUntil=0; $("app").classList.add("hidden"); openUserLogin();
});



/* ===================== رقم سر المدير ===================== */

var pinCb = null;
var pinCancelCb = null;


function setPinCancel(fn){ pinCancelCb = fn; }


function requireManager(note, cb, force){
  if(!force && isManagerNow()){ cb(); return; }
  pinCb = cb;
  $("pinModalNote").textContent = note || "";
  $("pinModalErr").classList.add("hidden");
  $("mgrPin").value = "";
  $("pinModal").classList.remove("hidden");
  setTimeout(function(){ $("mgrPin").focus(); },50);
}

if($("pinModalCancel")) $("pinModalCancel").addEventListener("click", function(){
  $("pinModal").classList.add("hidden");
  try{ window.__posApprOps = null; }catch(e){ console.warn("[auth:pinModalCancel:clear-approval-ops]", e); }
  pinCb=null;
  if(pinCancelCb){ var f=pinCancelCb; pinCancelCb=null; f(); }
});


if($("pinModalForm")) $("pinModalForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var pin = $("mgrPin").value.trim();
  var err = $("pinModalErr");
  err.classList.add("hidden");
  try {
    if(isCloud()){
      var ops = window.__posApprOps || null;
      var r = await sbRpc("pos_verify_manager", { p_token:S.sbToken, p_pin:pin, p_ops:(ops && ops.length ? ops : null) });
      if(!r || !r.ok) throw new Error("الرقم السري للمدير غلط.");
      S.approval = r.approval || null;
      S.approvalsByOp = {};
      (r.approvals||[]).forEach(function(x){ S.approvalsByOp[x.op_id] = x.token; });
      window.__posApprOps = null;
    } else {
      var managers = (await dbAll("users")).filter(function(u){ return u.store_id===S.store.id && u.role==="manager" && u.active!==false; });
      var ok=false;
      for(var i=0;i<managers.length;i++){ if(await verifyHash(pin, managers[i].pin)){ ok=true; break; } }
      if(!ok) throw new Error("الرقم السري للمدير غلط.");
    }
  } catch(ex){
    err.textContent = ex.message || "الرقم السري غلط";
    err.classList.remove("hidden");
    return;
  }
  S.managerUntil = Date.now()+10*60000;
  $("pinModal").classList.add("hidden");
  pinCancelCb = null;
  var cb = pinCb; pinCb=null;
  if(cb) cb();
});

/* سقف زمني محلي — عشان الملف ده مايعتمدش على تصدير جديد في api.js */
function withTimeout(p, ms){
  return new Promise(function(resolve, reject){
    var done = false;
    var t = setTimeout(function(){ if(!done){ done = true; reject(new Error("انتهت مهلة الاتصال بالسيرفر")); } }, ms || 8000);
    Promise.resolve(p).then(
      function(v){ if(!done){ done = true; clearTimeout(t); resolve(v); } },
      function(e){ if(!done){ done = true; clearTimeout(t); reject(e); } }
    );
  });
}

/* المزامنة بتطلب موافقة المدير وقت الحاجة — بنسلّمها شاشة الرقم السري */
function __registerApprovalPrompt(fn){
  if(typeof window.__posSetApprovalPrompt === "function"){ window.__posSetApprovalPrompt(fn); return; }
  setTimeout(function(){ if(typeof window.__posSetApprovalPrompt === "function") window.__posSetApprovalPrompt(fn); }, 0);
}
__registerApprovalPrompt(function(note, ops){
  return new Promise(function(resolve){
    try{ window.__posApprOps = (ops && ops.length) ? ops : null; }catch(e){ console.warn("[auth:approvalPrompt:set-approval-ops]", e); }
    var done = false;
    function finish(v){ if(done) return; done = true; try{ setPinCancel(null); }catch(e){ console.warn("[auth:approvalPrompt:clear-pin-cancel]", e); } resolve(v); }
    try{
      setPinCancel(function(){ finish(null); });
      /* force: لازم رقم سر جديد كل مرة — التوكن بيخلص بعد ١٠ دقايق، والتوكن القديم هو سبب رفض المزامنة */
      requireManager(note, function(){ finish(S.approval ? {first:S.approval, byOp:(S.approvalsByOp||{})} : null); }, true);
    }catch(e){ finish(null); }
  });
});

export { doLogout, isManagerNow, startSession, pinCb, requireManager, setPinCancel, restoreRemember, rememberStore, rememberUser, rememberView, refreshRememberUsers, refreshRememberStore, refreshUsersForSwitch, clearRemember };
