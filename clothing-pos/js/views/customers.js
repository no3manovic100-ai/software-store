import { flushOutbox, isCloud, loadCustomers, outboxPut, refreshPending } from "../api.js";
import { S } from "../config.js";
import { dbAll, dbPut, idbTx } from "../db.js";
import { $, esc, fmtN, fmtP, genModal, toast, uid } from "../util.js";



/* ===================== العملاء: الآجل والنقاط ===================== */

var CUST = [];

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
  try{ var _cc = await import("../cloud.js"); await _cc.enqueue("customer", rec); }catch(e){}
  if(isCloud()){
    await idbTx(["outbox"],"readwrite", function(t){
      outboxPut(t, "customer_save", Object.assign({}, rec, { user_name: S.user ? S.user.name : "" }), rec.id);
    });
  }
  await refreshPending(); flushOutbox(true);
}

function openCustModal(id){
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

function renderCustomers(){
  var box = $("custBody");
  if(!box) return;
  var total = 0, pts = 0;
  CUST.forEach(function(c){ total += (c.balance||0); pts += (c.points||0); });
  var sum = $("custSummary");
  if(sum) sum.innerHTML = '<span>عدد العملاء: <b>'+fmtN(CUST.length)+'</b></span><span>إجمالي المستحق: <b>'+fmtP(total)+'</b></span><span>إجمالي النقاط: <b>'+fmtN(pts)+'</b></span>';
  box.innerHTML = CUST.map(function(c){
    var over = c.credit_limit>0 && (c.balance||0) >= c.credit_limit;
    return '<tr><td><b>'+esc(c.name)+'</b>'+(c.address?'<br><span class="mini">'+esc(c.address)+'</span>':'')+'</td>'
      +'<td style="direction:ltr;text-align:right">'+esc(c.phone||"—")+'</td>'
      +'<td'+(over?' style="color:var(--red);font-weight:900"':'')+'><b>'+fmtP(c.balance||0)+'</b></td>'
      +'<td>'+(c.credit_limit>0?fmtP(c.credit_limit):"—")+'</td>'
      +'<td>'+fmtN(c.points||0)+'</td>'
      +'<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-cust-edit="'+esc(c.id)+'">تعديل</button>'
      +' <button class="btn-ghost btn-sm" data-cust-pay="'+esc(c.id)+'">تحصيل</button></td></tr>';
  }).join("") || '<tr><td colspan="6" class="empty-note">مفيش عملاء لسه — اضغط «عميل جديد».</td></tr>';
  var eb = document.querySelectorAll("[data-cust-edit]");
  for(var i=0;i<eb.length;i++) eb[i].addEventListener("click", function(){ openCustModal(this.getAttribute("data-cust-edit")); });
  var pb = document.querySelectorAll("[data-cust-pay]");
  for(var j=0;j<pb.length;j++) pb[j].addEventListener("click", function(){ openPayModal(this.getAttribute("data-cust-pay")); });
}

async function renderCustomersView(){
  try { await loadCustomers(); } catch(e){}   /* سحب العملاء من السيرفر للجهاز */
  await loadCustomersLocal();
  renderCustomers();
  if($("custAddBtn")) $("custAddBtn").onclick = function(){ openCustModal(null); };
}

export { renderCustomersView, renderCustomers, loadCustomersLocal, saveCustomer, custById, CUST };
