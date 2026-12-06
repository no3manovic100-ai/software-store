import { isManagerNow, requireManager } from "./auth.js";
import { S } from "./config.js";
import { $ } from "./util.js";
import { renderAudit } from "./views/audit.js";
import { renderCart } from "./views/cart.js";
import { renderCats, renderProducts } from "./views/cashier.js";
import { renderInventory } from "./views/inventory.js";
import { renderReports } from "./views/reports.js";
import { renderSettings } from "./views/settings.js";
import { renderShift, renderShiftBanner, renderShiftChip } from "./views/shift.js";



/* ===================== التنقل ===================== */

var VIEW_TITLES = { pos:"الكاشير", inventory:"المخزون", reports:"التقارير", shift:"الوردية X / Z", audit:"سجل التعديلات", settings:"الإعدادات" };


function switchView(v){
  var btn = document.querySelector('#mainNav .nav-btn[data-view="'+v+'"]');
  var needsMgr = btn && btn.getAttribute("data-manager")==="1";
  if(needsMgr && !isManagerNow()){
    requireManager("الصفحة دي للمدير — ادخل رقم سر المدير", function(){ switchView(v); });
    return;
  }
  S.view = v;
  ["pos","inventory","reports","shift","audit","settings"].forEach(function(name){
    var el = $("view-"+name); if(el) el.classList.toggle("hidden", name!==v);
  });
  var btns = document.querySelectorAll("#mainNav .nav-btn");
  for(var i=0;i<btns.length;i++) btns[i].classList.toggle("active", btns[i].getAttribute("data-view")===v);
  $("viewTitle").textContent = VIEW_TITLES[v] || "";
  if(v==="reports") renderReports();
  if(v==="inventory") renderInventory();
  if(v==="shift") renderShift();
  if(v==="audit") renderAudit();
  if(v==="settings") renderSettings();
}

var navBtns = document.querySelectorAll("#mainNav .nav-btn");


for(var n=0;n<navBtns.length;n++){
  navBtns[n].addEventListener("click", function(){ switchView(this.getAttribute("data-view")); });
}


/* ===================== الكاشير ===================== */

function renderAll(){
  renderCats(); renderProducts(); renderCart(); renderShiftChip(); renderShiftBanner();
  if(S.view==="inventory") renderInventory();
  if(S.view==="reports") renderReports();
  if(S.view==="shift") renderShift();
}

export { VIEW_TITLES, switchView, navBtns, renderAll };
