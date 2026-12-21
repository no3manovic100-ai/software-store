import { isCloud, loadPromos, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { $, esc, fmtN, fmtP, parseMoney, toast } from "../util.js";
import { renderCart } from "./cart.js";


/* ===================== العروض ===================== */

var KIND_NAME = { percent:"نسبة مئوية", amount:"مبلغ ثابت", qty_break:"سعر كمية", bxgy:"اشتر X خد Y" };
var editing = null;


function online(){ return isCloud() && !!S.sbToken && navigator.onLine; }

function cats(){
  var m = {};
  (S.products||[]).forEach(function(p){ if(p.category) m[p.category] = 1; });
  return Object.keys(m);
}

function localDay(iso){
  if(!iso) return "";
  var d = new Date(iso);
  if(isNaN(d.getTime())) return "";
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}

function promoStatus(p){
  var now = Date.now();
  var s = p.starts_at ? new Date(p.starts_at).getTime() : 0;
  var e = p.ends_at ? new Date(p.ends_at).getTime() : null;
  if(p.active === false) return { txt:"متوقف", cls:"low" };
  if(s > now) return { txt:"لسه مبدأش", cls:"warn" };
  if(e !== null && e < now) return { txt:"منتهي", cls:"low" };
  return { txt:"ساري", cls:"ok" };
}

function targetName(p){
  if(p.scope === "category") return "فئة: " + (p.category || "—");
  var pr = (S.products||[]).filter(function(x){ return x.id === p.product_id; })[0];
  return pr ? pr.name : "صنف مش موجود";
}

function valueText(p){
  if(p.kind === "percent") return ((p.value_bp||0)/100).toLocaleString("ar-EG-u-nu-latn",{maximumFractionDigits:2}) + "٪";
  if(p.kind === "amount") return fmtP(p.value_amount||0);
  if(p.kind === "qty_break") return fmtN((p.min_qty_milli||0)/1000) + " بسعر " + fmtP(p.bundle_price||0);
  if(p.kind === "bxgy") return "اشتر " + fmtN((p.buy_milli||0)/1000) + " خد " + fmtN((p.free_milli||0)/1000) + " مجاناً";
  return "";
}


function fillPickers(){
  var sel = $("promoProduct");
  if(sel){
    sel.innerHTML = (S.products||[]).map(function(p){
      return '<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>';
    }).join("") || '<option value="">مفيش أصناف</option>';
  }
  var dl = $("promoCats");
  if(dl){ dl.innerHTML = cats().map(function(c){ return '<option value="'+esc(c)+'"></option>'; }).join(""); }
}


function toggleKindFields(){
  var kind = $("promoKind").value, scope = $("promoScope").value;
  var show = function(id, on){ var el = $(id); if(el) el.style.display = on ? "" : "none"; };
  show("promoFProduct", scope === "product");
  show("promoFCategory", scope === "category");
  show("promoFPercent", kind === "percent");
  show("promoFAmount", kind === "amount");
  show("promoFQty", kind === "qty_break");
  show("promoFQty2", kind === "qty_break");
  show("promoFBxgy", kind === "bxgy");
  show("promoFBxgy2", kind === "bxgy");
}


function resetForm(){
  editing = null;
  $("promoName").value = ""; $("promoPercent").value = ""; $("promoAmount").value = "";
  $("promoMinQty").value = ""; $("promoBundle").value = ""; $("promoBuy").value = ""; $("promoFree").value = "";
  $("promoStart").value = localDay(new Date().toISOString()); $("promoEnd").value = "";
  $("promoActive").checked = true;
  $("promoSubmit").textContent = "إضافة العرض";
  $("promoCancel").classList.add("hidden");
}


function loadInto(p){
  editing = p.id;
  $("promoName").value = p.name || "";
  $("promoKind").value = p.kind || "percent";
  $("promoScope").value = p.scope || "product";
  if(p.scope === "product" && p.product_id) $("promoProduct").value = p.product_id;
  $("promoCategory").value = p.category || "";
  $("promoPercent").value = p.value_bp ? (p.value_bp/100) : "";
  $("promoAmount").value = p.value_amount ? (p.value_amount/100).toFixed(2) : "";
  $("promoMinQty").value = p.min_qty_milli ? (p.min_qty_milli/1000) : "";
  $("promoBundle").value = p.bundle_price ? (p.bundle_price/100).toFixed(2) : "";
  $("promoBuy").value = p.buy_milli ? (p.buy_milli/1000) : "";
  $("promoFree").value = p.free_milli ? (p.free_milli/1000) : "";
  $("promoStart").value = localDay(p.starts_at);
  $("promoEnd").value = localDay(p.ends_at);
  $("promoActive").checked = p.active !== false;
  $("promoSubmit").textContent = "حفظ التعديل";
  $("promoCancel").classList.remove("hidden");
  toggleKindFields();
  try{ $("promoForm").scrollIntoView({behavior:"smooth", block:"start"}); }catch(e){}
}


function formPayload(){
  var kind = $("promoKind").value, scope = $("promoScope").value;
  var o = { name: $("promoName").value.trim(), kind: kind, scope: scope,
    product_id: scope === "product" ? $("promoProduct").value : null,
    category: scope === "category" ? $("promoCategory").value.trim() : null,
    active: $("promoActive").checked, user_name: S.user ? S.user.name : "" };
  if(kind === "percent") o.value_bp = Math.round(Number($("promoPercent").value || 0) * 100);
  if(kind === "amount") o.value_amount = parseMoney($("promoAmount").value);
  if(kind === "qty_break"){
    o.min_qty_milli = Math.round(Number($("promoMinQty").value || 0) * 1000);
    o.bundle_price = parseMoney($("promoBundle").value);
  }
  if(kind === "bxgy"){
    o.buy_milli = Math.round(Number($("promoBuy").value || 0) * 1000);
    o.free_milli = Math.round(Number($("promoFree").value || 0) * 1000);
  }
  var s = $("promoStart").value; if(s) o.starts_at = s + "T00:00:00";
  var e = $("promoEnd").value; if(e) o.ends_at = e + "T23:59:59";
  return o;
}


async function savePromo(){
  if(!can("settings")) return toast("مالكش صلاحية إعدادات المحل.");
  if(!online()) return toast("العروض بتحتاج اتصال بالإنترنت.");
  var p = formPayload();
  if(!p.name) return toast("اكتب اسم العرض.");
  if(p.scope === "product" && !p.product_id) return toast("اختار الصنف.");
  if(p.scope === "category" && !p.category) return toast("اكتب اسم الفئة.");
  if(p.kind === "percent" && !(p.value_bp > 0)) return toast("اكتب نسبة أكبر من صفر.");
  if(p.kind === "amount" && !(p.value_amount > 0)) return toast("اكتب مبلغ أكبر من صفر.");
  if(p.kind === "qty_break" && (!(p.min_qty_milli > 0) || !(p.bundle_price > 0))) return toast("اكتب الكمية وسعرها.");
  if(p.kind === "bxgy" && (!(p.buy_milli > 0) || !(p.free_milli > 0))) return toast("اكتب كمية الشراء وكمية الهدية.");
  var wasEditing = editing;
  if(editing) p.id = editing;
  try{
    await sbRpc("pos_promo_save", { p_token:S.sbToken, p_payload:p });
    toast(wasEditing ? "اتحفظ التعديل." : "اتضاف العرض.");
    resetForm();
    await loadPromos(); renderPromotions(); renderCart();
  }catch(e){ toast("مقدرناش نحفظ: " + (e.message || e)); }
}


/* تعديل/تفعيل/إيقاف/حذف عرض موجود برقم سر المدير الأول حتى لو اللي
   داخل مدير؛ إنشاء عرض جديد من غير رقم سر، والحفظ بعد فتح التعديل
   مش بيطلب الرقم تاني. */
function togglePromo(id, on){
  var p = (S.promos||[]).filter(function(x){ return x.id === id; })[0];
  if(!p) return;
  if(!online()) return toast("التعديل بتحتاج اتصال بالإنترنت.");
  requireManager((on ? "تفعيل" : "إيقاف")+" عرض «"+p.name+"» — محتاج رقم سر المدير",
    function(){ togglePromoGo(id, on); }, true);
}

async function togglePromoGo(id, on){
  var p = (S.promos||[]).filter(function(x){ return x.id === id; })[0];
  if(!p) return;
  if(!online()) return toast("التعديل بتحتاج اتصال بالإنترنت.");
  var payload = { id:p.id, name:p.name, kind:p.kind, scope:p.scope, product_id:p.product_id, category:p.category,
    value_bp:p.value_bp, value_amount:p.value_amount, min_qty_milli:p.min_qty_milli, bundle_price:p.bundle_price,
    buy_milli:p.buy_milli, free_milli:p.free_milli, starts_at:p.starts_at, ends_at:p.ends_at,
    active:on, user_name:S.user ? S.user.name : "" };
  try{
    await sbRpc("pos_promo_save", { p_token:S.sbToken, p_payload:payload });
    toast(on ? "اتفعّل العرض." : "اتوقف العرض.");
    await loadPromos(); renderPromotions(); renderCart();
  }catch(e){ toast("مقدرناش نغيّر العرض: " + (e.message || e)); }
}


function deletePromo(id){
  if(!online()) return toast("الحذف بتحتاج اتصال بالإنترنت.");
  var p = (S.promos||[]).filter(function(x){ return x.id === id; })[0];
  requireManager("حذف عرض"+(p ? " «"+p.name+"»" : "")+" — محتاج رقم سر المدير",
    function(){ deletePromoGo(id); }, true);
}

async function deletePromoGo(id){
  if(!online()) return toast("الحذف بتحتاج اتصال بالإنترنت.");
  if(!confirm("تحذف العرض ده نهائيًا؟")) return;
  try{
    await sbRpc("pos_promo_delete", { p_token:S.sbToken, p_id:id });
    toast("اتحذف العرض.");
    if(editing === id) resetForm();
    await loadPromos(); renderPromotions(); renderCart();
  }catch(e){ toast("مقدرناش نحذف: " + (e.message || e)); }
}


function renderPromotions(){
  var box = $("promoList");
  if(!box) return;
  var list = S.promos || [];
  var head = '<div class="card" style="margin-bottom:12px"><div style="display:flex;align-items:center;gap:8px">'
    + '<b>العروض المحفوظة</b><span class="chip">' + fmtN(list.length) + '</span></div>'
    + (online() ? "" : '<div class="mini" style="margin-top:6px;color:var(--orange)">مفيش اتصال — دي آخر نسخة محفوظة على الجهاز. الإنشاء والتعديل بتحتاج إنترنت.</div>')
    + '</div>';
  box.innerHTML = head + (list.length ? list.map(function(p){
    var st = promoStatus(p);
    return '<div class="card" style="margin-bottom:10px;padding:10px">'
      + '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">'
      +   '<div><b>' + esc(p.name) + '</b> <span class="badge ' + st.cls + '">' + st.txt + '</span>'
      +     '<div class="mini" style="margin-top:4px">' + esc(KIND_NAME[p.kind] || p.kind) + ' · ' + esc(targetName(p)) + ' · <b>' + valueText(p) + '</b></div>'
      +     '<div class="mini">من ' + esc(localDay(p.starts_at) || "—") + (p.ends_at ? ' لحد ' + esc(localDay(p.ends_at)) : ' بدون تاريخ انتهاء') + '</div>'
      +   '</div>'
      +   '<div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap">'
      +     '<button type="button" class="btn-ghost btn-sm" data-pedit="' + esc(p.id) + '">تعديل</button>'
      +     '<button type="button" class="btn-ghost btn-sm" data-ptoggle="' + esc(p.id) + '" data-on="' + (p.active === false ? "1" : "0") + '">' + (p.active === false ? "تفعيل" : "إيقاف") + '</button>'
      +     '<button type="button" class="btn-ghost btn-sm" data-pdel="' + esc(p.id) + '">حذف</button>'
      +   '</div>'
      + '</div></div>';
  }).join("") : '<div class="card"><div class="empty-note">مفيش عروض لسه. أول عرض تضيفه بيظهر هنا وبيتطبق على الكاشير فورًا.</div></div>');

  box.querySelectorAll("[data-pedit]").forEach(function(b){
    b.addEventListener("click", function(){
      var id = this.getAttribute("data-pedit");
      var p = (S.promos||[]).filter(function(x){ return x.id === id; })[0];
      if(p) requireManager("تعديل عرض «"+p.name+"» — محتاج رقم سر المدير", function(){ loadInto(p); }, true);
    });
  });
  box.querySelectorAll("[data-ptoggle]").forEach(function(b){
    b.addEventListener("click", function(){
      togglePromo(this.getAttribute("data-ptoggle"), this.getAttribute("data-on") === "1");
    });
  });
  box.querySelectorAll("[data-pdel]").forEach(function(b){
    b.addEventListener("click", function(){ deletePromo(this.getAttribute("data-pdel")); });
  });
}


async function renderPromotionsView(){
  fillPickers();
  if(!editing) resetForm();
  toggleKindFields();
  try{ await loadPromos(); }catch(e){}
  renderPromotions();
}


$("promoKind").addEventListener("change", toggleKindFields);
$("promoScope").addEventListener("change", toggleKindFields);
$("promoForm").addEventListener("submit", function(e){ e.preventDefault(); savePromo(); });
$("promoCancel").addEventListener("click", function(){ resetForm(); });


export { renderPromotionsView };
