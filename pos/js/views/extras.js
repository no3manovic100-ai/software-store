import { auditRecord, flushOutbox, isCloud, outboxPut, refreshPending, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S } from "../config.js";
import { dbAll, dbDel, dbPut, idbTx } from "../db.js";
import { printDoc, barcodeSVG } from "../print.js";
import { $, dateTimeStr, esc, fmtN, fmtP, fmtPnum, genModal, normAr, toast, uid } from "../util.js";

/* ===================== ملصقات الأسعار + مصروفات الصندوق =====================
   وظيفتين من التصميم الجديد (2026-12-20.2):
   - ملصقات أسعار: اختيار أصناف وعدد نسخ ومقاس، معاينة بباركود، طباعة.
   - حركات صندوق: مصروف / سحب / تغذية (إيداع) بالجنيه، بتأثر في
     النقدية المتوقعة في الوردية. المصروف والسحب برقم سر المدير،
     والتعديل/الحذف برقم سر المدير دايماً. */

var DENOMS = [200, 100, 50, 20, 10, 5, 1];

/* مجموع فئات النقد المعدودة بالقروش: counts = {200: n, 100: n, ...} */
function denomTotal(counts){
  var total = 0;
  DENOMS.forEach(function(d){
    var n = Math.max(0, Math.floor(Number(counts && counts[d]) || 0));
    total += d * 100 * n;
  });
  return total;
}

/* صافي حركات الصندوق على الدرج: تغذية بتزوّد، مصروف وسحب بينقّصوا */
/* طريقة دفع حركة الصندوق: متسجلة في السجل المحلي، ومتشفرة في التصنيف
   (خرج من الوردية:<الطريقة>) عشان توصل للسيرفر وترجع لأي جهاز تاني،
   لأن جدول cash_moves مفيهوش عمود طريقة دفع. */
function cashMoveMethod(r){
  if(r && r.method) return r.method;
  var cat = String((r && r.category) || "");
  if(cat.indexOf("خرج من الوردية:") === 0) return cat.slice("خرج من الوردية:".length) || "cash";
  return "cash";
}
function cashMovesNet(rows){
  var out = { expense:0, withdraw:0, deposit:0, supplierOut:0, totalOut:0, methodOut:{}, net:0, count:0 };
  (rows || []).forEach(function(r){
    var amt = Math.abs(r.amount || 0);
    var method = cashMoveMethod(r);
    var drawer = method === "cash";
    if(r.kind === "deposit"){ out.deposit += amt; if(drawer) out.net += amt; }
    else if(r.kind === "withdraw" || r.kind === "expense"){
      if(r.kind === "withdraw") out.withdraw += amt; else out.expense += amt;
      out.totalOut += amt;
      out.methodOut[method] = (out.methodOut[method] || 0) + amt;
      if(drawer) out.net -= amt;
      if(r.category === "دفع مورد") out.supplierOut += amt;
    }
    else return;
    out.count++;
  });
  return out;
}

/* أعمدة باركود مرسومة من أرقام الكود نفسه (نفس الكود = نفس الشكل) */
function barcodeBars(code){
  var s = String(code == null ? "" : code).replace(/\D/g, "") || "0";
  var bars = [];
  for(var i = 0; i < s.length; i++){
    var d = s.charCodeAt(i) - 48;
    bars.push(1 + (d % 3));
    bars.push(1 + ((d * 7 + i) % 2));
  }
  return bars;
}

function barcodeHTML(code){ try{return barcodeSVG(String(code||""),34);}catch(e){return ""; } }

/* ===================== ملصقات الأسعار ===================== */

var labelSel = {};   /* productId -> copies */
var labelSize = "40x60";

function labelHTML(p, size){
  var dims = size==="custom" ? [Number(window._labelW||60),Number(window._labelH||40)] : ({ "40x60":[60,40], "40x40":[40,40], "25x40":[40,25] }[size] || [60,40]);
  var sc=Math.max(0.6,Math.min(dims[0]/60,dims[1]/40));
  return '<div class="price-label" style="width:'+dims[0]+'mm;height:'+dims[1]+'mm;font-size:'+(14*sc)+'px">'
    + '<div class="pl-store">'+esc(S.store ? S.store.name : "")+'</div>'
    + '<div class="pl-name">'+esc(p.name)+'</div>'
    + '<div class="pl-price">'+fmtPnum(p.sell_price)+' <small>جنيه</small></div>'
    + '<div dir="ltr">'+barcodeHTML(p.barcode || p.item_code || "")+"</div>"
    + '<div class="pl-code" dir="ltr">'+esc(p.barcode || p.item_code || "")+'</div>'
    + '</div>';
}

function selectedLabels(){
  var out = [];
  S.products.forEach(function(p){
    var n = Math.max(0, Math.floor(Number(labelSel[p.id]) || 0));
    for(var i = 0; i < n; i++) out.push(p);
  });
  return out;
}

function renderLabelPreview(){
  var box = $("labelPreview");
  if(!box) return;
  var list = selectedLabels();
  var total = $("labelTotal");
  if(total) total.textContent = "إجمالي الملصقات: " + fmtN(list.length);
  box.innerHTML = list.length
    ? '<div class="label-sheet">' + list.slice(0, 60).map(function(p){ return labelHTML(p, labelSize); }).join("") + '</div>'
      + (list.length > 60 ? '<div class="mini">المعاينة لأول ٦٠ ملصق، والطباعة للكل ('+fmtN(list.length)+').</div>' : '')
    : '<div class="empty-note">اختار أصناف من القائمة عشان تظهر المعاينة هنا.</div>';
}

function renderLabelsView(){
  var host = $("view-labels");
  if(!host) return;
  if(!$("labelSearch")){
    host.innerHTML =
      '<div class="card" style="margin-bottom:16px"><div class="toolbar"><h3 style="margin:0;font-size:17px">ملصقات الأسعار والباركود</h3><div class="spacer"></div>'
      + '<span class="chip" id="labelTotal">إجمالي الملصقات: ٠</span>'
      + '<button class="btn-green btn-sm" id="labelPrintBtn">طباعة الملصقات</button></div>'
      + '<div class="form-grid" style="margin-top:10px">'
      + '<div><label for="labelSearch">بحث عن صنف</label><input id="labelSearch" type="search" name="q-labelsearch" placeholder="اسم الصنف أو الباركود" autocomplete="off" /></div>'
      + '<div><label for="labelSize">مقاس الملصق</label><select id="labelSize">'
      + '<option value="40x60" selected>بطاقة رف 60×40 مم</option><option value="40x40">40×40 مم</option><option value="25x40">صغير 40×25 مم</option><option value="custom">مقاس محدد</option>'
      + '</select><div id="labelCustom" style="display:none;margin-top:8px;gap:8px"><label>العرض (مم) <input id="labelW" type="number" value="60" style="width:80px"></label> <label>الطول (مم) <input id="labelH" type="number" value="40" style="width:80px"></label></div></div></div></div>'
      + '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">'
      + '<div class="card"><h3 style="margin-top:0;font-size:16px">الأصناف</h3><div id="labelList"></div></div>'
      + '<div class="card"><h3 style="margin-top:0;font-size:16px">معاينة الملصق</h3><div id="labelPreview"></div></div>'
      + '</div>';
    $("labelSearch").addEventListener("input", renderLabelList);
    $("labelSize").addEventListener("change", function(){ labelSize = this.value; $("labelCustom").style.display=labelSize==="custom"?"flex":"none"; renderLabelPreview(); });
    ["labelW","labelH"].forEach(function(id){var el=$(id);if(el)el.addEventListener("input",function(){window._labelW=$("labelW").value;window._labelH=$("labelH").value;renderLabelPreview();});});
    $("labelPrintBtn").addEventListener("click", function(){
      var list = selectedLabels();
      if(!list.length){ toast("اختار صنف واحد على الأقل وعدد النسخ."); return; }
      var html = '<div dir="rtl"><style>.label-sheet{display:flex;flex-wrap:wrap;gap:3mm}'
        + '.price-label{border:1px solid #999;border-radius:2mm;padding:2mm;box-sizing:border-box;text-align:center;overflow:hidden;page-break-inside:avoid;font-family:inherit}'
        + '.pl-store{font-size:9px;color:#555}.pl-name{font-weight:800;font-size:13px;line-height:1.3}'
        + '.pl-price{font-weight:900;font-size:22px;line-height:1.2}.pl-price small{font-size:11px}'
        + '.pl-code{font-size:10px;letter-spacing:1px}</style>'
        + '<div class="label-sheet">' + list.map(function(p){ return labelHTML(p, labelSize); }).join("") + '</div></div>';
      printDoc(html, "a4").catch(function(e){ toast("فشلت الطباعة: " + (e.message || e)); });
    });
  }
  renderLabelList();
  renderLabelPreview();
}

function renderLabelList(){
  var box = $("labelList");
  if(!box) return;
  var q = normAr(($("labelSearch") || {}).value || "");
  var list = S.products.filter(function(p){
    return !q || normAr(p.name).indexOf(q) >= 0 || normAr(p.barcode).indexOf(q) >= 0;
  }).slice(0, 100);
  box.innerHTML = list.length ? '<div class="table-wrap"><table><thead><tr><th>الصنف</th><th>السعر</th><th>النسخ</th></tr></thead><tbody>'
    + list.map(function(p){
        return '<tr><td><b>'+esc(p.name)+'</b><br><span class="mini" dir="ltr">'+esc(p.barcode || "")+'</span></td>'
          + '<td>'+fmtP(p.sell_price)+'</td>'
          + '<td><input type="number" min="0" step="1" style="width:76px" data-label-copies="'+esc(p.id)+'" value="'+(labelSel[p.id] || 0)+'" /></td></tr>';
      }).join("") + '</tbody></table></div>'
    : '<div class="empty-note">مفيش أصناف مطابقة.</div>';
  box.querySelectorAll("[data-label-copies]").forEach(function(inp){
    inp.addEventListener("input", function(){
      labelSel[this.getAttribute("data-label-copies")] = Math.max(0, Math.floor(Number(this.value) || 0));
      renderLabelPreview();
    });
  });
}

/* ===================== مصروفات وحركات الصندوق ===================== */

var CASH_KINDS = { expense:"مصروف", withdraw:"سحب من الدرج", deposit:"تغذية الصندوق" };
var CASH_CATS = ["صيانة ومعدات", "مستلزمات نظافة", "نقل وتوصيل", "أكياس وتغليف", "توريد للخزينة", "فكة افتتاحية", "أخرى"];
var cashRows = [];

async function loadCashMoves(){
  var local = [];
  try { local = await dbAll("cash_moves"); } catch(e){ local = []; }
  var byId = {};
  local.filter(function(r){ return r.store_id === S.store.id; }).forEach(function(r){ byId[r.id] = r; });
  if(isCloud() && S.sbToken){
    try {
      var rows = await sbRpc("pos_cash_moves", { p_token:S.sbToken });
      (rows || []).forEach(function(r){ if(!byId[r.id]) byId[r.id] = r; });
    } catch(e){ /* لسه مفيش جدول على السيرفر أو مفيش نت: المحلي يكفي */ }
  }
  cashRows = Object.keys(byId).map(function(k){ return byId[k]; })
    .sort(function(a, b){ return a.created_at < b.created_at ? 1 : -1; });
  return cashRows;
}

/* حركات الوردية الحالية بس — دي اللي بتأثر في المتوقع */
async function shiftCashMoves(){
  if(!S.shift) return cashMovesNet([]);
  var rows = [];
  try { rows = await dbAll("cash_moves"); } catch(e){ rows = []; }
  return cashMovesNet(rows.filter(function(r){
    return r.store_id === S.store.id && r.shift_id === S.shift.id;
  }));
}

async function saveCashMove(rec, isEdit){
  await dbPut("cash_moves", rec);
  await idbTx(["audit", "outbox"], "readwrite", function(t){
    auditRecord(t, "cash", (isEdit ? "تعديل " : "") + CASH_KINDS[rec.kind] + " " + fmtPnum(rec.amount) + " ج — " + (rec.category || ""), "cash:" + rec.id);
    if(isCloud()) outboxPut(t, "cash_move", rec, rec.id);
  });
  await refreshPending(); flushOutbox(true);
}

function cashMoveModal(existing){
  var kind = existing ? existing.kind : "expense";
  genModal(existing ? "تعديل حركة صندوق" : "حركة صندوق جديدة",
    '<div class="form-grid">'
    + '<div><label for="cmKind">النوع</label><select id="cmKind">'
    + Object.keys(CASH_KINDS).map(function(k){
        return '<option value="'+k+'"'+(k === kind ? " selected" : "")+'>'+CASH_KINDS[k]+'</option>';
      }).join("") + '</select></div>'
    + '<div><label for="cmCat">التصنيف</label><select id="cmCat">'
    + CASH_CATS.map(function(c){
        return '<option'+(existing && existing.category === c ? " selected" : "")+'>'+esc(c)+'</option>';
      }).join("") + '</select></div>'
    + '<div><label for="cmAmount">المبلغ (جنيه)</label><input id="cmAmount" type="number" min="0" step="0.25" value="'+(existing ? existing.amount / 100 : "")+'" /></div>'
    + '<div><label for="cmNote">البيان / ملاحظات</label><input id="cmNote" value="'+esc(existing ? existing.note || "" : "")+'" /></div>'
    + '<div class="full"><label for="cmImg">صورة الإيصال (اختياري)</label><input id="cmImg" type="file" accept="image/*" /></div>'
    + '</div><p class="hint-line">المصروف والسحب بيقلّلوا النقدية المتوقعة في الوردية، والتغذية بتزوّدها. المصروف والسحب محتاجين رقم سر المدير.</p>',
    [{ label:"حفظ الحركة", cls:"btn-green", cb: async function(){
      var k = $("cmKind").value;
      var amount = Math.round((parseFloat($("cmAmount").value) || 0) * 100);
      if(amount <= 0){ toast("اكتب مبلغ صحيح أكبر من صفر."); return false; }
      if(!S.shift && !existing){ toast("افتح وردية الأول عشان الحركة تتسجل عليها."); return false; }
      var img = existing ? (existing.receipt_img || null) : null;
      var file = $("cmImg").files && $("cmImg").files[0];
      if(file){
        try { img = await shrinkImage(file); } catch(e){ toast("الصورة ما اتقرتش، الحركة هتتسجل من غيرها."); }
      }
      var rec = Object.assign({}, existing || { id:uid(), created_at:new Date().toISOString() }, {
        store_id:S.store.id, shift_id: existing ? existing.shift_id : (S.shift ? S.shift.id : null),
        kind:k, category:$("cmCat").value, amount:amount,
        note:$("cmNote").value.trim(), receipt_img:img,
        user_name:S.user ? S.user.name : "", status:"approved",
        approved_by:(k === "deposit" && !existing) ? "" : (S.user ? S.user.name : "")
      });
      var doSave = async function(){
        await saveCashMove(rec, !!existing);
        await loadCashMoves(); renderCashList();
        toast("اتسجلت: " + CASH_KINDS[k] + " " + fmtP(amount));
      };
      if(k === "deposit" && !existing){ await doSave(); return true; }
      /* مصروف/سحب/تعديل: رقم سر المدير حتى لو اللي داخل مدير */
      requireManager(CASH_KINDS[k] + " " + fmtP(amount) + " — محتاج رقم سر المدير", function(){ doSave(); }, true);
      return true;
    }}]);
}

function shrinkImage(file){
  return new Promise(function(resolve, reject){
    var img = new Image();
    img.onload = function(){
      var scale = Math.min(1, 800 / Math.max(img.width, img.height));
      var cv = document.createElement("canvas");
      cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      resolve(cv.toDataURL("image/jpeg", 0.7));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

function renderCashList(){
  var box = $("cashList");
  if(!box) return;
  var shiftRows = S.shift ? cashRows.filter(function(r){ return r.shift_id === S.shift.id; }) : [];
  var net = cashMovesNet(shiftRows);
  var sum = $("cashSummary");
  if(sum) sum.innerHTML =
    '<span>مصروفات الوردية: <b>'+fmtP(net.expense)+'</b></span>'
    + '<span>سحوبات: <b>'+fmtP(net.withdraw)+'</b></span>'
    + '<span>تغذية: <b>'+fmtP(net.deposit)+'</b></span>'
    + '<span>صافي أثر الدرج: <b>'+(net.net >= 0 ? "+" : "")+fmtP(net.net)+'</b></span>';
  box.innerHTML = cashRows.length ? '<div class="table-wrap"><table><thead><tr><th>الوقت</th><th>النوع</th><th>التصنيف</th><th>البيان</th><th>المبلغ</th><th>المستخدم</th><th>إجراءات</th></tr></thead><tbody>'
    + cashRows.slice(0, 100).map(function(r){
        var sign = r.kind === "deposit" ? "+" : "−";
        return '<tr><td>'+dateTimeStr(r.created_at)+'</td>'
          + '<td><span class="chip">'+esc(CASH_KINDS[r.kind] || r.kind)+'</span></td>'
          + '<td>'+esc(r.category || "—")+'</td><td>'+esc(r.note || "—")
          + (r.receipt_img ? ' <button class="btn-ghost btn-sm" data-cash-img="'+esc(r.id)+'">الإيصال</button>' : '') + '</td>'
          + '<td><b>'+sign+fmtP(r.amount)+'</b></td><td>'+esc(r.user_name || "—")+'</td>'
          + '<td style="white-space:nowrap"><button class="btn-ghost btn-sm" data-cash-edit="'+esc(r.id)+'">تعديل</button>'
          + ' <button class="btn-ghost btn-sm" data-cash-del="'+esc(r.id)+'">حذف</button></td></tr>';
      }).join("") + '</tbody></table></div>'
    : '<div class="empty-note">مفيش حركات صندوق لسه.</div>';
  box.querySelectorAll("[data-cash-edit]").forEach(function(b){
    b.addEventListener("click", function(){
      var r = cashRows.filter(function(x){ return x.id === b.getAttribute("data-cash-edit"); })[0];
      if(r) requireManager("تعديل حركة صندوق — محتاج رقم سر المدير", function(){ cashMoveModal(r); }, true);
    });
  });
  box.querySelectorAll("[data-cash-del]").forEach(function(b){
    b.addEventListener("click", function(){
      var r = cashRows.filter(function(x){ return x.id === b.getAttribute("data-cash-del"); })[0];
      if(!r) return;
      requireManager("حذف حركة صندوق " + fmtP(r.amount) + " — محتاج رقم سر المدير", async function(){
        await dbDel("cash_moves", r.id);
        await idbTx(["audit", "outbox"], "readwrite", function(t){
          auditRecord(t, "cash", "حذف " + CASH_KINDS[r.kind] + " " + fmtPnum(r.amount) + " ج", "cash:" + r.id);
          if(isCloud()) outboxPut(t, "cash_move_delete", { id:r.id }, r.id);
        });
        await refreshPending(); flushOutbox(true);
        await loadCashMoves(); renderCashList();
        toast("اتحذفت الحركة.");
      }, true);
    });
  });
  box.querySelectorAll("[data-cash-img]").forEach(function(b){
    b.addEventListener("click", function(){
      var r = cashRows.filter(function(x){ return x.id === b.getAttribute("data-cash-img"); })[0];
      if(r && r.receipt_img) genModal("صورة الإيصال", '<img src="'+esc(r.receipt_img)+'" style="max-width:100%;border-radius:10px" alt="إيصال" />', []);
    });
  });
}

async function renderCashView(){
  var host = $("view-cash");
  if(!host) return;
  if(!$("cashAddBtn")){
    host.innerHTML =
      '<div class="card" style="margin-bottom:16px"><div class="toolbar"><h3 style="margin:0;font-size:17px">المصروفات وحركات الصندوق</h3><div class="spacer"></div>'
      + '<button class="btn-green btn-sm" id="cashAddBtn">+ حركة جديدة</button></div>'
      + '<p class="hint-line">مصروف أو سحب من الدرج أو تغذية الصندوق بالجنيه — كلها بتتحسب في النقدية المتوقعة وقت تقفيل الوردية.</p>'
      + '<div id="cashSummary" class="stat-line"></div></div>'
      + '<div class="card"><div id="cashList"></div></div>';
    $("cashAddBtn").addEventListener("click", function(){ cashMoveModal(null); });
  }
  await loadCashMoves();
  renderCashList();
}

export { renderNotificationsView, DENOMS, denomTotal, cashMovesNet, cashMoveMethod, barcodeBars, renderLabelsView, renderCashView, shiftCashMoves, CASH_KINDS };

/* ===================== الإشعارات ===================== */
function buildNotifications(){
  var out=[], now=Date.now();
  (S.products||[]).forEach(function(p){
    var q=Number(p.qty!=null?p.qty:(p.stock!=null?p.stock:p.quantity))||0;
    var rp=Number(p.reorder_point||0);
    if(q<=0) out.push({id:"out-"+p.id,type:"stock",title:"صنف خلصان",body:p.name+" خلص من المخزون",at:now,view:"inventory"});
    else if(rp&&q<=rp) out.push({id:"low-"+p.id,type:"stock",title:"مخزون قرب يخلص",body:p.name+" باقي منه "+fmtN(q),at:now,view:"inventory"});
  });
  if(S.shift&&S.shift.opened_at){
    var hrs=(now-new Date(S.shift.opened_at).getTime())/36e5;
    if(hrs>=10) out.push({id:"shift-long",type:"shift",title:"وردية مفتوحة من زمان",body:"الوردية مفتوحة من "+Math.floor(hrs)+" ساعة",at:now,view:"shift"});
  }
  return out;
}
function readIds(){try{return JSON.parse(localStorage.getItem("pos_notify_read")||"[]");}catch(e){return[];}}
function updateNotifyBadge(){
  var read=readIds();
  var n=buildNotifications().filter(function(x){return read.indexOf(x.id)<0;}).length;
  ["notifyBadge"].forEach(function(id){var el=$(id);if(el){el.textContent=fmtN(n);el.style.display=n?"":"none";}});
  var bell=$("notifyBtn"); if(bell) bell.title=n?("الإشعارات — "+n+" غير مقروء"):"الإشعارات";
}
async function renderNotificationsView(){
  var host=$("view-notifications"); if(!host)return;
  var list=buildNotifications();
  try{
    var r=await sbRpc("pos_online_orders",{p_token:S.sbToken,p_days:2});
    var orders=Array.isArray(r)?r:(r&&r.orders)||[];
    orders.filter(function(o){return o.status==="new"||o.status==="pending";}).forEach(function(o){
      list.unshift({id:"order-"+o.id,type:"delivery",title:"أوردر دليفري جديد",body:"أوردر "+(o.order_no||"")+" من "+(o.customer_name||"عميل")+" بقيمة "+fmtP(o.total||0),at:new Date(o.created_at||Date.now()).getTime(),view:"delivery"});
    });
  }catch(e){}
  var read=readIds();
  host.innerHTML='<div class="card"><div class="toolbar"><h3 style="margin:0">الإشعارات</h3><div class="spacer"></div><button class="btn-ghost btn-sm" id="notifyReadAll">تعليم الكل كمقروء</button></div>'
    +(list.length?list.map(function(n){var unread=read.indexOf(n.id)<0;
      return '<div class="card" data-notify="'+esc(n.id)+'" data-view-go="'+esc(n.view)+'" style="margin-top:10px;cursor:pointer;'+(unread?"border-inline-start:4px solid var(--green)":"opacity:.75")+'"><b>'+esc(n.title)+'</b>'+(unread?' <span class="badge">جديد</span>':'')+'<div>'+esc(n.body)+'</div><div class="mini">'+dateTimeStr(new Date(n.at).toISOString())+'</div></div>';
    }).join(""):'<div class="empty-note">مفيش إشعارات دلوقتي.</div>')
    +'</div>';
  host.querySelectorAll("[data-notify]").forEach(function(el){el.onclick=function(){
    var ids=readIds(); if(ids.indexOf(el.getAttribute("data-notify"))<0)ids.push(el.getAttribute("data-notify"));
    try{localStorage.setItem("pos_notify_read",JSON.stringify(ids));}catch(e){}
    updateNotifyBadge();
    import("../router.js").then(function(m){m.switchView(el.getAttribute("data-view-go"));});
  };});
  var ra=$("notifyReadAll"); if(ra)ra.onclick=function(){try{localStorage.setItem("pos_notify_read",JSON.stringify(list.map(function(n){return n.id;})));}catch(e){} renderNotificationsView(); updateNotifyBadge();};
  updateNotifyBadge();
}
document.addEventListener("DOMContentLoaded",function(){var b=$("notifyBtn");if(b)b.addEventListener("click",function(){import("../router.js").then(function(m){m.switchView("notifications");});});updateNotifyBadge();});
