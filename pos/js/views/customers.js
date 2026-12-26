import { flushOutbox, isCloud, loadCustomers, outboxPut, refreshPending, sbRpc } from "../api.js";
import { printDoc } from "../print.js";
import { requireManager } from "../auth.js";
import { S, featureOn, FEATURE_UPGRADE_MSG } from "../config.js";
import { dbAll, dbPut, idbTx } from "../db.js";
import { $, PAGE_SIZE, dateTimeStr, esc, fmtN, fmtP, fmtPnum, genModal, pageState, paintPaged, toast, uid } from "../util.js";



/* ===================== العملاء: الآجل والنقاط ===================== */

var CUST = [];
var custPage = pageState();

function custById(id){
  for(var i=0;i<CUST.length;i++) if(CUST[i].id===id) return CUST[i];
  return null;
}

async function loadCustomersLocal(){
  CUST = (await dbAll("customers")).filter(function(c){ return c.store_id===S.store.id && c.active!==false; })
    .sort(function(a,b){ return (a.name||"").localeCompare(b.name||"","ar"); });
  return CUST;
}

async function saveCustomer(rec){
  rec.store_id = S.store.id;
  rec.updated_at = new Date().toISOString();
  if(rec.active===undefined) rec.active = true;
  await dbPut("customers", rec);
  if(isCloud()){
    await idbTx(["outbox"],"readwrite", function(t){
      outboxPut(t, "customer_save", Object.assign({}, rec, { user_name: S.user ? S.user.name : "" }), rec.id);
    });
  }
  await refreshPending(); flushOutbox(true);
}

/* تعديل عميل موجود برقم سر المدير الأول حتى لو اللي داخل مدير؛
   العميل الجديد والتحصيل (تسجيل جديد) من غير رقم سر. */
function openCustModal(id){
  var c = id ? custById(id) : null;
  if(c){
    requireManager("تعديل عميل «"+c.name+"» — محتاج رقم سر المدير", function(){ openCustModalGo(id); }, true);
    return;
  }
  openCustModalGo(id);
}

function openCustModalGo(id){
  var c = id ? custById(id) : null;
  genModal(c ? "تعديل عميل" : "عميل جديد",
    '<div class="form-grid">'
    +'<div class="full"><label for="cuName">الاسم</label><input id="cuName" value="'+esc(c?c.name:"")+'" /></div>'
    +'<div><label for="cuPhone">التليفون</label><input id="cuPhone" dir="ltr" style="text-align:left" value="'+esc(c&&c.phone?c.phone:"")+'" /></div>'
    +'<div><label for="cuLimit">الحد الائتماني (ج)</label><input id="cuLimit" type="number" step="0.01" value="'+((c&&c.credit_limit?c.credit_limit:0)/100)+'" /></div>'
    +'<div class="full"><label for="cuAddr">العنوان</label><input id="cuAddr" value="'+esc(c&&c.address?c.address:"")+'" /></div>'
    +'<div class="full"><label for="cuNotes">ملاحظات</label><input id="cuNotes" value="'+esc(c&&c.notes?c.notes:"")+'" /></div>'
    +'</div>',
    [{ label:"حفظ", cls:"btn-green", cb: async function(){
      var name = $("cuName").value.trim();
      if(!name){ toast("اسم العميل مطلوب."); return false; }
      var rec = Object.assign({}, c || { id:uid(), balance:0, points:0, created_at:new Date().toISOString() }, {
        name:name, phone:$("cuPhone").value.trim(), address:$("cuAddr").value.trim(), notes:$("cuNotes").value.trim(),
        credit_limit: Math.round((parseFloat($("cuLimit").value)||0)*100)
      });
      await saveCustomer(rec);
      await loadCustomersLocal(); renderCustomers();
      toast("اتحفظ العميل "+name);
      return true;
    }}]);
}

function openPayModal(id){
  var c = custById(id);
  if(!c) return;
  if((c.balance||0) <= 0){ toast("مفيش مستحق على "+c.name); return; }
  var opId = uid();
  genModal("تحصيل من "+c.name,
    '<p class="hint-line">المستحق على العميل دلوقتي <b>'+fmtP(c.balance)+'</b>.</p>'
    +'<div class="form-grid"><div><label for="cuPay">المبلغ المحصّل (ج)</label><input id="cuPay" type="number" step="0.01" /></div>'
    +'<div><label for="cuPayMethod">طريقة التحصيل</label><select id="cuPayMethod"><option value="cash" selected>نقدي (يدخل الدرج)</option><option value="card">شبكة</option><option value="wallet">محفظة</option></select></div>'
    +'<div><label for="cuPayNote">ملاحظة</label><input id="cuPayNote" placeholder="تحصيل من العميل" /></div></div>',
    [{ label:"تحصيل", cls:"btn-green", cb: async function(){
      var amount = Math.round((parseFloat($("cuPay").value)||0)*100);
      var method = ($("cuPayMethod")||{}).value || "cash";
      if(amount <= 0){ toast("اكتب مبلغ صحيح."); return false; }
      if(amount > c.balance){ toast("المبلغ أكبر من المستحق ("+fmtP(c.balance)+")."); return false; }
      var note = $("cuPayNote").value.trim() || "تحصيل من العميل";
      var rec = Object.assign({}, c, { balance: c.balance - amount });
      await dbPut("customers", rec);
      await idbTx(["customer_ledger"],"readwrite", function(t){
        t.objectStore("customer_ledger").put({ id:opId, store_id:c.store_id, customer_id:c.id, kind:"payment",
          amount:-amount, method:method, note:note, user_name:S.user?S.user.name:"",
          shift_id:S.shift?S.shift.id:null, created_at:new Date().toISOString() });
      });
      if(isCloud()){
        await idbTx(["outbox"],"readwrite", function(t){
          outboxPut(t, "customer_payment", { customer_id:c.id, amount:amount, method:method, op_id:opId, note:note, user_name:S.user?S.user.name:"" }, opId);
        });
      }
      await refreshPending(); flushOutbox(true);
      await loadCustomersLocal(); renderCustomers();
      toast("اتحصل "+fmtP(amount)+" من "+c.name+(method==="cash"?" — نقدي في الدرج":""));
      return true;
    }}]);
}

/* كشف حساب عميل مفصل: مشتريات آجل وتحصيلات ومرتجعات برصيد جارٍ */
var LEDGER_KINDS = { sale:"فاتورة آجل", payment:"تحصيل", return:"مرتجع", adjust:"تسوية", points_earn:"نقاط مكتسبة", points_use:"نقاط مستخدمة" };
function statementRows(rows){
  var bal = 0;
  return (rows || []).slice().sort(function(a,b){ return a.created_at < b.created_at ? -1 : 1; }).map(function(r){
    bal += (r.amount || 0);
    return Object.assign({}, r, { running:bal });
  });
}
async function openStatement(id){
  if(!featureOn("customer_statement")){ toast(FEATURE_UPGRADE_MSG); return; }
  var c = custById(id);
  if(!c) return;
  var byId = {};
  (await dbAll("customer_ledger")).filter(function(r){ return r.customer_id === id; })
    .forEach(function(r){ byId[r.id] = r; });
  if(isCloud() && S.sbToken){
    try {
      var rows = await sbRpc("pos_customer_ledger", { p_token:S.sbToken, p_customer_id:id });
      (rows || []).forEach(function(r){ if(!byId[r.id]) byId[r.id] = r; });
    } catch(e){ /* السيرفر لسه من غير الدالة: المحلي يكفي */ }
  }
  var ledger = statementRows(Object.keys(byId).map(function(k){ return byId[k]; })
    .filter(function(r){ return r.kind !== "points_earn" && r.kind !== "points_use"; }));
  var avail = c.credit_limit > 0 ? Math.max(0, c.credit_limit - (c.balance || 0)) : null;
  var head = '<div class="stat-line"><span>المستحق الحالي</span><b>'+fmtP(c.balance||0)+'</b></div>'
    + (c.credit_limit > 0
      ? '<div class="stat-line"><span>الحد الائتماني</span><b>'+fmtP(c.credit_limit)+'</b></div>'
        + '<div class="stat-line"><span>المتاح للشراء بالآجل</span><b>'+fmtP(avail)+'</b></div>'
      : '<div class="stat-line"><span>الحد الائتماني</span><b>غير محدد</b></div>')
    + '<div class="stat-line"><span>النقاط</span><b>'+fmtN(c.points||0)+'</b></div>';
  var table = ledger.length
    ? '<div class="table-wrap" style="margin-top:10px;max-height:46vh;overflow:auto"><table><thead><tr><th>التاريخ</th><th>الحركة</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody>'
      + ledger.map(function(r){
          return '<tr><td>'+dateTimeStr(r.created_at)+'</td><td>'+esc(LEDGER_KINDS[r.kind] || r.kind)+'</td>'
            + '<td>'+esc(r.note || "—")+(r.method ? ' <span class="mini">('+esc(r.method)+')</span>' : '')+'</td>'
            + '<td>'+(r.amount > 0 ? fmtP(r.amount) : "—")+'</td>'
            + '<td>'+(r.amount < 0 ? fmtP(-r.amount) : "—")+'</td>'
            + '<td><b>'+fmtP(r.running)+'</b></td></tr>';
        }).join("") + '</tbody></table></div>'
    : '<div class="empty-note">مفيش حركات مسجلة على العميل ده لسه.</div>';
  genModal("كشف حساب — " + c.name, head + table, [
    { label:"تحصيل دفعة", cls:"btn-green", cb:function(){ openPayModal(id); return true; } },
    { label:"طباعة كشف الحساب", cls:"btn-ghost", cb:function(){
        var html = '<div dir="rtl" style="font-family:inherit"><h3 style="text-align:center">'+esc(S.store.name)+' — كشف حساب عميل</h3>'
          + '<div class="r"><span>العميل</span><span><b>'+esc(c.name)+'</b></span></div>'
          + (c.phone ? '<div class="r"><span>التليفون</span><span dir="ltr">'+esc(c.phone)+'</span></div>' : '')
          + '<div class="r"><span>المستحق الحالي</span><span><b>'+fmtP(c.balance||0)+'</b></span></div>'
          + (c.credit_limit > 0 ? '<div class="r"><span>الحد الائتماني</span><span>'+fmtP(c.credit_limit)+'</span></div>' : '')
          + '<table style="width:100%;border-collapse:collapse;margin-top:10px"><thead><tr><th>التاريخ</th><th>الحركة</th><th>مدين (ج)</th><th>دائن (ج)</th><th>الرصيد (ج)</th></tr></thead><tbody>'
          + ledger.map(function(r){
              return '<tr><td>'+dateTimeStr(r.created_at)+'</td><td>'+esc(LEDGER_KINDS[r.kind] || r.kind)+'</td>'
                + '<td>'+(r.amount > 0 ? fmtPnum(r.amount) : "—")+'</td><td>'+(r.amount < 0 ? fmtPnum(-r.amount) : "—")+'</td>'
                + '<td><b>'+fmtPnum(r.running)+'</b></td></tr>';
            }).join("")
          + '</tbody></table></div>';
        printDoc(html, "a4").catch(function(e){ toast("فشلت الطباعة: " + (e.message || e)); });
        return false;
      } }
  ]);
}

function renderCustomers(){
  var box = $("custBody");
  if(!box) return;
  var total = 0, pts = 0;
  CUST.forEach(function(c){ total += (c.balance||0); pts += (c.points||0); });
  var sum = $("custSummary");
  if(sum) sum.innerHTML = '<span>عدد العملاء: <b>'+fmtN(CUST.length)+'</b></span><span>إجمالي المستحق: <b>'+fmtP(total)+'</b></span><span>إجمالي النقاط: <b>'+fmtN(pts)+'</b></span>';
  /* الملخص فوق محسوب على العملاء كلهم؛ الرسم بس اللي على دفعات */
  paintPaged(box, CUST, function(c){
    var over = c.credit_limit>0 && (c.balance||0) >= c.credit_limit;
    return '<tr><td><b>'+esc(c.name)+'</b>'+(c.address?'<br><span class="mini">'+esc(c.address)+'</span>':'')+'</td>'
      +'<td style="direction:ltr;text-align:right">'+esc(c.phone||"—")+'</td>'
      +'<td'+(over?' style="color:var(--red);font-weight:900"':'')+'><b>'+fmtP(c.balance||0)+'</b></td>'
      +'<td>'+(c.credit_limit>0?fmtP(c.credit_limit):"—")+'</td>'
      +'<td>'+fmtN(c.points||0)+'</td>'
      +'<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-cust-edit="'+esc(c.id)+'">تعديل</button>'
      +' <button class="btn-ghost btn-sm" data-cust-pay="'+esc(c.id)+'">تحصيل</button>'
      +(featureOn("customer_statement") ? ' <button class="btn-ghost btn-sm" data-cust-stmt="'+esc(c.id)+'">كشف حساب</button>' : '')+'</td></tr>';
  }, { state:custPage, colspan:6, unit:"عميل", repaint:renderCustomers,
       empty:'<tr><td colspan="6" class="empty-note">مفيش عملاء لسه — اضغط «عميل جديد».</td></tr>',
       after:function(){
         var eb = document.querySelectorAll("[data-cust-edit]");
         for(var i=0;i<eb.length;i++) eb[i].addEventListener("click", function(){ openCustModal(this.getAttribute("data-cust-edit")); });
         var sb = document.querySelectorAll("[data-cust-stmt]");
         for(var k=0;k<sb.length;k++) sb[k].addEventListener("click", function(){ openStatement(this.getAttribute("data-cust-stmt")); });
         var pb = document.querySelectorAll("[data-cust-pay]");
         for(var j=0;j<pb.length;j++) pb[j].addEventListener("click", function(){ openPayModal(this.getAttribute("data-cust-pay")); });
       } });
}

async function renderCustomersView(){
  custPage.shown = PAGE_SIZE;
  try { await loadCustomers(); } catch(e){}   /* سحب العملاء من السيرفر للجهاز */
  await loadCustomersLocal();
  renderCustomers();
  if($("custAddBtn")) $("custAddBtn").onclick = function(){ openCustModal(null); };
}

export { renderCustomersView, renderCustomers, loadCustomersLocal, saveCustomer, custById, CUST, statementRows, openStatement, openCustModal };
