/* ============================================================
   أقساط العملاء — البيع بالتقسيط: مقدم + أقساط شهرية على العميل
   القسط بيسجّل حركة في حساب العميل، وتحصيله بيقلّل رصيده.
   ============================================================ */

import { S } from "../config.js";
import { dbAll, dbPut, idbTx } from "../db.js";
import { $, esc, fmtN, fmtP, dateStr, genModal, normalizeDigits, toast, uid } from "../util.js";

var FILTER = "open", SEARCH = "";

function todayStr(){ return new Date().toISOString().slice(0,10); }

function statusOf(row){
  if(row.status === "paid") return "paid";
  if(row.due_at && row.due_at < todayStr()) return "late";
  return "open";
}

function money(n){ return fmtP(Number(n||0)); }

export async function renderInstalments(){
  if(!$("instList")) return;
  var rows = (await dbAll("instalments")).filter(function(r){ return r.store_id === S.store.id; });
  var totalLeft = 0, lateAmt = 0, lateCount = 0, openCount = 0;
  rows.forEach(function(r){
    var st = statusOf(r);
    if(st === "paid") return;
    totalLeft += Number(r.amount||0) - Number(r.paid_amount||0);
    openCount++;
    if(st === "late"){ lateCount++; lateAmt += Number(r.amount||0) - Number(r.paid_amount||0); }
  });
  var kp = $("instKpis");
  if(kp) kp.innerHTML =
      '<div class="kpi"><div class="num">'+fmtN(openCount)+'</div><div class="lbl">قسط مفتوح</div></div>'
    + '<div class="kpi orange"><div class="num">'+fmtN(lateCount)+'</div><div class="lbl">قسط متأخر — '+money(lateAmt)+'</div></div>'
    + '<div class="kpi"><div class="num">'+money(totalLeft)+'</div><div class="lbl">إجمالي المستحق على العملاء</div></div>';

  var q = normalizeDigits(SEARCH.trim()).toLowerCase();
  var list = rows.filter(function(r){
    var st = statusOf(r);
    if(FILTER === "open" && st === "paid") return false;
    if(FILTER === "late" && st !== "late") return false;
    if(FILTER === "paid" && st !== "paid") return false;
    if(q){
      var hay = (String(r.customer_name||"") + " " + String(r.invoice_no||"")).toLowerCase();
      if(hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  list.sort(function(a,b){
    var sa = statusOf(a), sb = statusOf(b);
    var rank = { late:0, open:1, paid:2 };
    if(rank[sa] !== rank[sb]) return rank[sa] - rank[sb];
    return String(a.due_at||"").localeCompare(String(b.due_at||""));
  });

  if(!list.length){
    $("instList").innerHTML = '<div class="notice">مفيش أقساط في القسم ده. التقسيط بيتعمل من الكاشير: اختار عميل ← طريقة الدفع «تقسيط» ← حدّد المقدم وعدد الشهور.</div>';
    return;
  }

  var box = $("instList"), html = "";
  list.forEach(function(r){
    var st = statusOf(r);
    var left = Number(r.amount||0) - Number(r.paid_amount||0);
    var badge = st === "paid" ? '<span class="tag ok">مسدد</span>'
      : st === "late" ? '<span class="tag bad">متأخر</span>' : '<span class="tag">مستحق</span>';
    html += '<div class="inst-row card" style="margin-bottom:8px;padding:10px 12px">'
      + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">'
      +   '<b style="font-size:15px">'+esc(r.customer_name || "بدون اسم")+'</b>'
      +   '<span class="mini">فاتورة '+esc(String(r.invoice_no))+'</span>'
      +   '<span class="mini">قسط '+esc(String(r.no))+' من '+esc(String(r.of))+'</span>'
      +   badge
      +   '<span class="spacer" style="flex:1"></span>'
      +   '<b>'+money(left)+'</b>'
      + '</div>'
      + '<div class="mini" style="margin-top:4px">الاستحقاق: '+esc(r.due_at || "—")
      + (st === "paid" ? ' · اتحصل في '+esc(String(r.paid_at||"").slice(0,10)) : '')
      + '</div>';
    if(st !== "paid"){
      html += '<button class="btn-green btn-sm" data-collect="'+esc(r.id)+'" style="margin-top:8px">تحصيل القسط</button>';
    }
    html += '</div>';
  });
  box.innerHTML = html;

  var btns = box.querySelectorAll("[data-collect]");
  for(var i=0;i<btns.length;i++){
    btns[i].addEventListener("click", function(){
      var id = this.getAttribute("data-collect");
      collect(id).catch(function(e){ toast(e.message || "تعذّر التحصيل"); });
    });
  }
}

async function collect(id){
  var all = await dbAll("instalments");
  var row = all.filter(function(r){ return r.id === id; })[0];
  if(!row){ toast("القسط مش موجود."); return; }
  if(row.status === "paid"){ toast("القسط ده متحصل بالفعل."); return; }
  var left = Number(row.amount||0) - Number(row.paid_amount||0);
  genModal("تحصيل قسط — "+(row.customer_name||"عميل"),
    '<div class="stat-line"><span>القسط</span><b>'+esc(String(row.no))+' من '+esc(String(row.of))+' — فاتورة '+esc(String(row.invoice_no))+'</b></div>'
    +'<div class="stat-line"><span>المبلغ</span><b>'+money(left)+'</b></div>'
    +'<div class="field" style="margin-top:10px"><label for="instPayMethod">طريقة التحصيل</label>'
    +'<select id="instPayMethod"><option value="cash" selected>نقدي (يدخل درج الوردية)</option>'
    +'<option value="card">شبكة</option><option value="wallet">محفظة</option></select></div>'
    +'<p class="mini">التحصيل بيتسجل باسم '+esc(S.user ? S.user.name : "")+' على الوردية المفتوحة، ومش بيعمل فاتورة جديدة.</p>',
    [{ label:"تحصيل", cls:"btn-green", cb: async function(){
      var m = ($("instPayMethod")||{}).value || "cash";
      if(m === "cash" && !S.shift){ toast("افتح وردية الأول عشان التحصيل النقدي يدخل الدرج."); return false; }
      await doCollect(row, left, m);
      return true;
    }}]);
}

var _instBusy = {};
async function doCollect(row, left, method){
  if(_instBusy[row.id]) return;
  _instBusy[row.id] = true;
  try{ await doCollectInner(row, left, method); }
  finally{ _instBusy[row.id] = false; }
}
async function doCollectInner(row, left, method){
  var now = new Date().toISOString();
  /* معرّف ثابت للحركة: لو التحصيل اتعاد أو اتزامن مرتين مش بيتحسب مرتين */
  var opId = "inst_" + row.id;
  var dup = (await dbAll("customer_ledger")).filter(function(x){ return x.id === opId; })[0];
  if(dup){ toast("القسط ده متحصل بالفعل."); await renderInstalments(); return; }

  await idbTx(["instalments","customers","customer_ledger"], "readwrite", async function(t){
    t.objectStore("instalments").put(Object.assign({}, row, { status:"paid", paid_amount:row.amount,
      paid_at:now, collected_by:S.user ? S.user.name : "", collected_method:method,
      shift_id:S.shift ? S.shift.id : null }));
    if(row.customer_id){
      var cust = await new Promise(function(res){ var rq = t.objectStore("customers").get(row.customer_id); rq.onsuccess = function(){ res(rq.result); }; rq.onerror = function(){ res(null); }; });
      if(cust){
        var newBal = Math.max(0, Number(cust.balance||0) - left);
        t.objectStore("customers").put(Object.assign({}, cust, { balance:newBal }));
      }
    }
    t.objectStore("customer_ledger").put({ id:opId, store_id:row.store_id, customer_id:row.customer_id || null,
      kind:"payment", amount:-left, method:method,
      note:"قسط "+row.no+" من "+row.of+" — فاتورة "+row.invoice_no,
      user_name:S.user ? S.user.name : "", shift_id:S.shift ? S.shift.id : null, created_at:now });
  });
  try{
    var _c = await import("../cloud.js");
    await _c.enqueue("instalment", Object.assign({}, row, { status:"paid", paid_amount:row.amount,
      paid_at:now, collected_by:S.user ? S.user.name : "" }));
  }catch(e){}
  toast("اتحصل قسط "+money(left)+" من "+(row.customer_name||"العميل")+(method==="cash"?" — نقدي في الدرج":""));
  await renderInstalments();
}

function bindOnce(){
  var s = $("instSearch"), f = $("instFilter");
  if(s && !s.__bound){
    s.__bound = true;
    s.addEventListener("input", function(){ SEARCH = this.value || ""; renderInstalments().catch(function(){}); });
  }
  if(f && !f.__bound){
    f.__bound = true;
    f.addEventListener("change", function(){ FILTER = this.value || "open"; renderInstalments().catch(function(){}); });
  }
}

bindOnce();
