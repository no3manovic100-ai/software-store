import { deviceBackupDaily, deviceRegister, ensureInvoiceBlock, flushOutbox, isCloud, isNetworkError, loadBranches, loadCustomers, loadPerms, loadProducts, loadPromos, loadShift, refreshPending, sbRpc, scopeLocalStore, switchBranch } from "./api.js";
import { S, can } from "./config.js";
import { dbAll, dbGet, dbPut, metaSet } from "./db.js";
import { cloudOn, getToken as getCloudToken, setToken as setCloudToken, userLogin } from "./cloud.js";
import { renderAll, switchView } from "./router.js";
import { $, esc, focusBarcode, makeHash, toast, verifyHash } from "./util.js";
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
 try{ var r=await fetch("https://usvjempuolhcfqokssby.supabase.co/rest/v1/rpc/platform_license_status",{method:"POST",headers:{apikey:"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVzdmplbXB1b2xoY2Zxb2tzc2J5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MDAyOTIsImV4cCI6MjExMjA3NjI5Mn0.Qmhjcq_ePOehHr3XWpSpPDEqeESnb0MARSaCPv_R4aQ",Authorization:"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVzdmplbXB1b2xoY2Zxb2tzc2J5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MDAyOTIsImV4cCI6MjExMjA3NjI5Mn0.Qmhjcq_ePOehHr3XWpSpPDEqeESnb0MARSaCPv_R4aQ","Content-Type":"application/json"},body:JSON.stringify({p_system_slug:"clothes",p_tenant_ref:S.store.code})});
  if(!r.ok) return; var lic=await r.json(); S.license=lic; S.features=lic.features||{};
  if(lic.status!=="unknown"&&!lic.active){ document.body.innerHTML='<div style="min-height:100vh;display:grid;place-items:center;background:var(--bg,#eef6f5);font-family:system-ui;padding:20px;direction:rtl"><div style="background:#fff;border-radius:20px;padding:36px;max-width:480px;text-align:center;box-shadow:0 20px 50px #0002"><div style="font-size:52px">⏰</div><h1 style="color:var(--teal,#0f766e)">انتهى الاشتراك</h1><p>اشتراك المحل انتهى يوم <b>'+(lic.ends_at||'')+'</b></p><p>لتجديد الاشتراك تواصل معنا على <b dir="ltr">01000064045</b></p><button onclick="location.reload()" style="background:var(--teal,#0f766e);color:#fff;border:0;border-radius:12px;padding:12px 28px;font-weight:700;cursor:pointer">إعادة المحاولة بعد التجديد</button></div></div>'; return; }
 }catch(e){}
}
async function startSession(){
  S.cart = []; S.ret = null; S.retSel = {}; S.ex = null; S.pay="cash"; S.split=false; S.cat="الكل";
  ["bootScreen","setupScreen","storeLogin","userLogin","recoverScreen","lockScreen"].forEach(function(id){ var el=$(id); if(el) el.classList.add("hidden"); });
  $("app").classList.remove("hidden");
  $("sideStoreName").textContent = S.store.name;
  $("sideUserName").textContent = S.user.name + " · " + (S.user.role==="manager"?"مدير المحل":"كاشير");
  $("userChip").textContent = "👤 " + S.user.name + (S.user.role==="manager"?" (مدير)":" (كاشير)");
  /* التطبيق ظاهر خلاص بالبيانات المحفوظة: أي نداء سيرفر هنا بسقف زمني
     عشان شبكة بطيئة أو سيرفر واقع مايسيبش الشاشة فاضية */
  var cloudDown = false;
  try { await withTimeout(loadProducts(), 6000); } catch(e){ cloudDown = true; S.online = false; }
  try { await withTimeout(loadPerms(), 6000); } catch(e){ cloudDown = true; }
  try { await withTimeout(loadShift(), 3000); } catch(e){}
  /* الماكينة: كل جهاز بياخد رقمه واسمه من السيرفر، وبعدها بنمسح أي صف محلي لمحل تاني */
  try { await withTimeout(deviceRegister().then(function(r){ if(r && S.store){ S.store.register_id = String(r.number); } }), 6000); } catch(e){}
  try { await withTimeout(scopeLocalStore(), 4000); } catch(e){}
  try { setTimeout(function(){ deviceBackupDaily(); }, 3000); } catch(e){}
  /* جلسة مستعادة من «تذكرني»: S.store بيكون نسخة مختصرة — بنجيب صف المحل كامل من السيرفر
     عشان الضريبة والنقاط وإعدادات الطباعة تفضل صح بعد أي تحديث للصفحة */
  if(isCloud() && S.sbToken && S.store && S.store.vat_bp === undefined){
    try {
      var _st = await withTimeout(sbRpc("pos_store_get", { p_token:S.sbToken }), 5000);
      if(_st && _st.id){ S.store = Object.assign({}, S.store, _st); $("sideStoreName").textContent = S.store.name; }
    } catch(e){}
  }
  applyPermUI();
  renderAll();
  switchView("pos");
  focusBarcode();
  await refreshBranchUI();
  wireBranchSwitch();
  /* أرقام الفواتير: بناخد بلوك للجهاز من السيرفر أول ما ندخل والنت شغال — عشان لو النت قطع بعد كده يفضل يبيع */
  if(isCloud() && S.sbToken && S.store){ try{ await withTimeout(ensureInvoiceBlock(false), 5000); }catch(e){} }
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
    try { await switchBranch(bs[0].id); rememberStore(); $("sideStoreName").textContent = S.store.name; } catch(e){}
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
      $("sideStoreName").textContent = S.store.name;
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
  try{ localStorage.setItem(RM_KEY, JSON.stringify(obj)); }catch(e){}
}

function clearRemember(){
  try{ localStorage.removeItem(RM_KEY); }catch(e){}
}

/* «تذكرني» بيحفظ معرّفات وتوكن بس — لا دور ولا اسم ولا قايمة مستخدمين ولا نسخة المحل
   (النسخة الكاملة كان فيها hash كلمة سر المحل). الدور والاسم بيتجابوا وقت الاسترجاع
   من قاعدة بيانات الجهاز/السيرفر، مش من localStorage القابل للتعديل. */
function rememberStore(){
  var r = readRemember() || {};
  /* تبديل فرع في نفس الجلسة بيحافظ على المستخدم؛ دخول محل جديد بيمسحه */
  var sameSession = !!(S.user && r.userId && r.userId === S.user.id);
  var keepUser = sameSession ? r.userId : null, keepView = sameSession ? r.view : null;
  r = {};
  r.storeId = S.store && S.store.id;
  r.storeCode = S.store && S.store.code;
  r.token = S.sbToken || null;
  if(keepUser){ r.userId = keepUser; if(keepView) r.view = keepView; }
  writeRemember(r);
}

function rememberUser(){
  var r = readRemember() || {};
  var view = (r.userId && S.user && r.userId === S.user.id) ? r.view : null;
  r = {};
  r.storeId = S.store && S.store.id;
  r.storeCode = S.store && S.store.code;
  r.token = S.sbToken || null;
  r.userId = S.user && S.user.id;
  if(view) r.view = view;
  writeRemember(r);
}

function rememberView(v){
  var r = readRemember();
  if(!r || !r.userId) return;
  r.view = v;
  writeRemember(r);
}

/* الرجوع لجلسة محفوظة بعد تحديث الصفحة أو إعادة فتح التطبيق.
   التحقق قبل فتح الشاشة: المحل والمستخدم والدور من IndexedDB (مش من localStorage)،
   وفي وضع Supabase التوكن بيتحقق منه على السيرفر الأول لو النت شغال.
   تعديل localStorage (دور=مدير مثلاً) ما بيغيّرش أي صلاحية. */
async function restoreRemember(){
  var r = readRemember();
  if(!r || !r.storeId || !r.userId) return false;
  /* جلسة سحابية من غير توكن = مش جلسة موثقة */
  if(isCloud() && !r.token){ clearRemember(); return false; }
  var storeRec = null, userRec = null, usersRec = [];
  try{
    storeRec = await dbGet("stores", r.storeId);
    userRec = await dbGet("users", r.userId);
    usersRec = (await dbAll("users")).filter(function(u){ return u.store_id === r.storeId && u.active !== false; });
  }catch(e){}
  var tokenOk = null;   /* null=ماتحققش (أوفلاين/محلي)، true/false=رد السيرفر */
  if(isCloud() && r.token && navigator.onLine){
    try{
      await withTimeout(sbRpc("pos_me_perms", { p_token:r.token }), 8000);
      tokenOk = true;
    }catch(e){
      var m = String((e && e.message) || e);
      if(isNetworkError(e) || /مهلة/.test(m)) tokenOk = null;   // شبكة: نكمل بالكاش المحلي الموثق
      else tokenOk = false;
    }
    if(tokenOk === false){ clearRemember(); toast("انتهت الجلسة — سجّل الدخول من جديد"); return false; }
  }
  if(storeRec && userRec && userRec.store_id === r.storeId && userRec.active !== false){
    S.store = Object.assign({}, storeRec);   /* hash كلمة السر بيضل في الذاكرة بس — registerLocalStore بيحافظ عليه في IDB */
    S.users = usersRec.map(function(u){ return { id:u.id, store_id:u.store_id, name:u.name, role:u.role, active:true }; });
    S.user = { id:userRec.id, store_id:userRec.store_id, name:userRec.name, role:userRec.role, active:true };
  } else if(isCloud() && tokenOk === true){
    /* فرع سحابي مش محفوظ محلياً: التوكن اتحقق على السيرفر، والمحل بيتجاب منه،
       والدور بيبدأ كاشير (أقل صلاحية) لحد ما loadPerms/رقم المدير يثبت غير كده */
    var srvStore = null;
    try{ srvStore = await withTimeout(sbRpc("pos_store_get", { p_token:r.token }), 5000); }catch(e){}
    if(!srvStore || !srvStore.id){ clearRemember(); return false; }
    S.store = srvStore;
    S.users = usersRec.map(function(u){ return { id:u.id, store_id:u.store_id, name:u.name, role:u.role, active:true }; });
    S.user = { id:r.userId, store_id:srvStore.id, name:"", role:"cashier", active:true };
  } else {
    /* مفيش سجل موثق على الجهاز ومفيش تحقق سيرفر: ما نفتحش جلسة من localStorage */
    clearRemember();
    return false;
  }
  S.sbToken = r.token || null;
  if(S.sbToken){ S.cfg.sb_token = S.sbToken; try{ await metaSet("cfg", S.cfg); }catch(e){} }
  S.perms = []; S.permSet = {}; S.approval = null; S.approvalsByOp = {};
  S.managerUntil = 0;   /* الاسترجاع ما بيدّيش صلاحية مدير مفتوحة — رقم المدير بيتطلب من جديد */
  try { await startSession(); } catch(e){ clearRemember(); S.store=null; S.user=null; S.sbToken=null; return false; }
  var v = r.view || "pos";
  if(v !== "pos"){ try{ switchView(v); }catch(e){} }
  return true;
}


async function doLogout(){
  // قفل الجلسة بالكامل: المستخدم والصلاحيات والسلة و«تذكرني» وكل التوكنات المحفوظة
  clearRemember();
  S.store=null; S.user=null; S.users=[]; S.cart=[]; S.shift=null; S.sbToken=null;
  S.perms=[]; S.permSet=null; S.approval=null; S.approvalsByOp={}; S.managerUntil=0;
  S.offlineLogin=false; S.offlinePass=null; S.offlinePin=null; S._storePass=null;
  try{ window.__posApprOps = null; }catch(e){}
  pinCb=null; pinCancelCb=null;
  if(S.cfg && S.cfg.sb_token){ delete S.cfg.sb_token; try{ await metaSet("cfg", S.cfg); }catch(e){} }
  try{ await setCloudToken(null); }catch(e){}   /* توكن cl_ المحفوظ في meta */
  S.ret=null; S.retSel={}; S.ex=null; S.pay="cash"; S.split=false;
  try{ sessionStorage.clear(); }catch(e){}
  try{ $("discValue").value=0; $("paidInput").value=""; }catch(e){}
  $("app").classList.add("hidden");
  showStoreLogin();
  $("storePass").value="";
}

var _lb = $("logoutBtn"); if(_lb) _lb.addEventListener("click", doLogout);
var _lt = $("logoutTopBtn"); if(_lt) _lt.addEventListener("click", doLogout);


$("switchUserBtn").addEventListener("click", function(){
  S.user=null; S.cart=[]; S.managerUntil=0; S.approval=null; S.approvalsByOp={};
  S.perms=[]; S.permSet={}; S.offlinePin=null;
  try{ window.__posApprOps = null; }catch(e){}
  $("app").classList.add("hidden"); openUserLogin();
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

$("pinModalCancel").addEventListener("click", function(){
  $("pinModal").classList.add("hidden");
  try{ window.__posApprOps = null; }catch(e){}
  pinCb=null;
  if(pinCancelCb){ var f=pinCancelCb; pinCancelCb=null; f(); }
});


$("pinModalForm").addEventListener("submit", async function(e){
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
      if(!ok && cloudOn() && navigator.onLine){
        /* جهاز جديد: المدير لسه ما دخلش هنا فمفيش hash محلي — نتحقق على السيرفر
           بـ cl_user_login، ولو نجح نحفظ الـ hash للمرات الجاية */
        var _tok = null;
        try{ _tok = await getCloudToken(); }catch(e){}
        if(_tok){
          for(var j=0;j<managers.length && !ok;j++){
            try{
              var _r = await userLogin(_tok, managers[j].id, pin);
              if(_r && _r.ok !== false && (_r.id || _r.user || _r.token || _r.ok === true)){
                ok = true;
                if(_r.token){ try{ await setCloudToken(_r.token); }catch(e){} }
                try{ var _m = Object.assign({}, managers[j], { pin: await makeHash(pin) }); await dbPut("users", _m); }catch(e){}
              }
            }catch(e){ /* رقم غلط للمدير ده: نجرب اللي بعده */ }
          }
        }
      }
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
    try{ window.__posApprOps = (ops && ops.length) ? ops : null; }catch(e){}
    var done = false;
    function finish(v){ if(done) return; done = true; try{ setPinCancel(null); }catch(e){} resolve(v); }
    try{
      setPinCancel(function(){ finish(null); });
      /* force: لازم رقم سر جديد كل مرة — التوكن بيخلص بعد ١٠ دقايق، والتوكن القديم هو سبب رفض المزامنة */
      requireManager(note, function(){ finish(S.approval ? {first:S.approval, byOp:(S.approvalsByOp||{})} : null); }, true);
    }catch(e){ finish(null); }
  });
});

export { doLogout, isManagerNow, startSession, pinCb, requireManager, setPinCancel, restoreRemember, rememberStore, rememberUser, rememberView, clearRemember };
