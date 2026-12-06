import { auditRecord, flushOutbox, isCloud, loadProducts, outboxPut, refreshPending } from "../api.js";
import { S } from "../config.js";
import { dbGet, dbPut, idbTx } from "../db.js";
import { $, esc, fmtN, fmtP, fmtPnum, parseMoney, parseQty, qtyLabel, toast, uid, unitLabel } from "../util.js";
import { prodById, renderCats, renderProducts } from "./cashier.js";


/* ===================== المخزون ===================== */

function expiryState(p){
  if(!p.expiry_date) return null;
  var d = Math.ceil((new Date(p.expiry_date+"T23:59:59") - new Date())/86400000);
  if(d<0) return { cls:"low", txt:"منتهية الصلاحية" };
  if(d<=30) return { cls:"warn", txt:"تنتهي خلال "+fmtN(d)+" يوم" };
  return null;
}

function renderInventory(){
  var alerts = [];
  S.products.forEach(function(p){
    if((p.stock_milli||0)<=0) alerts.push({ cls:"", txt:"<b>"+esc(p.name)+"</b> نفد من المخزون تماماً." });
    else if((p.stock_milli||0)<=(p.min_milli||0)) alerts.push({ cls:"warn", txt:"<b>"+esc(p.name)+"</b> قرب يخلص: المتبقي "+qtyLabel(p.stock_milli||0,p.unit)+"." });
    var ex = expiryState(p);
    if(ex) alerts.push({ cls: ex.cls==="low"?"":"warn", txt:"<b>"+esc(p.name)+"</b> — صلاحية: "+ex.txt+" ("+p.expiry_date+")." });
  });
  $("alertsBox").innerHTML = alerts.length
    ? '<div class="card" style="padding:14px 18px"><h3 style="margin:0 0 10px;font-size:16px">🔔 تنبيهات النواقص والصلاحية ('+fmtN(alerts.length)+')</h3>'
      + alerts.map(function(a){ return '<div class="alert-item '+a.cls+'"><span>'+a.txt+'</span></div>'; }).join("") + '</div>'
    : '<div class="card" style="padding:14px 18px">✅ مفيش تنبيهات — المخزون والصلاحيات تمام.</div>';
  var q = ($("invSearch").value||"").trim();
  var list = S.products.filter(function(p){ return !q || p.name.indexOf(q)>=0 || String(p.barcode).indexOf(q)>=0; });
  $("invBody").innerHTML = list.map(function(p){
    var ex = expiryState(p);
    var st = (p.stock_milli||0)<=0 ? '<span class="badge low">نافد</span>'
      : ((p.stock_milli||0)<=(p.min_milli||0) ? '<span class="badge warn">قرب يخلص</span>' : '<span class="badge ok">متاح</span>');
    if(ex) st += ' <span class="badge '+ex.cls+'">'+ex.txt+'</span>';
    return '<tr><td><b>'+esc(p.name)+'</b><br><span style="color:var(--ink2);font-size:12px">'+esc(p.category||"")+'</span></td>'
      +'<td style="direction:ltr;text-align:right">'+esc(p.barcode)+(p.item_code?'<br><span class="mini">كود: '+esc(p.item_code)+'</span>':'')+'</td>'
      +'<td>'+unitLabel(p.unit)+(p.unit==="carton"?' ×'+fmtN(p.carton_factor):'')+'</td>'
      +'<td>'+fmtP(p.buy_price)+'</td><td>'+fmtP(p.sell_price)+'</td>'
      +'<td><b>'+qtyLabel(p.stock_milli||0,p.unit)+'</b></td><td>'+qtyLabel(p.min_milli||0,p.unit)+'</td>'
      +'<td>'+(p.expiry_date||"—")+'</td><td>'+st+'</td>'
      +'<td><button class="btn-ghost btn-sm" data-edit="'+esc(p.id)+'">تعديل</button></td></tr>';
  }).join("") || '<tr><td colspan="10" class="empty-note">مفيش أصناف مطابقة.</td></tr>';
  var bs = document.querySelectorAll("[data-edit]");
  for(var i=0;i<bs.length;i++) bs[i].addEventListener("click", function(){ openProdModal(this.getAttribute("data-edit")); });
}

$("invSearch").addEventListener("input", renderInventory);


$("addProdBtn").addEventListener("click", function(){ openProdModal(null); });


/* الوحدة هي وحدة البيع للصنف: الكمية وحد التنبيه والاسعار كلها بنفس الوحدة.
   عدد القطع في الكرتونة بيخص المشتريات بس، ومالوش لازمة مع الكيلو. */
function applyUnitUI(unit){
  var lbl = unit==="kg" ? "كيلو" : unit==="carton" ? "كرتونة" : "قطعة";
  ["pfQtyUnit","pfMinUnit"].forEach(function(id){ if($(id)) $(id).textContent = lbl; });
  ["pfBuyUnit","pfSellUnit"].forEach(function(id){ if($(id)) $(id).textContent = "لل"+lbl; });
  var wrap = $("pfFactorWrap");
  if(wrap){
    var show = unit!=="kg";
    wrap.classList.toggle("hidden", !show);
    if(!show) $("pfFactor").value = 1;
  }
}

$("pfUnit").addEventListener("change", function(){ applyUnitUI(this.value); });


function openProdModal(pid){
  var p = pid ? prodById(pid) : null;
  $("prodModalTitle").textContent = p ? "تعديل صنف — "+p.name : "إضافة صنف جديد";
  $("pfId").value = p ? p.id : "";
  $("pfName").value = p ? p.name : "";
  $("pfBarcode").value = p ? p.barcode : "";
  $("pfItemCode").value = p ? (p.item_code||"") : "";
  $("pfCat").value = p ? (p.category||"") : "";
  $("pfUnit").value = p ? p.unit : "piece";
  $("pfFactor").value = p ? (p.carton_factor||1) : 1;
  $("pfBuy").value = p ? (p.buy_price/100) : "";
  $("pfSell").value = p ? (p.sell_price/100) : "";
  $("pfQty").value = p ? (p.stock_milli/1000) : "";
  $("pfMin").value = p ? (p.min_milli/1000) : 5;
  $("pfExpiry").value = p ? (p.expiry_date||"") : "";
  applyUnitUI($("pfUnit").value);
  $("prodModal").classList.remove("hidden");
}

$("prodCancel").addEventListener("click", function(){ $("prodModal").classList.add("hidden"); });


$("prodForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var id = $("pfId").value;
  var data = {
    name: $("pfName").value.trim(), barcode: $("pfBarcode").value.trim(),
    item_code: $("pfItemCode").value.trim(), category: $("pfCat").value.trim()||"باقي",
    unit: $("pfUnit").value, carton_factor: ($("pfUnit").value==="kg" ? 1 : Math.max(1, parseInt($("pfFactor").value,10)||1)),
    buy_price: parseMoney($("pfBuy").value), sell_price: parseMoney($("pfSell").value),
    stock_milli: parseQty($("pfQty").value), min_milli: parseQty($("pfMin").value),
    expiry_date: $("pfExpiry").value || null, active:true, updated_at:new Date().toISOString()
  };
  if(!data.name || !data.barcode){ toast("اسم الصنف والباركود مطلوبين."); return; }
  if(data.sell_price<=0){ toast("سعر البيع لازم يكون أكبر من صفر."); return; }
  var dup = S.products.filter(function(p){ return String(p.barcode)===data.barcode && p.id!==id; })[0];
  if(dup){ toast("الباركود مستخدم في صنف تاني: "+dup.name); return; }
  var old = id ? await dbGet("products", id) : null;
  var rec = Object.assign({ id: id||uid(), store_id:S.store.id }, old||{}, data);
  await dbPut("products", rec);
  if(old && (old.sell_price!==rec.sell_price || old.buy_price!==rec.buy_price)){
    await idbTx(["audit","outbox"],"readwrite", function(t){
      auditRecord(t, "price_edit", "تعديل سعر "+rec.name+": بيع "+fmtPnum(old.sell_price||0)+" ← "+fmtPnum(rec.sell_price)
        +" · شراء "+fmtPnum(old.buy_price||0)+" ← "+fmtPnum(rec.buy_price), "product:"+rec.id);
      if(isCloud()) outboxPut(t, "product", rec, rec.id);
    });
  } else if(isCloud()){
    await idbTx(["outbox"],"readwrite", function(t){ outboxPut(t,"product",rec,rec.id); });
  }
  $("prodModal").classList.add("hidden");
  await loadProducts();
  renderInventory(); renderCats(); renderProducts();
  await refreshPending(); flushOutbox(true);
  toast(id ? "اتعدل الصنف: "+rec.name : "اتضاف الصنف: "+rec.name);
});

export { expiryState, renderInventory, openProdModal };
