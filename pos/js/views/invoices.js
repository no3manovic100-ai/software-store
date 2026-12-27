import { auditRecord, flushOutbox, isCloud, outboxPut, refreshPending, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S } from "../config.js";
import { dbAll, dbDel, dbGet, dbPut, idbTx } from "../db.js";
import { payLabel, salePayments } from "../money.js";
import * as PM from "../paymethods.js";
import { openPrintPreview, receiptHTML, } from "../receipt.js";
import { $, csvCell, genModal, parseMoney, uid, dateTimeStr, esc, fmtN, fmtP, fmtPnum, isoDay, normAr, qtyLabel, toast, docNo } from "../util.js";
import { switchView } from "../router.js";
import { voidSale } from "./reports.js";

/* ===================== شاشة الفواتير (فواتير المبيعات بس) =====================
   بحث برقم الفاتورة أو اسم العميل (مسجل أو عميل Delivery كتب اسمه)،
   فلترة فترة (افتراضي اليوم) ونوع (فاتورة/استبدال/استرجاع)، كروت
   عدد/إجمالي/فترة/طرق دفع، وجدول زي الشكل اللي محمد بعته.
   البيانات من السيرفر للفترة المختارة + المحفوظ على الجهاز لو مفيش نت. */

var INV_ALL = [], INV_ROWS = [], INV_ITEMS_COUNT = {}, INV_SEL = null;
var invState = { q:"", period:"today", type:"all", from:"", to:"" };

function invKind(s){
  var r = String(s.reason || "");
  if(r.indexOf("استبدال") >= 0) return "exchange";
  if(s.type === "return") return "return";
  return "sale";
}
function invKindLabel(k){ return k === "exchange" ? "استبدال" : (k === "return" ? "استرجاع" : "فاتورة"); }

function periodRange(){
  var now = new Date(), y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  function day(dt){ return isoDay(dt); }
  var dow = (now.getDay() + 1) % 7; /* السبت أول الأسبوع */
  var weekStart = new Date(y, m, d - dow);
  switch(invState.period){
    case "yesterday": { var yd = new Date(y, m, d - 1); return { from:day(yd), to:day(yd), label:"أمس" }; }
    case "week": return { from:day(weekStart), to:day(now), label:"الأسبوع الحالي" };
    case "lastweek": { var lw = new Date(weekStart); lw.setDate(lw.getDate() - 7);
      var lwe = new Date(weekStart); lwe.setDate(lwe.getDate() - 1);
      return { from:day(lw), to:day(lwe), label:"الأسبوع الماضي" }; }
    case "month": return { from:day(new Date(y, m, 1)), to:day(now), label:"الشهر الحالي" };
    case "lastmonth": return { from:day(new Date(y, m - 1, 1)), to:day(new Date(y, m, 0)), label:"الشهر الماضي" };
    case "year": return { from:day(new Date(y, 0, 1)), to:day(now), label:"السنة الحالية" };
    case "last7": return { from:day(new Date(y, m, d - 6)), to:day(now), label:"آخر 7 أيام" };
    case "last30": return { from:day(new Date(y, m, d - 29)), to:day(now), label:"آخر 30 يوم" };
    case "custom": {
      var f = invState.from || day(now), t = invState.to || f;
      if(f > t){ var tmp = f; f = t; t = tmp; }
      return { from:f, to:t, label:"فترة مخصصة" };
    }
    default: return { from:day(now), to:day(now), label:"اليوم" };
  }
}

async function loadInvoices(){
  var range = periodRange();
  INV_ALL = (await dbAll("sales"))
    .filter(function(s){ return s.store_id === S.store.id && !s.deleted_at; });
  var items = await dbAll("sale_items");
  INV_ITEMS_COUNT = {};
  items.forEach(function(it){ INV_ITEMS_COUNT[it.sale_id] = (INV_ITEMS_COUNT[it.sale_id] || 0) + 1; });
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      var from = new Date(range.from + "T00:00:00").toISOString();
      var to = new Date(range.to + "T23:59:59").toISOString();
      var srv = await sbRpc("pos_sales_list", { p_token:S.sbToken, p_from:from, p_to:to });
      if(Array.isArray(srv)){
        var seen = {};
        INV_ALL.forEach(function(x){ seen[x.id] = 1; });
        srv.forEach(function(x){ if(!seen[x.id]) INV_ALL.push(x); });
      }
    }catch(e){ /* المحفوظ على الجهاز يكفي لو السيرفر ما ردش */ }
  }
  INV_ALL.sort(function(a,b){ return a.created_at < b.created_at ? 1 : -1; });
}

function applyInvFilters(){
  var range = periodRange();
  var q = normAr(invState.q);
  INV_ROWS = INV_ALL.filter(function(s){
    var day = isoDay(s.created_at);
    if(day < range.from || day > range.to) return false;
    if(invState.type !== "all" && invKind(s) !== invState.type) return false;
    if(q){
      var hay = normAr(String(s.invoice_no == null ? "" : s.invoice_no) + " " + (s.customer_name || ""));
      if(hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  paintInvoices(range);
}

function signedTotal(s){ return s.void ? 0 : (s.type === "return" ? -s.total : s.total); }

function paintInvoices(range){
  var host = $("view-invoices"); if(!host) return;
  var live = INV_ROWS.filter(function(s){ return !s.void; });
  var total = live.reduce(function(a,s){ return a + signedTotal(s); }, 0);
  var disc = live.reduce(function(a,s){ return a + (s.discount || 0); }, 0);
  /* طرق الدفع في الفترة: صافي كل طريقة (بيع ناقص مرتجع) */
  var payMap = {}, payOrder = [];
  try{ PM.activeMethods().forEach(function(m){ payMap[m.id] = { name:m.name, net:0 }; payOrder.push(m.id); }); }catch(e){}
  live.forEach(function(s){
    var list = salePayments(s).list;
    list.forEach(function(x){
      var name = x.method;
      try{ name = PM.label(x.method) || payLabel(x.method) || x.method; }catch(e){ name = payLabel(x.method) || x.method; }
      if(s.mid && list.length === 1){ try{ name = PM.label(s.mid) || name; }catch(e){} }
      if(!payMap[name]){ payMap[name] = { name:name, net:0 }; payOrder.push(name); }
      payMap[name].net += (s.type === "return" ? -x.amount : x.amount);
    });
  });
  var payRows = payOrder.map(function(k){ return payMap[k]; }).filter(function(r){ return r.net !== 0; });

  var cards = $("invCards");
  if(cards) cards.innerHTML =
      '<div class="inv-card"><span>عدد الفواتير</span><b>'+fmtN(INV_ROWS.length)+'</b></div>'
    + '<div class="inv-card"><span>الإجمالي</span><b class="inv-total">'+fmtP(total)+'</b></div>'
    + '<div class="inv-card"><span>الفترة</span><b dir="ltr">'+esc(range.from)+' — '+esc(range.to)+'</b><small>'+esc(range.label)+'</small></div>'
    + '<div class="inv-card inv-pay-card"><span>أرصدة الاستلام</span>'
    + (payRows.length
        ? payRows.map(function(r){ return '<div class="inv-pay-row"><span>'+esc(r.name)+'</span><b>'+fmtP(r.net)+'</b></div>'; }).join("")
        : '<b>—</b>')
    + '</div>';

  var body = $("invListBody");
  if(body) body.innerHTML = INV_ROWS.length ? INV_ROWS.map(function(s){
    var kind = invKind(s);
    var cnt = (s.items && s.items.length) ? s.items.length : (INV_ITEMS_COUNT[s.id] || s.items_count || null);
    return '<tr class="inv-row'+(INV_SEL === s.id ? ' sel' : '')+'" data-inv="'+esc(s.id)+'">'
      + '<td><b>'+docNo(s.type==='return'?'return':'sale', s.invoice_no)+'</b>'
      + (kind !== "sale" ? ' <span class="badge '+(kind === "return" ? "warn" : "ok")+'">'+invKindLabel(kind)+'</span>' : '')
      + (s.void ? ' <span class="badge low">ملغاة</span>' : '') + '</td>'
      + '<td>'+esc(dateTimeStr(s.created_at))+'</td>'
      + '<td>'+esc(s.customer_name || "نقدي")+'</td>'
      + '<td>'+esc(s.cashier_name || "—")+'</td>'
      + '<td>'+(cnt == null ? "—" : fmtN(cnt))+'</td>'
      + '<td>'+(s.discount ? fmtP(s.discount) : "—")+'</td>'
      + '<td><b>'+fmtP(s.total)+'</b></td></tr>';
  }).join("") : '<tr><td colspan="7" class="empty-note">مفيش فواتير مطابقة في الفترة دي.</td></tr>';

  var foot = $("invFoot");
  if(foot) foot.innerHTML =
      '<tr><td colspan="5"></td><td><b>'+fmtP(disc)+'</b></td><td><b>'+fmtP(total)+'</b></td></tr>'
    + '<tr><td colspan="7" class="inv-records">'+fmtN(INV_ROWS.length)+' سجل</td></tr>';

  if(body) body.querySelectorAll("[data-inv]").forEach(function(tr){
    tr.addEventListener("click", function(){
      INV_SEL = tr.getAttribute("data-inv");
      body.querySelectorAll(".inv-row").forEach(function(r){ r.classList.toggle("sel", r === tr); });
      var s = INV_ROWS.filter(function(x){ return x.id === INV_SEL; })[0];
      if(s) openInvoiceDetail(s);
    });
  });
}

async function invoiceItems(s){
  if(s.items && s.items.length) return s.items;
  var local = (await dbAll("sale_items")).filter(function(x){ return x.sale_id === s.id; });
  if(local.length) return local;
  if(isCloud() && S.sbToken && navigator.onLine && s.invoice_no){
    try{
      var srv = await sbRpc("pos_sale_by_no", { p_token:S.sbToken, p_invoice_no:s.invoice_no });
      if(srv && srv.items) return srv.items;
    }catch(e){}
  }
  return [];
}

async function openInvoiceDetail(s){
  var items = await invoiceItems(s);
  var pays = salePayments(s).list;
  var payTxt = pays.length ? pays.map(function(x){
    var name = x.method;
    try{ name = PM.label(x.method) || payLabel(x.method) || x.method; }catch(e){ name = payLabel(x.method) || x.method; }
    if(s.mid && pays.length === 1){ try{ name = PM.label(s.mid) || name; }catch(e){} }
    return '<div class="inv-pay-row"><span>'+esc(name)+'</span><b>'+fmtP(x.amount)+'</b></div>';
  }).join("") : '<div class="mini">مش متسجل دفع على الفاتورة دي.</div>';
  var kind = invKind(s);
  var canAct = kind === "sale" && !s.void;
  var box = $("invDetail");
  if(!box) return;
  if(box.parentElement !== document.body) document.body.appendChild(box);
  box.innerHTML =
    '<div class="modal-bg" id="invDetailBg"><div class="modal inv-detail">'
    + '<h3>فاتورة '+docNo(s.type==='return'?'return':'sale', s.invoice_no)+' — '+invKindLabel(kind)+(s.void ? ' (ملغاة)' : '')+'</h3>'
    + '<div class="mini" style="margin-bottom:10px">'+esc(dateTimeStr(s.created_at))
    + ' · العميل: <b>'+esc(s.customer_name || "نقدي")+'</b> · الكاشير: '+esc(s.cashier_name || "—")+(s.driver_name?' · الطيار: <b>'+esc(s.driver_name)+'</b>':'')+'</div>'
    + (items.length
        ? '<div class="table-wrap"><table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>'
          + items.map(function(it){
              return '<tr><td>'+esc(it.name)+'</td><td>'+qtyLabel(it.milli, it.unit)+'</td>'
                + '<td>'+fmtP(it.unit_price)+'</td><td><b>'+fmtP(it.line_total != null ? it.line_total : Math.round(it.unit_price * it.milli / 1000))+'</b></td></tr>';
            }).join("")
          + '</tbody></table></div>'
        : '<div class="empty-note">أصناف الفاتورة مش متاحة على الجهاز ده.</div>')
    + '<div style="margin-top:12px"><b>دفع إيه وكام:</b>'+payTxt
    + (s.paid != null ? '<div class="inv-pay-row"><span>المدفوع</span><b>'+fmtP(s.paid)+'</b></div>' : '')
    + (s.change ? '<div class="inv-pay-row"><span>الباقي للعميل</span><b>'+fmtP(s.change)+'</b></div>' : '')
    + '<div class="inv-pay-row inv-grand"><span>الإجمالي</span><b>'+fmtP(s.total)+'</b></div></div>'
    + '<div class="actions inv-actions">'
    + '<button type="button" class="btn-ghost" id="invClose">إغلاق</button>'
    + '<button type="button" class="btn-ghost" id="invPrint">طباعة الفاتورة</button>'
    + (canAct ? '<button type="button" class="btn-ghost" id="invEdit">تعديل الفاتورة</button>' : '')
    + (canAct ? '<button type="button" class="btn-ghost" id="invReturn">مرتجع</button>' : '')
    + (canAct ? '<button type="button" class="btn-ghost" id="invExchange">استبدال</button>' : '')
    + (canAct ? '<button type="button" class="btn-red" id="invCancel">إلغاء الفاتورة</button>' : '')
    + '</div></div></div>';
  function close(){ box.innerHTML = ""; }
  $("invDetailBg").addEventListener("click", function(e){ if(e.target === this) close(); });
  $("invClose").addEventListener("click", close);
  $("invPrint").addEventListener("click", function(){
    openPrintPreview("فاتورة "+docNo(s.type==='return'?'return':'sale', s.invoice_no), receiptHTML(s, items), "receipt");
  });
  if(canAct){
    $("invEdit").addEventListener("click", function(){ editInvoiceFull(s, items, close); });
    $("invReturn").addEventListener("click", function(){ close(); goReturnExchange(s, false); });
    $("invExchange").addEventListener("click", function(){ close(); goReturnExchange(s, true); });
    $("invCancel").addEventListener("click", function(){
      window.__posApprOps = [{ kind:"void", op_id:s.id, amount:s.total || null }];
      requireManager("إلغاء فاتورة رقم "+docNo(s.type==='return'?'return':'sale', s.invoice_no)+" كلها — محتاج رقم سر المدير", async function(){
        close();
        await voidSale(s.id);
        await loadInvoices(); applyInvFilters();
      }, true);
    });
  }
}


/* تعديل الفاتورة كاملة: أصناف وكميات وطريقة دفع — للمدير بس برقم السر */
async function editInvoiceFull(s, items, closeDetail){
  var products = (await dbAll("products")).filter(function(x){ return x.store_id === S.store.id && !x.deleted; })
    .sort(function(a,b){ return String(a.name).localeCompare(String(b.name), "ar"); });
  var methods = [];
  try{ methods = PM.activeMethods(); }catch(e){}
  if(!methods.length) methods = [{ id:"cash", name:"نقدي" }];
  var rows = (items || []).map(function(it){
    return { product_id:it.product_id, name:it.name, unit:it.unit || "قطعة",
      factor:it.factor || 1, unit_price:it.unit_price, milli:it.milli };
  });
  var prodOpts = function(sel){
    return products.map(function(pr){
      return '<option value="'+esc(pr.id)+'"'+(pr.id===sel?' selected':'')+'>'+esc(pr.name)+'</option>';
    }).join("");
  };
  genModal("تعديل فاتورة " + docNo(s.type==='return'?'return':'sale', s.invoice_no),
    '<div class="table-wrap"><table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th><th></th></tr></thead>'
    + '<tbody id="invEditRows"></tbody></table></div>'
    + '<div class="field" style="margin-top:10px"><label>إضافة صنف بالباركود</label>'
    + '<div style="display:flex;gap:8px"><input id="invEditBarcode" dir="ltr" style="flex:1;text-align:left" placeholder="ابحث بالباركود أو بالاسم" />'
    + '<button type="button" class="btn-ghost" id="invEditAddBtn">إضافة</button></div>'
    + '<div id="invEditFound" class="dd-wrap" style="margin-top:6px"></div></div>'
    + '<div class="field"><label>طريقة الدفع</label><select id="invEditMethod">'
    + methods.map(function(m){ return '<option value="'+esc(m.id)+'">'+esc(m.name)+'</option>'; }).join("")
    + '<option value="__split">دفع مقسم</option></select></div>'
    + '<div id="invEditSplitTxt" class="mini"></div>'
    + '<div class="inv-pay-row inv-grand"><span>الإجمالي بعد التعديل</span><b id="invEditTotal"></b></div>'
    + '<p class="hint-line">التعديل برقم سر المدير، وبيتسجل في سجل التعديلات، والمخزون بيتظبط على الفرق.</p>',
    [{ label:"حفظ التعديل", cls:"btn-green", cb:function(){
      rows = rows.filter(function(r){ return r.milli > 0; });
      if(!rows.length){ toast("الفاتورة لازم يبقى فيها صنف واحد على الأقل."); return false; }
      var method = $("invEditMethod").value;
      if(method === "__split" && !splitPays){ toast("حدد تقسيمة الدفع الأول."); return false; }
      var mObj = method === "__split" ? { id:"split", name:"دفع مقسم" }
        : methods.filter(function(m){ return m.id === method; })[0] || { id:method, name:method };
      var subtotal = rows.reduce(function(a,r){ return a + Math.round(r.unit_price * r.milli / 1000); }, 0);
      var discount = Math.min(s.discount || 0, subtotal);
      var total = subtotal - discount;
      window.__posApprOps = [{ kind:"sale_edit", op_id:s.id, amount:total }];
      requireManager("تعديل فاتورة " + docNo(s.type==='return'?'return':'sale', s.invoice_no) + " — محتاج رقم سر المدير", async function(){
        var oldItems = (await dbAll("sale_items")).filter(function(x){ return x.sale_id === s.id; });
        var local = await dbGet("sales", s.id);
        var target = local || s;
        target.subtotal = subtotal; target.discount = discount; target.total = total;
        target.paid = total; target.change = 0;
        target.pay_method = method === "cash" ? "cash" : "card";
        target.mid = method === "__split" ? null : method;
        target.payments = method === "__split" ? splitPays : [{ method:method, amount:total }];
        target.items = rows.map(function(r){
          return { id:uid(), sale_id:s.id, store_id:S.store.id, product_id:r.product_id, name:r.name,
            unit:r.unit, factor:r.factor, unit_price:r.unit_price, milli:r.milli,
            line_total:Math.round(r.unit_price * r.milli / 1000) };
        });
        if(local) await dbPut("sales", target);
        for(var i=0;i<oldItems.length;i++) await dbDel("sale_items", oldItems[i].id);
        for(var j=0;j<target.items.length;j++) await dbPut("sale_items", target.items[j]);
        /* تظبيط المخزون المحلي على الفرق */
        var delta = {};
        oldItems.forEach(function(it){ if(it.product_id) delta[it.product_id] = (delta[it.product_id]||0) + it.milli * (it.factor||1); });
        target.items.forEach(function(it){ if(it.product_id) delta[it.product_id] = (delta[it.product_id]||0) - it.milli * (it.factor||1); });
        for(var pid in delta){
          if(!delta[pid]) continue;
          var pr = await dbGet("products", pid);
          if(pr){ pr.stock_milli = (pr.stock_milli||0) + delta[pid]; await dbPut("products", pr); }
        }
        await idbTx(["audit","outbox"], "readwrite", function(t){
          auditRecord(t, "sale_edit", "تعديل فاتورة " + s.invoice_no + " — الإجمالي بقى " + fmtPnum(total) + " ج، الدفع " + mObj.name, "invoice:" + s.invoice_no);
          if(isCloud()) outboxPut(t, "sale_edit",
            { id:s.id, items:target.items, subtotal:subtotal, discount:discount, total:total,
              method:method === "__split" ? "split" : method, payments:target.payments,
              bucket:target.pay_method, approval:S.approval || null }, s.id);
        });
        await refreshPending(); flushOutbox(true);
        toast("اتعدلت فاتورة " + docNo(s.type==='return'?'return':'sale', s.invoice_no) + " وبقى إجماليها " + fmtP(total) + ".");
        if(closeDetail) closeDetail();
        await loadInvoices(); applyInvFilters();
      }, true);
      return true;
    } }]);
  var splitPays = null;
  $("invEditMethod").addEventListener("change", function(){
    if(this.value !== "__split"){ splitPays = null; $("invEditSplitTxt").textContent = ""; return; }
    var subtotal = rows.reduce(function(a,r){ return a + Math.round(r.unit_price * r.milli / 1000); }, 0);
    var total = subtotal - Math.min(s.discount || 0, subtotal);
    var ov = document.createElement("div");
    ov.className = "split-overlay";
    ov.innerHTML = '<div class="split-card"><h3 style="margin-top:0">دفع مقسم — الإجمالي '+fmtP(total)+'</h3>'
      + methods.map(function(m){
          return '<div class="field"><label>'+esc(m.name)+'</label>'
            + '<input class="split-amt" data-m="'+esc(m.id)+'" type="number" min="0" step="0.25" dir="ltr" style="text-align:left" /></div>';
        }).join("")
      + '<div class="inv-pay-row"><span>المجموع</span><b id="splitSum">'+fmtP(0)+'</b></div>'
      + '<div class="actions" style="margin-top:12px">'
      + '<button type="button" class="btn-green" id="splitOk">تأكيد التقسيمة</button>'
      + '<button type="button" class="btn-ghost" id="splitCancel">إلغاء</button></div></div>';
    document.body.appendChild(ov);
    function sum(){ return Array.prototype.reduce.call(ov.querySelectorAll(".split-amt"),
      function(a,i){ return a + parseMoney(i.value); }, 0); }
    ov.querySelectorAll(".split-amt").forEach(function(i){
      i.addEventListener("input", function(){ ov.querySelector("#splitSum").textContent = fmtP(sum()); });
    });
    ov.querySelector("#splitCancel").addEventListener("click", function(){ ov.remove(); });
    ov.querySelector("#splitOk").addEventListener("click", function(){
      if(sum() !== total){ toast("مجموع التقسيمة لازم يساوي إجمالي الفاتورة " + fmtP(total) + "."); return; }
      splitPays = Array.prototype.map.call(ov.querySelectorAll(".split-amt"), function(i){
        return { method:i.getAttribute("data-m"), amount:parseMoney(i.value) };
      }).filter(function(x){ return x.amount > 0; });
      $("invEditSplitTxt").textContent = "التقسيمة: " + splitPays.map(function(x){
        var m = methods.filter(function(y){ return y.id === x.method; })[0];
        return (m ? m.name : x.method) + " " + fmtP(x.amount);
      }).join(" · ");
      ov.remove();
    });
  });
  function paint(){
    var tb = $("invEditRows"); if(!tb) return;
    tb.innerHTML = rows.map(function(r, i){
      return '<tr><td><b>'+esc(r.name)+'</b></td>'
        + '<td><input data-row="'+i+'" class="inv-edit-qty" type="number" min="0" step="0.001" dir="ltr" style="width:80px" value="'+(r.milli/1000)+'" /></td>'
        + '<td>'+fmtP(r.unit_price)+'</td>'
        + '<td><b>'+fmtP(Math.round(r.unit_price * r.milli / 1000))+'</b></td>'
        + '<td><button type="button" class="btn-red inv-edit-del" data-row="'+i+'">مسح</button></td></tr>';
    }).join("");
    var subtotal = rows.reduce(function(a,r){ return a + Math.round(r.unit_price * r.milli / 1000); }, 0);
    $("invEditTotal").textContent = fmtP(subtotal - Math.min(s.discount || 0, subtotal));
    tb.querySelectorAll(".inv-edit-qty").forEach(function(inp){
      inp.addEventListener("change", function(){
        rows[Number(inp.getAttribute("data-row"))].milli = Math.round((parseFloat(inp.value) || 0) * 1000);
        paint();
      });
    });
    tb.querySelectorAll(".inv-edit-del").forEach(function(btn){
      btn.addEventListener("click", function(){
        rows.splice(Number(btn.getAttribute("data-row")), 1); paint();
      });
    });
  }
  paint();
  var foundProd = null;
  function searchProducts(){
    var q = $("invEditBarcode").value.trim();
    var box = $("invEditFound");
    foundProd = null;
    if(!q){ box.innerHTML = ""; return; }
    var nq = normAr(q);
    var hits = products.filter(function(x){
      return normAr(x.name).indexOf(nq) >= 0
        || String(x.barcode || "").indexOf(q) >= 0
        || String(x.item_code || "").indexOf(q) >= 0;
    }).slice(0, 30);
    box.innerHTML = hits.length
      ? '<div class="dd-list">' + hits.map(function(pr){
          return '<button type="button" class="dd-item" data-pid="'+esc(pr.id)+'"><span>'+esc(pr.name)
            + (pr.barcode ? ' <span class="mini" dir="ltr">'+esc(pr.barcode)+'</span>' : '')
            + '</span><b>'+fmtP(pr.sell_price || 0)+'</b></button>';
        }).join("") + '</div>'
      : '<div class="mini">مفيش أصناف مطابقة.</div>';
    box.querySelectorAll(".dd-item").forEach(function(btn){
      btn.addEventListener("click", function(){
        foundProd = products.filter(function(x){ return x.id === btn.getAttribute("data-pid"); })[0];
        $("invEditBarcode").value = foundProd ? (foundProd.barcode || foundProd.name) : "";
        box.innerHTML = foundProd ? '<div class="mini">الصنف: ' + esc(foundProd.name) + ' — ' + fmtP(foundProd.sell_price || 0) + '</div>' : "";
      });
    });
    var exact = products.filter(function(x){
      return String(x.barcode || "") === q || String(x.item_code || "") === q;
    })[0];
    if(exact) foundProd = exact;
  }
  $("invEditBarcode").addEventListener("input", searchProducts);
  $("invEditBarcode").addEventListener("keydown", function(e){
    if(e.key === "Enter"){ e.preventDefault(); $("invEditAddBtn").click(); }
  });
  $("invEditAddBtn").addEventListener("click", function(){
    var pr = foundProd;
    if(!pr){ toast("ابحث واختار صنف الأول."); return; }
    var hit = rows.filter(function(r){ return r.product_id === pr.id; })[0];
    if(hit) hit.milli += 1000;
    else rows.push({ product_id:pr.id, name:pr.name, unit:pr.unit || "قطعة", factor:1,
      unit_price:pr.sell_price || 0, milli:1000 });
    $("invEditBarcode").value = ""; $("invEditFound").innerHTML = ""; foundProd = null;
    paint();
    $("invEditBarcode").focus();
  });
}

/* مرتجع/استبدال من الفاتورة: بيروح لشاشة الكاشير ويحمّل الفاتورة هناك،
   والمرتجع يقدر يبقى لأصناف معينة بس من خانات الكمية. */
function goReturnExchange(s, exchange){
  switchView("pos");
  setTimeout(function(){
    var sale = $("salePane"), ret = $("returnPane"), ex = $("exchangePane");
    if(sale) sale.classList.add("hidden");
    document.body.classList.add("returning");
    if(exchange){
      if(ret) ret.classList.add("hidden");
      if(ex) ex.classList.remove("hidden");
      if($("exInvoiceNo")) $("exInvoiceNo").value = s.invoice_no;
      var lb = $("exLoadInvoiceBtn"); if(lb) lb.click();
    } else {
      if(ex) ex.classList.add("hidden");
      if(ret) ret.classList.remove("hidden");
      if($("retInvoiceNo")) $("retInvoiceNo").value = s.invoice_no;
      var rb = $("loadInvoiceBtn"); if(rb) rb.click();
    }
  }, 80);
}

function exportInvoices(kind){
  var range = periodRange();
  var head = ["الرقم","التاريخ","العميل","الكاشير","النوع","الخصم","الإجمالي"];
  var rows = INV_ROWS.map(function(s){
    return [s.invoice_no, dateTimeStr(s.created_at), s.customer_name || "نقدي", s.cashier_name || "",
      invKindLabel(invKind(s)) + (s.void ? " (ملغاة)" : ""), fmtPnum(s.discount || 0), fmtPnum(s.total)];
  });
  var csv = "﻿" + [head].concat(rows).map(function(r){ return r.map(csvCell).join(","); }).join("\n");
  var blob = new Blob([csv], { type:"text/csv;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "invoices-" + range.from + "-" + range.to + (kind === "excel" ? ".xls" : ".csv");
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 2000);
  toast("اتصدّرت " + fmtN(INV_ROWS.length) + " فاتورة.");
}

function printInvoices(){
  var range = periodRange();
  var total = INV_ROWS.filter(function(s){ return !s.void; })
    .reduce(function(a,s){ return a + signedTotal(s); }, 0);
  var html = '<h2>الفواتير — ' + esc(range.label) + '</h2>'
    + '<p dir="ltr">' + esc(range.from) + ' — ' + esc(range.to) + '</p>'
    + '<table><thead><tr><th>الرقم</th><th>التاريخ</th><th>العميل</th><th>الكاشير</th><th>النوع</th><th>الخصم</th><th>الإجمالي</th></tr></thead><tbody>'
    + INV_ROWS.map(function(s){
        return '<tr><td>'+docNo(s.type==='return'?'return':'sale', s.invoice_no)+'</td><td>'+esc(dateTimeStr(s.created_at))+'</td>'
          + '<td>'+esc(s.customer_name || "نقدي")+'</td><td>'+esc(s.cashier_name || "—")+'</td>'
          + '<td>'+invKindLabel(invKind(s))+(s.void ? " (ملغاة)" : "")+'</td>'
          + '<td>'+fmtP(s.discount || 0)+'</td><td>'+fmtP(s.total)+'</td></tr>';
      }).join("")
    + '</tbody></table><p><b>الإجمالي: ' + fmtP(total) + '</b> · ' + fmtN(INV_ROWS.length) + ' سجل</p>';
  openPrintPreview("الفواتير", html, "report");
}

var invWired = false;
function wireInvoices(){
  if(invWired) return; invWired = true;
  var q = $("invListSearch"), per = $("invPeriod"), typ = $("invType");
  if(q) q.addEventListener("input", function(){ invState.q = q.value; applyInvFilters(); });
  if(per) per.addEventListener("change", async function(){
    invState.period = per.value;
    var custom = $("invCustom");
    if(custom) custom.classList.toggle("hidden", per.value !== "custom");
    await loadInvoices(); applyInvFilters();
  });
  if(typ) typ.addEventListener("change", function(){ invState.type = typ.value; applyInvFilters(); });
  ["invFrom","invTo"].forEach(function(id){
    var el = $(id);
    if(el) el.addEventListener("change", async function(){
      invState.from = $("invFrom").value; invState.to = $("invTo").value;
      await loadInvoices(); applyInvFilters();
    });
  });
  if($("invExcel")) $("invExcel").addEventListener("click", function(){ exportInvoices("excel"); });
  if($("invCsv")) $("invCsv").addEventListener("click", function(){ exportInvoices("csv"); });
  if($("invPrintList")) $("invPrintList").addEventListener("click", printInvoices);
}

async function renderInvoicesView(){
  wireInvoices();
  try{ await PM.loadMethods(); }catch(e){}
  await loadInvoices();
  applyInvFilters();
}

export { renderInvoicesView, openInvoiceDetail };
