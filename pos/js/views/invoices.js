import { auditRecord, flushOutbox, isCloud, outboxPut, refreshPending, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S } from "../config.js";
import { dbAll, dbGet, dbPut, idbTx } from "../db.js";
import { payLabel, salePayments } from "../money.js";
import * as PM from "../paymethods.js";
import { openPrintPreview, receiptHTML, } from "../receipt.js";
import { $, csvCell, genModal, dateTimeStr, esc, fmtN, fmtP, fmtPnum, isoDay, normAr, qtyLabel, toast } from "../util.js";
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
    + '<div class="inv-card inv-pay-card"><span>طرق الدفع</span>'
    + (payRows.length
        ? payRows.map(function(r){ return '<div class="inv-pay-row"><span>'+esc(r.name)+'</span><b>'+fmtP(r.net)+'</b></div>'; }).join("")
        : '<b>—</b>')
    + '</div>';

  var body = $("invListBody");
  if(body) body.innerHTML = INV_ROWS.length ? INV_ROWS.map(function(s){
    var kind = invKind(s);
    var cnt = (s.items && s.items.length) ? s.items.length : (INV_ITEMS_COUNT[s.id] || s.items_count || null);
    return '<tr class="inv-row'+(INV_SEL === s.id ? ' sel' : '')+'" data-inv="'+esc(s.id)+'">'
      + '<td><b>'+fmtN(s.invoice_no)+'</b>'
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
  box.innerHTML =
    '<div class="modal-bg" id="invDetailBg"><div class="modal inv-detail">'
    + '<h3>فاتورة '+fmtN(s.invoice_no)+' — '+invKindLabel(kind)+(s.void ? ' (ملغاة)' : '')+'</h3>'
    + '<div class="mini" style="margin-bottom:10px">'+esc(dateTimeStr(s.created_at))
    + ' · العميل: <b>'+esc(s.customer_name || "نقدي")+'</b> · الكاشير: '+esc(s.cashier_name || "—")+'</div>'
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
    openPrintPreview("فاتورة "+fmtN(s.invoice_no), receiptHTML(s, items), "receipt");
  });
  if(canAct){
    $("invEdit").addEventListener("click", function(){ editInvoicePay(s, close); });
    $("invReturn").addEventListener("click", function(){ close(); goReturnExchange(s, false); });
    $("invExchange").addEventListener("click", function(){ close(); goReturnExchange(s, true); });
    $("invCancel").addEventListener("click", function(){
      window.__posApprOps = [{ kind:"void", op_id:s.id, amount:s.total || null }];
      requireManager("إلغاء فاتورة رقم "+fmtN(s.invoice_no)+" كلها — محتاج رقم سر المدير", async function(){
        close();
        await voidSale(s.id);
        await loadInvoices(); applyInvFilters();
      }, true);
    });
  }
}


/* تعديل طريقة دفع الفاتورة — للمدير بس برقم السر */
function editInvoicePay(s, closeDetail){
  var methods = [];
  try{ methods = PM.activeMethods(); }catch(e){}
  if(!methods.length) methods = [{ id:"cash", name:"نقدي" }];
  genModal("تعديل فاتورة " + fmtN(s.invoice_no),
    '<div class="field"><label>طريقة الدفع</label><select id="invEditMethod">'
    + methods.map(function(m){ return '<option value="'+esc(m.id)+'">'+esc(m.name)+'</option>'; }).join("")
    + '</select></div><p class="hint-line">التعديل برقم سر المدير وبيتسجل في سجل التعديلات.</p>',
    [{ label:"حفظ التعديل", cls:"btn-green", cb:function(){
      var method = $("invEditMethod").value;
      var mObj = methods.filter(function(m){ return m.id === method; })[0] || { id:method, name:method };
      window.__posApprOps = [{ kind:"sale_pay_update", op_id:s.id, amount:s.total || null }];
      requireManager("تعديل طريقة دفع فاتورة " + fmtN(s.invoice_no) + " إلى " + mObj.name + " — محتاج رقم سر المدير", async function(){
        var local = await dbGet("sales", s.id);
        var target = local || s;
        target.pay_method = method === "cash" ? "cash" : "card";
        target.mid = method;
        target.payments = [{ method:method, amount:s.total }];
        if(local) await dbPut("sales", target);
        await idbTx(["audit","outbox"], "readwrite", function(t){
          auditRecord(t, "sale_pay_update", "تعديل طريقة دفع فاتورة " + s.invoice_no + " إلى " + mObj.name, "invoice:" + s.invoice_no);
          if(isCloud()) outboxPut(t, "sale_pay_update",
            { id:s.id, method:method, bucket:target.pay_method, approval:S.approval || null }, s.id);
        });
        await refreshPending(); flushOutbox(true);
        toast("اتعدلت فاتورة " + fmtN(s.invoice_no) + " وبقت مدفوعة " + mObj.name + ".");
        if(closeDetail) closeDetail();
        await loadInvoices(); applyInvFilters();
      }, true);
      return true;
    } }]);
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
        return '<tr><td>'+fmtN(s.invoice_no)+'</td><td>'+esc(dateTimeStr(s.created_at))+'</td>'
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

export { renderInvoicesView };
