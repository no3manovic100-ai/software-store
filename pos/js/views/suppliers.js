import { isCloud, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { $, esc, fmtP, fmtPnum, pageState, paintPaged, parseMoney, toast } from "../util.js";
import * as SPM from "../supplierpaymethods.js";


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

function supQuery(){
  var el = $("supSearch");
  return ((el && el.value) || "").trim();
}

// أرقام عربية/هندية → إنجليزي، والعكس، عشان البحث بالتليفون يشتغل بأي طريقة كتابة
function normDigits(x){
  return String(x == null ? "" : x)
    .replace(/[٠-٩]/g, function(d){ return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); })
    .replace(/[۰-۹]/g, function(d){ return String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)); })
    .replace(/[\s\-()]/g, "");
}

function supMatches(s, q){
  if(!q) return true;
  var name = String(s.name || "");
  var phone = normDigits(s.phone || "");
  var qq = normDigits(q);
  return name.indexOf(q) >= 0 || name.toLowerCase().indexOf(q.toLowerCase()) >= 0 || (phone && phone.indexOf(qq) >= 0);
}

var supPage = pageState(), _supLastQ = null;
function renderSupList(){
  if(!can("purchase_manage")){
    $("supBody").innerHTML = '<tr><td colspan="4" class="empty-note">مالكش صلاحية المشتريات.</td></tr>';
    return;
  }
  var _q = supQuery();
  var _rows = SUPPLIERS.filter(function(s){ return supMatches(s, _q); });
  var _clr = $("supSearchClear");
  if(_clr) _clr.classList.toggle("hidden", !_q);
  if(_q !== _supLastQ){ _supLastQ = _q; supPage = pageState(); } /* بحث جديد: العداد يرجع للأول */
  paintPaged($("supBody"), _rows, function(s){
    return '<tr><td><b>'+esc(s.name)+'</b>'+(s.phone?'<br><span class="mini">'+esc(s.phone)+'</span>':'')+'</td>'
      + '<td>'+esc(s.phone||"—")+'</td>'
      + '<td><b>'+fmtP(s.balance)+'</b></td>'
      + '<td style="white-space:nowrap">'
      +   '<button class="btn-ghost btn-sm" data-supview="'+esc(s.id)+'">كشف حساب</button> '
      +   '<button class="btn-ghost btn-sm" data-supedit="'+esc(s.id)+'">تعديل</button>'
      + '</td></tr>';
  }, { state:supPage, colspan:4, unit:"مورد", repaint:renderSupList,
       empty:'<tr><td colspan="4" class="empty-note">'
         + (_q ? "مفيش موردين مطابقين للبحث." : "مفيش موردين — ضيف أول مورد من الفورم فوق.") + '</td></tr>',
       after:function(){
         document.querySelectorAll("[data-supview]").forEach(function(b){
           b.addEventListener("click", function(){ openSupplier(this.getAttribute("data-supview")); });
         });
         document.querySelectorAll("[data-supedit]").forEach(function(b){
           b.addEventListener("click", function(){
             var id = this.getAttribute("data-supedit");
             var s = SUPPLIERS.filter(function(x){ return x.id===id; })[0];
             if(!s) return;
             /* تعديل مورد موجود برقم سر المدير الأول قبل ما الفورم يتملى،
                حتى لو اللي داخل مدير؛ إضافة مورد/فاتورة/دفعة جديدة من غيره */
             requireManager("تعديل مورد «"+s.name+"» — محتاج رقم سر المدير", function(){
               $("supId").value = s.id;
               $("supName").value = s.name;
               $("supPhone").value = s.phone||"";
               $("supNotes").value = s.notes||"";
               $("supOpening").value = (s.opening_balance/100);
               $("supFormTitle").textContent = "تعديل مورد: " + s.name;
               $("supName").focus();
             }, true);
           });
         });
       } });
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

/* ---- بحث الموردين ---- */
(function(){
  var inp = $("supSearch"), clr = $("supSearchClear");
  if(inp && !inp._wired){
    inp._wired = true;
    inp.addEventListener("input", function(){ renderSupList(); });
    inp.addEventListener("search", function(){ renderSupList(); });
  }
  if(clr && !clr._wired){
    clr._wired = true;
    clr.addEventListener("click", function(){
      if(inp) inp.value = "";
      renderSupList();
      if(inp) inp.focus();
    });
  }
})();

function resetSupForm(){
  $("supId").value = ""; $("supName").value=""; $("supPhone").value="";
  $("supNotes").value=""; $("supOpening").value="0";
  $("supFormTitle").textContent = "إضافة مورد";
}

function fillPayMethods(){
  var sel = $("supPayMethod");
  if(!sel) return;
  var keep = sel.value;
  var ms = SPM.activeList();
  sel.innerHTML = ms.map(function(m){ return '<option value="'+esc(m.key)+'">'+esc(m.name)+'</option>'; }).join("");
  if(keep && ms.some(function(m){ return m.key === keep; })) sel.value = keep;
}

async function openSupplier(id){
  if(!online()) return toast("كشف الحساب بيحتاج اتصال.");
  try{
    try{ await SPM.load(); } catch(e){}
    fillPayMethods();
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
      return '<tr><td>'+fmtP(p.amount)+'</td><td>'+esc(SPM.label(p.method))+'</td>'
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
  try{ await SPM.load(); } catch(e){}
  fillPayMethods();
  try { await loadSuppliers(); } catch(e){ note("مقدرناش نجيب الموردين: "+(e.message||e)); }
  renderSupList();
}

export { renderSuppliersView, loadSuppliers, SUPPLIERS };
