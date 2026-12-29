import { isManagerNow, requireManager } from "./auth.js";
import { S, can, featureOn, FEATURE_UPGRADE_MSG } from "./config.js";
import { $, toast } from "./util.js";
import { renderAudit } from "./views/audit.js";
import { renderCart } from "./views/cart.js";
import { renderCats, renderProducts } from "./views/cashier.js";
import { renderInventory } from "./views/inventory.js";
import { renderReports } from "./views/reports.js";
import { renderInvoicesView } from "./views/invoices.js";
import { renderSettings } from "./views/settings.js";
import { renderUsersView } from "./views/users.js";
import { renderRolesView } from "./views/roles.js";
import { renderPromotionsView } from "./views/promotions.js";
import { renderPurchasesView } from "./views/purchases.js";
import { renderSuppliersView } from "./views/suppliers.js";
import { renderCustomersView } from "./views/customers.js";
import { renderStockView } from "./views/stock.js";
import { renderShift, renderShiftBanner, renderShiftChip } from "./views/shift.js";
import { renderLabelsView, renderCashView } from "./views/extras.js";
import { renderDelivery } from "./views/delivery.js";
import { renderNotificationsView } from "./views/notifications.js";



/* ===================== التنقل ===================== */

var VIEW_TITLES = { pos:"الكاشير", invoices:"الفواتير", customers:"العملاء", inventory:"المخزون", suppliers:"الموردين", purchases:"المشتريات", stock:"حركة المخزون", reports:"التقارير", shift:"الورديات والصندوق", audit:"سجل التعديلات", users:"المستخدمون", roles:"الأدوار والصلاحيات", promotions:"العروض والتسعير", labels:"ملصقات الأسعار", notifications:"الإشعارات", cash:"المصروفات والصندوق", delivery:"أوردرات الدليفري", settings:"الإعدادات" };


var VIEW_FEATURE = { labels:"labels", cash:"cash_expenses", delivery:"online_delivery" };
function applyFeatureUI(){
  Object.keys(VIEW_FEATURE).forEach(function(v){
    var btn = document.querySelector('#mainNav .nav-btn[data-view="'+v+'"]');
    if(btn) btn.classList.toggle("hidden", !featureOn(VIEW_FEATURE[v]));
  });
  var cam = document.getElementById("camScanBtn");
  if(cam) cam.classList.toggle("hidden", !featureOn("camera_barcode"));
}
function switchView(v){
  if(VIEW_FEATURE[v] && !featureOn(VIEW_FEATURE[v])){ toast(FEATURE_UPGRADE_MSG); return; }
  var btn = document.querySelector('#mainNav .nav-btn[data-view="'+v+'"]');
  var perm = btn && btn.getAttribute("data-perm");
  if(perm && !can(perm)){ toast("مالكش صلاحية الصفحة دي"); return; }
  var needsMgr = btn && btn.getAttribute("data-manager")==="1" && !perm;
  if(needsMgr && !isManagerNow()){
    requireManager("الصفحة دي للمدير — ادخل رقم سر المدير", function(){ switchView(v); });
    return;
  }
  S.view = v;
  document.body.classList.toggle("view-pos-active", v==="pos");
  if(v==="pos") setTimeout(function(){ var si=$("searchInput"); if(si) si.focus(); }, 60);
  try{ if(window.POS && window.POS.closeDrawer) window.POS.closeDrawer(); }catch(e){}
  try{
    var _rm = JSON.parse(localStorage.getItem("rpos_remember_v1")||"null");
    if(_rm && _rm.userId){ _rm.view = v; localStorage.setItem("rpos_remember_v1", JSON.stringify(_rm)); }
  }catch(e){}
  ["pos","invoices","inventory","stock","suppliers","purchases","reports","shift","audit","users","roles","promotions","customers","labels","notifications","cash","delivery","settings"].forEach(function(name){
    var el = $("view-"+name); if(el) el.classList.toggle("hidden", name!==v);
  });
  var btns = document.querySelectorAll("#mainNav .nav-btn");
  for(var i=0;i<btns.length;i++) btns[i].classList.toggle("active", btns[i].getAttribute("data-view")===v);
  $("viewTitle").textContent = VIEW_TITLES[v] || "";
  if(v==="invoices") renderInvoicesView();
  if(v==="reports") renderReports();
  if(v==="inventory") renderInventory();
  if(v==="shift") renderShift();
  if(v==="audit") renderAudit();
  if(v==="stock") renderStockView();
  if(v==="suppliers") renderSuppliersView();
  if(v==="customers") renderCustomersView();
  if(v==="purchases") renderPurchasesView();
  if(v==="users") renderUsersView();
  if(v==="roles") renderRolesView();
  if(v==="promotions") renderPromotionsView();
  if(v==="labels") renderLabelsView();
  if(v==="notifications") renderNotificationsView();
  if(v==="cash") renderCashView();
  if(v==="delivery") renderDelivery();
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

export { VIEW_TITLES, switchView, navBtns, renderAll, applyFeatureUI };
