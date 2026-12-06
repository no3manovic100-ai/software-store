import { isCloud, sbRpc } from "../api.js";
import { S, can } from "../config.js";
import { $, esc, fmtP, fmtPnum, parseMoney, toast } from "../util.js";


/* ===================== الموردين ===================== */

var SUPPLIERS = [];
var CURRENT = null;

function online(){ return isCloud() && !!S.sbToken && navigator.onLine; }

function note(msg){ $("supNote").innerHTML = msg ? '<div class="notice">'+esc(msg)+'</div>' : ""; }

async function loadSuppliers(){
  if(!online()) return false;
  SUPPLIERS = (await sbRpc("pos_suppliers_list", { p_token:S.sbToken })) || [];
  return true;
}

function renderSupList(){
  if(!can("purchase_manage")){
    $("supBody").innerHTML = '<tr><td colspan="4" class="empty-note">مالكش صلاحية المشتريات.</td></tr>';
    return;
  }
  $("supBody").innerHTML = SUPPLIERS.map(function(s){
    return '<tr><td><b>'+esc(s.name)+'</b>'+(s.phone?'<br><span class="mini">'+esc(s.phone)+'</span>':'')+'</td>'
      + '<td>'+esc(s.phone||"—")+'</td>'
      + '<td><b>'+fmtP(s.balance)+'</b></td>'
      + '<td style="white-space:nowrap">'
      +   '<button class="btn-ghost btn-sm" data-supview="'+esc(s.id)+'">كشف حساب</button> '
      +   '<button class="btn-ghost btn-sm" data-supedit="'+esc(s.id)+'">تعديل</button>'
      + '</td></tr>';
  }).join("") || '<tr><td colspan="4" class="empty-note">مفيش موردين — ضيف أول مورد من الفورم فوق.</td></tr>';

  document.querySelectorAll("[data-supview]").forEach(function(b){
    b.addEventListener("click", function(){ openSupplier(this.getAttribute("data-supview")); });
  });
  document.querySelectorAll("[data-supedit]").forEach(function(b){
    b.addEventListener("click", function(){
      var id = this.getAttribute("data-supedit");
      var s = SUPPLIERS.filter(function(x){ return x.id===id; })[0];
      if(!s) return;
      $("supId").value = s.id;
      $("supName").value = s.name;
      $("supPhone").value = s.phone||"";
      $("supNotes").value = s.notes||"";
      $("supOpening").value = (s.opening_balance/100);
      $("supFormTitle").textContent = "تعديل مورد: " + s.name;
      $("supName").focus();
    });
  });
}

$("supForm").addEventListener("submit", async function(e){
  e.preventDefault();
  if(!online()) return toast("الموردين بيحتاجوا اتصال بالإنترنت.");
  var payload = {
    id: $("supId").value || null,
    name: $("supName").value.trim(),
    phone: $("supPhone").value.trim(),
    notes: $("supNotes").value.trim(),
    opening_balance: parseMoney($("supOpening").value)
  };
  if(!payload.name) return toast("اسم المورد مطلوب");
  if(!payload.id) delete payload.id;
  try{
    await sbRpc("pos_supplier_save", { p_token:S.sbToken, p_payload:payload });
    toast(payload.id ? "اتحفظ التعديل" : "اتضاف المورد");
    resetSupForm();
    await loadSuppliers(); renderSupList();
  } catch(err){ toast("مقدرناش نحفظ: "+(err.message||err)); }
});

$("supCancelEdit").addEventListener("click", resetSupForm);

function resetSupForm(){
  $("supId").value = ""; $("supName").value=""; $("supPhone").value="";
  $("supNotes").value=""; $("supOpening").value="0";
  $("supFormTitle").textContent = "إضافة مورد";
}

async function openSupplier(id){
  if(!online()) return toast("كشف الحساب بيحتاج اتصال.");
  try{
    var d = await sbRpc("pos_supplier_detail", { p_token:S.sbToken, p_supplier:id });
    CURRENT = d;
    $("supDetail").classList.remove("hidden");
    $("supDetailName").textContent = d.supplier.name;
    $("supDetailBalance").textContent = fmtP(d.balance);
    $("supOrders").innerHTML = (d.orders||[]).map(function(o){
      return '<tr><td>'+fmtPnum(o.po_no)+'</td><td>'+(o.status==="received"?"مستلم":"مسودة")+'</td>'
        + '<td>'+fmtP(o.expected_total)+'</td><td>'+String(o.created_at).slice(0,10)+'</td></tr>';
    }).join("") || '<tr><td colspan="4" class="empty-note">مفيش أوامر شراء.</td></tr>';
    $("supReceipts").innerHTML = (d.receipts||[]).map(function(r){
      return '<tr><td>'+fmtPnum(r.receipt_no)+'</td><td>'+fmtP(r.total_cost)+'</td>'
        + '<td>'+String(r.received_at).slice(0,10)+'</td><td>'+esc(r.received_by_name||"—")+'</td></tr>';
    }).join("") || '<tr><td colspan="4" class="empty-note">مفيش استلامات.</td></tr>';
    $("supInvoices").innerHTML = (d.invoices||[]).map(function(i){
      return '<tr><td>'+esc(i.invoice_no||"—")+'</td><td>'+fmtP(i.total)+'</td>'
        + '<td>'+fmtP(i.paid||0)+'</td><td>'+String(i.issued_at).slice(0,10)+'</td></tr>';
    }).join("") || '<tr><td colspan="4" class="empty-note">مفيش فواتير.</td></tr>';
    $("supPayments").innerHTML = (d.payments||[]).map(function(p){
      return '<tr><td>'+fmtP(p.amount)+'</td><td>'+(p.method==="cash"?"نقدي":p.method==="bank"?"تحويل":"شيك")+'</td>'
        + '<td>'+String(p.paid_at).slice(0,10)+'</td><td>'+esc(p.notes||"—")+'</td></tr>';
    }).join("") || '<tr><td colspan="4" class="empty-note">مفيش مدفوعات.</td></tr>';
  } catch(e){ toast("مقدرناش نجيب كشف الحساب: "+(e.message||e)); }
}

$("supInvForm").addEventListener("submit", async function(e){
  e.preventDefault();
  if(!CURRENT) return;
  var total = parseMoney($("supInvTotal").value);
  if(total<=0) return toast("اكتب إجمالي الفاتورة");
  try{
    await sbRpc("pos_supplier_invoice_save", { p_token:S.sbToken, p_payload:{
      supplier_id: CURRENT.supplier.id, invoice_no: $("supInvNo").value.trim() || null,
      issued_at: $("supInvDate").value || null, total: total } });
    toast("اتسجلت فاتورة المورد");
    $("supInvNo").value=""; $("supInvTotal").value="";
    await loadSuppliers(); renderSupList(); await openSupplier(CURRENT.supplier.id);
  } catch(err){ toast("مقدرناش: "+(err.message||err)); }
});

$("supPayForm").addEventListener("submit", async function(e){
  e.preventDefault();
  if(!CURRENT) return;
  if(!can("pay_supplier")) return toast("مالكش صلاحية تسجيل مدفوعات الموردين.");
  var amt = parseMoney($("supPayAmount").value);
  if(amt<=0) return toast("اكتب مبلغ الدفعة");
  try{
    await sbRpc("pos_supplier_payment_save", { p_token:S.sbToken, p_payload:{
      supplier_id: CURRENT.supplier.id, amount: amt,
      method: $("supPayMethod").value, paid_at: $("supPayDate").value || null,
      notes: $("supPayNote").value.trim() || null } });
    toast("اتسجلت الدفعة");
    $("supPayAmount").value=""; $("supPayNote").value="";
    await loadSuppliers(); renderSupList(); await openSupplier(CURRENT.supplier.id);
  } catch(err){ toast("مقدرناش: "+(err.message||err)); }
});

$("supCloseDetail").addEventListener("click", function(){ $("supDetail").classList.add("hidden"); CURRENT=null; });

async function renderSuppliersView(){
  if(!online()){
    note("الموردين وكشوف الحساب بتحتاج اتصال بالإنترنت — البيانات محفوظة على السيرفر.");
    $("supBody").innerHTML = '<tr><td colspan="4" class="empty-note">مفيش اتصال.</td></tr>';
    return;
  }
  note("");
  try { await loadSuppliers(); } catch(e){ note("مقدرناش نجيب الموردين: "+(e.message||e)); }
  renderSupList();
}

export { renderSuppliersView, loadSuppliers, SUPPLIERS };
