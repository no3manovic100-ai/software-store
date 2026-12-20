import { auditRecord, deviceSnapshotGet, deviceSnapshotTake, deviceSnapshots, exportDayCsv, exportFullJson, flushOutbox, isCloud, lastSnapshot, loadCustomers, loadProducts, outboxPut, refreshPending, sbRpc, serverBackupGet, serverBackupRestore, serverBackups, snapshotNow } from "../api.js";
import { requireManager } from "../auth.js";
import { APP_VERSION, S } from "../config.js";
import { dbAll, dbGet, dbPut, idbTx, metaSet, deleteDB } from "../db.js";
import { vatBp, vatMode } from "../money.js";
import { renderPrintPanel } from "../print.js";
import { renderAll } from "../router.js";
import { $, esc, fmtN, genModal, isoDay, makeHash, toast, uid } from "../util.js";
import { renderCart } from "./cart.js";
import { renderShiftChip } from "./shift.js";



/* ------------------- لوحة النسخ الاحتياطية ------------------- */

function _bkSize(n){
  n = Number(n||0);
  if(n >= 1048576) return (n/1048576).toFixed(1)+" م.ب";
  if(n >= 1024) return Math.round(n/1024)+" ك.ب";
  return n+" بايت";
}
function _bkDownload(name, text, mime){
  try{
    var b = new Blob([text], {type:(mime||"application/json")+";charset=utf-8"});
    var a = document.createElement("a");
    a.href = URL.createObjectURL(b); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function(){ try{ URL.revokeObjectURL(a.href); a.remove(); }catch(e){} }, 4000);
    return true;
  }catch(e){ return false; }
}

async function renderBackupPanel(){
  var host = $("view-settings");
  if(!host) return;
  var old = $("backupPanel");
  if(old) old.remove();
  var card = document.createElement("div");
  card.className = "card";
  card.id = "backupPanel";
  card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">النسخ الاحتياطية</h3>'
    + '<p class="hint-line">السيرفر بيعمل نسخة لكل محل مرة كل يوم بعد منتصف الليل من غير ما يكون فيه جهاز مفتوح، وبتفضل ٣٠ يوم. الجهاز كمان بيعمل نسخة كاملة أول ما تفتح المحل في يوم جديد. الاسترجاع بيرجّع بيانات المحل لحالة يوم النسخة، وبيحتاج رقم المدير.</p>'
    + '<div class="mini"><b>نسخ السيرفر</b><div id="bkSrv">…</div></div>'
    + '<div class="mini" style="margin-top:10px"><b>نسخ الجهاز</b><div id="bkDev">…</div></div>'
    + '<div class="toolbar" style="margin-top:10px">'
    + '<button class="btn-ghost btn-sm" id="bkDayBtn">تصدير فواتير اليوم (CSV)</button>'
    + '<button class="btn-ghost btn-sm" id="bkNowBtn">نسخة على الجهاز دلوقتي</button>'
    + '</div>';
  host.appendChild(card);

  var srvEl = $("bkSrv");
  async function fillServer(){
    if(!srvEl) return;
    if(!isCloud()){ srvEl.textContent = "نسخ السيرفر بتشتغل في وضع Supabase بس."; return; }
    var rows;
    try{ rows = await serverBackups(); }
    catch(e){ srvEl.textContent = "مش قادر أجيب نسخ السيرفر: " + String((e&&e.message)||e); return; }
    if(!rows.length){ srvEl.textContent = "مفيش نسخ على السيرفر لسه."; return; }
    srvEl.innerHTML = rows.map(function(b){
      var c = b.row_counts || {};
      return '<div class="toolbar" style="margin:6px 0" data-bk="'+esc(b.id)+'" data-day="'+esc(b.day)+'">'
        + '<b style="min-width:110px">'+esc(b.day)+'</b>'
        + '<span style="flex:1;font-size:12px;opacity:.85">'+_bkSize(b.bytes)+' · فواتير '+fmtN(c.sales||0)+' · أصناف '+fmtN(c.products||0)+' · عملاء '+fmtN(c.customers||0)+'</span>'
        + '<button class="btn-ghost btn-sm bkDl">تنزيل</button>'
        + '<button class="btn-ghost btn-sm bkRs">استرجاع</button>'
        + '</div>';
    }).join("");
    srvEl.querySelectorAll(".bkDl").forEach(function(btn){
      btn.addEventListener("click", function(){
        var wrap = btn.closest("[data-bk]"); if(!wrap) return;
        requireManager("تنزيل نسخة احتياطية من السيرفر — محتاج رقم سر المدير", async function(){
        btn.disabled = true;
        try{
          var payload = await serverBackupGet(wrap.getAttribute("data-bk"));
          if(!payload) throw new Error("النسخة مش موجودة");
          _bkDownload("pos-server-backup-"+wrap.getAttribute("data-day")+".json", JSON.stringify(payload,null,1));
          toast("اتنزلت النسخة");
        }catch(e){ toast("مش قادر أنزّل: " + String((e&&e.message)||e)); }
        btn.disabled = false;
        }, true);
      });
    });
    srvEl.querySelectorAll(".bkRs").forEach(function(btn){
      btn.addEventListener("click", function(){
        var wrap = btn.closest("[data-bk]"); if(!wrap) return;
        var id = wrap.getAttribute("data-bk"), day = wrap.getAttribute("data-day");
        genModal("استرجاع نسخة " + day,
          '<p>الاسترجاع بيرجّع بيانات المحل لحالة يوم <b>'+esc(day)+'</b>. أي فواتير أو تعديلات اتعملت بعده بتتشال.</p>'
          + '<label class="fld">رقم المدير السري<input type="password" id="bkPin" inputmode="numeric" autocomplete="off" /></label>'
          + '<label class="fld">اكتب كلمة «استرجاع» للتأكيد<input type="text" id="bkConfirm" autocomplete="off" /></label>',
          [{ label:"استرجع", cls:"btn-green", cb: async function(){
              var pin = ($("bkPin")||{}).value || "";
              var word = (($("bkConfirm")||{}).value || "").trim();
              if(!pin){ toast("اكتب رقم المدير"); return false; }
              if(word !== "استرجاع"){ toast("اكتب كلمة «استرجاع» زي ما هي للتأكيد"); return false; }
              try{ await serverBackupRestore(id, pin.trim()); }
              catch(e){ toast("الاسترجاع فشل: " + String((e&&e.message)||e)); return false; }
              toast("اترجعت نسخة " + day);
              try{ await loadProducts(); }catch(e){}
              try{ await loadCustomers(); }catch(e){}
              try{ renderAll(); }catch(e){}
              try{ await fillServer(); }catch(e){}
              return true;
            } }]);
      });
    });
  }

  var devEl = $("bkDev");
  async function fillDevice(){
    if(!devEl) return;
    var rows;
    try{ rows = await deviceSnapshots(); }catch(e){ devEl.textContent = "مش قادر أقرأ نسخ الجهاز."; return; }
    if(!rows.length){ devEl.textContent = "مفيش نسخة على الجهاز لسه — بتتعمل أول ما تفتح المحل في يوم جديد."; return; }
    devEl.innerHTML = rows.map(function(b){
      var c = b.counts || {};
      return '<div class="toolbar" style="margin:6px 0" data-dev="'+esc(b.day)+'">'
        + '<b style="min-width:110px">'+esc(b.day)+'</b>'
        + '<span style="flex:1;font-size:12px;opacity:.85">'+_bkSize(b.bytes)+' · فواتير '+fmtN(c.sales||0)+' · أصناف '+fmtN(c.products||0)+'</span>'
        + '<button class="btn-ghost btn-sm devDl">تنزيل</button>'
        + '</div>';
    }).join("");
    devEl.querySelectorAll(".devDl").forEach(function(btn){
      btn.addEventListener("click", function(){
        var wrap = btn.closest("[data-dev]"); if(!wrap) return;
        requireManager("تنزيل نسخة احتياطية من الجهاز — محتاج رقم سر المدير", async function(){
        btn.disabled = true;
        try{
          var d = await deviceSnapshotGet(wrap.getAttribute("data-dev"));
          if(!d) throw new Error("النسخة مش موجودة");
          _bkDownload("pos-device-backup-"+wrap.getAttribute("data-dev")+".json", JSON.stringify(d,null,1));
          toast("اتنزلت نسخة الجهاز");
        }catch(e){ toast("مش قادر أنزّل: " + String((e&&e.message)||e)); }
        btn.disabled = false;
        }, true);
      });
    });
  }

  await fillServer();
  await fillDevice();
  var d = $("bkDayBtn"); if(d) d.addEventListener("click", function(){
    requireManager("تصدير فواتير اليوم — محتاج رقم سر المدير", async function(){
      var ok = await exportDayCsv(); toast(ok ? "اتصدّر ملف فواتير اليوم" : "التصدير مش متاح في المتصفح ده");
    }, true);
  });
  var n = $("bkNowBtn"); if(n) n.addEventListener("click", async function(){
    n.disabled = true;
    var r = await deviceSnapshotTake();
    n.disabled = false;
    toast(r ? "اتعملت نسخة على الجهاز" : "مش قادر أعمل نسخة على الجهاز");
    await fillDevice();
  });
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
    /* زر Supabase هنا كان بيبدّل لوضع السوبر ماركت القديم (pos_) وبيكسر الدخول؛
       مزامنة الملابس cl_ شغالة أصلاً من cloud.js في الوضع المحلي */
    S.mode = "local";
    await metaSet("mode", "local");
    renderSettings(); await refreshPending();
    toast("المزامنة مع Supabase شغالة أصلاً في الوضع ده (cl_) — مفيش تبديل مطلوب");
  });
});


/* حذف المحل وإعادة التهيئة — بيمسح قاعدة البيانات المحلية بالكامل */
(function(){
  var btn = document.getElementById("wipeStoreBtn");
  if(!btn) return;
  btn.addEventListener("click", function(){
    requireManager("حذف المحل وإعادة التهيئة — محتاج رقم سر المدير", async function(){
    var w = window.prompt("ده هيمسح كل بيانات المحل على الجهاز ده ومفيش رجوع.\nاكتب كلمة: حذف");
    if(w === null) return;
    if(String(w).trim() !== "حذف"){ toast("مفيش حذف — الكلمة المكتوبة مش «حذف»."); return; }
    if(!window.confirm("تأكيد أخير: مسح كل بيانات المحل والرجوع لشاشة التهيئة؟")) return;
    btn.disabled = true; btn.textContent = "جاري الحذف…";
    try{
      await deleteDB();
      try{ localStorage.clear(); }catch(e){}
      try{ sessionStorage.clear(); }catch(e){}
      try{
        if(navigator.serviceWorker && navigator.serviceWorker.getRegistrations){
          var rs = await navigator.serviceWorker.getRegistrations();
          for(var i=0;i<rs.length;i++){ try{ await rs[i].unregister(); }catch(e){} }
        }
      }catch(e){}
      try{ if(window.caches){ var ks = await caches.keys(); for(var j=0;j<ks.length;j++){ try{ await caches.delete(ks[j]); }catch(e){} } } }catch(e){}
      location.replace(location.pathname + "?fresh=" + Date.now());
    }catch(err){
      btn.disabled = false; btn.textContent = "حذف المحل وإعادة التهيئة";
      toast("مقدرناش نمسح البيانات: " + (err.message||err));
    }
    }, true);
  });
})();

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


$("setPinBtn").addEventListener("click", function(){
  var id = $("pinUserId").value, pin = $("pinNew").value.trim();
  if(!id) return;
  if(pin.length<4){ toast("الرقم السري لازم ٤ أرقام أو أكتر."); return; }
  requireManager("تعيين رقم سري جديد لمستخدم — محتاج رقم سر المدير", async function(){
    var rec = await dbGet("users", id);
    if(!rec){ toast("المستخدم مش موجود على الجهاز ده."); return; }
    if(isCloud()){
      /* السيرفر الأول: لو رفض، الرقم المحلي ما يتغيرش ويبقى مختلف عن السيرفر */
      try{ await sbRpc("pos_user_reset_pin", { p_token:S.sbToken, p_user_id:id, p_pin:pin }); }
      catch(e){ toast("السيرفر رفض تغيير الرقم السري: " + (e.message||e)); return; }
    }
    rec.pin = await makeHash(pin);
    await dbPut("users", rec);
    await idbTx(["audit"],"readwrite", function(t){ auditRecord(t,"login","تعيين رقم سري جديد للمستخدم "+rec.name,"user:"+rec.id); });
    $("pinNew").value="";
    toast("اتغير الرقم السري لـ "+rec.name);
  }, true);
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
  }, true);
});


$("backupBtn").addEventListener("click", function(){
  requireManager("تنزيل نسخة احتياطية كاملة — محتاج رقم سر المدير", async function(){
  function strip(rows, keys){ return (rows||[]).map(function(r){ var c = Object.assign({}, r); keys.forEach(function(k){ delete c[k]; }); return c; }); }
  var storeSafe = Object.assign({}, S.store); delete storeSafe.pass;
  var data = { store:storeSafe, exported_at:new Date().toISOString(),
    stores:strip(await dbAll("stores"), ["pass"]), users:strip(await dbAll("users"), ["pin"]), products:await dbAll("products"),
    sales:await dbAll("sales"), sale_items:await dbAll("sale_items"), shifts:await dbAll("shifts"),
    audit:await dbAll("audit"), counters:await dbAll("counters") };
  var blob = new Blob([JSON.stringify(data, null, 2)], { type:"application/json" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "pos-backup-"+isoDay(new Date())+".json";
  document.body.appendChild(a); a.click(); a.remove();
  toast("اتنزلت النسخة الاحتياطية.");
  }, true);
});


$("schemaBtn").addEventListener("click", function(){
  genModal("كود SQL للمشروع", '<p class="hint-line">افتح ملف <b>supabase-schema.sql</b> اللي جمب الملف ده، وانسخ محتواه في SQL Editor في مشروع Supabase واضغط Run مرة واحدة. الملف فيه كل الجداول وسياسات RLS والدوال (RPC) اللي التطبيق بيستخدمها.</p>'
    +'<p class="hint-line">بعد التنفيذ، ارجع هنا وادخل رابط المشروع ومفتاح anon في «وضع التشغيل» واضغط «حفظ واختبار الاتصال».</p>',
    [{ label:"تمام", cls:"btn-green", cb:function(){ return true; } }]);
});

export { renderSettings };
