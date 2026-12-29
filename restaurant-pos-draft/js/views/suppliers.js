import { isCloud, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { $, esc, fmtP, fmtPnum, pageState, paintPaged, parseMoney, toast, genModal } from "../util.js";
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

if($("supForm")) $("supForm").addEventListener("submit", async function(e){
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

if($("supCancelEdit")) $("supCancelEdit").addEventListener("click", resetSupForm);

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
    try{
      var items=(await sbRpc("pos_supplier_items",{p_token:S.sbToken,p_supplier:id}))||[];
      $("supItems").innerHTML=items.map(function(it){
        return '<tr><td>'+fmtPnum(it.invoice_no)+(it.supplier_ref?' <span class="mini">('+esc(it.supplier_ref)+')</span>':'')+'</td><td>'+String(it.date).slice(0,10)+'</td><td>'+esc(it.name)+'</td><td>'+(it.milli/1000)+'</td><td>'+((it.free_milli||0)/1000)+'</td><td>'+((it.returned_milli||0)/1000)+'</td><td>'+fmtP(it.landed_cost)+'</td><td>'+fmtP(it.line_total)+'</td></tr>';
      }).join("")||'<tr><td colspan="8" class="empty-note">مفيش أصناف مشتريات من المورد ده لسه.</td></tr>';
    }catch(e){ $("supItems").innerHTML='<tr><td colspan="8" class="empty-note">مقدرناش نجيب الأصناف.</td></tr>'; }
    $("supPayments").innerHTML = (d.payments||[]).map(function(p){
      return '<tr><td>'+fmtP(p.amount)+'</td><td>'+esc(SPM.label(p.method))+'</td>'
        + '<td>'+String(p.paid_at).slice(0,10)+'</td><td>'+esc(p.notes||"—")+'</td></tr>';
    }).join("") || '<tr><td colspan="4" class="empty-note">مفيش مدفوعات.</td></tr>';
  } catch(e){ toast("مقدرناش نجيب كشف الحساب: "+(e.message||e)); }
}

if($("supInvForm")) $("supInvForm").addEventListener("submit", async function(e){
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

if($("supPayForm")) $("supPayForm").addEventListener("submit", async function(e){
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

if($("supCloseDetail")) $("supCloseDetail").addEventListener("click", function(){ $("supDetail").classList.add("hidden"); CURRENT=null; });


var supTab="suppliers";
function supModal(sup){
  genModal(sup?"تعديل مورد":"إضافة مورد",
   '<div class="form-grid">'
   +'<div class="full"><label>الاسم</label><input id="smName" value="'+esc(sup?sup.name:"")+'"></div>'
   +'<div><label>اسم المندوب</label><input id="smRep" value="'+esc(sup&&sup.rep_name?sup.rep_name:"")+'"></div>'
   +'<div><label>رقم الموبايل</label><input id="smPhone" dir="ltr" style="text-align:left" value="'+esc(sup&&sup.phone?sup.phone:"")+'"></div>'
   +'<div><label>رقم آخر</label><input id="smPhone2" dir="ltr" style="text-align:left" value="'+esc(sup&&sup.phone2?sup.phone2:"")+'"></div>'
   +'<div class="full"><label>ملاحظات</label><input id="smNotes" value="'+esc(sup&&sup.notes?sup.notes:"")+'"></div></div>',
   [{label:"حفظ",cls:"btn-green",cb:async function(){
     var name=$("smName").value.trim(); if(!name){toast("اسم المورد مطلوب");return false;}
     try{
       await sbRpc("pos_supplier_save2",{p_token:S.sbToken,p_payload:{id:sup?sup.id:null,name:name,rep_name:$("smRep").value.trim(),phone:$("smPhone").value.trim(),phone2:$("smPhone2").value.trim(),notes:$("smNotes").value.trim()}});
       toast(sup?"اتحفظ التعديل":"اتضاف المورد"); renderSuppliersView(); return true;
     }catch(e){toast("مقدرناش نحفظ: "+(e.message||e));return false;}
   }}]);
}
async function renderSuppliersView(){
  var host=$("view-suppliers"); if(!host) return;
  Array.prototype.forEach.call(host.children,function(c){ if(c.id!=="supNew"&&c.id!=="supDetail") c.style.display="none"; });
  var box=$("supNew"); if(!box){box=document.createElement("div");box.id="supNew";host.insertBefore(box,host.firstChild);}
  if(!online()){box.innerHTML='<div class="notice">الموردين بيحتاجوا اتصال بالإنترنت.</div>';return;}
  try{ SUPPLIERS=(await sbRpc("pos_suppliers_list2",{p_token:S.sbToken}))||[]; }
  catch(e){ try{await loadSuppliers();}catch(e2){} }
  var tabs=[["suppliers","الموردين"],["due","ما علينا"]];
  box.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><h3 style="margin:0">الموردون</h3><button class="btn-green" id="supAddBtn">+ إضافة مورد</button></div>'
   +'<div class="settings-nav" style="margin:12px 0">'+tabs.map(function(t){return '<button type="button" class="settings-nav-btn'+(supTab===t[0]?" active":"")+'" data-suptab="'+t[0]+'">'+t[1]+'</button>';}).join("")+'</div><div id="supTabBody"></div>';
  box.querySelectorAll("[data-suptab]").forEach(function(b){b.addEventListener("click",function(){supTab=this.getAttribute("data-suptab");var d=$("supDetail");if(d)d.classList.add("hidden");CURRENT=null;renderSuppliersView();});});
  $("supAddBtn").addEventListener("click",function(){supModal(null);});
  if(supTab==="suppliers"){
    $("supTabBody").innerHTML='<div class="card" style="overflow:auto"><table style="width:100%"><thead><tr><th>المورد</th><th>المندوب</th><th>رقم الموبايل</th><th>رقم آخر</th><th>الرصيد</th><th>إجراءات</th></tr></thead><tbody>'
     +(SUPPLIERS.map(function(x){return '<tr><td><b>'+esc(x.name)+'</b></td><td>'+esc(x.rep_name||"—")+'</td><td>'+esc(x.phone||"—")+'</td><td>'+esc(x.phone2||"—")+'</td><td><b>'+fmtP(x.balance||0)+'</b></td><td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-supview2="'+esc(x.id)+'">كشف حساب</button> <button class="btn-ghost btn-sm" data-supedit2="'+esc(x.id)+'">تعديل</button></td></tr>';}).join("")||'<tr><td colspan="6" class="empty-note">مفيش موردين لسه — اضغط + إضافة مورد.</td></tr>')
     +'</tbody></table></div>';
    document.querySelectorAll("[data-supview2]").forEach(function(b){b.addEventListener("click",function(){openSupplier(this.getAttribute("data-supview2"));});});
    document.querySelectorAll("[data-supedit2]").forEach(function(b){b.addEventListener("click",function(){
      var x=SUPPLIERS.filter(function(y){return y.id===this.getAttribute("data-supedit2");})[0];
      if(x)requireManager("تعديل مورد «"+x.name+"» — محتاج رقم سر المدير",function(){supModal(x);},true);
    });});
  } else {
    var due=SUPPLIERS.filter(function(x){return (x.balance||0)>0;});
    var total=due.reduce(function(a,x){return a+(x.balance||0);},0);
    var invCount=0;
    try{var r=await sbRpc("pos_suppliers_due",{p_token:S.sbToken});invCount=(r&&r.invoice_count)||0;}catch(e){}
    $("supTabBody").innerHTML='<div class="grid kpis" style="margin-bottom:12px">'
     +'<div class="card kpi"><div class="num">'+fmtP(total)+'</div><div class="lbl">إجمالي ما علينا للموردين</div></div>'
     +'<div class="card kpi"><div class="num">'+invCount+'</div><div class="lbl">عدد الفواتير</div></div>'
     +'<div class="card kpi"><div class="num">'+fmtP(due.length?Math.round(total/due.length):0)+'</div><div class="lbl">متوسط الحساب</div></div></div>'
     +'<div class="card" style="overflow:auto"><table style="width:100%"><thead><tr><th>الاسم</th><th>الهاتف</th><th>المبلغ</th><th></th></tr></thead><tbody>'
     +(due.map(function(x){return '<tr><td>'+esc(x.name)+'</td><td>'+esc(x.phone||"—")+'</td><td style="color:var(--red);font-weight:800">'+fmtP(x.balance)+'</td><td><button class="btn-ghost btn-sm" data-suppay2="'+esc(x.id)+'">تسديد</button></td></tr>';}).join("")||'<tr><td colspan="4" class="empty-note">مفيش حاجة علينا لموردين.</td></tr>')
     +'</tbody><tfoot><tr><td colspan="2">الإجمالي</td><td>'+fmtP(total)+'</td><td></td></tr></tfoot></table><div class="mini">'+due.length+' سجل</div></div>';
    document.querySelectorAll("[data-suppay2]").forEach(function(b){b.addEventListener("click",function(){
      var x=SUPPLIERS.filter(function(y){return y.id===this.getAttribute("data-suppay2");})[0]; if(!x)return;
      genModal("تسديد لـ "+x.name,'<div class="field"><label>المبلغ (ج)</label><input id="supPayAmt2" type="number" min="0" step="0.25" value="'+((x.balance||0)/100)+'"></div>',
       [{label:"تسديد",cls:"btn-green",cb:async function(){
         var amt=parseMoney($("supPayAmt2").value); if(amt<=0){toast("اكتب مبلغ صحيح");return false;}
         try{await sbRpc("pos_supplier_payment_save",{p_token:S.sbToken,p_payload:{supplier_id:x.id,amount:amt,method:"cash",notes:"تسديد من ما علينا"}});toast("اتسجل التسديد");renderSuppliersView();return true;}
         catch(e){toast("مقدرناش: "+(e.message||e));return false;}
       }}]);
    });});
  }
}

export { renderSuppliersView, loadSuppliers, SUPPLIERS };
