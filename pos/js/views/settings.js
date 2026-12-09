import { auditRecord, exportDayCsv, exportFullJson, flushOutbox, isCloud, lastSnapshot, outboxPut, refreshPending, sbRpc, snapshotNow } from "../api.js";
import { requireManager } from "../auth.js";
import { APP_VERSION, S } from "../config.js";
import { dbAll, dbGet, dbPut, idbTx, metaSet } from "../db.js";
import { vatBp, vatMode } from "../money.js";
import { renderPrintPanel } from "../print.js";
import { $, esc, fmtN, genModal, isoDay, makeHash, toast, uid } from "../util.js";
import { renderCart } from "./cart.js";
import { renderShiftChip } from "./shift.js";



/* ------------------- لوحة النسخة الاحتياطية ------------------- */

async function renderBackupPanel(){
  var host = $("view-settings");
  if(!host) return;
  var old = $("backupPanel");
  if(old) old.remove();
  var card = document.createElement("div");
  card.className = "card";
  card.id = "backupPanel";
  card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">نسخة احتياطية</h3>'
    + '<p class="hint-line">الجهاز بيعمل نسخة تلقائية بعد كل فاتورة. النسخة اللي جوه المتصفح بترجع بعد إعادة التحميل، والتصدير بيطلع ملف تحفظه أو تبعته — ده اللي بيفضل لو الجهاز باظ أو بيانات المتصفح اتمسحت.</p>'
    + '<div class="mini" id="bkInfo">—</div>'
    + '<div class="toolbar" style="margin-top:10px">'
    + '<button class="btn-green btn-sm" id="bkDayBtn">تصدير فواتير اليوم (CSV)</button>'
    + '<button class="btn-ghost btn-sm" id="bkAllBtn">تصدير نسخة كاملة (JSON)</button>'
    + '<button class="btn-ghost btn-sm" id="bkNowBtn">نسخة دلوقتي</button>'
    + '</div>';
  host.appendChild(card);
  async function fill(){
    var snap = await lastSnapshot();
    var el = $("bkInfo");
    if(!el) return;
    el.textContent = snap
      ? ("آخر نسخة: "+new Date(snap.at).toLocaleString("ar-EG")+" · فواتير الجهاز: "+fmtN(snap.counts.sales)+" · مستنية: "+fmtN(snap.counts.pending)+" · آخر رقم: "+fmtN(snap.max_invoice_no))
      : "مفيش نسخة محفوظة على الجهاز لحد دلوقتي.";
  }
  await fill();
  var d = $("bkDayBtn"); if(d) d.addEventListener("click", async function(){ var ok = await exportDayCsv(); toast(ok ? "اتصدّر ملف فواتير اليوم" : "التصدير مش متاح في المتصفح ده"); });
  var f = $("bkAllBtn"); if(f) f.addEventListener("click", async function(){ var ok = await exportFullJson(); toast(ok ? "اتصدّرت نسخة كاملة" : "التصدير مش متاح في المتصفح ده"); });
  var n = $("bkNowBtn"); if(n) n.addEventListener("click", async function(){ await snapshotNow(); await fill(); toast("اتعملت نسخة على الجهاز"); });
}

/* ------------------- لوحة الماكينات ------------------- */

async function renderRegistersPanel(){
  var host = $("view-settings");
  if(!host) return;
  var old = $("regPanel");
  if(old) old.remove();
  var card = document.createElement("div");
  card.className = "card";
  card.id = "regPanel";
  card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">الماكينات</h3>'
    + '<p class="hint-line">كل جهاز بيسجّل دخول بياخد ماكينة برقمها، ورقم الفواتير لكل ماكينة في نطاقها (ماكينة 1 من ١٠٠١، ماكينة 2 من ٢٠٠١). الاسم بيظهر في تقرير Z وعلى الإيصال — سمّيها بالاسم اللي بتعرف بيه الكاشير.</p>'
    + '<div id="regList" class="mini">—</div>';
  host.appendChild(card);
  var el = $("regList");
  if(!el) return;
  if(!isCloud()){ el.textContent = "الماكينات بتتسجل في وضع Supabase بس."; return; }
  var r;
  try{ r = await sbRpc("pos_registers_list", { p_token:S.sbToken }); }
  catch(e){ el.textContent = "مش قادر أجيب الماكينات: " + String((e&&e.message)||e); return; }
  var rows = (r && r.registers) || [];
  if(!rows.length){ el.textContent = "مفيش ماكينات مسجلة لسه — أول جهاز بيسجّل دخول بيتعمل له ماكينة."; return; }
  el.innerHTML = rows.map(function(x){
    return '<div class="toolbar" style="margin:6px 0" data-reg="'+esc(x.id)+'">'
      + '<b style="min-width:90px">ماكينة '+fmtN(x.number)+'</b>'
      + '<input type="text" class="regName" value="'+esc(x.name||"")+'" maxlength="40" style="flex:1" />'
      + '<button class="btn-ghost btn-sm regSave">حفظ الاسم</button>'
      + '</div>';
  }).join("");
  el.querySelectorAll(".regSave").forEach(function(b){
    b.addEventListener("click", async function(){
      var wrap = b.closest("[data-reg]");
      if(!wrap) return;
      var nm = wrap.querySelector(".regName").value.trim();
      if(!nm){ toast("اكتب اسم الماكينة"); return; }
      b.disabled = true;
      try{
        await sbRpc("pos_register_rename", { p_token:S.sbToken, p_register_id:wrap.getAttribute("data-reg"), p_name:nm });
        toast("اتحفظ اسم الماكينة");
        await renderRegistersPanel();
      }catch(e){ toast("مش قادر أحفظ: " + String((e&&e.message)||e)); }
      b.disabled = false;
    });
  });
}

/* ===================== الإعدادات ===================== */

function renderSettings(){
  document.querySelectorAll(".tab[data-mode]").forEach(function(b){ b.classList.toggle("active", b.getAttribute("data-mode")===S.mode); });
  $("modeHint").textContent = S.mode==="supabase"
    ? "في وضع Supabase: البيانات بتتكتب محلياً الأول (عشان ما تضيعش لو النت قطع) وبتتزامن مع السيرفر، والعمليات اللي مش متزامنة بتظهر في شريط الحالة فوق."
    : "في الوضع المحلي: كل حاجة في قاعدة بيانات المتصفح على الجهاز ده. مفيش أي بيانات بتخرج من الجهاز.";
  $("sbBox").classList.toggle("hidden", S.mode!=="supabase");
  $("sbUrl").value = S.cfg.sb_url||"";
  $("sbKey").value = S.cfg.sb_key||"";
  var st = S.store;
  $("stName").value = st.name||""; $("stPhone").value = st.phone||""; $("stAddress").value = st.address||"";
  $("stTax").value = st.tax_reg_no||""; $("stRegister").value = st.register_id||"1";
  $("stVat").value = (vatBp()/100); $("stVatMode").value = vatMode(); $("stScale").value = st.scale_mode||"weight";
  $("stQr").value = st.qr_payload||"";
  $("stLoyaltyEarn").value = ((st.loyalty_earn_per||0)/100);
  $("stLoyaltyValue").value = ((st.loyalty_point_value||0)/100);
  $("pinUserId").innerHTML = S.users.map(function(u){ return '<option value="'+esc(u.id)+'">'+esc(u.name)+' — '+(u.role==="manager"?"مدير":"كاشير")+'</option>'; }).join("");
  if($("buildStamp")) $("buildStamp").textContent = "إصدار " + APP_VERSION;
  $("sbStatus").innerHTML = isCloud() ? '<div class="notice ok">مربوط بـ '+esc(S.cfg.sb_url)+'</div>' : "";
  renderPrintPanel();
  renderBackupPanel();
  renderRegistersPanel().catch(function(){});
}

document.querySelectorAll(".tab[data-mode]").forEach(function(b){
  b.addEventListener("click", async function(){
    S.mode = this.getAttribute("data-mode");
    await metaSet("mode", S.mode);
    renderSettings(); await refreshPending();
    if(S.mode==="supabase") flushOutbox(true);
  });
});


$("saveSbBtn").addEventListener("click", async function(){
  S.cfg.sb_url = $("sbUrl").value.trim();
  S.cfg.sb_key = $("sbKey").value.trim();
  await metaSet("cfg", S.cfg);
  $("sbStatus").innerHTML = '<div class="notice">جاري اختبار الاتصال…</div>';
  try {
    var r = await sbRpc("pos_ping", {});
    $("sbStatus").innerHTML = '<div class="notice ok">الاتصال شغال ✓ — دوال الـ RPC موجودة على المشروع.</div>';
    await refreshPending(); flushOutbox(true);
  } catch(e){
    $("sbStatus").innerHTML = '<div class="notice bad">الاتصال فشل: '+esc(e.message||e)+'<br>اتأكد إنك نفّذت ملف supabase-schema.sql على المشروع، وإن الرابط والمفتاح صح.</div>';
  }
});


$("syncNowBtn").addEventListener("click", function(){ flushOutbox(false); });


$("saveStoreBtn").addEventListener("click", async function(){
  var rec = Object.assign({}, S.store, {
    name:$("stName").value.trim()||S.store.name, phone:$("stPhone").value.trim(), address:$("stAddress").value.trim(),
    tax_reg_no:$("stTax").value.trim(), register_id:$("stRegister").value.trim()||"1",
    vat_bp: Math.round((parseFloat($("stVat").value)||0)*100), vat_mode:$("stVatMode").value,
    scale_mode:$("stScale").value, qr_payload:$("stQr").value.trim(),
    loyalty_earn_per: Math.round((parseFloat($("stLoyaltyEarn").value)||0)*100),
    loyalty_point_value: Math.round((parseFloat($("stLoyaltyValue").value)||0)*100)
  });
  await dbPut("stores", rec);
  S.store = rec;
  if(isCloud()) await idbTx(["outbox"],"readwrite", function(t){ outboxPut(t,"store",Object.assign({},rec,{user_name:S.user?S.user.name:""}),rec.id); });
  $("sideStoreName").textContent = rec.name;
  renderCart(); renderShiftChip();
  await refreshPending(); flushOutbox(true);
  toast("اتحفظت بيانات المحل.");
});


$("setPinBtn").addEventListener("click", async function(){
  var id = $("pinUserId").value, pin = $("pinNew").value.trim();
  if(!id) return;
  if(pin.length<4){ toast("الرقم السري لازم ٤ أرقام أو أكتر."); return; }
  var rec = await dbGet("users", id);
  if(!rec) return;
  rec.pin = await makeHash(pin);
  await dbPut("users", rec);
  await idbTx(["audit"],"readwrite", function(t){ auditRecord(t,"login","تعيين رقم سري جديد للمستخدم "+rec.name,"user:"+rec.id); });
  $("pinNew").value="";
  toast("اتغير الرقم السري لـ "+rec.name);
});


$("addUserBtn").addEventListener("click", function(){
  requireManager("إضافة مستخدم — محتاج رقم سر المدير", function(){
    genModal("إضافة مستخدم", '<div class="form-grid">'
      +'<div class="full"><label for="guName">الاسم</label><input id="guName" /></div>'
      +'<div><label for="guRole">الصلاحية</label><select id="guRole"><option value="cashier">كاشير</option><option value="manager">مدير</option></select></div>'
      +'<div><label for="guPin">الرقم السري</label><input id="guPin" type="password" inputmode="numeric" dir="ltr" style="text-align:left" /></div></div>',
      [{ label:"حفظ", cls:"btn-green", cb: async function(){
        var name = $("guName").value.trim(), pin = $("guPin").value.trim(), role = $("guRole").value;
        if(!name || pin.length<4){ toast("الاسم ورقم سري ٤ أرقام على الأقل."); return false; }
        var u = { id:uid(), store_id:S.store.id, name:name, role:role, active:true, pin: await makeHash(pin), created_at:new Date().toISOString() };
        await dbPut("users", u);
        S.users = (await dbAll("users")).filter(function(x){ return x.store_id===S.store.id && x.active!==false; });
        renderSettings();
        toast("اتضاف المستخدم "+name);
        return true;
      }}]);
  });
});


$("backupBtn").addEventListener("click", async function(){
  var data = { store:S.store, exported_at:new Date().toISOString(),
    stores:await dbAll("stores"), users:await dbAll("users"), products:await dbAll("products"),
    sales:await dbAll("sales"), sale_items:await dbAll("sale_items"), shifts:await dbAll("shifts"),
    audit:await dbAll("audit"), counters:await dbAll("counters") };
  var blob = new Blob([JSON.stringify(data, null, 2)], { type:"application/json" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "pos-backup-"+isoDay(new Date())+".json";
  document.body.appendChild(a); a.click(); a.remove();
  toast("اتنزلت النسخة الاحتياطية.");
});


$("schemaBtn").addEventListener("click", function(){
  genModal("كود SQL للمشروع", '<p class="hint-line">افتح ملف <b>supabase-schema.sql</b> اللي جمب الملف ده، وانسخ محتواه في SQL Editor في مشروع Supabase واضغط Run مرة واحدة. الملف فيه كل الجداول وسياسات RLS والدوال (RPC) اللي التطبيق بيستخدمها.</p>'
    +'<p class="hint-line">بعد التنفيذ، ارجع هنا وادخل رابط المشروع ومفتاح anon في «وضع التشغيل» واضغط «حفظ واختبار الاتصال».</p>',
    [{ label:"تمام", cls:"btn-green", cb:function(){ return true; } }]);
});

export { renderSettings };
