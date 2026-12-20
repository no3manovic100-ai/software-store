/* ============================================================
   استلام بضاعة من المورد — بالمقاس واللون مع سعر التكلفة
   بيزود المخزون، بيحدّث تكلفة الشراء، وبيحدّث حساب المورد.
   ============================================================ */

import { S, can } from "../config.js";
import { dbAll, dbGet, dbPut, idbTx } from "../db.js";
import { $, esc, fmtN, fmtP, fmtPnum, normalizeDigits, parseIntNum, parseMoney, toast, uid, dateStr } from "../util.js";
import { COLORS, colorHex, groupProducts, nextBarcode, sortSizes } from "../clothing.js";
import { auditRecord, loadProducts } from "../api.js";
import { renderCats, renderProducts } from "./cashier.js";

var SUP = [];
var REC = null;
var GROUPS = [];

function pieces(m){ return Math.round((m||0)/1000); }

async function loadSuppliers(){
  SUP = (await dbAll("suppliers")).filter(function(s){ return s.store_id===S.store.id; });
  if($("rcSupplier")){
    var cur = $("rcSupplier").value;
    $("rcSupplier").innerHTML = '<option value="">— اختار المورد —</option>' + SUP.map(function(s){
      return '<option value="'+esc(s.id)+'"'+(s.id===cur?' selected':'')+'>'+esc(s.name)+'</option>';
    }).join("");
  }
  if($("supListBody")){
    $("supListBody").innerHTML = SUP.map(function(s){
      return '<tr><td><b>'+esc(s.name)+'</b>'+(s.phone?'<div class="mini">'+esc(s.phone)+'</div>':'')+'</td>'
        + '<td>'+fmtP(s.balance||0)+'</td></tr>';
    }).join("") || '<tr><td colspan="2" class="empty-note">مفيش موردين لسه.</td></tr>';
  }
}

function newRec(){
  REC = { supplier_id:"", invoice_no:"", date:(new Date()).toISOString().slice(0,10), season:"", notes:"",
          pay_mode:"credit", discount:0, lines:[] };
}

function renderRec(){
  if(!$("rcLines")) return;
  if(!REC.lines.length){
    $("rcLines").innerHTML = '<p class="empty-note">دوّر على صنف فوق وضيفه — بعدها اكتب الكميات لكل مقاس ولون.</p>';
    updateTotals(); return;
  }
  $("rcLines").innerHTML = REC.lines.map(function(l, li){
    var colors = l.colors.length ? l.colors : [""];
    var head = '<tr><th class="rh">المقاس / اللون</th>' + colors.map(function(c){ return '<th>'+esc(c||"—")+'</th>'; }).join("") + '<th>الإجمالي</th></tr>';
    var body = l.sizes.map(function(s){
      var tot = 0;
      var cells = colors.map(function(c){
        var k = s+"|"+c, v = l.qty[k]||0; tot += v;
        return '<td><input type="text" inputmode="numeric" data-rq="'+li+'|'+esc(k)+'" value="'+(v||"")+'" /></td>';
      }).join("");
      return '<tr><td class="rh">'+esc(s)+'</td>'+cells+'<td class="tot">'+tot+'</td></tr>';
    }).join("");
    var sum = Object.keys(l.qty).reduce(function(a,k){ return a + (l.qty[k]||0); }, 0);
    return '<div class="card" style="margin-bottom:12px;padding:14px">'
      + '<div class="toolbar" style="margin-bottom:8px"><b>'+esc(l.name)+'</b>'
      + '<span class="mini">'+esc(l.code||"")+'</span><div class="spacer"></div>'
      + '<label style="margin:0">سعر الشراء للقطعة (ج)</label>'
      + '<input type="text" inputmode="decimal" value="'+((l.cost||0)/100)+'" data-rcost="'+li+'" style="width:110px" />'
      + '<button type="button" class="btn-ghost btn-sm" data-rdel="'+li+'">حذف</button></div>'
      + '<div class="table-wrap"><table class="matrix"><thead>'+head+'</thead><tbody>'+body+'</tbody></table></div>'
      + '<div class="mini" style="margin-top:6px">إجمالي القطع: <b>'+sum+'</b> · التكلفة: <b>'+fmtP(Math.round((l.cost||0)*sum))+'</b></div>'
      + '</div>';
  }).join("");

  document.querySelectorAll("[data-rq]").forEach(function(inp){
    inp.addEventListener("input", function(){
      var parts = this.getAttribute("data-rq").split("|");
      var li = Number(parts[0]), k = parts.slice(1).join("|");
      var v = Math.max(0, parseIntNum(this.value));
      REC.lines[li].qty[k] = v;
      updateTotals();
    });
  });
  document.querySelectorAll("[data-rcost]").forEach(function(inp){
    inp.addEventListener("input", function(){
      REC.lines[Number(this.getAttribute("data-rcost"))].cost = parseMoney(this.value);
      updateTotals();
    });
  });
  document.querySelectorAll("[data-rdel]").forEach(function(b){
    b.addEventListener("click", function(){ REC.lines.splice(Number(this.getAttribute("data-rdel")),1); renderRec(); });
  });
  updateTotals();
}

function recTotals(){
  var pcs = 0, cost = 0;
  (REC?REC.lines:[]).forEach(function(l){
    Object.keys(l.qty||{}).forEach(function(k){
      var q = l.qty[k]||0; pcs += q; cost += q * (l.cost||0);
    });
  });
  var disc = Math.min(Math.max(0, REC ? (REC.discount||0) : 0), cost);
  return { pcs:pcs, cost:cost, disc:disc, net:cost-disc };
}

function updateTotals(){
  var t = recTotals();
  if($("rcPcs")) $("rcPcs").textContent = fmtN(t.pcs);
  if($("rcCost")) $("rcCost").textContent = fmtP(t.cost);
  if($("rcNet")) $("rcNet").textContent = fmtP(t.net);
  if($("rcItems")) $("rcItems").textContent = fmtN(REC?REC.lines.length:0);
}

/* بحث الأصناف */
function renderPick(){
  var q = normalizeDigits(($("rcSearch").value||"").trim());
  if(!q){ $("rcPick").innerHTML=""; return; }
  var hits = GROUPS.filter(function(g){
    return String(g.name).indexOf(q)>=0 || String(g.brand||"").indexOf(q)>=0
      || g.variants.some(function(v){ return String(v.barcode||"").indexOf(q)>=0; });
  }).slice(0,10);
  $("rcPick").innerHTML = hits.map(function(g){
    return '<button type="button" class="btn-ghost btn-sm" data-pick="'+esc(g.key)+'" style="margin:0 6px 6px 0">'+esc(g.name)+'</button>';
  }).join("") || '<div class="mini">مفيش أصناف مطابقة.</div>';
  document.querySelectorAll("[data-pick]").forEach(function(b){
    b.addEventListener("click", function(){
      var k = this.getAttribute("data-pick");
      if(REC.lines.some(function(l){ return l.styleKey===k; })) return toast("الصنف متضاف بالفعل.");
      var g = GROUPS.filter(function(x){ return x.key===k; })[0];
      if(!g) return;
      var sizes = g.sizes.length ? g.sizes : ["موحد"];
      var colors = g.colors.map(function(c){ return c.name; });
      var lastCost = g.variants[0] ? (g.variants[0].buy_price||0) : 0;
      REC.lines.push({ styleKey:k, name:g.name, code:(g.variants[0]||{}).code||"", sizes:sizes, colors:colors, qty:{}, cost:lastCost });
      $("rcSearch").value=""; $("rcPick").innerHTML="";
      renderRec();
    });
  });
}

/* الحفظ */
function storedSize(size){ return size==="موحد" ? "" : (size||""); }
var _recBusy = false;
async function saveRec(){
  if(_recBusy) return;
  _recBusy = true;
  var _btn = $("rcSave"); if(_btn){ _btn.disabled = true; _btn.classList.add("busy"); }
  try{ await saveRecInner(); }
  catch(e){ toast((e && e.message) || "فشل تسجيل الاستلام"); }
  finally{ _recBusy = false; if(_btn){ _btn.disabled = false; _btn.classList.remove("busy"); } }
}
async function saveRecInner(){
  if(!can("purchase_manage")) return toast("مالكش صلاحية المشتريات.");
  if(!REC.supplier_id) return toast("اختار المورد الأول.");
  var t = recTotals();
  if(t.pcs<=0) return toast("اكتب كمية واحدة على الأقل.");
  var now = new Date().toISOString();
  var purchaseId = uid();
  var sup = SUP.filter(function(s){ return s.id===REC.supplier_id; })[0];
  var needBarcodes = 0;
  REC.lines.forEach(function(l){
    Object.keys(l.qty).forEach(function(k){
      var parts = k.split("|"), size = parts[0], color = parts.slice(1).join("|");
      var exists = S.products.some(function(p){ return (p.style_id||p.id)===l.styleKey && (p.size||"")===storedSize(size) && (p.color||"")===color; });
      if(!exists && (l.qty[k]||0)>0) needBarcodes++;
    });
  });
  var newBarcodes = await nextBarcode(needBarcodes);
  var bi = 0;
  var st = null;

  await idbTx(["products","purchases","purchase_items","suppliers","audit"], "readwrite", async function(tx){
    var pstore = tx.objectStore("products");
    var all = await new Promise(function(res){ var r=pstore.getAll(); r.onsuccess=function(){res(r.result||[]);}; r.onerror=function(){res([]);}; });
    for(var li=0; li<REC.lines.length; li++){
      var l = REC.lines[li];
      for(var k in l.qty){
        var q = l.qty[k]||0;
        if(q<=0) continue;
        var parts = k.split("|"), size = parts[0], color = parts.slice(1).join("|");
        var p = all.filter(function(x){ return (x.style_id||x.id)===l.styleKey && (x.size||"")===storedSize(size) && (x.color||"")===color; })[0];
        if(!p){
          var styleRec = await new Promise(function(res){ var r=tx.objectStore("styles").get(l.styleKey); r.onsuccess=function(){res(r.result);}; r.onerror=function(){res(null);}; });
          p = { id:uid(), store_id:S.store.id, style_id:l.styleKey, code:(styleRec?styleRec.code:l.code)||"",
                name:l.name, brand:(styleRec?styleRec.brand:""), category:(styleRec?styleRec.category:""),
                size:storedSize(size), color:color, color_hex:colorHex(color),
                barcode:newBarcodes[bi++] || ("2"+String(Date.now()).slice(-12)),
                sell_price:(styleRec?styleRec.price:0) || (all.filter(function(x){ return (x.style_id||x.id)===l.styleKey; })[0]||{}).sell_price || 0,
                buy_price:l.cost||0,
                stock_milli:0, min_milli:2000, unit:"piece", carton_factor:1,
                active:true, created_at:now, updated_at:now };
        }
        p.stock_milli = (p.stock_milli||0) + q*1000;
        if(l.cost>0) p.buy_price = l.cost;
        p.updated_at = now;
        pstore.put(p);
        tx.objectStore("purchase_items").put({ id:uid(), purchase_id:purchaseId, store_id:S.store.id,
          style_id:l.styleKey, product_id:p.id, name:l.name, size:size, color:color,
          qty:q, unit_cost:l.cost||0, total:Math.round((l.cost||0)*q) });
      }
    }
    tx.objectStore("purchases").put({ id:purchaseId, store_id:S.store.id, supplier_id:REC.supplier_id,
      supplier_name: sup?sup.name:"", invoice_no:REC.invoice_no, date:REC.date, season:REC.season,
      notes:REC.notes, pay_mode:REC.pay_mode, pieces:t.pcs, total_cost:t.cost, discount:t.disc, net:t.net,
      created_at:now, by:(S.user?S.user.name:"") });
    if(sup){
      var srec = Object.assign({}, sup);
      if(REC.pay_mode==="credit") srec.balance = (srec.balance||0) + t.net;
      srec.updated_at = now;
      tx.objectStore("suppliers").put(srec);
    }
    auditRecord(tx, "purchase", "استلام بضاعة من "+(sup?sup.name:"")+" — "+t.pcs+" قطعة — "+fmtPnum(t.net), "purchase:"+purchaseId);
  });

  try{
    var _c = await import("../cloud.js");
    var _pur = (await dbAll("purchases")).filter(function(x){ return x.id===purchaseId; })[0];
    if(_pur) await _c.enqueue("purchase", _pur);
    var _sup = (await dbAll("suppliers")).filter(function(x){ return x.id===REC.supplier_id; })[0];
    if(_sup) await _c.enqueue("supplier", _sup);
    var _vars = (await dbAll("products")).filter(function(x){ return x.store_id===S.store.id; });
    for(var _v=0; _v<_vars.length; _v++) await _c.enqueue("variant", _vars[_v]);
  }catch(e){}
  toast("اتسجل الاستلام — "+t.pcs+" قطعة — "+fmtP(t.net));
  newRec();
  $("rcInvoice").value=""; $("rcSeason").value=""; $("rcNotes").value=""; $("rcDiscount").value="0";
  renderRec();
  await loadProducts(); await loadSuppliers(); await renderReceipts();
  renderCats(); renderProducts();
}

async function renderReceipts(){
  if(!$("rcHistory")) return;
  var list = (await dbAll("purchases")).filter(function(p){ return p.store_id===S.store.id; })
    .sort(function(a,b){ return a.created_at<b.created_at?1:-1; }).slice(0,15);
  $("rcHistory").innerHTML = list.map(function(p){
    return '<tr><td>'+esc(p.supplier_name||"—")+'</td><td>'+esc(p.invoice_no||"—")+'</td>'
      + '<td>'+fmtN(p.pieces)+'</td><td>'+fmtP(p.net)+'</td>'
      + '<td>'+(p.pay_mode==="cash"?'<span class="badge ok">مدفوع</span>':'<span class="badge warn">على الحساب</span>')+'</td>'
      + '<td class="mini">'+esc(String(p.date||p.created_at).slice(0,10))+'</td></tr>';
  }).join("") || '<tr><td colspan="6" class="empty-note">مفيش استلامات لسه.</td></tr>';
}

export async function renderReceive(){
  GROUPS = groupProducts(S.products);
  if(!REC) newRec();
  await loadSuppliers();
  if($("rcSupplier")) $("rcSupplier").value = REC.supplier_id || "";
  renderRec();
  await renderReceipts();
}

/* ربط عناصر الشاشة */
function wire(){
  if(!$("rcSearch")) return;
  ["rcDiscount","supBalance"].forEach(function(id){
    var e = $(id); if(e){ e.type = "text"; e.setAttribute("inputmode","decimal"); }
  });
  $("rcSearch").addEventListener("input", renderPick);
  $("rcSupplier").addEventListener("change", function(){ REC.supplier_id = this.value; });
  $("rcInvoice").addEventListener("input", function(){ REC.invoice_no = this.value; });
  $("rcDate").addEventListener("input", function(){ REC.date = this.value; });
  $("rcSeason").addEventListener("input", function(){ REC.season = this.value; });
  $("rcNotes").addEventListener("input", function(){ REC.notes = this.value; });
  $("rcPay").addEventListener("change", function(){ REC.pay_mode = this.value; });
  $("rcDiscount").addEventListener("input", function(){ REC.discount = parseMoney(this.value); updateTotals(); });
  $("rcSave").addEventListener("click", saveRec);
  $("rcNew").addEventListener("click", function(){ newRec(); $("rcInvoice").value=""; $("rcSeason").value=""; $("rcNotes").value=""; $("rcDiscount").value="0"; renderRec(); });
  if($("supForm")){
    $("supForm").addEventListener("submit", async function(e){
      e.preventDefault();
      var name = $("supName").value.trim();
      if(!name) return;
      var rec = { id:uid(), store_id:S.store.id, name:name, phone:$("supPhone").value.trim(),
                  balance:parseMoney($("supBalance").value), created_at:new Date().toISOString() };
      await dbPut("suppliers", rec);
      $("supName").value=""; $("supPhone").value=""; $("supBalance").value="";
      await loadSuppliers();
      toast("اتضاف المورد: "+name);
    });
  }
}

wire();
export { loadSuppliers };
