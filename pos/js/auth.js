import { flushOutbox, isCloud, loadPerms, loadProducts, loadShift, refreshPending, sbRpc } from "./api.js";
import { S, can } from "./config.js";
import { dbAll } from "./db.js";
import { renderAll, switchView } from "./router.js";
import { $, verifyHash } from "./util.js";
import { openUserLogin, showStoreLogin } from "./views/setup.js";



/* نظهر بس الأزرار اللي المستخدم عنده صلاحيتها */
function applyPermUI(){
  var btns = document.querySelectorAll("#mainNav .nav-btn[data-perm]");
  for(var i=0;i<btns.length;i++){
    btns[i].classList.toggle("hidden", !can(btns[i].getAttribute("data-perm")));
  }
}


function isManagerNow(){ return S.user && S.user.role==="manager" && Date.now() < S.managerUntil; }



/* ---- بدء الجلسة ---- */

async function startSession(){
  S.cart = []; S.ret = null; S.retSel = {}; S.pay="cash"; S.cat="الكل";
  $("userLogin").classList.add("hidden");
  $("lockScreen").classList.add("hidden");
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
  await refreshPending();
  flushOutbox(true);
}


$("logoutBtn").addEventListener("click", function(){
  S.store=null; S.user=null; S.users=[]; S.cart=[]; S.shift=null; S.sbToken=null;
  $("app").classList.add("hidden"); showStoreLogin(); $("storePass").value="";
});


$("switchUserBtn").addEventListener("click", function(){
  S.user=null; S.cart=[]; S.managerUntil=0; $("app").classList.add("hidden"); openUserLogin();
});



/* ===================== رقم سر المدير ===================== */

var pinCb = null;


function requireManager(note, cb, force){
  if(!force && isManagerNow()){ cb(); return; }
  pinCb = cb;
  $("pinModalNote").textContent = note || "";
  $("pinModalErr").classList.add("hidden");
  $("mgrPin").value = "";
  $("pinModal").classList.remove("hidden");
  setTimeout(function(){ $("mgrPin").focus(); },50);
}

$("pinModalCancel").addEventListener("click", function(){ $("pinModal").classList.add("hidden"); pinCb=null; });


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
  var cb = pinCb; pinCb=null;
  if(cb) cb();
});

export { isManagerNow, startSession, pinCb, requireManager };
