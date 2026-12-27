import { auditRecord, flushOutbox, isCloud, loadProducts, machinesList, outboxPut, refreshPending, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can, featureOn, FEATURE_UPGRADE_MSG } from "../config.js";
import { dbAll, dbGet, idbReq, idbTx } from "../db.js";
import { payLabel, salePayments } from "../money.js";
import * as PM from "../paymethods.js";
import { openPrintPreview, receiptHTML } from "../receipt.js";
import { $, PAGE_SIZE, ensureSections, esc, fmtN, fmtP, fmtPnum, isoDay, normAr, pageState, paintPaged, qtyLabel, timeStr, toast, docNo } from "../util.js";
import { renderProducts } from "./cashier.js";
import { renderShiftChip } from "./shift.js";



/* ===================== التقارير ===================== */

/* القوائم الطويلة في التقارير بتترسم على دفعات (paintPaged) من آخر
   بيانات اتجابت؛ الإجماليات والملخصات بتتحسب على البيانات كلها قبل
   الرسم، وزرار «عرض المزيد» بيعيد رسم جسم الجدول بس من غير ما يجيب
   بيانات من الأول. العدادات بترجع للأول مع كل رسم كامل للتقارير. */
var REP_CUST = [], REP_SALES = [], TRASH_ROWS = [];
var SR_BAL = [], SR_REC = [], SR_BY = [];
var custRepPage = pageState(), stockRepPage = pageState(), salesPage = pageState(), trashPage = pageState();
/* دفعات أصغر للجرد والفواتير عشان الصفحة ما تطولش؛ الإجماليات على الكل */
var REP_PAGE = 25;
var SALES_ALL = [], MACHINE_NAMES = {}, salesFilterTouched = false;
var srBalPage = pageState(), srRecPage = pageState(), srByPage = pageState();

function paintCustRep(){
  paintPaged($("custRepBody"), REP_CUST, function(c){
    var avail = c.credit_limit>0 ? Math.max(c.credit_limit - (c.balance||0), 0) : null;
    var over = c.credit_limit>0 && (c.balance||0) >= c.credit_limit;
    return '<tr><td><b>'+esc(c.name)+'</b>'+(c.phone?'<br><span class="mini">'+esc(c.phone)+'</span>':'')+'</td>'
      + '<td'+(over?' style="color:var(--red);font-weight:900"':'')+'><b>'+fmtP(c.balance||0)+'</b></td>'
      + '<td>'+(c.credit_limit>0?fmtP(c.credit_limit):'مفتوح')+'</td>'
      + '<td>'+(avail!=null?fmtP(avail):'—')+'</td>'
      + '<td>'+fmtN(c.points||0)+'</td></tr>';
  }, { state:custRepPage, colspan:5, unit:"عميل", repaint:paintCustRep,
       empty:'<tr><td colspan="5" class="empty-note">مفيش عملاء مسجلين لسه.</td></tr>' });
}

function paintStockRep(){
  paintPaged($("stockBody"), S.products, function(p){
    var q = (p.stock_milli||0)/1000;
    return '<tr><td><b>'+esc(p.name)+'</b></td><td>'+qtyLabel(p.stock_milli||0,p.unit)+'</td><td>'+fmtP(p.buy_price)+'</td><td>'
      + fmtP(Math.round(p.buy_price*q))+'</td><td>'+fmtP(p.sell_price)+'</td><td>'+fmtP(Math.round(p.sell_price*q))+'</td></tr>';
  }, { state:stockRepPage, colspan:6, unit:"صنف", repaint:paintStockRep, pageSize:REP_PAGE,
       empty:'<tr><td colspan="6" class="empty-note">مفيش أصناف في المخزون.</td></tr>' });
}

var _salesRowBound=false;
function paintSales(){
  if(!_salesRowBound){ _salesRowBound=true;
    document.addEventListener("click", function(e){
      var row=e.target.closest && e.target.closest("[data-sale-row]");
      if(!row || e.target.closest("button")) return;
      var id=row.getAttribute("data-sale-row");
      var s=REP_SALES.filter(function(x){return String(x.id)===String(id);})[0];
      if(s) import("./invoices.js").then(function(m){ m.openInvoiceDetail(s); });
    });
  }
  paintPaged($("salesBody"), REP_SALES, function(s){
    var badge = s.void ? '<span class="badge low">ملغاة</span>' : (s.type==="return" ? '<span class="badge warn">مرتجع</span>' : '<span class="badge ok">بيع</span>');
    var pays = salePayments(s).list;
    var payTxt = pays.length ? pays.map(function(x){ return esc(resolvePayKey(x.method, s, pays.length===1).name); }).join(" + ") : esc(payLabel(s.pay_method));
    var reg = String(s.register_id || "1");
    return '<tr data-sale-row="'+esc(s.id)+'" style="cursor:pointer"><td><b>'+docNo(s.type==='return'?'return':'sale', s.invoice_no)+'</b><br><span class="mini">'+esc(MACHINE_NAMES[reg] || ("ماكينة "+reg))+' · '+esc(s.cashier_name||"")+'</span></td>'
      +'<td><span dir="ltr">'+isoDay(s.created_at)+'</span><br><span class="mini">'+timeStr(s.created_at)+'</span></td>'
      +'<td>'+esc(s.customer_name || "—")+'</td>'
      +'<td>'+badge+'</td><td>'+payTxt+'</td><td><b>'+fmtP(s.total)+'</b></td>'
      +'<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-reprint="'+esc(s.id)+'">🖨 إعادة طباعة</button>'
      +(s.type==="sale" && !s.void ? ' <button class="btn-ghost btn-sm" data-void="'+esc(s.id)+'">إلغاء</button>' : '')
      +(s.type==="sale" && !s.void && can("delete_sale") ? ' <button class="btn-ghost btn-sm" data-del="'+esc(s.id)+'">حذف</button>' : '')
      +'</td></tr>';
  }, { state:salesPage, colspan:7, unit:"فاتورة", repaint:paintSales, pageSize:REP_PAGE,
       empty:'<tr><td colspan="7" class="empty-note">مفيش فواتير مطابقة للفلاتر دي.</td></tr>',
       after:function(){
         var rb = document.querySelectorAll("[data-reprint]");
         for(var i=0;i<rb.length;i++){
           rb[i].addEventListener("click", async function(){
             var id = this.getAttribute("data-reprint");
             var s = await dbGet("sales", id);
             if(!s) s = REP_SALES.filter(function(x){ return x.id===id; })[0];
             if(!s) return;
             var items = (s.items && s.items.length) ? s.items
               : (await dbAll("sale_items")).filter(function(x){ return x.sale_id===s.id; });
             openPrintPreview("فاتورة "+docNo(s.type==='return'?'return':'sale', s.invoice_no), receiptHTML(s, items), "receipt");
           });
         }
         var vb = document.querySelectorAll("[data-void]");
         for(var v=0;v<vb.length;v++){
           vb[v].addEventListener("click", async function(){
             var id = this.getAttribute("data-void");
             var vrow = null; try{ vrow = await dbGet("sales", id); }catch(e){}
             window.__posApprOps = [{ kind:"void", op_id:id, amount:(vrow && vrow.total) || null }];
             requireManager("إلغاء فاتورة — محتاج رقم سر المدير", function(){ voidSale(id); }, true);
           });
         }
         var dbtns = document.querySelectorAll("[data-del]");
         for(var d=0;d<dbtns.length;d++){
           dbtns[d].addEventListener("click", function(){ deleteSale(this.getAttribute("data-del")); });
         }
       } });
}

function paintTrash(){
  paintPaged($("trashBody"), TRASH_ROWS, function(s){
    return '<tr><td>'+docNo(s.type==='return'?'return':'sale', s.invoice_no)+'</td><td>'+timeStr(s.created_at)+'</td><td>'+fmtP(s.total)+'</td>'
      +'<td>'+esc(s.deleted_by||"—")+'</td><td>'+esc(s.delete_reason||"—")+'</td>'
      +'<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-restore="'+esc(s.id)+'">استرجاع</button></td></tr>';
  }, { state:trashPage, colspan:6, unit:"فاتورة", repaint:paintTrash,
       after:function(){
         var btns = document.querySelectorAll("[data-restore]");
         for(var i=0;i<btns.length;i++){
           btns[i].addEventListener("click", function(){ restoreSale(this.getAttribute("data-restore")); });
         }
       } });
}

function paintSupplierReports(){
  paintPaged($("srBalances"), SR_BAL, function(s){
    return '<tr><td>'+esc(s.name)+'</td><td dir="ltr">'+esc(s.phone||"—")+'</td><td><b>'+fmtP(s.balance)+'</b></td></tr>';
  }, { state:srBalPage, colspan:3, unit:"مورد", repaint:paintSupplierReports,
       empty:'<tr><td colspan="3" class="empty-note">مفيش موردين.</td></tr>' });
  paintPaged($("srReceipts"), SR_REC, function(r){
    return '<tr data-sr-rec="'+esc(r.supplier)+'|'+r.total_cost+'|'+String(r.received_at).slice(0,10)+'" style="cursor:pointer"><td>'+fmtPnum(r.receipt_no)+'</td><td>'+esc(r.supplier)+'</td><td>'+fmtP(r.total_cost)+'</td><td>'+String(r.received_at).slice(0,10)+'</td></tr>';
  }, { state:srRecPage, colspan:4, unit:"استلام", repaint:paintSupplierReports,
       empty:'<tr><td colspan="4" class="empty-note">مفيش مشتريات في الفترة دي.</td></tr>' });
  paintPaged($("srBySupplier"), SR_BY, function(x){
    return '<tr><td>'+esc(x.name)+'</td><td><b>'+fmtP(x.total)+'</b></td></tr>';
  }, { state:srByPage, colspan:2, unit:"مورد", repaint:paintSupplierReports,
       empty:'<tr><td colspan="2" class="empty-note">—</td></tr>' });
}

/* ===================== أقسام شاشة التقارير =====================
   نفس تنقّل الإعدادات: قسم واحد باين والاختيار بيتفتكر على الجهاز.
   البلوكات الموجودة في index.html بتتنقل جوّه أقسامها من هنا (JS بس)،
   فالمعرّفات وأزرار الطباعة والمستمعين عليها بتفضل زي ما هي. */
var REP_SECTIONS = [
  { id:"summary",   label:"ملخص اليوم" },
  { id:"invoices",  label:"فواتير المبيعات" },
  { id:"customers", label:"العملاء والآجل" },
  { id:"stock",     label:"الجرد وقيمة المخزون" },
  { id:"suppliers", label:"الموردين والمشتريات" },
  { id:"delivery",  label:"أوردرات الدليفري" }
];
function cardOf(id){ var el = $(id); return el ? el.closest(".card") : null; }
function ensureReportSections(){
  var host = $("view-reports");
  if(!host) return null;
  var sec = ensureSections(host, "reports", REP_SECTIONS);
  if(!sec) return null;
  var kpis = $("reportKpis");
  if(kpis) sec.host("summary").appendChild(kpis);
  var today = $("todayReport");
  var grid = (today && today.closest(".card")) ? today.closest(".card").parentElement : null;
  if(grid && grid.classList.contains("grid")) sec.host("summary").appendChild(grid);
  var methods = $("reportMethodsPanel");
  if(methods) sec.host("summary").appendChild(methods);
  var salesCard = cardOf("salesBody");
  if(salesCard) sec.host("invoices").appendChild(salesCard);
  var trash = $("trashCard");
  if(trash) sec.host("invoices").appendChild(trash);
  var cust = $("custRepCard");
  if(cust) sec.host("customers").appendChild(cust);
  var stockCard = cardOf("stockBody");
  if(stockCard) sec.host("stock").appendChild(stockCard);
  var sup = $("supReportsCard");
  if(sup) sec.host("suppliers").appendChild(sup);
  var dlv = $("dlvRepCard");
  if(dlv) sec.host("delivery").appendChild(dlv);
  ensureCashOutCard(sec);
  var _co=$("cashOutCard"); if(_co) sec.host("summary").appendChild(_co);
  return sec;
}

/* ===================== طرق الدفع المُعدّة =====================
   الكروت والفلاتر من طرق الدفع المفعّلة في الإعدادات بس (PM.activeMethods).
   الدفعة بتتخزن في payments[].method: معرّف الطريقة لو السيرفر جاهز،
   أو حسابها (cash/card/visa/wallet/credit) في المحلات القديمة، وmid
   على الفاتورة هو معرّف الطريقة المختارة في الدفع غير المقسّم.
   المطابقة: mid المفعّل، ثم المعرّف نفسه، ثم حساب وحيد مطابق.
   أي دفعة مش مطابقة لطريقة مفعّلة (طريقة اتوقفت/اتشالت) بتظهر باسمها
   المتخزن بس لو موجودة فعلاً في بيانات اليوم — مش بنخترع كروت. */
function configuredMethods(){ try{ return PM.activeMethods(); }catch(e){ return []; } }
function resolvePayKey(key, sale, single){
  var ms = configuredMethods();
  if(single && sale && sale.mid){
    var byMid = ms.filter(function(m){ return m.id === sale.mid; })[0];
    if(byMid) return { id:byMid.id, name:byMid.name, configured:true };
    return { id:"legacy:"+sale.mid, name:PM.label(sale.mid) || sale.mid, configured:false };
  }
  var exact = ms.filter(function(m){ return m.id === key; })[0];
  if(exact) return { id:exact.id, name:exact.name, configured:true };
  var bucket = ms.filter(function(m){ return (m.bucket || m.id) === key; });
  if(bucket.length === 1) return { id:bucket[0].id, name:bucket[0].name, configured:true };
  return { id:"legacy:"+key, name:PM.label(key) || payLabel(key) || key, configured:false };
}
/* إجمالي بيع/مرتجعات كل طريقة من فواتير الجهاز النهاردة */
function methodTotalsLocal(live){
  var map = {}, order = [];
  configuredMethods().forEach(function(m){
    map[m.id] = { id:m.id, name:m.name, configured:true, sale:0, ret:0 }; order.push(m.id);
  });
  live.forEach(function(s){
    var list = salePayments(s).list;
    list.forEach(function(x){
      var r = resolvePayKey(x.method, s, list.length === 1);
      if(!map[r.id]){ map[r.id] = { id:r.id, name:r.name, configured:false, sale:0, ret:0 }; order.push(r.id); }
      if(s.type === "return") map[r.id].ret += x.amount; else map[r.id].sale += x.amount;
    });
  });
  return order.map(function(id){ return map[id]; })
    .filter(function(r){ return r.configured || r.sale > 0 || r.ret > 0; });
}
/* صافي كل طريقة من السيرفر (أرقام المحل كله): rows = [{key,name,net}] */
function methodNetServer(rows){
  var map = {}, order = [];
  configuredMethods().forEach(function(m){
    map[m.id] = { id:m.id, name:m.name, configured:true, net:0 }; order.push(m.id);
  });
  (rows || []).forEach(function(row){
    var r = resolvePayKey(row.key, null, false);
    if(!map[r.id]){ map[r.id] = { id:r.id, name:row.name || r.name, configured:false, net:0 }; order.push(r.id); }
    map[r.id].net += Number(row.net || 0);
  });
  return order.map(function(id){ return map[id]; })
    .filter(function(r){ return r.configured || r.net !== 0; });
}

/* ===================== فلاتر فواتير المبيعات =====================
   البحث في الفواتير المحفوظة على الجهاز ده (مفيش RPC لقائمة فواتير
   المحل)، والافتراضي النهاردة بس. الفلاتر بتفضل زي ما المستخدم سابها
   مع إعادة رسم التقارير، وزرار المسح بيرجعها لافتراضي النهاردة. */
function sfVal(id){ var el = $(id); return el ? String(el.value || "").trim() : ""; }
function ensureSalesFilters(){
  if($("salesFilters")) return;
  var card = cardOf("salesBody");
  if(!card) return;
  var title = card.querySelector(".toolbar h3");
  if(title) title.textContent = "فواتير المبيعات";
  var thead = card.querySelector("thead tr");
  if(thead) thead.innerHTML = "<th>الفاتورة</th><th>التاريخ</th><th>العميل</th><th>النوع</th><th>الدفع</th><th>الإجمالي</th><th></th>";
  var fld = function(label, inner){
    return '<div class="field" style="flex:1 1 140px;min-width:0;margin-bottom:0"><label>'+label+'</label>'+inner+'</div>';
  };
  var inp = 'style="width:100%;box-sizing:border-box"';
  var wrap = document.createElement("div");
  wrap.id = "salesFilters";
  wrap.innerHTML =
    '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">'
    + fld("من تاريخ", '<input id="sfFrom" type="date" '+inp+' />')
    + fld("إلى تاريخ", '<input id="sfTo" type="date" '+inp+' />')
    + fld("الماكينة", '<select id="sfMachine" '+inp+'><option value="">كل الماكينات</option></select>')
    + fld("رقم الفاتورة", '<input id="sfInvoice" type="search" inputmode="numeric" placeholder="رقم الفاتورة" '+inp+' />')
    + fld("العميل", '<input id="sfCustomer" type="search" placeholder="اسم العميل" '+inp+' />')
    + fld("طريقة الدفع", '<select id="sfMethod" '+inp+'><option value="">كل الطرق</option></select>')
    + fld("الحالة", '<select id="sfStatus" '+inp+'><option value="">الكل</option><option value="sale">بيع</option><option value="return">مرتجع</option><option value="void">ملغاة</option></select>')
    + '<button type="button" class="btn-ghost btn-sm" id="sfReset">مسح الفلاتر</button>'
    + '</div>'
    + '<div id="salesFilterTotals" style="margin-bottom:10px"></div>'
    + '<div class="mini" style="margin-bottom:10px">البحث في فواتير المحل من السيرفر (والمحفوظة على الجهاز لو مفيش نت).</div>';
  var tableWrap = card.querySelector(".table-wrap");
  if(tableWrap) card.insertBefore(wrap, tableWrap); else card.appendChild(wrap);
  resetSalesFilters(false);
  ["sfFrom","sfTo","sfMachine","sfInvoice","sfCustomer","sfMethod","sfStatus"].forEach(function(id){
    var el = $(id);
    if(el) el.addEventListener("input", function(){ salesFilterTouched = true; applySalesFilters(); });
    if(el) el.addEventListener("change", function(){ salesFilterTouched = true; applySalesFilters(); });
  });
  $("sfReset").addEventListener("click", function(){ resetSalesFilters(true); });
}
function resetSalesFilters(apply){
  var today = isoDay(new Date());
  if($("sfFrom")) $("sfFrom").value = today;
  if($("sfTo")) $("sfTo").value = today;
  ["sfMachine","sfInvoice","sfCustomer","sfMethod","sfStatus"].forEach(function(id){
    if($(id)) $(id).value = "";
  });
  salesFilterTouched = false;
  if(apply) applySalesFilters();
}
function refreshSalesFilterOptions(){
  var mSel = $("sfMachine");
  if(mSel){
    var cur = mSel.value, seen = {}, regs = [];
    SALES_ALL.forEach(function(s){
      var reg = String(s.register_id || "1");
      if(!seen[reg]){ seen[reg] = 1; regs.push(reg); }
    });
    Object.keys(MACHINE_NAMES).forEach(function(reg){
      if(!seen[reg]){ seen[reg] = 1; regs.push(reg); }
    });
    regs.sort(function(a,b){ return (Number(a)-Number(b)) || (a < b ? -1 : 1); });
    mSel.innerHTML = '<option value="">كل الماكينات</option>' + regs.map(function(reg){
      return '<option value="'+esc(reg)+'">'+esc(MACHINE_NAMES[reg] ? MACHINE_NAMES[reg]+" (ماكينة "+reg+")" : "ماكينة "+reg)+'</option>';
    }).join("");
    mSel.value = seen[cur] ? cur : "";
  }
  var pSel = $("sfMethod");
  if(pSel){
    var curP = pSel.value, seenP = {}, opts = [];
    configuredMethods().forEach(function(m){
      seenP[m.id] = 1; opts.push({ id:m.id, name:m.name });
    });
    SALES_ALL.forEach(function(s){
      var list = salePayments(s).list;
      list.forEach(function(x){
        var r = resolvePayKey(x.method, s, list.length === 1);
        if(!seenP[r.id]){ seenP[r.id] = 1; opts.push({ id:r.id, name:r.name }); }
      });
    });
    pSel.innerHTML = '<option value="">كل الطرق</option>' + opts.map(function(o){
      return '<option value="'+esc(o.id)+'">'+esc(o.name)+'</option>';
    }).join("");
    pSel.value = seenP[curP] ? curP : "";
  }
}
async function refreshMachineNames(){
  if(!(isCloud() && S.sbToken && navigator.onLine)) return;
  try{
    var machines = await machinesList();
    if(!machines || !machines.length) return;
    machines.forEach(function(m){
      if(m && m.number != null && m.name) MACHINE_NAMES[String(m.number)] = m.name;
    });
    refreshSalesFilterOptions();
    paintSales();
  }catch(e){}
}
function applySalesFilters(){
  var from = sfVal("sfFrom"), to = sfVal("sfTo");
  if(from && to && from > to){ var t = from; from = to; to = t; }
  var machine = sfVal("sfMachine"), status = sfVal("sfStatus"), method = sfVal("sfMethod");
  var invQ = normAr(sfVal("sfInvoice")), custQ = normAr(sfVal("sfCustomer"));
  REP_SALES = SALES_ALL.filter(function(s){
    var day = isoDay(s.created_at);
    if(from && day < from) return false;
    if(to && day > to) return false;
    if(machine && String(s.register_id || "1") !== machine) return false;
    if(status === "void" && !s.void) return false;
    if(status === "sale" && (s.void || s.type !== "sale")) return false;
    if(status === "return" && (s.void || s.type !== "return")) return false;
    if(invQ && normAr(String(s.invoice_no == null ? "" : s.invoice_no)).indexOf(invQ) < 0) return false;
    if(custQ && normAr(s.customer_name || "").indexOf(custQ) < 0) return false;
    if(method){
      var list = salePayments(s).list;
      var hit = list.some(function(x){ return resolvePayKey(x.method, s, list.length === 1).id === method; });
      if(!hit) return false;
    }
    return true;
  });
  salesPage.shown = REP_PAGE;
  paintSales();
  var totEl = $("salesFilterTotals");
  if(totEl){
    var saleSum = 0, retSum = 0, saleCnt = 0, retCnt = 0, voidCnt = 0;
    REP_SALES.forEach(function(s){
      if(s.void){ voidCnt++; return; }
      if(s.type === "return"){ retSum += s.total; retCnt++; }
      else { saleSum += s.total; saleCnt++; }
    });
    totEl.innerHTML = 'النتائج: <b>'+fmtN(REP_SALES.length)+'</b> فاتورة'
      + ' · بيع: <b>'+fmtP(saleSum)+'</b> ('+fmtN(saleCnt)+')'
      + ' · مرتجعات: <b>'+fmtP(retSum)+'</b> ('+fmtN(retCnt)+')'
      + ' · الصافي: <b style="color:var(--green)">'+fmtP(saleSum-retSum)+'</b>'
      + (voidCnt ? ' · ملغاة: <b>'+fmtN(voidCnt)+'</b> (مش في الصافي)' : '');
  }
}


async function todaySales(){
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id===S.store.id; });
  var today = isoDay(new Date());
  return sales.filter(function(s){ return isoDay(s.created_at)===today && !s.deleted_at; });
}

async function deletedSales(){
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id===S.store.id && s.deleted_at; });
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      var srv = await sbRpc("pos_deleted_sales", { p_token:S.sbToken });
      if(Array.isArray(srv)){
        var seen = {}; sales.forEach(function(x){ seen[x.id]=1; });
        srv.forEach(function(x){ if(!seen[x.id]) sales.push(x); });
      }
    }catch(e){}
  }
  return sales.sort(function(a,b){ return a.deleted_at<b.deleted_at?1:-1; });
}


/* أوردرات الدليفري في تاب منفصلة بالتقارير: من السيرفر مباشرة */
var DLV_LIST=[], DLV_Q="", DLV_PERIOD="30", DLV_FROM="", DLV_TO="";
var DLV_STATUS = { new:"جديد", accepted:"مقبول", preparing:"بيتجهز", on_way:"في الطريق", done:"اتسلم", cancelled:"ملغي" };
async function renderDeliveryReports(){
  var host = $("view-reports"); if(!host) return;
  var box = $("dlvRepCard");
  if(!box){ box = document.createElement("div"); box.id="dlvRepCard"; box.className="card"; host.appendChild(box); }
  ensureReportSections();
  if(!S.sbToken){ box.innerHTML = '<b>أوردرات الدليفري</b><div class="empty-note">محتاج تكون داخل في وضع Supabase عشان تشوف أوردرات الدليفري.</div>'; return; }
  box.innerHTML = '<b>أوردرات الدليفري</b><div class="empty-note">جاري التحميل…</div>';
  try{
    var r = await sbRpc("pos_online_orders", { p_token:S.sbToken, p_days:30 });
    var list = ((r && r.orders) || []).filter(function(o){
      if(DLV_Q){ var q=normAr(DLV_Q); if(normAr(o.customer_name||"").indexOf(q)<0 && String(o.order_no||"").indexOf(DLV_Q)<0) return false; }
      var day=isoDay(o.created_at), now=new Date(), d0=new Date(now.getFullYear(),now.getMonth(),now.getDate());
      var f=null,tt=isoDay(d0);
      if(DLV_PERIOD==="today") f=tt;
      else if(DLV_PERIOD==="yesterday"){ f=isoDay(new Date(d0-86400000)); tt=f; }
      else if(DLV_PERIOD==="week") f=isoDay(new Date(d0-(d0.getDay()+1)%7*86400000));
      else if(DLV_PERIOD==="lastweek"){ tt=isoDay(new Date(d0-((d0.getDay()+1)%7+1)*86400000)); f=isoDay(new Date(new Date(tt)-6*86400000)); }
      else if(DLV_PERIOD==="month") f=isoDay(new Date(now.getFullYear(),now.getMonth(),1));
      else if(DLV_PERIOD==="lastmonth"){ f=isoDay(new Date(now.getFullYear(),now.getMonth()-1,1)); tt=isoDay(new Date(now.getFullYear(),now.getMonth(),0)); }
      else if(DLV_PERIOD==="7") f=isoDay(new Date(d0-6*86400000));
      else if(DLV_PERIOD==="30") f=isoDay(new Date(d0-29*86400000));
      else if(DLV_PERIOD==="year") f=isoDay(new Date(now.getFullYear(),0,1));
      else if(DLV_PERIOD==="custom"){ f=DLV_FROM||null; tt=DLV_TO||tt; }
      if(f && day<f) return false;
      if(day>tt) return false;
      return true;
    });
    DLV_LIST=list;
    var total = list.filter(function(o){ return o.status!=="cancelled"; }).reduce(function(a,o){ return a+(o.total||0); },0);
    box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap"><b>أوردرات الدليفري</b>'
      +'<input id="dlvQ" placeholder="بحث برقم الأوردر أو الاسم" value="'+esc(DLV_Q)+'" style="width:auto;min-width:210px">'
      +'<select id="dlvPeriod" style="width:auto;min-width:160px">'
      +[["today","اليوم"],["yesterday","أمس"],["week","الأسبوع الحالي"],["lastweek","الأسبوع الماضي"],["month","الشهر الحالي"],["lastmonth","الشهر الماضي"],["7","آخر 7 أيام"],["30","آخر 30 يوم"],["year","السنة الحالية"],["custom","فترة مخصصة"]].map(function(o){return '<option value="'+o[0]+'"'+(DLV_PERIOD===o[0]?' selected':'')+'>'+o[1]+'</option>';}).join("")
      +'</select>'
      +(DLV_PERIOD==="custom"?'<input id="dlvFrom" type="date" value="'+esc(DLV_FROM)+'" style="width:auto"><input id="dlvTo" type="date" value="'+esc(DLV_TO)+'" style="width:auto">':'')+'<span class="chip">'+fmtN(list.length)+' أوردر</span><span class="chip">الإجمالي '+fmtP(total)+'</span></div>'
      + (list.length
        ? '<div class="table-wrap"><table><thead><tr><th>الأوردر</th><th>الوقت</th><th>العميل</th><th>الحالة</th><th>الفاتورة</th><th>الإجمالي</th></tr></thead><tbody>'
          + list.map(function(o){ return '<tr data-dlv-row="'+esc(o.order_no)+'" style="cursor:pointer"><td><b dir="ltr">#'+esc(o.order_no)+'</b></td><td><span dir="ltr">'+isoDay(o.created_at)+'</span><br><span class="mini">'+timeStr(o.created_at)+'</span></td><td>'+esc(o.customer_name||"—")+'<br><span class="mini" dir="ltr">'+esc(o.phone||"")+'</span></td><td>'+esc(DLV_STATUS[o.status]||o.status||"")+'</td><td>'+(o.invoice_no?docNo("sale",o.invoice_no):"—")+'</td><td><b>'+fmtP(o.total||0)+'</b></td></tr>'; }).join("")
          + '</tbody></table></div>'
        : '<div class="empty-note">مفيش أوردرات دليفري مطابقة.</div>');
    var dq=$("dlvQ"); if(dq) dq.addEventListener("input",function(){DLV_Q=this.value;var v=this.value,pos=this.selectionStart;renderDeliveryReports().then(function(){var n=$("dlvQ");if(n){n.focus();n.setSelectionRange(pos,pos);}});});
    var dp=$("dlvPeriod"); if(dp) dp.addEventListener("change",function(){DLV_PERIOD=this.value;renderDeliveryReports();});
    var df=$("dlvFrom"); if(df) df.addEventListener("change",function(){DLV_FROM=this.value;renderDeliveryReports();});
    var dt=$("dlvTo"); if(dt) dt.addEventListener("change",function(){DLV_TO=this.value;renderDeliveryReports();});
    document.querySelectorAll("[data-dlv-row]").forEach(function(row){ row.addEventListener("click",function(){
      var o=DLV_LIST.filter(function(x){return String(x.order_no)===row.getAttribute("data-dlv-row");})[0]; if(!o) return;
      var items=o.items||o.lines||[];
      import("../util.js").then(function(u){
        var html='<div class="grid kpis" style="grid-template-columns:repeat(3,1fr)">'
          +'<div class="card kpi"><div class="num" style="font-size:15px">'+esc(o.customer_name||"—")+'</div><div class="lbl">العميل</div></div>'
          +'<div class="card kpi"><div class="num" style="font-size:15px">'+esc(DLV_STATUS[o.status]||o.status||"")+'</div><div class="lbl">الحالة</div></div>'
          +'<div class="card kpi"><div class="num">'+fmtP(o.total||0)+'</div><div class="lbl">الإجمالي</div></div></div>'
          +'<p class="mini">'+isoDay(o.created_at)+' '+timeStr(o.created_at)+(o.phone?' · '+esc(o.phone):'')+(o.address?' · '+esc(o.address):'')+(o.invoice_no?' · فاتورة '+fmtN(o.invoice_no):'')+'</p>'
          +(items.length?'<div class="table-wrap"><table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>'
            +items.map(function(it){var q=(it.milli!=null?it.milli/1000:(it.qty||it.quantity||1));var pr=it.unit_price!=null?it.unit_price:(it.price||0);
              return '<tr><td>'+esc(it.name||"")+'</td><td>'+q+'</td><td>'+fmtP(pr)+'</td><td>'+fmtP(it.line_total!=null?it.line_total:Math.round(pr*q))+'</td></tr>';}).join("")
            +'</tbody></table></div>':'<div class="empty-note">أصناف الأوردر مش متاحة.</div>');
        var m=document.querySelector("#genModal .modal"); if(m){m.style.maxWidth="min(860px,96vw)";m.style.width="min(860px,96vw)";}
        u.genModal("أوردر دليفري #"+docNo("delivery",o.order_no), html, [{label:"إغلاق",close:true}]);
      });
    });});
  }catch(e){
    box.innerHTML = '<b>أوردرات الدليفري</b><div class="empty-note">مش قادر أجيب الأوردرات: '+esc(e.message||e)+'</div>';
  }
  ensureReportSections();
}

async function renderReports(){
  ensureReportSections();
  ensureSalesFilters();
  custRepPage.shown = PAGE_SIZE; stockRepPage.shown = REP_PAGE;
  try{ await PM.loadMethods(); if(PM.syncFromServer) await PM.syncFromServer(); }catch(e){}
  SALES_ALL = (await dbAll("sales"))
    .filter(function(s){ return s.store_id===S.store.id && !s.deleted_at; })
    .sort(function(a,b){ return a.created_at<b.created_at?1:-1; });
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      var _from = new Date(Date.now() - 90*86400000).toISOString();
      var _to = new Date(Date.now() + 86400000).toISOString();
      var _srv = await sbRpc("pos_sales_list", { p_token:S.sbToken, p_from:_from, p_to:_to });
      if(Array.isArray(_srv) && _srv.length){
        var _seen = {};
        SALES_ALL.forEach(function(x){ _seen[x.id] = 1; });
        _srv.forEach(function(x){ if(!_seen[x.id]) SALES_ALL.push(x); });
        SALES_ALL.sort(function(a,b){ return a.created_at<b.created_at?1:-1; });
      }
    }catch(e){}
  }
  var _today = isoDay(new Date());
  var ts = SALES_ALL.filter(function(s){ return isoDay(s.created_at)===_today; });
  var live = ts.filter(function(s){ return !s.void; });
  var salesOnly = live.filter(function(s){ return s.type==="sale"; });
  var returns = live.filter(function(s){ return s.type==="return"; });
  var sum = function(arr){ return arr.reduce(function(a,s){ return a+s.total; },0); };
  var net = sum(live.filter(function(s){ return s.type==="sale"; })) - sum(returns);
  var vatTotal = live.reduce(function(a,s){ return a + (s.type==="return" ? -s.vat : s.vat); },0);
  var invCount = salesOnly.length, retCount = returns.length;
  var discTotal = live.reduce(function(a,s){ return a+(s.discount||0); },0);
  /* التقارير شاشة للمحل كله: الأرقام بتيجي من السيرفر لما فيه اتصال، والجهاز ده بديل وقت انقطاع النت */
  var shop = null;
  var _d0 = new Date(); _d0.setHours(0,0,0,0);
  var _d1 = new Date(_d0.getTime() + 86400000);
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      shop = await sbRpc("pos_report_day", { p_token:S.sbToken, p_from:_d0.toISOString(), p_to:_d1.toISOString() });
    } catch(e){ shop = null; }
  }
  /* صافي كل طريقة من السيرفر لو متاح (المحل كله)، وإلا بيع/مرتجعات الجهاز */
  var methodRows = null;
  if(shop){
    try{
      var _mr = await sbRpc("pos_report_day_methods", { p_token:S.sbToken, p_from:_d0.toISOString(), p_to:_d1.toISOString() });
      methodRows = (_mr && _mr.methods) || null;
    }catch(e){ methodRows = null; }
  }
  var methodEntries, methodNetMode;
  if(methodRows && methodRows.length){
    methodEntries = methodNetServer(methodRows); methodNetMode = true;
  } else if(shop){
    var _bm = shop.by_method || {};
    methodEntries = methodNetServer(Object.keys(_bm).map(function(k){
      return { key:k, name:PM.label(k), net:_bm[k] };
    }));
    methodNetMode = true;
  } else {
    methodEntries = methodTotalsLocal(live); methodNetMode = false;
  }
  if(shop){
    net = shop.net||0;
    invCount = shop.invoice_count||0; retCount = shop.return_count||0;
    discTotal = shop.discount_total||0; vatTotal = shop.vat_total||0;
  }
  /* كروت ملخص اليوم بترتيب محمد */
  var gross = sum(salesOnly);
  var _itemsCost = 0;
  try{ var _si = await dbAll("sale_items"); var _saleIds = {}; salesOnly.forEach(function(x){_saleIds[x.id]=1;});
    _si.forEach(function(l){ if(_saleIds[l.sale_id]){ var pr=S.products.filter(function(x){return x.id===l.product_id;})[0]; if(pr) _itemsCost += Math.round((pr.buy_price||0)*(l.milli||0)/1000); } });
  }catch(e){}
  var margin = gross - _itemsCost;
  var balDetail = methodEntries.map(function(r){ return esc(r.name)+' '+fmtP(methodNetMode?r.net:r.sale); }).join('<br>') || '—';
  $("reportKpis").innerHTML =
    '<div class="card kpi"><div class="num">'+fmtP(gross)+'</div><div class="lbl">إجمالي المبيعات</div></div>'
    +'<div class="card kpi"><div class="num">'+fmtN(invCount)+'</div><div class="lbl">عدد الفواتير</div></div>'
    +'<div class="card kpi"><div class="num">'+fmtP(margin)+'</div><div class="lbl">هامش الربح</div></div>'
    +'<div class="card kpi"><div class="num">'+fmtP(CO_LAST.supplier||0)+'</div><div class="lbl">تحصيلات لموردين</div></div>'
    +'<div class="card kpi"><div class="num">'+fmtP((CO_LAST.expense||0)+(CO_LAST.other||0))+'</div><div class="lbl">مصروفات</div></div>'
    +'<div class="card kpi"><div class="num">'+fmtP(net)+'</div><div class="lbl">صافي المبيعات</div></div>'
    +'<div class="card kpi"><div class="num" style="font-size:14px;line-height:1.9;text-align:right">'+balDetail+'</div><div class="lbl">تفصيل الأرصدة</div></div>'
    +(shop ? '' : '<div class="card kpi" style="border:1px dashed var(--red)"><div class="num" style="font-size:14px">من الجهاز ده</div><div class="lbl">مفيش اتصال — مش أرقام المحل</div></div>');
  $("todayReport").innerHTML = '<div class="totals" style="border:none;padding:0">'
    +'<div class="row"><span>عدد فواتير البيع</span><b>'+fmtN(invCount)+'</b></div>'
    +'<div class="row"><span>عدد المرتجعات</span><b>'+fmtN(retCount)+'</b></div>'
    +'<div class="row"><span>إجمالي الخصومات</span><b>'+fmtP(discTotal)+'</b></div>'
    +'<div class="row"><span>الضريبة المحتسبة</span><b>'+fmtP(vatTotal)+'</b></div>'
    + methodEntries.filter(function(r){return r.configured;}).map(function(r){
        return methodNetMode
          ? '<div class="row"><span>صافي بيع '+esc(r.name)+' (بعد المرتجعات)</span><b>'+fmtP(r.net)+'</b></div>'
          : '<div class="row"><span>إجمالي بيع '+esc(r.name)+'</span><b>'+fmtP(r.sale)+'</b></div>'
            +'<div class="row"><span>إجمالي مرتجعات '+esc(r.name)+'</span><b>'+fmtP(r.ret)+'</b></div>';
      }).join("")
    +'<div class="row grand"><span>الصافي</span><span>'+fmtP(net)+'</span></div></div>';
  /* نظرة مجمعة على الفروع — من السيرفر: مبيعات اليوم وقيمة المخزون والآجل لكل فرع */
  if(isCloud()){
    try {
      var cons = await sbRpc("pos_consolidated", { p_token:S.sbToken });
      if(cons && cons.branches && cons.branches.length){
        var brows = cons.branches.map(function(b){
          return '<tr><td>'+esc(b.name)+(b.is_current?' <b>(الحالي)</b>':'')+'</td><td>'+fmtP(b.today_total)+'</td><td>'+fmtN(b.today_count)+'</td><td>'+fmtP(b.stock_value)+'</td><td>'+fmtP(b.credit_issued)+'</td></tr>';
        }).join("");
        var bt = cons.totals || {};
        $("todayReport").innerHTML += '<div style="margin-top:18px"><h3 style="margin:0 0 8px">الفروع — نظرة مجمعة</h3>'
          +'<div class="table-wrap"><table><thead><tr><th>الفرع</th><th>مبيعات اليوم قبل المرتجعات</th><th>فواتير</th><th>قيمة المخزون</th><th>آجل صادر</th></tr></thead><tbody>'+brows
          +'<tr><td><b>الإجمالي</b></td><td><b>'+fmtP(bt.today_total||0)+'</b></td><td><b>'+fmtN(bt.today_count||0)+'</b></td><td><b>'+fmtP(bt.stock_value||0)+'</b></td><td><b>'+fmtP(bt.credit_issued||0)+'</b></td></tr></tbody></table></div>'
          +'<div class="totals" style="border:none;padding:0;margin-top:8px"><div class="row"><span>إجمالي المستحق على العملاء (المحل كله)</span><b>'+fmtP(cons.credit_outstanding||0)+'</b></div></div></div>';
      }
    } catch(e){}
  }

  /* ---- العملاء والآجل: أرصدة العملاء + آجل اليوم ---- */
  var custAll = [];
  try{ custAll = (await dbAll("customers")).filter(function(c){ return c.active!==false; }); }catch(e){}
  var recv = 0, pts = 0, overLimit = 0;
  custAll.forEach(function(c){ recv += (c.balance||0); pts += (c.points||0); if(c.credit_limit>0 && (c.balance||0) >= c.credit_limit) overLimit++; });
  var custCount = custAll.length;
  var creditToday = 0, creditCount = 0;
  live.forEach(function(s){
    var sign = (s.type==="return" ? -1 : 1), creditAmt = 0;
    salePayments(s).list.forEach(function(x){
      if(PM.isCreditKey(x.method)) creditAmt += x.amount;
    });
    creditToday += sign * creditAmt;
    if(s.type==="sale" && creditAmt > 0) creditCount++;
  });


/* ---- طرق الدفع: سطر لكل طريقة اليوم (بما فيها الجديدة) ---- */
async function renderReportMethods(preRows){
  var host = $("view-reports");
  if(!host) return;
  var card = $("reportMethodsPanel");
  if(!card){
    card = document.createElement("div");
    card.id = "reportMethodsPanel";
    card.className = "card";
    card.style.marginTop = "16px";
    var sec = ensureReportSections();
    (sec ? sec.host("summary") : host).appendChild(card);
  }
  var rows = preRows || [];
  if(!rows.length && isCloud() && S.sbToken && navigator.onLine){
    try{
      var d0 = new Date(); d0.setHours(0,0,0,0);
      var d1 = new Date(d0.getTime() + 86400000);
      var r = await sbRpc("pos_report_day_methods", { p_token:S.sbToken, p_from:d0.toISOString(), p_to:d1.toISOString() });
      rows = (r && r.methods) || [];
    }catch(e){ rows = []; }
  }
  if(!rows.length){
    /* من غير سيرفر: من فواتير الجهاز */
    var live = (await dbAll("sales")).filter(function(s){ return s.store_id===S.store.id && !s.void && new Date(s.created_at).toDateString()===new Date().toDateString(); });
    var agg = {};
    live.forEach(function(s){
      var p = salePayments(s), sign = (s.type==="return" ? -1 : 1);
      Object.keys(p).forEach(function(k){
        if(k === "list") return;
        var v = Number(p[k]||0); if(!v) return;
        agg[k] = agg[k] || { key:k, net:0, count:0 };
        agg[k].net += sign*v;
      });
    });
    rows = Object.keys(agg).map(function(k){
      return { key:k, name:PM.label(k), is_cash:PM.isCashKey(k), is_credit:PM.isCreditKey(k), net:agg[k].net, count:agg[k].count };
    });
  }
  if(!rows.length){ card.classList.add("hidden"); return; }
  card.classList.remove("hidden");
  var total = rows.reduce(function(a,r){ return a + Number(r.net||0); },0);
  card.innerHTML = '<h3 style="margin-top:0">طرق الدفع النهارده</h3>'
    + '<div class="totals" style="border:none;padding:0">'
    + rows.map(function(r){
        var tags = (r.is_cash ? ' <span class="promo-tag">كاش في الدرج</span>' : '') + (r.is_credit ? ' <span class="promo-tag">آجل</span>' : '');
        return '<div class="row"><span>'+esc(r.name || PM.label(r.key)) + tags + '</span><b>'+fmtP(Number(r.net||0))+'</b></div>';
      }).join("")
    + '<div class="row grand"><span>الإجمالي</span><span>'+fmtP(total)+'</span></div>'
    + '</div>';
}
  var _pays = (await dbAll("customer_ledger")).filter(function(r){
    return r.store_id===S.store.id && r.kind==="payment" && new Date(r.created_at).toDateString()===new Date().toDateString();
  });
  var _payBy = {};
  _pays.forEach(function(r){ var m=r.method||"cash"; _payBy[m]=(_payBy[m]||0)+Math.abs(r.amount||0); });
  var _payTotal = Object.keys(_payBy).reduce(function(a,k){ return a+_payBy[k]; },0);
  renderReportMethods(methodRows).catch(function(){});
  if(shop){
    var _sc = shop.customers || {}, _scol = shop.collections || {};
    recv = _sc.receivable||0; pts = _sc.points||0; overLimit = _sc.over_limit||0; custCount = _sc.count||0;
    creditToday = shop.credit_issued||0; creditCount = shop.credit_count||0;
    _payBy = {};
    ["cash","card","wallet"].forEach(function(k){ if(_scol[k]) _payBy[k] = _scol[k]; });
    _payTotal = _scol.total||0;
  }
  var sumEl = $("custRepSummary");
  if(sumEl) sumEl.innerHTML = 'إجمالي الآجل على العملاء: <b style="color:var(--red)">'+fmtP(recv)+'</b>'
    + ' · عدد العملاء: <b>'+fmtN(custCount)+'</b>'
    + ' · عملاء وصلوا للحد الائتماني: <b>'+fmtN(overLimit)+'</b>'
    + ' · إجمالي النقاط: <b>'+fmtN(pts)+'</b>'
    + ' · آجل اليوم (صافي): <b>'+fmtP(creditToday)+'</b> من <b>'+fmtN(creditCount)+'</b> فاتورة آجل'
    + ' · تحصيلات اليوم: <b>'+fmtP(_payTotal)+'</b>'
    + (Object.keys(_payBy).length
        ? ' ('+Object.keys(_payBy).map(function(k){ return esc(PM.label(k))+' '+fmtP(_payBy[k]); }).join(' · ')+')'
        : '');
  REP_CUST = custAll.slice().sort(function(a,b){ return (b.balance||0)-(a.balance||0); });
  paintCustRep();
  var agg = {};
  var allItems = await dbAll("sale_items");
  salesOnly.forEach(function(s){
    allItems.filter(function(i){ return i.sale_id===s.id; }).forEach(function(l){
      agg[l.name] = (agg[l.name]||0) + l.milli;
    });
  });
  var top = Object.keys(agg).map(function(k){ return { name:k, milli:agg[k] }; }).sort(function(a,b){ return b.milli-a.milli; }).slice(0,6);
  var max = top.length ? top[0].milli : 1;
  $("topReport").innerHTML = top.length ? top.map(function(t){
    return '<div class="bar-row"><span class="nm">'+esc(t.name)+'</span><span class="track"><span class="fill" style="display:block;width:'
      + Math.round(t.milli/max*100)+'%"></span></span><span class="val">'+fmtN(t.milli/1000)+'</span></div>';
  }).join("") : '<div class="empty-note">لسه مفيش مبيعات النهاردة.</div>';
  var costVal=0, sellVal=0;
  S.products.forEach(function(p){
    var q = (p.stock_milli||0)/1000;
    costVal += Math.round(p.buy_price*q); sellVal += Math.round(p.sell_price*q);
  });
  paintStockRep();
  if(featureOn("profit_reports")){
    var _tr2 = $("topReport"); if(_tr2 && _tr2.closest(".card")) _tr2.closest(".card").classList.remove("hidden");
    $("stockSummary").innerHTML = 'عدد الأصناف: <b>'+fmtN(S.products.length)+'</b> (بيتعرض على دفعات) · إجمالي قيمة المخزون بسعر الشراء: <b style="color:var(--green)">'+fmtP(costVal)
      +'</b> · القيمة المتوقعة بسعر البيع: <b style="color:var(--orange)">'+fmtP(sellVal)+'</b> · هامش متوقع: <b>'+fmtP(sellVal-costVal)+'</b>';
  } else {
    /* تقارير الأرباح المتقدمة (قيمة المخزون والهامش) للباقة الكاملة */
    $("stockSummary").innerHTML = 'عدد الأصناف: <b>'+fmtN(S.products.length)+'</b> · <span class="mini">'+FEATURE_UPGRADE_MSG+'</span>';
    var _sb = $("stockBody"); if(_sb) _sb.innerHTML = '<tr><td colspan="6" class="empty-note">'+FEATURE_UPGRADE_MSG+'</td></tr>';
    var _tr = $("topReport"); if(_tr && _tr.closest(".card")) _tr.closest(".card").classList.add("hidden");
  }
  if(!salesFilterTouched) resetSalesFilters(false);
  refreshSalesFilterOptions();
  applySalesFilters();
  refreshMachineNames();
  await renderTrash();
  renderSupplierReports();
  renderDeliveryReports();
  renderCashOutReport().catch(function(e){ console.warn("[reports:cashOut]", e); });
}


/* ===================== سلة المحذوفات ===================== */

async function renderTrash(){
  var anchor = $("salesBody");
  var card = anchor ? anchor.closest(".card") : null;
  if(!card) return;
  var box = $("trashCard");
  if(!box){
    box = document.createElement("div");
    box.id = "trashCard"; box.className = "card"; box.style.marginTop = "16px";
    card.parentNode.insertBefore(box, card.nextSibling);
  }
  trashPage.shown = PAGE_SIZE;
  var rows = await deletedSales();
  TRASH_ROWS = rows;
  box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">'
    + '<b>سلة المحذوفات</b><span class="chip">'+fmtN(rows.length)+'</span></div>'
    + (rows.length
      ? '<div class="table-wrap"><table><thead><tr><th>الفاتورة</th><th>الوقت</th><th>القيمة</th><th>اتحذفت بواسطة</th><th>السبب</th><th></th></tr></thead><tbody id="trashBody"></tbody></table></div>'
      : '<div class="empty-note">مفيش فواتير محذوفة.</div>');
  if(rows.length) paintTrash();
  ensureReportSections();
}


async function deleteSale(id){
  var s = await dbGet("sales", id);
  if(!s || s.deleted_at || s.void) return;
  if(s.type!=="sale") return toast("المرتجعات والاستبدالات مالهاش حذف.");
  var all = await dbAll("sales");
  var linked = all.some(function(x){ return x.store_id===S.store.id && x.ref_invoice_id===id; });
  if(linked) return toast("الفاتورة رقم "+docNo(s.type==='return'?'return':'sale', s.invoice_no)+" عليها مرتجع أو استبدال — مش ممكن تتحذف.");
  if(s.shift_id){
    var sh = null;
    try{ sh = await dbGet("shifts", s.shift_id); }catch(e){}
    if(sh && sh.status==="closed"){
      return toast("الفاتورة رقم "+docNo(s.type==='return'?'return':'sale', s.invoice_no)+" تابعة لوردية مقفولة — مينفعش تتحذف. المدير يقدر يلغيها بدل كده.");
    }
  }
  /* حذف فاتورة برقم سر المدير الأول حتى لو اللي داخل مدير (زي الإلغاء) */
  requireManager("حذف فاتورة رقم "+docNo(s.type==='return'?'return':'sale', s.invoice_no)+" — محتاج رقم سر المدير", function(){ deleteSaleGo(s); }, true);
}

async function deleteSaleGo(s){
  var reason = window.prompt("سبب حذف الفاتورة رقم "+docNo(s.type==='return'?'return':'sale', s.invoice_no)+"؟", "");
  if(reason===null) return;
  reason = String(reason).trim();
  if(!reason) return toast("اكتب سبب الحذف الأول.");
  var items = (await dbAll("sale_items")).filter(function(x){ return x.sale_id===s.id; });
  try{
    await idbTx(["products","sales","audit","outbox"],"readwrite", async function(t){
      for(var i=0;i<items.length;i++){
        var it = items[i];
        var p = await idbReq(t.objectStore("products").get(it.product_id));
        if(p){ p.stock_milli = (p.stock_milli||0) + it.milli*it.factor; t.objectStore("products").put(p); }
      }
      s.deleted_at = new Date().toISOString(); s.deleted_by = S.user.name; s.delete_reason = reason;
      t.objectStore("sales").put(s);
      auditRecord(t, "delete_sale", "حذف فاتورة رقم "+s.invoice_no+" بقيمة "+fmtPnum(s.total)+" — "+reason, "invoice:"+s.invoice_no);
      if(isCloud()) outboxPut(t, "delete_sale", { id:s.id, reason:reason, deleted_by:S.user.name }, s.id);
    });
  } catch(err){ return toast(err.message||"فشل حذف الفاتورة"); }
  await loadProducts(); renderReports(); renderProducts(); renderShiftChip();
  await refreshPending(); flushOutbox(true);
  toast("اتحذفت الفاتورة رقم "+docNo(s.type==='return'?'return':'sale', s.invoice_no)+" ورجع المخزون — تقدر ترجّعها من سلة المحذوفات.");
}


async function restoreSale(id){
  var s = await dbGet("sales", id);
  if(!s || !s.deleted_at) return;
  var items = (await dbAll("sale_items")).filter(function(x){ return x.sale_id===s.id; });
  var prods = await dbAll("products");
  var short = items.filter(function(it){
    var p = prods.filter(function(x){ return x.id===it.product_id; })[0];
    return !p || (p.stock_milli||0) < it.milli*it.factor;
  });
  if(short.length) return toast("المخزون مش كافي لاسترجاع الفاتورة: "+short.map(function(x){ return x.name; }).join("، "));
  /* استرجاع فاتورة محذوفة برقم سر المدير الأول حتى لو اللي داخل مدير */
  requireManager("استرجاع فاتورة رقم "+docNo(s.type==='return'?'return':'sale', s.invoice_no)+" من سلة المحذوفات — محتاج رقم سر المدير",
    function(){ restoreSaleGo(s, items); }, true);
}

async function restoreSaleGo(s, items){
  try{
    await idbTx(["products","sales","audit","outbox"],"readwrite", async function(t){
      for(var i=0;i<items.length;i++){
        var it = items[i];
        var p = await idbReq(t.objectStore("products").get(it.product_id));
        if(p){ p.stock_milli = (p.stock_milli||0) - it.milli*it.factor; t.objectStore("products").put(p); }
      }
      s.deleted_at = null; s.restored_at = new Date().toISOString();
      t.objectStore("sales").put(s);
      auditRecord(t, "restore_sale", "استرجاع فاتورة رقم "+s.invoice_no+" من سلة المحذوفات", "invoice:"+s.invoice_no);
      if(isCloud()) outboxPut(t, "restore_sale", { id:s.id, user_name:S.user.name }, s.id);
    });
  } catch(err){ return toast(err.message||"فشل استرجاع الفاتورة"); }
  await loadProducts(); renderReports(); renderProducts(); renderShiftChip();
  await refreshPending(); flushOutbox(true);
  toast("رجعت الفاتورة رقم "+docNo(s.type==='return'?'return':'sale', s.invoice_no)+" للتقارير.");
}

async function voidSale(id){
  var s = await dbGet("sales", id);
  if(!s || s.void) return;
  var items = (await dbAll("sale_items")).filter(function(x){ return x.sale_id===s.id; });
  try {
    await idbTx(["products","sales","audit","outbox"],"readwrite", async function(t){
      for(var i=0;i<items.length;i++){
        var it = items[i];
        var p = await idbReq(t.objectStore("products").get(it.product_id));
        if(p){ p.stock_milli = (p.stock_milli||0) + it.milli*it.factor; t.objectStore("products").put(p); }
      }
      s.void = true; s.voided_at = new Date().toISOString(); s.voided_by = S.user.name;
      t.objectStore("sales").put(s);
      auditRecord(t, "void", "إلغاء فاتورة رقم "+s.invoice_no+" بقيمة "+fmtPnum(s.total), "invoice:"+s.invoice_no);
      if(isCloud()) outboxPut(t, "void", { id:s.id, voided_by:S.user.name, approval:S.approval||null }, s.id);
    });
  } catch(err){ toast(err.message||"فشل إلغاء الفاتورة"); return; }
  await loadProducts();
  renderReports(); renderProducts(); renderShiftChip();
  await refreshPending(); flushOutbox(true);
  toast("اتلغت الفاتورة رقم "+docNo(s.type==='return'?'return':'sale', s.invoice_no)+" ورجع المخزون.");
}


/* ===================== تقارير الموردين والمشتريات ===================== */

async function renderSupplierReports(){
  if(!$("supReportsCard")) return;
  srBalPage.shown = PAGE_SIZE; srRecPage.shown = PAGE_SIZE; srByPage.shown = PAGE_SIZE;
  var ok = isCloud() && S.sbToken && navigator.onLine;
  if(!ok){
    $("srBalances").innerHTML = '<tr><td colspan="3" class="empty-note">التقارير دي بتحتاج اتصال بالإنترنت.</td></tr>';
    $("srReceipts").innerHTML = "";
    $("srBySupplier").innerHTML = "";
    $("srPurchTotal").textContent = "—";
    return;
  }
  var now = new Date();
  var per = ($("srPeriod")||{}).value || "month";
  var d0=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  var f=d0, tt=d0;
  if(per==="yesterday"){ f=new Date(d0-86400000); tt=f; }
  else if(per==="week"){ f=new Date(d0-(d0.getDay()+1)%7*86400000); }
  else if(per==="lastweek"){ tt=new Date(d0-((d0.getDay()+1)%7+1)*86400000); f=new Date(tt-6*86400000); }
  else if(per==="month"){ f=new Date(now.getFullYear(),now.getMonth(),1); }
  else if(per==="lastmonth"){ f=new Date(now.getFullYear(),now.getMonth()-1,1); tt=new Date(now.getFullYear(),now.getMonth(),0); }
  else if(per==="7"){ f=new Date(d0-6*86400000); }
  else if(per==="30"){ f=new Date(d0-29*86400000); }
  else if(per==="year"){ f=new Date(now.getFullYear(),0,1); }
  var from = per==="custom" ? ($("srFrom").value || isoDay(f)) : isoDay(f);
  var to = per==="custom" ? ($("srTo").value || isoDay(tt)) : isoDay(tt);
  try{
    var bal = (await sbRpc("pos_report_supplier_balances", { p_token:S.sbToken })) || [];
    var pur = await sbRpc("pos_report_purchases", { p_token:S.sbToken, p_from:from, p_to:to });

    SR_BAL = bal; SR_REC = pur.receipts || []; SR_BY = pur.by_supplier || [];
    $("srPurchTotal").textContent = fmtP(pur.total||0);
    paintSupplierReports();
  } catch(e){
    $("srBalances").innerHTML = '<tr><td colspan="3" class="empty-note">مقدرناش نجيب التقرير: '+esc(e.message||String(e))+'</td></tr>';
  }
}

if($("srRun")) $("srRun").addEventListener("click", renderSupplierReports);
document.addEventListener("click", async function(e){
  var row=e.target.closest && e.target.closest("[data-sr-rec]"); if(!row) return;
  var parts=row.getAttribute("data-sr-rec").split("|");
  try{
    var list=(await sbRpc("pos_purchase_invoices_list",{p_token:S.sbToken,p_from:"2020-01-01",p_to:"2100-01-01"}))||[];
    var inv=list.filter(function(x){return x.supplier_name===parts[0] && String(x.total)===parts[1];})[0]
      || list.filter(function(x){return x.supplier_name===parts[0];})[0];
    if(!inv) return toast("فاتورة الشراء دي مش مسجلة في المشتريات الجديدة");
    var m=await import("./purchases.js"); m.purInvoiceDetail(inv.id);
  }catch(err){ toast("مقدرناش نفتح الفاتورة: "+(err.message||err)); }
});
["srFrom","srTo"].forEach(function(id){ if($(id)) $(id).addEventListener("change", renderSupplierReports); });
if($("srPeriod")) $("srPeriod").addEventListener("change", function(){
  document.querySelectorAll(".sr-custom").forEach(function(el){ el.classList.toggle("hidden", $("srPeriod").value!=="custom"); });
  renderSupplierReports();
});

/* ===================== كارت الفلوس اللي خرجت من الدرج =====================
   من حركات الصندوق (cash_moves): مدفوعات موردين من تاب تقفيل الوردية
   + مصروفات + سحوبات. بيندمج المحلي مع السيرفر بالمعرّف فمفيش تكرار،
   ومدفوعات الموردين اللي اتسجلت من شاشة الموردين بغير كاش الدرج
   مش هنا لأنها ما خرجتش من الدرج أصلاً. */
var CO_PERIOD = "today";
var CO_LAST = { rows:[], total:0, supplier:0, expense:0, other:0, label:"النهاردة" };
var CO_PERIODS = [
  { id:"today", label:"النهاردة" },
  { id:"week", label:"آخر ٧ أيام" },
  { id:"month", label:"الشهر ده" },
  { id:"all", label:"الكل" }
];

function ensureCashOutCard(sec){
  var card = $("cashOutCard");
  if(!card){
    card = document.createElement("div");
    card.className = "card";
    card.id = "cashOutCard";
    card.style.marginTop = "16px";
    card.innerHTML =
      '<div class="toolbar"><h3 style="margin:0;font-size:18px">الفلوس اللي خرجت من الدرج</h3><div class="spacer"></div>'
      + '<button type="button" class="btn-ghost btn-sm" id="cashOutPrint">🖨 طباعة</button></div>'
      + '<p class="hint-line">مدفوعات الموردين اللي خرجت نقدي من الدرج في تقفيل الوردية، والمصروفات والسحوبات — كلها من حركات الصندوق المسجلة.</p>'
      + '<div class="tabs" role="group" aria-label="فترة الفلوس اللي خرجت" style="margin-bottom:12px">'
      + CO_PERIODS.map(function(x){
          return '<button type="button" class="tab'+(x.id===CO_PERIOD?" active":"")+'" data-co-period="'+x.id+'">'+x.label+'</button>';
        }).join("")
      + '</div><div id="cashOutBody"></div>';
    card.querySelectorAll("[data-co-period]").forEach(function(b){
      b.addEventListener("click", function(){
        CO_PERIOD = b.getAttribute("data-co-period");
        card.querySelectorAll("[data-co-period]").forEach(function(x){
          x.classList.toggle("active", x.getAttribute("data-co-period") === CO_PERIOD);
        });
        renderCashOutReport().catch(function(e){ console.warn("[reports:cashOut:period]", e); });
      });
    });
    card.querySelector("#cashOutPrint").addEventListener("click", printCashOutReport);
  }
  var host = sec.host("summary");
  if(card.parentElement !== host) host.appendChild(card);
  return card;
}

function cashOutRecipient(r){
  if(r.supplier_name) return r.supplier_name;
  var note = String(r.note || "");
  if(note.indexOf("دفع لمورد:") === 0) return note.replace("دفع لمورد:", "").split("—")[0].trim();
  return note || r.category || "—";
}
function cashOutKind(r){
  if(r.category === "دفع مورد") return "دفع مورد";
  if(String(r.category || "").indexOf("خرج من الوردية") === 0) return "خرج في الوردية";
  return r.kind === "expense" ? "مصروف" : "سحب من الدرج";
}

async function renderCashOutReport(){
  var body = $("cashOutBody");
  if(!body) return;
  var byId = {};
  var local = [];
  try{ local = await dbAll("cash_moves"); }catch(e){ local = []; }
  local.filter(function(r){ return r.store_id === S.store.id; }).forEach(function(r){ byId[r.id] = r; });
  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      var srv = await sbRpc("pos_cash_moves", { p_token:S.sbToken });
      (srv || []).forEach(function(r){ if(!byId[r.id]) byId[r.id] = r; });
    }catch(e){ /* المحلي يكفي لو السيرفر ما ردش */ }
  }
  var start = null, label = "الكل";
  var now = new Date();
  if(CO_PERIOD === "today"){ start = new Date(now.getFullYear(), now.getMonth(), now.getDate()); label = "النهاردة"; }
  else if(CO_PERIOD === "week"){ start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6); label = "آخر ٧ أيام"; }
  else if(CO_PERIOD === "month"){ start = new Date(now.getFullYear(), now.getMonth(), 1); label = "الشهر ده"; }
  var rows = Object.keys(byId).map(function(k){ return byId[k]; })
    .filter(function(r){
      if(r.kind !== "expense" && r.kind !== "withdraw") return false;
      /* اللي خرج بطريقة غير الكاش من تاب تقفيل الوردية ما خرجش من الدرج */
      var cat = String(r.category || "");
      var method = r.method || (cat.indexOf("خرج من الوردية:") === 0 ? cat.slice("خرج من الوردية:".length) : "cash");
      if(method !== "cash") return false;
      return !start || new Date(r.created_at) >= start;
    })
    .sort(function(a,b){ return a.created_at < b.created_at ? 1 : -1; });
  var supplier = 0, expense = 0, other = 0;
  var bySupplier = {};
  rows.forEach(function(r){
    var amt = Math.abs(r.amount || 0);
    if(r.category === "دفع مورد"){
      supplier += amt;
      var name = cashOutRecipient(r);
      bySupplier[name] = (bySupplier[name] || 0) + amt;
    }
    else if(r.kind === "expense") expense += amt;
    else other += amt;
  });
  var total = supplier + expense + other;
  CO_LAST = { rows:rows, total:total, supplier:supplier, expense:expense, other:other, label:label, bySupplier:bySupplier };
  var supNames = Object.keys(bySupplier).sort(function(a,b){ return bySupplier[b] - bySupplier[a]; });
  body.innerHTML =
    '<div class="grid kpis" style="margin-bottom:12px">'
    + '<div class="card kpi orange"><div class="num">'+fmtP(total)+'</div><div class="lbl">إجمالي اللي خرج — '+label+'</div></div>'
    + '<div class="card kpi"><div class="num">'+fmtP(supplier)+'</div><div class="lbl">خرجت لموردين</div></div>'
    + '<div class="card kpi"><div class="num">'+fmtP(expense)+'</div><div class="lbl">مصروفات</div></div>'
    + '<div class="card kpi"><div class="num">'+fmtP(other)+'</div><div class="lbl">سحوبات أخرى</div></div>'
    + '</div>'
    + (supNames.length
        ? '<h4 style="margin:0 0 6px;font-size:14px">اللي خرج لكل مورد</h4>'
          + supNames.map(function(n){
              return '<div class="stat-line"><span>'+esc(n)+'</span><b>-'+fmtP(bySupplier[n])+'</b></div>';
            }).join("")
        : '')
    + (rows.length
        ? '<h4 style="margin:14px 0 6px;font-size:14px">تفاصيل اللي خرج</h4>'
          + '<div class="table-wrap"><table><thead><tr><th>الوقت</th><th>خرجت لمين / ليه</th><th>النوع</th><th>المبلغ</th><th>سجلها</th></tr></thead><tbody>'
          + rows.slice(0, 50).map(function(r){
              return '<tr><td><span dir="ltr">'+isoDay(r.created_at)+'</span><br><span class="mini">'+timeStr(r.created_at)+'</span></td>'
                + '<td><b>'+esc(cashOutRecipient(r))+'</b>'
                + (r.note && cashOutRecipient(r) !== r.note ? '<br><span class="mini">'+esc(r.note)+'</span>' : '')
                + '</td><td><span class="chip">'+esc(cashOutKind(r))+'</span></td>'
                + '<td><b>-'+fmtP(Math.abs(r.amount||0))+'</b></td>'
                + '<td>'+esc(r.user_name || "—")+'</td></tr>';
            }).join("")
          + '</tbody></table></div>'
          + (rows.length > 50 ? '<p class="hint-line">معروض أحدث ٥٠ حركة من '+fmtN(rows.length)+' — الإجماليات فوق محسوبة على الكل.</p>' : '')
        : '<div class="empty-note">مفيش فلوس خرجت من الدرج في الفترة دي.</div>');
}

function printCashOutReport(){
  var d = CO_LAST;
  var html = '<div class="receipt-v2"><h4>'+esc(S.store.name)+'</h4>'
    + '<div class="c" style="font-weight:900;font-size:14px">الفلوس اللي خرجت من الدرج — '+esc(d.label)+'</div>'
    + '<div class="sep"></div>'
    + '<div class="r"><span>خرجت لموردين</span><span>-'+fmtP(d.supplier)+'</span></div>'
    + '<div class="r"><span>مصروفات</span><span>-'+fmtP(d.expense)+'</span></div>'
    + '<div class="r"><span>سحوبات أخرى</span><span>-'+fmtP(d.other)+'</span></div>'
    + '<div class="tot r"><span>الإجمالي</span><span>-'+fmtP(d.total)+'</span></div>'
    + '<div class="sep"></div>'
    + d.rows.slice(0, 50).map(function(r){
        return '<div class="r"><span>'+esc(cashOutRecipient(r))+' ('+esc(cashOutKind(r))+')</span><span>-'+fmtP(Math.abs(r.amount||0))+'</span></div>'
          + '<div class="mini">'+isoDay(r.created_at)+' '+timeStr(r.created_at)+(r.user_name ? " · "+esc(r.user_name) : "")+'</div>';
      }).join("")
    + '</div>';
  openPrintPreview("الفلوس اللي خرجت من الدرج", html, "receipt");
}

export { todaySales, renderReports, voidSale };
