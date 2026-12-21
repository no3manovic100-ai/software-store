import { isManagerNow, requireManager } from "./auth.js";
import { S, can } from "./config.js";
import { $, focusBarcode, toast } from "./util.js";
import { renderAudit } from "./views/audit.js";
import { renderCart } from "./views/cart.js";
import { renderCats, renderProducts } from "./views/cashier.js";
import { renderItems } from "./views/items.js";
import { renderReceive } from "./views/receive.js";
import { renderLabels } from "./views/labels.js";
import { renderSeason } from "./views/season.js";
import { renderReservations } from "./views/reservations.js";
import { renderInstalments } from "./views/instalments.js";
import { renderReports } from "./views/reports.js";
import { renderSettings } from "./views/settings.js";
import { renderUsersView } from "./views/users.js";
import { renderRolesView } from "./views/roles.js";
import { renderPromotionsView } from "./views/promotions.js";
import { renderCustomersView } from "./views/customers.js";
import { renderStockView } from "./views/stock.js";
import { renderShift, renderShiftBanner, renderShiftChip } from "./views/shift.js";



/* ===================== التنقل ===================== */

var VIEW_TITLES = { pos:"الكاشير", customers:"العملاء", inventory:"الأصناف والمخزون", suppliers:"الموردين", purchases:"استلام بضاعة", labels:"تيكت الباركود", season:"الموسم والراكد", reservations:"الحجوزات والعربون", instalments:"أقساط العملاء", stock:"حركة المخزون", reports:"التقارير", shift:"الوردية X / Z", audit:"سجل التعديلات", users:"المستخدمون", roles:"الأدوار والصلاحيات", promotions:"العروض والتسعير", settings:"الإعدادات" };


function switchView(v){
  var btn = document.querySelector('#mainNav .nav-btn[data-view="'+v+'"]');
  var perm = btn && btn.getAttribute("data-perm");
  if(perm && !can(perm)){ toast("مالكش صلاحية الصفحة دي"); return; }
  var needsMgr = btn && btn.getAttribute("data-manager")==="1" && !perm;
  if(needsMgr && !isManagerNow()){
    requireManager("الصفحة دي للمدير — ادخل رقم سر المدير", function(){ switchView(v); });
    return;
  }
  S.view = v;
  try{
    var _rm = JSON.parse(localStorage.getItem("pos_remember_v1")||"null");
    if(_rm && _rm.userId){ _rm.view = v; localStorage.setItem("pos_remember_v1", JSON.stringify(_rm)); }
  }catch(e){}
  ["pos","inventory","stock","suppliers","purchases","labels","reservations","instalments","season","reports","shift","audit","users","roles","promotions","customers","settings"].forEach(function(name){
    var el = $("view-"+name); if(el) el.classList.toggle("hidden", name!==v);
  });
  var btns = document.querySelectorAll("#mainNav .nav-btn");
  for(var i=0;i<btns.length;i++) btns[i].classList.toggle("active", btns[i].getAttribute("data-view")===v);
  $("viewTitle").textContent = VIEW_TITLES[v] || "";
  try{ window.scrollTo(0,0); }catch(e){}
  if(v==="reports") renderReports();
  if(v==="inventory") renderItems();
  if(v==="labels") renderLabels();
  if(v==="season") renderSeason();
  if(v==="reservations") renderReservations();
  if(v==="instalments") renderInstalments();
  if(v==="shift") renderShift();
  if(v==="audit") renderAudit();
  if(v==="stock") renderStockView();
  if(v==="customers") renderCustomersView();
  if(v==="purchases") renderReceive();
  if(v==="users") renderUsersView();
  if(v==="roles") renderRolesView();
  if(v==="promotions") renderPromotionsView();
  if(v==="settings") renderSettings();
  if(v==="pos") focusBarcode();
}

var navBtns = document.querySelectorAll("#mainNav .nav-btn");


for(var n=0;n<navBtns.length;n++){
  navBtns[n].addEventListener("click", function(){ switchView(this.getAttribute("data-view")); });
}


/* ===================== الكاشير ===================== */

function renderAll(){
  renderCats(); renderProducts(); renderCart(); renderShiftChip(); renderShiftBanner();
  if(S.view==="inventory") renderItems();
  if(S.view==="reports") renderReports();
  if(S.view==="shift") renderShift();
}

export { VIEW_TITLES, switchView, navBtns, renderAll };
