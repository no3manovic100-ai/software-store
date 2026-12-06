import { flushOutbox, isCloud, isNetworkError, loadPerms, loadProducts, loadShift, refreshPending, sbRpc } from "./api.js";
import { S, can } from "./config.js";
import { dbAll, metaSet } from "./db.js";
import { renderAll, switchView } from "./router.js";
import { $, focusBarcode, verifyHash } from "./util.js";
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

async function startSession(){
  S.cart = []; S.ret = null; S.retSel = {}; S.ex = null; S.pay="cash"; S.cat="الكل";
  ["bootScreen","setupScreen","storeLogin","userLogin","recoverScreen","lockScreen"].forEach(function(id){ var el=$(id); if(el) el.classList.add("hidden"); });
  $("app").classList.remove("hidden");
  $("sideStoreName").textContent = S.store.name;
  $("sideUserName").textContent = S.user.name + " · " + (S.user.role==="manager"?"مدير المحل":"كاشير");
  $("userChip").textContent = "👤 " + S.user.name + (S.user.role==="manager"?" (مدير)":" (كاشير)");
  await loadProducts();
  await loadPerms();
  await loadShift();
  applyPermUI();
  renderAll();
  switchView("pos");
  focusBarcode();
  await refreshPending();
  flushOutbox(true);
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

function rememberStore(){
  var r = readRemember() || {};
  delete r.userId; delete r.userName; delete r.userRole; delete r.view;
  r.storeId = S.store && S.store.id;
  r.storeName = S.store && S.store.name;
  r.storeCode = S.store && S.store.code;
  r.token = S.sbToken || null;
  r.users = (S.users||[]).map(function(u){ return { id:u.id, name:u.name, role:u.role }; });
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
  S.store = { id:r.storeId, name:r.storeName || "المحل", code:r.storeCode || "" };
  S.users = (r.users||[]).map(function(u){ return { id:u.id, store_id:r.storeId, name:u.name, role:u.role, active:true }; });
  S.user = { id:r.userId, store_id:r.storeId, name:r.userName || "", role:r.userRole || "cashier", active:true };
  S.sbToken = r.token || null;
  if(S.sbToken){ S.cfg.sb_token = S.sbToken; try{ await metaSet("cfg", S.cfg); }catch(e){} }
  // توكن ميت (اتقفل من جهاز تاني أو انتهت مدته): نرجّع لشاشة الدخول بدل ما نفتح بصلاحيات قديمة
  if(isCloud() && S.sbToken && navigator.onLine){
    try { await sbRpc("pos_me_perms", { p_token:S.sbToken }); }
    catch(e){ if(!isNetworkError(e)){ clearRemember(); return false; } }
  }
  S.managerUntil = S.user.role==="manager" ? Date.now()+10*60000 : 0;
  try { await startSession(); } catch(e){ clearRemember(); return false; }
  var v = r.view || "pos";
  if(v !== "pos"){ try{ switchView(v); }catch(e){} }
  return true;
}


function doLogout(){
  // قفل الجلسة بالكامل: المستخدم والصلاحيات والكاش والسلة، ومسح «تذكرني»
  clearRemember();
  S.store=null; S.user=null; S.users=[]; S.cart=[]; S.shift=null; S.sbToken=null;
  S.perms=[]; S.permSet=null; S.approval=null; S.managerUntil=0;
  S.ret=null; S.retSel={}; S.ex=null; S.pay="cash";
  try{ sessionStorage.clear(); }catch(e){}
  try{ $("discValue").value=0; $("paidInput").value=""; }catch(e){}
  $("app").classList.add("hidden");
  showStoreLogin();
  $("storePass").value="";
}

var _lb = $("logoutBtn"); if(_lb) _lb.addEventListener("click", doLogout);
var _lt = $("logoutTopBtn"); if(_lt) _lt.addEventListener("click", doLogout);


$("switchUserBtn").addEventListener("click", function(){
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

$("pinModalCancel").addEventListener("click", function(){
  $("pinModal").classList.add("hidden");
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
      var r = await sbRpc("pos_verify_manager", { p_token:S.sbToken, p_pin:pin });
      if(!r || !r.ok) throw new Error("الرقم السري للمدير غلط.");
      S.approval = r.approval || null;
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

export { doLogout, isManagerNow, startSession, pinCb, requireManager, setPinCancel, restoreRemember, rememberStore, rememberUser, rememberView, clearRemember };
