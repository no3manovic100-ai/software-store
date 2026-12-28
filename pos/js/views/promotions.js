import { isCloud, loadPromos, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { $, esc, fmtN, fmtP, parseMoney, toast, genModal } from "../util.js";
import { renderCart } from "./cart.js";
var KIND={percent:"خصم نسبة أو مبلغ",bxgy:"اشترِ X واحصل على Y مجانًا",qty_discount:"خصم عند تجاوز كمية",special_price:"سعر خاص لفترة",coupon:"promo code برمز",free_gift:"هدية مجانية",happy_hour:"ساعة سعيدة",bundle:"سعر حزمة",amount:"مبلغ ثابت",qty_break:"سعر كمية"};
var SCOPE={products:"منتجات محددة",categories:"قسم",invoice:"الفاتورة كاملة",all:"كل الأصناف",product:"صنف",category:"قسم"};
var DAYS=["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];
var tab="list", period="month";
function online(){return isCloud()&&!!S.sbToken&&navigator.onLine;}
function day(iso){return iso?String(iso).slice(0,10):"—";}
function valueText(p){
 if(p.value_bp)return (p.value_bp/100)+"%";
 if(p.value_amount)return fmtP(p.value_amount);
 if(p.kind==="bxgy")return "اشتر "+fmtN((p.buy_milli||0)/1000)+" خد "+fmtN((p.free_milli||0)/1000);
 if(p.bundle_price)return fmtP(p.bundle_price);
 return "—";
}
function renderPromotions(){
 var root=$("promoRoot"); if(!root)return;
 var list=(function(){var g={},out=[];(S.promos||[]).forEach(function(p){if(p.kind!=="coupon"){out.push(p);return;}var k=p.name+"|"+valueText(p);if(!g[k]){g[k]=Object.assign({},p,{uses_count:0,max_uses:0,_count:0});out.push(g[k]);}g[k].uses_count+=(p.uses_count||0);g[k].max_uses+=(p.max_uses||0);g[k]._count++;});return out;})();
 var tabs='<div class="settings-nav"><button class="settings-nav-btn'+(tab==="list"?" active":"")+'" data-ptab="list">العروض</button><button class="settings-nav-btn'+(tab==="report"?" active":"")+'" data-ptab="report">تقرير العروض</button><button class="settings-nav-btn'+(tab==="coupons"?" active":"")+'" data-ptab="coupons">الpromo codes</button><span style="flex:1"></span>'+(tab==="list"?'<button class="btn-green" id="promoNew">+ عرض جديد</button>':tab==="coupons"?'<button class="btn-green" id="cpOpenGen">+ توليد promo code</button>':"")+'</div>';
 if(tab==="report"){root.innerHTML=tabs+'<div id="promoReport"></div>';bindTabs();renderReport();return;}
 if(tab==="coupons"){var coupons=(S.promos||[]).filter(function(x){return x.kind==="coupon";});
  var groups={};coupons.forEach(function(c){var k=c.name+"|"+valueText(c)+"|"+((c.targets||[])[0]||"");(groups[k]=groups[k]||[]).push(c);});
  root.innerHTML=tabs
  +'<div class="card"><table class="tbl"><thead><tr><th>عرض promo code</th><th>معرف promo code</th><th>القيمة</th><th>الاستخدامات</th><th>من</th><th>إلى</th></tr></thead><tbody>'
  +(Object.keys(groups).length?Object.keys(groups).map(function(k){var g=groups[k];var used=g.reduce(function(a,c){return a+(c.uses_count||0);},0);var total=g.reduce(function(a,c){return a+(c.max_uses||0);},0);
    return '<tr data-cpgroup="'+esc(k)+'" style="cursor:pointer"><td><b>'+esc(g[0].name)+'</b></td><td>'+esc((g[0].targets||[])[0]||"—")+'</td><td>'+esc(valueText(g[0]))+'</td><td>'+fmtN(used)+' / '+fmtN(total||g.length)+'</td><td>'+day(g[0].starts_at)+'</td><td>'+day(g[0].ends_at)+'</td></tr>';}).join(""):'<tr><td colspan="6" style="text-align:center">مفيش promo codes لسه</td></tr>')
  +'</tbody></table></div>';
  bindTabs();
  root.querySelectorAll("[data-cpgroup]").forEach(function(r){r.onclick=function(){var g=groups[r.getAttribute("data-cpgroup")];
   genModal(g[0].name,'<div style="max-height:60vh;overflow:auto"><table class="tbl"><thead><tr><th>الرمز</th><th>الاستخدامات</th><th>الحالة</th><th>تاريخ الاستخدام</th><th>رقم الفاتورة</th><th></th></tr></thead><tbody>'
   +g.map(function(c){var st=c.active===false?"منتهي":((c.max_uses&&(c.uses_count||0)>=c.max_uses)?"مستخدم":"فعال");
     return '<tr><td><b>'+esc(c.code||"")+'</b></td><td>'+fmtN(c.uses_count||0)+' / '+fmtN(c.max_uses||0)+'</td><td>'+st+'</td><td>'+(c.used_at?day(c.used_at):"—")+'</td><td>'+esc(c.used_invoice||"—")+'</td><td><button class="btn-ghost btn-sm" data-cpdel="'+esc(c.id)+'" title="حذف promo code">×</button></td></tr>';}).join("")
   +'</tbody></table></div>',
   [{label:"إغلاق",close:true},
    {label:"تعديل",cb:function(){openPromo(g[0]);return true;}},
    {label:(g[0].active===false?"فتح":"قفل"),cb:async function(){try{for(var i=0;i<g.length;i++){var c=Object.assign({},g[i],{active:g[0].active===false});await sbRpc("pos_promo_save",{p_token:S.sbToken,p_payload:c});}await loadPromos();toast("اتحدثت الحالة");var btn=[...document.querySelectorAll("#genModal button")].filter(function(b){return b.textContent==="فتح"||b.textContent==="قفل";})[0];if(btn)btn.textContent=g[0].active===false?"قفل":"فتح";g.forEach(function(c){c.active=g[0].active===false;});return false;}catch(e){toast("مقدرناش: "+(e.message||e));return false;}}},
    {label:"مسح الكل",cb:function(){genModal("تأكيد المسح","<p>مسح عرض promo code كله؟</p>",[{label:"إلغاء",close:true},{label:"مسح الكل",cls:"btn-green",cb:async function(){try{for(var i=0;i<g.length;i++)await sbRpc("pos_promo_delete",{p_token:S.sbToken,p_id:g[i].id});await loadPromos();renderPromotions();toast("اتمسح");return true;}catch(e){toast("مقدرناش نمسح: "+(e.message||e));return false;}}}]);return false;}}]);
   var m=document.querySelector("#genModal .modal");if(m){m.style.maxWidth="min(980px,96vw)";m.style.width="min(980px,96vw)";}
   document.querySelectorAll("[data-cpdel]").forEach(function(b){b.onclick=function(){genModal("تأكيد الحذف","<p>حذف promo code ده؟</p>",[{label:"إلغاء",close:true},{label:"حذف",cls:"btn-green",cb:async function(){try{await sbRpc("pos_promo_delete",{p_token:S.sbToken,p_id:b.getAttribute("data-cpdel")});await loadPromos();renderPromotions();var row=b.closest("tr");if(row)row.remove();toast("اتحذف promo code");return true;}catch(e){toast("مقدرناش نحذف: "+(e.message||e));return false;}}}]);};});
  };});
  $("cpOpenGen").onclick=function(){
   var body='<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">'
   +'<div><label>اسم عرض promo code</label><input id="cpName" value="promo code" style="width:100%"></div>'
   +'<div><label>معرف promo code</label><input id="cpGroup" placeholder="RAMADAN" style="width:100%"></div>'
   +'<div><label>النوع</label><select id="cpMode" style="width:100%"><option value="multi">promo codes متعددة برموز مختلفة</option><option value="fixed">promo code ثابت برمز واحد</option></select></div>'
   +'<div id="cpCountWrap"><label>عدد الpromo codes</label><input id="cpCount" type="number" value="10" style="width:100%"></div>'
   +'<div id="cpCodeWrap" style="display:none"><label>رمز promo code الثابت</label><input id="cpCode" placeholder="RAMADAN10" style="width:100%"></div>'
   +'<div><label>نوع القيمة</label><select id="cpType" style="width:100%"><option value="percent">نسبة %</option><option value="amount">مبلغ جنيه</option></select></div>'
   +'<div><label id="cpValueLabel">القيمة %</label><input id="cpValue" type="number" value="10" style="width:100%"></div>'
   +'<div><label>عدد مرات الاستخدام</label><input id="cpMax" type="number" value="1" style="width:100%"></div>'
   +'<div><label>من تاريخ</label><input id="cpStart" type="date" style="width:100%"></div>'
   +'<div><label>إلى تاريخ</label><input id="cpEnd" type="date" style="width:100%"></div></div>';
   genModal("توليد promo codes",body,[{label:"توليد",cls:"btn-green",cb:async function(){
     var fixed=$("cpMode").value==="fixed";
     var n=fixed?1:Math.max(1,Math.min(200,Number($("cpCount").value||1)));
     var vt=$("cpType").value,val=Number($("cpValue").value||0);
     try{var grpId=$("cpGroup").value.trim()||"CPG-"+Math.random().toString(36).slice(2,8).toUpperCase();for(var i=0;i<n;i++){var code=fixed?($("cpCode").value.trim()||"CP-"+Math.random().toString(36).slice(2,8).toUpperCase()):"CP-"+Math.random().toString(36).slice(2,8).toUpperCase();
      var payload={name:$("cpName").value.trim()||"promo code",kind:"coupon",scope:"invoice",targets:[grpId],code:code,priority:10,stackable:true,active:true,weekdays:[],min_invoice:0,max_uses:Number($("cpMax").value||1),
       starts_at:($("cpStart").value||new Date().toISOString().slice(0,10))+"T00:00:00",ends_at:($("cpEnd").value||"2099-12-31")+"T23:59:59"};
      if(vt==="percent")payload.value_bp=Math.round(val*100);else payload.value_amount=parseMoney(String(val));
      await sbRpc("pos_promo_save",{p_token:S.sbToken,p_payload:payload});}
      await loadPromos();renderPromotions();toast("اتولدت الpromo codes");return true;}
     catch(e){toast("مقدرناش نولد: "+(e.message||e));return false;}
   }}]);
   $("cpMode").onchange=function(){var f=$("cpMode").value==="fixed";$("cpCountWrap").style.display=f?"none":"";$("cpCodeWrap").style.display=f?"":"none";};
   $("cpType").onchange=function(){$("cpValueLabel").textContent=$("cpType").value==="percent"?"القيمة %":"القيمة بالجنيه";};
  };
  return;}
 root.innerHTML=tabs+'<div class="card" style="margin-bottom:12px">العروض تُطبّق تلقائيًا في شاشة الكاشير حسب أولويتها. العرض غير القابل للتراكم يمنع تطبيق عرض آخر على نفس السطر.</div>'
 +'<div class="card"><table class="tbl"><thead><tr><th>العرض</th><th>النوع</th><th>النطاق</th><th>القيمة</th><th>الرمز</th><th>من</th><th>إلى</th><th>الاستخدامات</th><th>كلّفي</th><th></th></tr></thead><tbody>'
 +(list.length?list.map(function(p){return '<tr><td><b>'+esc(p.name)+'</b>'+(p.active===false?' <span class="badge low">متوقف</span>':'')+'</td><td>'+esc(KIND[p.kind]||p.kind)+'</td><td>'+esc(SCOPE[p.scope]||p.scope)+'</td><td>'+esc(valueText(p))+'</td><td>'+esc(p.code||"—")+'</td><td>'+day(p.starts_at)+'</td><td>'+day(p.ends_at)+'</td><td>'+fmtN(p.uses_count||0)+(p.max_uses?' / '+fmtN(p.max_uses):'')+'</td><td>'+fmtP(0)+'</td><td><button class="btn-ghost btn-sm" data-pedit="'+esc(p.id)+'">تعديل</button> <button class="btn-ghost btn-sm" data-pdel="'+esc(p.id)+'">حذف</button></td></tr>';}).join(""):'<tr><td colspan="10" style="text-align:center">لا توجد عروض بعد</td></tr>')
 +'</tbody></table><div class="mini">'+fmtN(list.length)+' سجل</div></div>';
 bindTabs();
 $("promoNew").onclick=function(){openPromo(null);};
 root.querySelectorAll("[data-pedit]").forEach(function(b){b.onclick=function(){var p=list.filter(function(x){return x.id===b.getAttribute("data-pedit");})[0];requireManager("تعديل عرض — محتاج رقم سر المدير",function(){openPromo(p);},true);};});
 root.querySelectorAll("[data-pdel]").forEach(function(b){b.onclick=function(){var id=b.getAttribute("data-pdel");requireManager("حذف عرض — محتاج رقم سر المدير",async function(){try{await sbRpc("pos_promo_delete",{p_token:S.sbToken,p_id:id});await loadPromos();renderPromotions();renderCart();}catch(e){toast(e.message||e);}},true);};});
}
function bindTabs(){document.querySelectorAll("[data-ptab]").forEach(function(b){b.onclick=function(){tab=b.getAttribute("data-ptab");renderPromotions();};});}
async function renderReport(){
 var box=$("promoReport"); if(!box)return;
 var sales=[]; try{var r=await sbRpc("pos_sales_list",{p_token:S.sbToken,p_days:period==="month"?31:7});sales=Array.isArray(r)?r:(r&&r.sales)||[];}catch(e){}
 var withPromo=sales.filter(function(x){return (x.promo_disc||x.discount||0)>0;});
 var cost=withPromo.reduce(function(a,x){return a+(x.promo_disc||x.discount||0);},0);
 var total=sales.reduce(function(a,x){return a+(x.total||0);},0);
 box.innerHTML='<select id="promoPeriod"><option value="month">هذا الشهر</option><option value="week">هذا الأسبوع</option></select>'
 +'<div class="kpis grid" style="margin:12px 0"><div class="card kpi"><div class="num">'+fmtP(cost)+'</div><div class="lbl">كلفة العروض</div></div><div class="card kpi"><div class="num">'+fmtP(total)+'</div><div class="lbl">مبيعات الفترة</div></div><div class="card kpi"><div class="num">'+fmtN(withPromo.length)+' / '+fmtN(sales.length)+'</div><div class="lbl">فواتير بعرض</div></div><div class="card kpi"><div class="num">'+fmtP(withPromo.length?Math.round(total/Math.max(1,sales.length)):0)+'</div><div class="lbl">متوسط الفاتورة بعرض</div></div></div>'
 +'<div class="card"><table class="tbl"><thead><tr><th>العرض</th><th>مرات الاستخدام</th><th>الخصم الممنوح</th><th>المبيعات المرتبطة</th></tr></thead><tbody>'
 +(function(){var g={};(S.promos||[]).forEach(function(p){var k=p.kind==="coupon"?p.name+"|"+valueText(p):p.id;(g[k]=g[k]||{name:p.name,uses:0}).uses+=(p.uses_count||0);});
 return Object.keys(g).map(function(k){return '<tr><td>'+esc(g[k].name)+'</td><td>'+fmtN(g[k].uses)+'</td><td>'+fmtP(0)+'</td><td>'+fmtP(0)+'</td></tr>';}).join("")||'<tr><td colspan="4">لم تُستخدم عروض في هذه الفترة</td></tr>';})()
 +'</tbody></table></div>';
 var sel=$("promoPeriod"); sel.value=period; sel.onchange=function(){period=sel.value;renderReport();};
}
function openPromo(p){
 p=p||{};
 var prods=(S.products||[]).map(function(x){return '<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>';}).join("");
 var cats=[...new Set((S.products||[]).map(function(x){return x.category;}).filter(Boolean))].map(function(c){return '<option value="'+esc(c)+'">'+esc(c)+'</option>';}).join("");
 var body='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px">'
 +'<div><label>اسم العرض *</label><input id="pmName" value="'+esc(p.name||"")+'" style="width:100%"></div>'
 +'<div><label>نوع العرض</label><select id="pmKind" style="width:100%">'+Object.keys(KIND).slice(0,8).map(function(k){return '<option value="'+k+'"'+(p.kind===k?" selected":"")+'>'+KIND[k]+'</option>';}).join("")+'</select></div>'
 +'<div><label>النطاق</label><select id="pmScope" style="width:100%">'+["products","categories","invoice","all"].map(function(k){return '<option value="'+k+'"'+(p.scope===k?" selected":"")+'>'+SCOPE[k]+'</option>';}).join("")+'</select></div>'
 +'<div><label>نوع القيمة</label><select id="pmValType" style="width:100%"><option value="percent">نسبة %</option><option value="amount">مبلغ</option></select></div>'
 +'<div><label id="pmValueLabel">القيمة</label><input id="pmValue" type="number" step="0.01" value="'+(p.value_bp?p.value_bp/100:(p.value_amount?p.value_amount/100:""))+'" style="width:100%"></div>'
 +'<div><label>معرف promo code</label><input id="pmCode" value="'+esc(p.code||"")+'" style="width:100%"></div>'
 +'<div><label>اشتر / كمية</label><input id="pmBuy" type="number" value="'+(p.buy_milli?p.buy_milli/1000:(p.min_qty_milli?p.min_qty_milli/1000:""))+'" style="width:100%"></div>'
 +'<div><label>خد مجانًا / سعر الحزمة</label><input id="pmFree" type="number" step="0.01" value="'+(p.free_milli?p.free_milli/1000:(p.bundle_price?p.bundle_price/100:""))+'" style="width:100%"></div>'
 +'<div><label>صنف الهدية</label><select id="pmGift" style="width:100%"><option value="">—</option>'+prods+'</select></div>'
 +'<div><label>من ساعة</label><input id="pmHourFrom" type="number" min="0" max="23" value="'+(p.hour_from??"")+'" style="width:100%"></div>'
 +'<div><label>إلى ساعة</label><input id="pmHourTo" type="number" min="0" max="24" value="'+(p.hour_to??"")+'" style="width:100%"></div></div>'
 +'<div class="card" style="margin-top:12px"><b>الأصناف/الأقسام المستهدفة</b><input id="pmTargetSearch" placeholder="ابحث بالباركود أو جزء من الاسم…" style="width:100%;margin-top:8px"><div id="pmTargetResults"></div><div id="pmTargetChips" style="margin-top:8px"></div></div>'
 +'<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:12px">'
 +'<div><label>من تاريخ</label><input id="pmStart" type="date" value="'+day(p.starts_at).replace("—","")+'" style="width:100%"></div>'
 +'<div><label>إلى تاريخ</label><input id="pmEnd" type="date" value="'+day(p.ends_at).replace("—","")+'" style="width:100%"></div>'
 +'<div><label>حد أدنى لقيمة الفاتورة</label><input id="pmMinInv" type="number" step="0.01" value="'+(p.min_invoice?p.min_invoice/100:"")+'" style="width:100%"></div>'
 +'<div><label>حد أقصى للاستخدامات</label><input id="pmMaxUses" type="number" value="'+(p.max_uses||"")+'" style="width:100%"><div class="mini">0 = بلا حدّ</div></div>'
 +'<div><label>الأولوية</label><input id="pmPriority" type="range" min="1" max="20" value="'+(p.priority||10)+'" style="width:100%"> <b id="pmPriorityVal">'+(p.priority||10)+'</b><div class="mini">الأصغر يُطبَّق أولًا</div></div></div>'
 +'<div style="margin-top:12px"><label>أيام الأسبوع (فارغ = كل الأيام)</label><div>'+DAYS.map(function(d,i){var on=(p.weekdays||[]).indexOf(i)>=0;return '<button type="button" class="pmDayBtn" data-day="'+i+'" style="margin-inline-end:6px;padding:6px 14px;border-radius:999px;border:1px solid #ccc;background:'+(on?'#1b7f4d':'#fff')+';color:'+(on?'#fff':'#333')+'">'+d+'</button>';}).join("")+'</div></div>'
 +'<div style="display:flex;gap:20px;margin-top:12px"><label><input type="checkbox" id="pmStack"'+(p.stackable?" checked":"")+'> يمكن تراكمه مع عروض أخرى</label><label><input type="checkbox" id="pmActive"'+(p.active!==false?" checked":"")+'> العرض مفعَّل</label></div>';
 var m=document.querySelector("#genModal .modal"); if(m){m.style.maxWidth="min(980px,96vw)";m.style.width="min(980px,96vw)";}
 genModal(p.id?"تعديل عرض":"عرض جديد",body,[{label:"حفظ",cls:"btn-green",cb:async function(){
   var kind=$("pmKind").value, vt=$("pmValType").value, val=Number($("pmValue").value||0);
   var payload={name:$("pmName").value.trim(),kind:kind,scope:$("pmScope").value,
     targets:window._pmTargets||[],
     code:$("pmCode").value.trim()||null,priority:Number($("pmPriority").value||10),
     stackable:$("pmStack").checked,active:$("pmActive").checked,
     weekdays:[...document.querySelectorAll(".pmDayBtn.on")].map(function(c){return Number(c.getAttribute("data-day"));}),
     min_invoice:parseMoney($("pmMinInv").value),max_uses:Number($("pmMaxUses").value||0),
     gift_product_id:$("pmGift").value||null,
     hour_from:$("pmHourFrom").value===""?null:Number($("pmHourFrom").value),
     hour_to:$("pmHourTo").value===""?null:Number($("pmHourTo").value),
     starts_at:($("pmStart").value||new Date().toISOString().slice(0,10))+"T00:00:00",
     ends_at:($("pmEnd").value||"2099-12-31")+"T23:59:59"};
   if(vt==="percent")payload.value_bp=Math.round(val*100); else payload.value_amount=parseMoney(String(val));
   if(kind==="bxgy"){payload.buy_milli=Math.round(Number($("pmBuy").value||0)*1000);payload.free_milli=Math.round(Number($("pmFree").value||0)*1000);}
   if(kind==="qty_discount"||kind==="bundle"){payload.min_qty_milli=Math.round(Number($("pmBuy").value||0)*1000);}
   if(kind==="bundle"||kind==="special_price"){payload.bundle_price=parseMoney($("pmFree").value);}
   if(p.id)payload.id=p.id;
   if(!payload.name){toast("اكتب اسم العرض");return false;}
   try{await sbRpc("pos_promo_save",{p_token:S.sbToken,p_payload:payload});await loadPromos();tab="list";renderPromotions();toast("اتحفظ العرض");return true;}
   catch(e){toast("مقدرناش نحفظ: "+(e.message||e));return false;}
 }}]);
 if(p.gift_product_id)$("pmGift").value=p.gift_product_id;
 window._pmTargets=(p.targets||[]).slice();
 function chips(){var box=$("pmTargetChips");if(!box)return;box.innerHTML=window._pmTargets.map(function(t){var pr=(S.products||[]).filter(function(x){return x.id===t;})[0];return '<span class="chip" style="margin-inline-end:6px">'+esc(pr?pr.name:t)+' <a href="#" data-rm="'+esc(t)+'">×</a></span>';}).join("");
  box.querySelectorAll("[data-rm]").forEach(function(a){a.onclick=function(e){e.preventDefault();window._pmTargets=window._pmTargets.filter(function(x){return x!==a.getAttribute("data-rm");});chips();};});}
 chips();
 var ts=$("pmTargetSearch");
 if(ts)ts.oninput=function(){var q=ts.value.trim().toLowerCase();var box=$("pmTargetResults");if(!q){box.innerHTML="";return;}
  var hits=(S.products||[]).filter(function(x){return (x.name||"").toLowerCase().indexOf(q)>=0||String(x.barcode||"").indexOf(q)>=0;}).slice(0,8);
  var catHits=[...new Set((S.products||[]).map(function(x){return x.category;}).filter(Boolean))].filter(function(c){return c.toLowerCase().indexOf(q)>=0;});
  box.innerHTML=hits.map(function(x){return '<button type="button" class="btn-ghost btn-sm" data-add="'+esc(x.id)+'" style="margin:4px">'+esc(x.name)+'</button>';}).join("")+catHits.map(function(c){return '<button type="button" class="btn-ghost btn-sm" data-add="'+esc(c)+'" style="margin:4px">قسم: '+esc(c)+'</button>';}).join("");
  box.querySelectorAll("[data-add]").forEach(function(b){b.onclick=function(){var v=b.getAttribute("data-add");if(window._pmTargets.indexOf(v)<0)window._pmTargets.push(v);chips();};});};
 document.querySelectorAll(".pmDayBtn").forEach(function(b){if((p.weekdays||[]).indexOf(Number(b.getAttribute("data-day")))>=0)b.classList.add("on");
  b.onclick=function(){b.classList.toggle("on");var on=b.classList.contains("on");b.style.background=on?"#1b7f4d":"#fff";b.style.color=on?"#fff":"#333";};});
 function toggleFields(){var k=$("pmKind").value;
  var show=function(id,on){var el=$(id);if(el&&el.parentElement)el.parentElement.style.display=on?"":"none";};
  show("pmValType",["percent","coupon","happy_hour","qty_discount"].indexOf(k)>=0);
  show("pmValue",["percent","coupon","happy_hour","qty_discount"].indexOf(k)>=0);
  show("pmCode",k==="coupon");
  show("pmBuy",["bxgy","qty_discount","bundle"].indexOf(k)>=0);
  show("pmFree",["bxgy","bundle","special_price"].indexOf(k)>=0);
  show("pmGift",k==="free_gift");
  show("pmHourFrom",k==="happy_hour");show("pmHourTo",k==="happy_hour");}
 $("pmKind").onchange=toggleFields;toggleFields();var vtEl=$("pmValType");function valLabel(){var l=$("pmValueLabel");if(l)l.textContent=vtEl.value==="percent"?"القيمة %":"القيمة بالجنيه";}if(vtEl){vtEl.onchange=valLabel;valLabel();}var pr=$("pmPriority");if(pr)pr.oninput=function(){$("pmPriorityVal").textContent=pr.value;};
}
async function renderPromotionsView(){try{await loadPromos();}catch(e){}renderPromotions();}
export { renderPromotionsView };
