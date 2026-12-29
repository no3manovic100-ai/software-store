import { S, featureOn, featuresKnown } from "./config.js";
import { dbAll, dbDel, dbGet, dbPut, idbTx, metaGet, metaSet } from "./db.js";
import { renderAll } from "./router.js";
import { $, esc, fmtN, toast, uid, csvCell } from "./util.js";


/* ------------------------- Supabase (REST) ------------------------- */

function isNetworkError(e){
  return /Failed to fetch|NetworkError|Load failed|fetch failed|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|network|انتهت مهلة الاتصال/i.test(String((e && e.message) || e));
}

function sbConfigured(){ return !!(S.cfg.sb_url && S.cfg.sb_key); }

/* سقف زمني لأي حاجة بتستنى الشبكة — مفيش انتظار مفتوح يعلّق الشاشة */
function withTimeout(p, ms){
  return new Promise(function(resolve, reject){
    var done = false;
    var t = setTimeout(function(){ if(!done){ done = true; reject(new Error("انتهت مهلة الاتصال بالسيرفر")); } }, ms || 8000);
    Promise.resolve(p).then(
      function(v){ if(!done){ done = true; clearTimeout(t); resolve(v); } },
      function(e){ if(!done){ done = true; clearTimeout(t); reject(e); } }
    );
  });
}

async function sbRpc(name, body, opts){
  if(!sbConfigured()) throw new Error("إعدادات Supabase مش مكتملة.");
  var url = String(S.cfg.sb_url).replace(/\/+$/,"") + "/rest/v1/rpc/" + name;
  var ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
  var limit = (opts && opts.timeout) || 12000;
  var timer = setTimeout(function(){ try{ if(ctrl) ctrl.abort(); }catch(e){ console.warn("[api:sbRpc:abort-timeout]", e); } }, limit);
  var res;
  try {
    res = await fetch(url, {
      method:"POST",
      headers:{ "apikey":S.cfg.sb_key, "Authorization":"Bearer "+S.cfg.sb_key, "Content-Type":"application/json" },
      body: JSON.stringify(body||{}),
      signal: ctrl ? ctrl.signal : undefined
    });
  } catch(e){
    clearTimeout(timer);
    throw new Error("انتهت مهلة الاتصال بالسيرفر");
  }
  clearTimeout(timer);
  var text = await res.text();
  if(!res.ok){
    var msg = text;
    try { var j = JSON.parse(text); msg = j.message || j.error_description || j.error || text; } catch(e){ console.warn("[api:sbRpc:parse-error-body]", e); }
    throw new Error(msg || ("HTTP "+res.status));
  }
  try { var _j = JSON.parse(text);
    if(_j && _j.ok === false && _j.error) throw new Error(_j.error);
    return _j;
  } catch(e){ if(e && e.message && !/JSON|Unexpected/.test(e.message)) throw e; return null; }
}


/* ------------------------- سجل التعديلات ------------------------- */

function auditRecord(t, action, details, ref){
  t.objectStore("audit").put({
    id: uid(), store_id:S.store.id, at:new Date().toISOString(),
    user_id:S.user?S.user.id:null, user_name:S.user?S.user.name:"—",
    action:action, details:details||"", ref:ref||""
  });
}


/* ------------------------- طابور المزامنة ------------------------- */

function outboxPut(t, kind, payload, refId){
  t.objectStore("outbox").put({
    id: uid(), kind:kind, payload:payload, ref_id:refId||null,
    created_at:new Date().toISOString(), tries:0, error:null
  });
}

async function pendingCount(){ var rows = await dbAll("outbox"); return rows.filter(function(r){ return !r.discarded_at; }).length; }

var _blockRetryAt = 0;

/* وضع التشغيل الفعلي اللي شايفه صاحب المحل:
   sync = متصل ومتزامن، syncing = متصل ولسه فيه عمليات بتتبعت،
   local-offline = مفيش نت/سيرفر مش بيرد فشغال محلي لحد ما يرجع،
   local-manual = المزامنة موقوفة يدويًا من الإعدادات،
   local-only = المحل نفسه محلي من غير سيرفر أصلًا */
function effectiveMode(){
  if(S.mode!=="supabase" || !sbConfigured()) return "local-only";
  if(S.syncPaused) return "local-manual";
  if(!navigator.onLine || S.online===false) return "local-offline";
  if((S.pending||0) > 0) return "syncing";
  return "sync";
}
function announceMode(){
  try{ window.dispatchEvent(new CustomEvent("pos-sync-mode", { detail:{ mode:effectiveMode(), pending:S.pending||0 } })); }catch(e){}
}
/* فحص اتصال حقيقي بالسيرفر (مش مجرد وجود شبكة): بيحدد الوضع تلقائيًا عند الفتح */
async function probeConnection(){
  if(S.mode!=="supabase" || !sbConfigured()){ announceMode(); return false; }
  if(!navigator.onLine){ S.online=false; await refreshPending(); return false; }
  try{
    await sbRpc("pos_ping", {}, { timeout:5000 });
    S.online = true;
  }catch(e){
    if(isNetworkError(e)) S.online = false;
  }
  await refreshPending();
  return S.online !== false;
}


function setSyncChip(chip,state,label){
  var slash=state==="local"?'<line x1="3" y1="21" x2="21" y2="3" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>':"";
  chip.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 18h10a4.5 4.5 0 0 0 .9-8.9A6 6 0 0 0 6.2 10 4 4 0 0 0 7 18Z" fill="currentColor" opacity="'+(state==="local"?"0.35":"1")+'"/>'+slash+'</svg><span>'+label+'</span>';
  chip.className="chip sync-"+state;
  chip.title=label;
}
async function refreshPending(){
  S.pending = await pendingCount();
  var chip = $("syncChip");
  if(S.mode!=="supabase"){ setSyncChip(chip,"local","محلي"); announceMode(); return; }
  if(S.syncPaused){ setSyncChip(chip,S.pending>0?"pending":"local",S.pending>0?"عمليات معلقة · "+fmtN(S.pending):"محلي"); try{ await renderSyncBanner(); }catch(e){} announceMode(); return; }
  /* فاضل كام رقم فاتورة على الماكينة دي — بنوريه في البادج لو قرب يخلص */
  var bl = null; try{ bl = await blockLeft(); }catch(e){ console.warn("[api:refreshPending:block-left]", e); }
  var lowTxt = (bl === null || bl > 10) ? "" : (bl <= 0 ? " · أرقام الفواتير خلصت" : " · فاضل "+fmtN(bl)+" رقم فاتورة");
  if(!S.online){ setSyncChip(chip,S.pending>0?"pending":"local",S.pending>0?"عمليات معلقة · "+fmtN(S.pending):"محلي"); try{ await renderSyncBanner(); }catch(e){ console.warn("[api:refreshPending:sync-banner-offline]", e); } announceMode(); return; }
  if(S.pending>0){
    if(!S.sbToken){ setSyncChip(chip,"pending","عمليات معلقة · "+fmtN(S.pending)); }
    else { setSyncChip(chip,"pending","عمليات معلقة · "+fmtN(S.pending)); }
  }
  else { setSyncChip(chip,"ok","متزامن"); }
  if(lowTxt){ chip.title += lowTxt; }
  try{ await renderSyncBanner(); }catch(e){ console.warn("[api:refreshPending:sync-banner]", e); }
  announceMode();
}

/* شريط ظاهر دايمًا لما تبقى فيه فاتورة ما وصلتش للسيرفر — عشان تظهر للكاشير مش تتخبى */
async function renderSyncBanner(){
  var box = $("syncBanner"); if(!box) return;
  var rows = (await dbAll("outbox")).filter(function(r){ return !!r.error && !r.discarded_at; });
  var warn = "";
  var wipeHtml = "";
  try{ var _w = await wipedCheck(); if(_w && _w.wiped){ wipeHtml = '<div class="notice" style="border-color:var(--red);margin-bottom:8px"><b style="color:var(--red)">بيانات الجهاز شكلها اتمسحت</b><div class="mini" style="margin-top:6px">مفيش عمليات مستنية، وفواتير الجهاز أقل من آخر نسخة محفوظة ('+fmtN(_w.snap_sales)+' فاتورة، آخر رقم '+fmtN(_w.snap_max)+'). صدّر نسخة قبل أي شغل جديد.</div><div style="margin-top:8px"><button type="button" class="btn-green btn-sm" id="bkExportBtn">صدّر فواتير اليوم</button> <button type="button" class="btn-ghost btn-sm" id="bkResetBtn">فواتيري سليمة على السيرفر — حدّث النسخة المحفوظة</button></div></div>'; } }catch(e){ console.error("[api:renderSyncBanner:wiped-check]", e); }
  try{
    var left = await blockLeft();
    if(left !== null && left <= 0){
      warn = '<div class="mini" style="margin-top:6px;color:var(--red)">أرقام فواتير الماكينة دي خلصت أو العدّاد خرج بره البلوك — جدّد الأرقام من السيرفر.'+(S.invoiceBlockError ? ' ('+esc(S.invoiceBlockError)+')' : '')+'</div>';
      if(S.online && S.sbToken && Date.now()-_blockRetryAt > 30000){
        _blockRetryAt = Date.now();
        ensureInvoiceBlock(true).then(function(){ refreshPending(); }).catch(function(e){ console.warn("[api:renderSyncBanner:block-autofix]", e); });
      }
    }
    else if(left !== null && left <= 10) warn = '<div class="mini" style="margin-top:6px;color:var(--red)">فاضل '+fmtN(left)+' رقم فاتورة بس على الماكينة دي — وصّل النت عشان تاخد أرقام جديدة.</div>';
  }catch(e){ console.warn("[api:renderSyncBanner:block-left]", e); }
  if(!rows.length && !warn && !wipeHtml){ box.classList.add("hidden"); box.innerHTML = ""; return; }
  box.classList.remove("hidden");
  var btn = '<div style="margin-top:8px"><button type="button" class="btn-ghost btn-sm" id="syncBannerOpen">افتح شاشة المزامنة</button>'
    + (warn ? ' <button type="button" class="btn-green btn-sm" id="syncBannerBlockBtn">جدّد أرقام الفواتير</button>' : '') + '</div>';
  var html = "";
  if(rows.length){
    html = '<div class="notice" style="border-color:var(--red)">'
      + '<b style="color:var(--red)">'+fmtN(rows.length)+' عملية ما وصلتش للسيرفر</b>'
      + rows.slice(0,5).map(function(r){
          var amt = (r.payload && r.payload.total) ? (r.payload.total/100).toFixed(2)+" ج" : "";
          var inv = (r.payload && r.payload.invoice_no) ? 'فاتورة رقم '+r.payload.invoice_no+' — ' : '';
          return '<div class="mini" style="margin-top:6px">'+esc(inv)+(amt?esc(amt)+' · ':'')+esc((r.error||"").slice(0,100))+'</div>';
        }).join("")
      + '<div class="mini" style="margin-top:6px">الفاتورة دي مش على السيرفر — متلاقيهاش في تقارير المحل لحد ما تتحل.</div>'
      + warn + btn + '</div>';
  } else {
    html = '<div class="notice" style="border-color:var(--red)">'+warn+btn+'</div>';
  }
  box.innerHTML = wipeHtml + html;
  var _be = $("bkExportBtn");
  if(_be) _be.addEventListener("click", function(){ exportDayCsv(); });
  /* بعد إعادة ترقيم الفواتير على السيرفر، النسخة المحفوظة القديمة فيها آخر رقم
     كبير (زي 9008) والجهاز أرقامه بقت صغيرة، فالفحص بيفتكر البيانات اتمسحت.
     الزرار ده بيحدّث خط الأساس بعد ما صاحب المحل يتأكد إن فواتيره على السيرفر سليمة. */
  var _br = $("bkResetBtn");
  if(_br) _br.addEventListener("click", async function(){
    _br.disabled = true; _br.textContent = "جاري التحديث…";
    await snapshotNow();
    await refreshPending();
    toast("اتحدّثت النسخة المحفوظة على الجهاز — التحذير مش هيظهر تاني طول ما فواتير الجهاز بتزيد.");
  });
  var b = $("syncBannerOpen");
  if(b) b.addEventListener("click", function(){ var c = $("syncChip"); if(c) c.click(); });
  var bb = $("syncBannerBlockBtn");
  if(bb) bb.addEventListener("click", async function(){
    bb.disabled = true; bb.textContent = "جاري تجديد الأرقام…";
    var row = await ensureInvoiceBlock(true);
    await refreshPending();
    if(row && Number(row.next) <= Number(row.block_end)) toast("اتجددت أرقام الفواتير — فاضل "+fmtN(Number(row.block_end)-Number(row.next)+1)+" رقم على الماكينة دي.");
    else toast(S.invoiceBlockError || "تجديد أرقام الفواتير ما نفعش — جرّب تاني وانت موصّل النت.");
  });
}

var syncing = false;

/* إصلاح الوردية: وردية مفتوحة على الجهاز ولسه مش متأكد إنها وصلت السيرفر
   → نضمن لها صف في الطابور، ولو الصف موجود ومتعطّل نعيد تشغيله */
async function repairShift(){
  try{
    if(!S.shift || !S.shift.id || S.shift.status!=="open") return;
    if(S.shift.synced) return;
    var rows = await dbAll("outbox");
    var hit = rows.filter(function(r){ return r.kind==="shift_open" && (r.ref_id===S.shift.id || (r.payload && r.payload.id===S.shift.id)); })[0];
    if(hit){
      if(hit.tries || hit.blocked || hit.error || hit.waiting){
        hit.tries = 0; hit.blocked = false; hit.error = null; hit.waiting = null;
        await dbPut("outbox", hit);
      }
      return;
    }
    await dbPut("outbox", { id:uid(), kind:"shift_open", payload:S.shift, ref_id:S.shift.id,
      created_at:new Date().toISOString(), tries:0, error:null });
  }catch(e){ console.error("[api:repairShift:queue-shift-open]", e); }
}

/* بعد شغل أوفلاين مفيش توكن — بنجدّده من كلمة السر والرقم السري اللي في الذاكرة
   بدل ما نستنى المستخدم يدخل تاني. لو مش موجودين، الطابور يستنى. */
async function restoreToken(){
  if(S.sbToken) return true;
  if(S.mode!=="supabase" || !sbConfigured() || !S.store) return false;
  try {
    if(!S.offlinePass) return false;
    var r = await sbRpc("pos_store_login", { p_code:S.store.code, p_password:S.offlinePass });
    if(!r || !r.token) return false;
    S.sbToken = r.token;
    if(S.user && S.offlinePin){
      try {
        var u = await sbRpc("pos_user_login", { p_token:S.sbToken, p_user_id:S.user.id, p_pin:S.offlinePin });
        if(u && u.token) S.sbToken = u.token;
      } catch(e){ console.warn("[api:restoreToken:user-login-fallback-store-token]", e); /* بنكمل بتوكن المحل: بيسمح بالبيع والمزامنة */ }
    }
    S.cfg.sb_token = S.sbToken;
    await metaSet("cfg", S.cfg);
    S.offlineLogin = false;
    return true;
  } catch(e){ return false; }
}


/* ---- موافقة المدير وقت المزامنة ---- */
var approvalAsker = null;
var approvalPrompt = null;

function needsApproval(row){ return row.kind==="return" || row.kind==="exchange" || row.kind==="void"
  || (row.kind==="sale" && /موافقة/i.test(row.error||"")); }

/* معرّف ثابت للجهاز — بيمنع جهازين يبيعوا على نفس الماكينة في نفس الوقت */
function deviceId(){
  try{
    var k = "pos_device_id", v = localStorage.getItem(k);
    if(!v){ v = "d" + Math.random().toString(36).slice(2,10) + Date.now().toString(36); localStorage.setItem(k, v); }
    return v;
  }catch(e){ return "d-unknown"; }
}

/* معرّف النافذة (التاب) — بيعيش مع النافذة وبيفضل بعد الريفريش، وبيمنع تاب تاني على نفس المتصفح */
function instanceId(){
  try{
    var k = "pos_instance_id", v = sessionStorage.getItem(k);
    if(!v){ v = "t" + Math.random().toString(36).slice(2,8) + Date.now().toString(36); sessionStorage.setItem(k, v); }
    return v;
  }catch(e){ return "t-unknown"; }
}

/* بنسجّل إن الجهاز ده هو اللي شغّال على الماكينة — السيرفر بيرفض لو جهاز تاني شغّال عليها */
/* دخلنا على ماكينة خلاص في الجلسة دي (نفس تحميل الصفحة): تبديل
   المستخدم أو إعادة startSession ما يعرضش المنتقي تاني ولا يحظر —
   الماكينة بتفضل زي ما هي والمطالبة بتنتقل لجلسة المستخدم الجديد
   على نفس الجهاز بصمت. */
var _machineEntered = false;
function resetMachineEntry(){ _machineEntered = false; }

async function claimRegister(){
  try{
    if(!isCloud() || !S.sbToken || !S.store) return null;
    return await sbRpc("pos_register_claim", {p_token:S.sbToken, p_register_id:String(S.store.register_id||"1"), p_device_id:deviceId(), p_instance_id:instanceId()});
  }catch(e){
    var _m = String((e&&e.message)||e);
    /* مطالبة قديمة من نفس الجهاز (تاب تاني/جلسة قبل تبديل المستخدم):
       ما تحظرش ولا تعرض منتقي — بنكمل على نفس الماكينة بصمت.
       الحظر الحقيقي لجهاز تاني بس. */
    if(/نافذة تانية على نفس الجهاز/.test(_m)) return { ok:true, same_device:true };
    /* الشبكة قطعت أو السيرفر ما ردّش: البيع بيكمل على الجهاز والصف بيتطاب في الطابور،
       والسيرفر هيقول رأيه وقت المزامنة. الرفض الحقيقي من السيرفر هو اللي بيوقف البيع. */
    if(isNetworkError(e) || /انتهت مهلة الاتصال/.test(_m)){ S.online = false; return null; }
    return {error:_m};
  }
}

/* ماكينة الجهاز: الجهاز بيشتغل على ماكينة مُعدّة في الإعدادات بس —
   مفيش إنشاء ماكينات تلقائي. لو مفيش ماكينة متاحة بيرجع error واضح. */
async function deviceRegister(){
  try{
    if(!isCloud() || !S.sbToken || !S.store) return null;
    var r = await sbRpc("pos_device_register", { p_token:S.sbToken, p_device_id:deviceId() });
    if(r && r.number){ S.register = { id:r.id, number:r.number, name:r.name }; return S.register; }
    if(r && r.error) return { error:r.error, message:r.message || "" };
    return null;
  }catch(e){
    if(isNetworkError(e) || /انتهت مهلة/.test(String((e&&e.message)||e))) return null; /* أوفلاين: نكمل بالماكينة المحفوظة */
    return { error:"rpc", message:String((e&&e.message)||e) };
  }
}

async function machinesList(){
  try{
    var r = await sbRpc("pos_machines_list", { p_token:S.sbToken, p_device_id:deviceId() });
    return (r && r.machines) || [];
  }catch(e){ return null; }
}

async function chooseMachine(number){
  var r = await sbRpc("pos_device_choose", { p_token:S.sbToken, p_device_id:deviceId(), p_number:Number(number) });
  if(r && r.number){ S.register = { id:r.id, number:r.number, name:r.name }; if(S.store) S.store.register_id = String(r.number); }
  return r;
}

/* نموذج اختيار الماكينة عند الدخول (دالة نقية للاختبار):
   الماكينات الشغالة بس، مرتبة بالرقم. الحالة: فاضية / مفتوحة على الجهاز ده /
   مفتوحة في مكان تاني (مش قابلة للاختيار). الاختيار المبدئي أول ماكينة
   فاضية بالترتيب — حتى لو الجهاز مربوط قبل كده بماكينة تانية. */
function machinePickerModel(machines){
  var rows = (machines || []).filter(function(m){ return m && m.active; })
    .slice().sort(function(a,b){ return Number(a.number) - Number(b.number); })
    .map(function(m){
      var status = m.open_live ? (m.is_mine ? "mine-open" : "elsewhere") : "free";
      return { number:Number(m.number), name:m.name || "", status:status, selectable:status !== "elsewhere" };
    });
  var firstFree = rows.filter(function(r){ return r.status === "free"; })[0];
  var mineOpen = rows.filter(function(r){ return r.status === "mine-open"; })[0];
  return {
    rows: rows,
    preselect: firstFree ? firstFree.number : (mineOpen ? mineOpen.number : null),
    /* مفتوحة على الجهاز ده أصلاً (نفس الجهاز/تبديل مستخدم): دخول صامت
       من غير منتقي. ماكينة واحدة فاضية: دخول مباشر زي ما كان. */
    direct: mineOpen ? mineOpen.number
      : (rows.length === 1 && rows[0].status === "free") ? rows[0].number : null
  };
}

/* تثبيت الجهاز على ماكينة مختارة وبعدها المطالبة بيها (claim) */
function savedMachineNumber(){
  try{ var v=localStorage.getItem("rpos_machine_"+(S.store&&S.store.id||"")); return v?Number(v):null; }catch(e){ return null; }
}
async function enterMachine(number){
  var r = await chooseMachine(number);
  if(!r || !r.number) throw new Error((r && (r.message || r.error)) || "مش قادر أربط الجهاز بالماكينة دي");
  var cl = await claimRegister();
  if(cl && cl.error) throw new Error(cl.error);
  _machineEntered = true;
  try{ localStorage.setItem("rpos_machine_"+(S.store&&S.store.id||""), String(number)); }catch(e){}
  return r;
}

/* اختيار الماكينة عند الدخول: بنعرض الماكينات الشغالة بالترتيب وحالتها،
   وأول ماكينة فاضية مختارة مبدئياً. ماكينة واحدة فاضية = دخول مباشر.
   أوفلاين أو القائمة مش متاحة = بنكمل بالماكينة المحفوظة من غير حظر. */
async function pickMachineAtEntry(){
  if(!isCloud() || !S.sbToken || !S.store) return null;
  /* جلسة شغالة أصلاً (تبديل مستخدم على نفس الجهاز): نفس الماكينة،
     مطالبة صامتة بتنقلها لجلسة المستخدم الجديد، من غير منتقي ولا حظر */
  if(_machineEntered){
    var clS = await withTimeout(claimRegister(), 6000).catch(function(){ return null; });
    if(clS && clS.error && !/نافذة تانية على نفس الجهاز/.test(clS.error)) console.warn("[api:pickMachineAtEntry:reclaim]", clS.error);
    return S.register || null;
  }
  var machines = await withTimeout(machinesList(), 6000).catch(function(){ return null; });
  if(machines === null) return null; /* أوفلاين/تحديث القاعدة لسة: الماكينة المحفوظة تكمل */
  if(!machines.length){
    /* محل من غير أي ماكينة: deviceRegister بيعمل ماكينة 1 بس، أو بيرجع error واضح */
    var reg = await withTimeout(deviceRegister(), 6000).catch(function(){ return null; });
    if(reg && reg.error){ showMachineBlocked(reg.message || "مفيش ماكينة متاحة للجهاز ده — ضيف ماكينة من الإعدادات."); return reg; }
    if(reg && S.store){
      S.store.register_id = String(reg.number);
      var cl0 = await withTimeout(claimRegister(), 6000).catch(function(){ return null; });
      if(cl0 && cl0.error) showMachineBlocked(cl0.error);
    }
    return reg;
  }
  /* باقة بماكينة واحدة: أول ماكينة بس هي المتاحة، والباقي مقفول */
  if(featuresKnown() && !featureOn("multi_machine") && machines.length > 1){
    var firstNum = Math.min.apply(null, machines.map(function(m){ return Number(m.number); }));
    machines = machines.filter(function(m){ return Number(m.number) === firstNum; });
  }
  var model = machinePickerModel(machines);
  /* نفس الجهاز بعد ريفريش: الماكينة اللي اختارها قبل كده محفوظة على
     الجهاز، فلو لسه فاضية أو مفتوحة عليه يدخل عليها على طول من غير
     منتقي. المنتقي بيظهر أول مرة بس، أو لو ماكينته اتاخدت في مكان تاني. */
  var savedNum = savedMachineNumber();
  var savedRow = savedNum!==null ? model.rows.filter(function(r){return r.number===savedNum;})[0] : null;
  if(savedRow && savedRow.selectable && model.direct===null) model.direct = savedRow.number;
  if(savedRow && savedRow.selectable) model.preselect = savedRow.number;
  if(!model.rows.length){ showMachineBlocked("كل الماكينات متوقفة — شغّل ماكينة من الإعدادات الأول."); return { error:"no_active_machine" }; }
  if(model.direct !== null){
    try { return await enterMachine(model.direct); }
    catch(e){ showMachineBlocked(String((e && e.message) || e)); return { error:"claim", message:String((e && e.message) || e) }; }
  }
  return new Promise(function(resolve){
    var selected = model.preselect;
    function render(note){
      var old = document.getElementById("machinePicker"); if(old) old.remove();
      var ov = document.createElement("div");
      ov.id = "machinePicker"; ov.className = "machine-blocked"; ov.setAttribute("role","dialog");
      ov.setAttribute("aria-label","اختيار الماكينة");
      var labels = { "free":"فاضية", "mine-open":"مفتوحة على الجهاز ده", "elsewhere":"مفتوحة في مكان تاني" };
      ov.innerHTML = '<div class="machine-blocked-card">'
        + '<div class="machine-blocked-icon">🖥️</div>'
        + '<h2>اختار الماكينة</h2>'
        + '<p class="mini">أول ماكينة فاضية بالترتيب مختارة جاهز، وتقدر تختار أي ماكينة فاضية تانية.</p>'
        + (note ? '<p class="mini" style="color:var(--red)">' + esc(note) + '</p>' : '')
        + '<div class="machine-picker-list" role="radiogroup">'
        + model.rows.map(function(r){
            var sel = r.number === selected;
            return '<button type="button" role="radio" aria-checked="'+(sel?"true":"false")+'"'
              + ' class="machine-picker-row'+(sel?" selected":"")+'" data-num="'+r.number+'"'
              + (r.selectable ? "" : " disabled") + '>'
              + '<b>ماكينة ' + fmtN(r.number) + '</b>'
              + '<span class="machine-picker-name">' + esc(r.name) + '</span>'
              + '<span class="machine-picker-status status-' + r.status + '">' + labels[r.status] + '</span>'
              + '</button>';
          }).join("")
        + '</div>'
        + '<div class="machine-blocked-actions"><button class="btn-primary" id="mpEnter"'
        + (selected === null ? " disabled" : "") + '>'
        + (selected === null ? "مفيش ماكينة فاضية" : "دخول على ماكينة " + fmtN(selected)) + '</button></div>'
        + (selected === null ? '<p class="mini">كل الماكينات مفتوحة في أماكن تانية — اقفل واحدة من هناك وبعدين حدّث الصفحة، أو ضيف ماكينة جديدة من الإعدادات.</p>' : '')
        + '</div>';
      document.body.appendChild(ov);
      ov.querySelectorAll(".machine-picker-row:not([disabled])").forEach(function(b){
        b.addEventListener("click", function(){ selected = Number(b.getAttribute("data-num")); render(note); });
      });
      var enterBtn = ov.querySelector("#mpEnter");
      if(enterBtn && selected !== null) enterBtn.addEventListener("click", async function(){
        enterBtn.disabled = true; enterBtn.textContent = "جاري الدخول…";
        try{
          var r = await enterMachine(selected);
          ov.remove();
          toast("دخلت على ماكينة " + fmtN(r.number) + (r.name ? " — " + r.name : ""));
          renderAll();
          resolve(r);
        }catch(e){
          /* الماكينة اتاخدت في نفس اللحظة أو المطالبة اترفضت: نحدّث القائمة ونعرض من جديد */
          var fresh = await machinesList().catch(function(){ return null; });
          if(fresh && fresh.length){
            model = machinePickerModel(fresh);
            selected = model.preselect;
            render(String((e && e.message) || e));
          } else {
            ov.remove(); showMachineBlocked(String((e && e.message) || e)); resolve({ error:"claim" });
          }
        }
      });
      ov.querySelectorAll("[data-force]").forEach(function(b){b.addEventListener("click",function(){var pin=prompt("رقم سر المدير لتحرير الماكينة");if(!pin)return;sbRpc("pos_machine_force_release",{p_token:S.sbToken,p_number:Number(b.getAttribute("data-force")),p_pin:pin}).then(async function(){var fresh=await machinesList();model=machinePickerModel(fresh||[]);selected=model.preselect;render("اتحررت الماكينة");}).catch(function(e){render(String((e&&e.message)||e));});});});
      var first = ov.querySelector(".machine-picker-row.selected") || enterBtn;
      if(first) first.focus();
    }
    render("");
  });
}

/* شاشة حظر واضحة: الماكينة مفتوحة في مكان تاني أو مفيش ماكينة متاحة.
   إعادة محاولة + اختيار ماكينة تانية مُعدّة لو موجودة. */
async function showMachineBlocked(message){
  var old = document.getElementById("machineBlocked"); if(old) old.remove();
  var machines = await machinesList();
  var cur = String((S.store && S.store.register_id) || "");
  var others = (machines || []).filter(function(m){ return m.active && String(m.number) !== cur; });
  var ov = document.createElement("div");
  ov.id = "machineBlocked"; ov.className = "machine-blocked"; ov.setAttribute("role","alertdialog");
  ov.innerHTML = '<div class="machine-blocked-card">'
    + '<div class="machine-blocked-icon">🖥️</div>'
    + '<h2>الماكينة دي مش متاحة هنا</h2>'
    + '<p>' + esc(message || "الماكينة مفتوحة في مكان تاني، فمش هينفع تفتحها هنا دلوقتي.") + '</p>'
    + '<p class="mini">اقفل الماكينة من المكان التاني وبعدين دوس إعادة محاولة، أو اختار ماكينة تانية من اللي تحت لو موجودة.</p>'
    + '<div class="machine-blocked-actions"><button class="btn-primary" id="mbRetry">إعادة محاولة</button></div>'
    + (others.length ? '<div class="machine-blocked-others"><p class="mini">أو اشتغل على ماكينة تانية:</p>'
        + others.map(function(m){ return '<button class="btn-ghost mbChoose" data-num="'+esc(m.number)+'">ماكينة '+fmtN(m.number)+' — '+esc(m.name||"")+(m.open_live?' (مفتوحة دلوقتي)':'')+'</button>'; }).join("") + '</div>' : '')
    + '</div>';
  document.body.appendChild(ov);
  async function tryOpen(){
    var r = await deviceRegister();
    if(r && r.error){ showMachineBlocked(r.message || message); return; }
    if(r && S.store) S.store.register_id = String(r.number);
    var cl = await claimRegister();
    if(cl && cl.error){ showMachineBlocked(cl.error); return; }
    _machineEntered = true;
    ov.remove(); toast("الماكينة اتفتحت هنا خلاص"); renderAll();
  }
  ov.querySelector("#mbRetry").addEventListener("click", tryOpen);
  ov.querySelectorAll(".mbChoose").forEach(function(b){
    b.addEventListener("click", async function(){
      b.disabled = true;
      try{ await chooseMachine(b.getAttribute("data-num")); await tryOpen(); }
      catch(e){ b.disabled = false; showMachineBlocked(String((e&&e.message)||e)); }
    });
  });
}

/* مسح أي صف محلي مش تابع للمحل الحالي — بيانات محل تاني ما تفضلش معروضة أو قابلة للاختيار */
async function scopeLocalStore(){
  var keep = S.store && S.store.id; if(!keep) return 0;
  var names = ["users","products","sales","sale_items","shifts","audit","customers","customer_ledger"];
  var removed = 0;
  for(var i=0;i<names.length;i++){
    try{
      var rows = await dbAll(names[i]);
      for(var j=0;j<rows.length;j++){
        var row = rows[j];
        if(row && row.store_id && row.store_id !== keep){ try{ await dbDel(names[i], row.id); removed++; }catch(e){ console.warn("[api:scopeLocalStore:delete-foreign-row]", e); } }
      }
    }catch(e){ console.warn("[api:scopeLocalStore:read-table]", e); }
  }
  return removed;
}

/* أرقام الفواتير: بلوك لكل جهاز من السيرفر — جهازين أوفلاين ما يطلعوش نفس الرقم */
async function ensureInvoiceBlock(force){
  try{
    if(!isCloud() || !S.sbToken || !S.store) return null;
    var reg = String(S.store.register_id || "1");
    var key = S.store.id + ":" + reg;
    var c = await dbGet("counters", key);
    var left = (c && c.block_end) ? (Number(c.block_end) - Number(c.next) + 1) : null;
    var need = !c || !c.block_end || Number(c.next) > Number(c.block_end) || c.seq_v !== 3;
    var low = (left !== null && left <= 20);
    if(!need && !(force && low)) return c;
    if(!S.online) return c || null;
    /* العدّاد خلص أو خرج بره البلوك: لازم بلوك جديد إجباريًا، مش نفس البلوك القديم */
    var mustForce = !!(need || (force && low));
    for(var attempt=0; attempt<2; attempt++){
      var b = await sbRpc("pos_invoice_block", {p_token:S.sbToken, p_register_id:reg, p_device_id:deviceId(), p_force: mustForce});
      if(!b || !b.block_start || !b.block_end){ S.invoiceBlockError = "السيرفر ما رجّعش بلوك أرقام فواتير."; return c || null; }
      var next = Math.max(Number(b.next_no || b.block_start), Number(b.block_start));
      if(c && Number(c.next) >= Number(b.block_start) && Number(c.next) <= Number(b.block_end)) next = Math.max(Number(c.next), next);
      if(next > Number(b.block_end) && !mustForce){ mustForce = true; continue; }
      var row = { key:key, next:next, block_no:b.block_no, block_start:b.block_start, block_end:b.block_end, seq_v:3 };
      await dbPut("counters", row);
      S.invoiceBlockError = (next > Number(b.block_end)) ? "السيرفر رجّع بلوك أرقام منتهي." : null;
      return row;
    }
    return c || null;
  }catch(e){ S.invoiceBlockError = String((e && e.message) || e); console.warn("[api:ensureInvoiceBlock]", e); return null; }
}

/* كام رقم فاتورة فاضل في بلوك الماكينة دي */
async function blockLeft(){
  try{
    if(!S.store) return null;
    var reg = String(S.store.register_id || "1");
    var c = await dbGet("counters", S.store.id + ":" + reg);
    if(!c || !c.block_end) return null;
    return Number(c.block_end) - Number(c.next) + 1;
  }catch(e){ return null; }
}

/* الرقم اللي على الإيصال = الرقم اللي السيرفر خزّنه: بناخد رقم السيرفر ونكتبه على الفاتورة المحلية ونظبط العدّاد */
async function adoptInvoiceNo(row, res){
  var no = res && res.invoice_no;
  if(!no || !row || !row.payload || !row.payload.id) return;
  var s = await dbGet("sales", row.payload.id);
  if(s && Number(s.invoice_no)!==Number(no)){ s.invoice_no = Number(no); s.server_no = true; await dbPut("sales", s); }
  var key = S.store.id+":"+(row.payload.register_id || "1");
  var c = await dbGet("counters", key);
  /* نظبط العدّاد بس لو رقم السيرفر جوه بلوك الماكينة دي؛ رقم من تسلسل تاني
     (دليفري/ماكينة تانية) ما يحرّكش العدّاد بره البلوك ويعلّق البيع */
  if(c && c.block_end && Number(no) >= Number(c.block_start || 0) && Number(no) <= Number(c.block_end) && Number(c.next) <= Number(no))
    await dbPut("counters", Object.assign({}, c, {key:key, next:Number(no)+1}));
}

/* الاستبدال: صفوف الدفع المحلية بتتاخد من رد السيرفر زي ما هي — مفيش إعادة حساب على الجهاز */
async function applyExchangePays(p, res){
  if(!res || !p) return;
  var pairs = [[p.ret_id, res.payments_ret], [p.sale_id, res.payments_sale]];
  var changed = false;
  for(var i=0;i<pairs.length;i++){
    var id = pairs[i][0], pays = pairs[i][1];
    if(!id || !pays || !pays.length) continue;
    var s = await dbGet("sales", id);
    if(!s) continue;
    s.payments = pays.map(function(x){ return { method:x.method, amount:Number(x.amount) }; });
    s.pay_method = s.payments.length>1 ? "split" : (s.payments[0] ? s.payments[0].method : "cash");
    await dbPut("sales", s);
    changed = true;
  }
  if(changed){ try{ renderAll(); }catch(e){ console.warn("[api:applyExchangePays:render]", e); } }
}

/* شاشة الرقم السري بتتسجّل من auth.js — عشان ملفات الـ js تفضل مستقلة عن بعضها */
function setApprovalPrompt(fn){ approvalPrompt = fn; }
try{ window.__posSetApprovalPrompt = setApprovalPrompt; }catch(e){ console.warn("[api:register-approval-prompt]", e); }

/* شاشة احتياطية مستقلة: لو auth.js ما سجّلش الشاشة، بنستخدم نفس #pinModal من غير أي اعتماد على ملف تاني */
function askApprovalFallback(note, ops){
  return new Promise(function(resolve){
    var modal = $("pinModal"), form = $("pinModalForm"), inp = $("mgrPin"), err = $("pinModalErr"), cancel = $("pinModalCancel");
    if(!modal || !form || !inp){ resolve(null); return; }
    $("pinModalNote").textContent = note || "";
    err.classList.add("hidden"); inp.value = "";
    modal.classList.remove("hidden");
    setTimeout(function(){ try{ inp.focus(); }catch(e){ console.warn("[api:askApprovalFallback:focus-pin]", e); } }, 50);
    var done = false;
    function cleanup(){ try{ form.removeEventListener("submit", onSub); cancel.removeEventListener("click", onCan); }catch(e){ console.warn("[api:askApprovalFallback:cleanup-listeners]", e); } modal.classList.add("hidden"); }
    function finish(v){ if(done) return; done = true; cleanup(); resolve(v || null); }
    async function onSub(e){
      e.preventDefault();
      var pin = inp.value.trim();
      err.classList.add("hidden");
      try{
        var r = await sbRpc("pos_verify_manager", { p_token:S.sbToken, p_pin:pin, p_ops:(ops && ops.length ? ops : null) });
        if(!r || !r.ok) throw new Error("الرقم السري للمدير غلط.");
        var byOp = {}; (r.approvals||[]).forEach(function(x){ byOp[x.op_id] = x.token; });
        finish(r.approval ? {first:r.approval, byOp:byOp} : null);
      }catch(ex){
        err.textContent = ex.message || "الرقم السري غلط";
        err.classList.remove("hidden");
      }
    }
    function onCan(){ finish(null); }
    form.addEventListener("submit", onSub);
    cancel.addEventListener("click", onCan);
  });
}

/* التوكن لازم يفضل نص uuid عادي؛ بنقبل الشكل القديم {first,byOp} ونصلّحه */
function normApproval(a, opId){
  if(!a) return null;
  if(typeof a === "string") return a;
  if(typeof a === "object"){
    var t = (a.byOp && opId && a.byOp[opId]) || a.first || null;
    return (typeof t === "string") ? t : null;
  }
  return null;
}

function askApproval(note, ops){
  if(approvalAsker) return approvalAsker;
  var asker = (typeof approvalPrompt === "function") ? approvalPrompt : askApprovalFallback;
  approvalAsker = Promise.resolve().then(function(){ return asker(note, ops); })
    .then(function(v){ approvalAsker = null; return v || null; },
          function(){ approvalAsker = null; return null; });
  return approvalAsker;
}


async function flushOutbox(silent){
  if(S.mode!=="supabase" || !sbConfigured()) return;
  if(S.syncPaused){ refreshPending(); return; }
  if(syncing) return;
  if(!navigator.onLine){ S.online=false; refreshPending(); return; }
  if(!S.sbToken && !(await restoreToken())){ refreshPending(); return; }
  syncing = true;
  try {
    await repairShift();
    /* الترتيب بيحترم الاعتماديات: فتح الوردية الأول، بعده الفواتير، بعدها المرتجعات والاستبدالات، وقفل الوردية آخر حاجة */
    function orderKey(r){
      if(r.kind==="shift_open") return 0;
      if(r.kind==="customer_save") return 0;
      if(r.kind==="sale") return 1;
      if(r.kind==="return" || r.kind==="exchange") return 2;
      if(r.kind==="shift_close") return 4;
      return 3;
    }
    var rows = (await dbAll("outbox")).sort(function(a,b){
      var d = orderKey(a) - orderKey(b);
      if(d) return d;
      return a.created_at < b.created_at ? -1 : 1;
    });
    var drainApproval = null, askedApproval = false;
    var pendShift = {}, pendSale = {};
    rows.forEach(function(r){
      var pid = r.ref_id || (r.payload && r.payload.id);
      if(r.kind==="shift_open") pendShift[pid] = true;
      if(r.kind==="sale") pendSale[pid] = true;
    });
    for(var nz=0;nz<rows.length;nz++){
      var rr = rows[nz];
      if(rr.payload && rr.payload.approval && typeof rr.payload.approval !== "string"){
        var oidn = rr.ref_id || rr.payload.id || rr.payload.ret_id;
        rr.payload.approval = normApproval(rr.payload.approval, oidn);
        if(!rr.payload.approval) delete rr.payload.approval;
        rr.tries = 0; rr.blocked = false; rr.error = null;
        try{ await dbPut("outbox", rr); }catch(e){ console.error("[api:flushOutbox:persist-normalized-approval]", e); }
      }
    }
    rows.forEach(function(r){
      if(r.blocked && /موافقة/i.test(r.error||"")){ r.blocked = false; r.tries = 0; r.error = null; }
      /* صف محتاج موافقة ومن غير توكن: منسيبوش محجوز بسبب عدّاد المحاولات — لازم يتسأل عليه المدير */
      if(needsApproval(r) && !(r.payload && r.payload.approval)){ r.blocked = false; r.tries = 0; r.error = null; }
    });
    /* مزامنة يدوية: نسأل المدير مرة واحدة قبل ما نبعت أي صف محتاج موافقة (بدل ما نستنى الرفض من السيرفر) */
    if(!silent){
      var needAppr = rows.filter(function(r){ return needsApproval(r) && !(r.payload && r.payload.approval); });
      if(needAppr.length){
        var ops = needAppr.map(function(r){
          var oid = r.ref_id || (r.payload && (r.payload.id || r.payload.ret_id));
          return { kind:r.kind, op_id:oid, amount:(r.payload && r.payload.total) || null };
        }).filter(function(o){ return !!o.op_id; });
        var res0 = await askApproval("محتاج موافقة مدير عشان " + fmtN(needAppr.length) + " عملية مستنية تنزل للسيرفر", ops);
        if(res0){
          for(var z=0;z<needAppr.length;z++){
            var r0 = needAppr[z];
            var oid0 = r0.ref_id || (r0.payload && (r0.payload.id || r0.payload.ret_id));
            var t0 = (res0.byOp && res0.byOp[oid0]) || res0.first || null;
            if(!t0) continue;
            r0.payload = r0.payload || {}; r0.payload.approval = t0;
            try{ await dbPut("outbox", r0); }catch(e){ console.error("[api:flushOutbox:persist-manager-approval]", e); toast("مش قادر أحفظ موافقة المدير على الجهاز — المزامنة هتكمل دلوقتي، وممكن تتطلب تاني بعدين."); }
          }
        }
      }
    }
    var touchedStock = false;
    for(var i=0;i<rows.length;i++){
      var row = rows[i];
      if(row.blocked) continue;           // مرفوضة بسبب صلاحية: مش بنلف عليها، بانتظار قرار المستخدم
      if(row.discarded_at) continue;
      if((row.tries||0) >= 8) continue;   // عملية بتفشل باستمرار: منلفش عليها كل مرة
      /* الاعتماديات: مستني فتح الوردية أو الفاتورة الأصلية تنزل الأول */
      if(row.kind==="sale" && row.payload && row.payload.shift_id && pendShift[row.payload.shift_id]){
        row.waiting = "مستني فتح الوردية تنزل"; await dbPut("outbox", row); continue;
      }
      if((row.kind==="return" || row.kind==="exchange") && row.payload && row.payload.ref_invoice_id && pendSale[row.payload.ref_invoice_id]){
        row.waiting = "مستني الفاتورة " + (row.payload.ref_no || "") + " تنزل"; await dbPut("outbox", row); continue;
      }
      if((row.kind==="delete_sale" || row.kind==="restore_sale") && row.payload && row.payload.id && pendSale[row.payload.id]){
        row.waiting = "مستني الفاتورة تنزل الأول"; await dbPut("outbox", row); continue;
      }
      if(row.waiting){ row.waiting = null; await dbPut("outbox", row); }
      try {
        if(row.kind==="customer_save") await sbRpc("pos_customer_save", {p_token:S.sbToken, p_payload:row.payload})
        .catch(function(e){ if(/pos_customer_save|schema cache|Could not find/i.test(String(e&&e.message||e))) return sbRpc("pos_customer_save_impl", {p_token:S.sbToken, p_payload:row.payload}); throw e; });
        else if(row.kind==="customer_payment") await sbRpc("pos_customer_pay_v2", {p_token:S.sbToken, p_customer_id:row.payload.customer_id, p_amount:row.payload.amount, p_note:row.payload.note||null, p_method:row.payload.method||"cash", p_op_id:row.payload.op_id||row.id||null});
        else if(row.kind==="sale"){ var sres = await sbRpc("pos_sale", {p_token:S.sbToken, p_payload:row.payload}); try{ await adoptInvoiceNo(row, sres); }catch(e){ console.error("[api:flushOutbox:adopt-invoice-no-sale]", e); toast("الفاتورة وصلت السيرفر، بس رقمها ما اتحدّثش على الجهاز — راجع رقم الفاتورة."); } }
        else if(row.kind==="return"){ var rres = await sbRpc("pos_return", {p_token:S.sbToken, p_payload:row.payload, p_approval:normApproval(row.payload.approval||drainApproval||null, row.ref_id)}); try{ await adoptInvoiceNo(row, rres); }catch(e){ console.error("[api:flushOutbox:adopt-invoice-no-return]", e); toast("المرتجع وصل السيرفر، بس رقمه ما اتحدّثش على الجهاز — راجع رقم المرتجع."); } }
        else if(row.kind==="exchange"){ var xres = await sbRpc("pos_exchange_v2", {p_token:S.sbToken, p_payload:row.payload, p_approval:normApproval(row.payload.approval||drainApproval||null, row.ref_id)}); try{ await applyExchangePays(row.payload, xres); }catch(e){ console.error("[api:flushOutbox:apply-exchange-pays]", e); toast("الاستبدال وصل السيرفر، بس طرق الدفع ما اتحدّثتش على الجهاز."); } }
        else if(row.kind==="shift_open") await sbRpc("pos_shift_open", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="shift_close") await sbRpc("pos_shift_close", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="cash_move") await sbRpc("pos_cash_move", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="cash_move_delete") await sbRpc("pos_cash_move_delete", {p_token:S.sbToken, p_id:row.payload.id});
        else if(row.kind==="audit") await sbRpc("pos_audit", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="sale_edit") await sbRpc("pos_sale_edit", {p_token:S.sbToken, p_payload:row.payload, p_approval:normApproval(row.payload.approval||drainApproval||null, row.ref_id)});
        else if(row.kind==="sale_pay_update") await sbRpc("pos_sale_pay_update", {p_token:S.sbToken, p_payload:row.payload, p_approval:normApproval(row.payload.approval||drainApproval||null, row.ref_id)});
        else if(row.kind==="void") await sbRpc("pos_void", {p_token:S.sbToken, p_payload:row.payload, p_approval:normApproval(row.payload.approval||drainApproval||null, row.ref_id)});
        else if(row.kind==="product") await sbRpc("pos_product_upsert", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="product_prices") await sbRpc("pos_product_prices", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="store") await sbRpc("pos_store_update", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="delete_sale") await sbRpc("pos_delete_sale", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="restore_sale") await sbRpc("pos_restore_sale", {p_token:S.sbToken, p_payload:row.payload});
        await dbDel("outbox", row.id);
        if(row.kind==="shift_open"){
          delete pendShift[row.ref_id || (row.payload && row.payload.id)];
          try{
            var sh2 = await dbGet("shifts", row.ref_id);
            if(sh2){ sh2.synced = true; await dbPut("shifts", sh2); if(S.shift && S.shift.id===sh2.id) S.shift.synced = true; }
          }catch(e){ console.error("[api:flushOutbox:mark-shift-synced]", e); }
        }
        if(row.kind==="sale") delete pendSale[row.ref_id || (row.payload && row.payload.id)];
        if(row.kind==="sale" || row.kind==="return" || row.kind==="exchange"){
          var s = await dbGet("sales", row.ref_id);
          if(s){ s.synced = true; await dbPut("sales", s); }
          touchedStock = true;
        }
        S.online = true;
      } catch(err){
        var emsg = String(err.message||err);
        /* توكن مربوط بعملية تانية أو مبلغ تاني أو منتهي: بنشيله فوراً عشان الصف ما يفضلش يفشل بنفس السبب */
        if(/عملية تانية|مبلغ تاني|انتهت صلاحيتها/i.test(emsg) && row.payload && row.payload.approval){
          delete row.payload.approval;
          row.tries = 0; row.blocked = false; row.error = null;
          try{ await dbPut("outbox", row); }catch(e){ console.error("[api:flushOutbox:clear-stale-approval]", e); }
        }
        if(needsApproval(row) && /موافقة/i.test(emsg) && !askedApproval && !silent){
          askedApproval = true;
          var oid1 = row.ref_id || (row.payload && (row.payload.id || row.payload.ret_id));
          var fresh = await askApproval("محتاج موافقة مدير عشان "+(KIND_LABEL[row.kind]||"العملية المستنية")+" تنزل للسيرفر",
            oid1 ? [{kind:row.kind, op_id:oid1,
              amount:(row.kind==="sale" ? ((row.payload && row.payload.subtotal)||null) : ((row.payload && row.payload.total)||null))}] : null);
          if(fresh){
            fresh = (fresh.byOp && fresh.byOp[oid1]) || fresh.first || null;
          }
          if(fresh){
            drainApproval = fresh;
            row.payload = row.payload || {};
            row.payload.approval = fresh;
            row.tries = 0; row.error = null; row.blocked = false;
            await dbPut("outbox", row);
            i--; continue;
          }
          row.tries = 0; row.blocked = true; row.error = "محتاج موافقة مدير";
          await dbPut("outbox", row);
          continue;
        }
        row.tries = (row.tries||0)+1;
        row.error = emsg;
        /* فاتورة اتسجلت والنت قاطع والسيرفر رفض الماكينة: السبب لازم يبان واضح في الشريط */
        if(/ماكينة|جهاز تاني/i.test(emsg)) row.error = "فاتورة اتسجلت وقت ما النت كان قاطع، والسيرفر رفضها: " + emsg;
        row.blocked = !isNetworkError(err) && /صلاحي|مطلوب|موافق|مسموح|مقفولة|مرتجع أو استبدال|permission|42501|P0001/i.test(row.error);
        await dbPut("outbox", row);
        if(isNetworkError(err)){ S.online=false; break; }   // الشبكة راحت: نوقف ونحاول تاني بعدين
        S.online = true;   // السيرفر رد (رفض) — يعني الاتصال شغال، والشريط يقول مستنية بالسبب
        // عملية واحدة فشلت (مثلاً مخزون مش كافي): منقفلش الطابور كله، نكمل الباقي
        continue;
      }
    }
  } finally {
    syncing = false;
    if(touchedStock){
      // المخزون الحقيقي بقى على السيرفر — نحدّث الكاش المحلي فوراً
      try { await loadProducts(); if(typeof renderAll==="function") renderAll(); } catch(e){ console.warn("[api:flushOutbox:post-sync-refresh]", e); }
    }
    await refreshPending();
    if(!silent && S.pending===0) toast("تمت مزامنة كل العمليات مع Supabase.");
  }
}

window.addEventListener("online", function(){ probeConnection().then(function(ok){ if(ok) flushOutbox(true); }); });


window.addEventListener("offline", function(){ S.online=false; refreshPending(); });


setInterval(function(){ if(S.mode!=="supabase" || S.syncPaused) return; if(S.online===false){ probeConnection().then(function(ok){ if(ok) flushOutbox(true); }); } else flushOutbox(true); }, 30000);



/* الصلاحيات: بتتجاب من السيرفر وبتتخزن للجهاز عشان الشغل أوفلاين.
   السيرفر بيفضل هو الحكم في أي عملية بتتبعت. */
var DEFAULT_CASHIER_PERMS = ["sell","shift_open","shift_close"];

async function loadPerms(){
  var uid = S.user ? S.user.id : "anon";
  var cached = null;
  try { cached = await metaGet("perms_"+uid, null); } catch(e){ console.warn("[api:loadPerms:cache-read]", e); }
  S.perms = Array.isArray(cached) ? cached
          : (S.user && S.user.role === "manager" ? null : DEFAULT_CASHIER_PERMS.slice());
  if(isCloud() && S.sbToken && navigator.onLine){
    try {
      var r = await sbRpc("pos_me_perms", { p_token:S.sbToken });
      if(r && Array.isArray(r.perms)){
        S.perms = r.perms;
        await metaSet("perms_"+uid, r.perms);
      }
    } catch(e){ console.warn("[api:loadPerms:server-fetch-cache-fallback]", e); /* أوفلاين أو توكن قديم: بنكمل بالكاش */ }
  }
  if(!S.perms) S.perms = [];
  S.permSet = {};
  S.perms.forEach(function(x){ S.permSet[x] = true; });
}


/* ===================== الدخول والتهيئة ===================== */

function isCloud(){ return S.mode==="supabase" && sbConfigured(); }

var _custWarnAt = 0;
async function loadCustomers(opts){
  opts = opts || {};
  if(isCloud()){
    try {
      var rows = await sbRpc("pos_customers", { p_token:S.sbToken });
      if(Array.isArray(rows)){
        await idbTx(["customers"],"readwrite", function(t){
          /* العملاء على مستوى المحل: بنستبدل القايمة المحلية كل مرة */
          t.objectStore("customers").clear();
          rows.forEach(function(c){ t.objectStore("customers").put(c); });
        });
      }
      if(!Array.isArray(rows)) throw new Error("رد السيرفر مش قائمة عملاء");
      S.customersStale = false;
    } catch(e){
      /* الفشل مش صامت: بنكمل بالكاش المحلي (أوفلاين) بس بننبّه إن
         الأرصدة ممكن تكون قديمة — مهم خصوصًا قبل البيع بالآجل.
         التنبيه بيتهدّى دقيقة عشان ما يزعجش مع كل تحميل، إلا لو
         اللي بينادي طلب تنبيه فوري (opts.forceWarn). */
      console.warn("[api:loadCustomers:server-fetch-cache-fallback]", e);
      S.customersStale = true;
      var now = Date.now();
      if(opts.forceWarn || now - _custWarnAt > 60000){
        _custWarnAt = now;
        toast(opts.warnMsg || "مش قادر أحدّث بيانات العملاء من السيرفر — شغال بالنسخة المحفوظة على الجهاز، والأرصدة ممكن تكون قديمة.");
      }
    }
  }
  /* تنضيف: أي عميل مش تابع للمحل الحالي بيتشال من الجهاز — عميل محل قديم أو محل اتشال */
  try{
    var all = await dbAll("customers");
    var sid = S.store ? S.store.id : null;
    var stale = sid ? all.filter(function(c){ return c.store_id!==sid && c.branch_group_id!==sid; }) : [];
    if(stale.length){
      await idbTx(["customers"],"readwrite", function(t){ stale.forEach(function(c){ t.objectStore("customers").delete(c.id); }); });
    }
  }catch(e){ console.warn("[api:loadCustomers:stale-cleanup]", e); }
  if(isCloud() && Array.isArray(rows)) return rows;
  return (await dbAll("customers")).filter(function(c){ return c.store_id===S.store.id; });
}

async function loadProducts(){
  if(isCloud()){
    try {
      var rows = await sbRpc("pos_products", { p_token:S.sbToken });
      S.online = true;
      if(Array.isArray(rows)){
        /* لو السيرفر لسه ما اتحدّثش (مفيش archived في الصف) ما نمسحش
           أرشفة محلية لسه ما اتزامنتش */
        var localById = {};
        (await dbAll("products")).forEach(function(p){ localById[p.id] = p; });
        await idbTx(["products"],"readwrite", function(t){
          rows.forEach(function(p){
            if(p.archived===undefined && localById[p.id] && localById[p.id].archived) p.archived = true;
            t.objectStore("products").put(p);
          });
        });
      }
    } catch(e){
      /* أوفلاين/مهلة بس اللي تعلن انقطاع؛ خطأ من السيرفر نفسه (توكن/صلاحية)
         مش معناه إن السيرفر واقع، فما نخوّفش الكاشير برسالة غلط */
      if(isNetworkError(e) || /انتهت مهلة الاتصال/.test(String((e && e.message) || e))) S.online = false;
      else console.warn("[api:loadProducts:server-error]", e);
    }
  }
  var allProds = (await dbAll("products")).filter(function(p){ return p.store_id===S.store.id && p.active!==false; });
  /* المؤرشف برّه S.products خالص: الكاشير والبحث والمخزون العادي
     والتقارير ما يشوفوهوش، وبيظهر بس في قسم «الأصناف المؤرشفة» */
  S.products = allProds.filter(function(p){ return !p.archived; });
  S.archivedProducts = allProds.filter(function(p){ return !!p.archived; });
  await loadPromos();
}

/* العروض: بتتسحب من السيرفر وبتتخزن للجهاز عشان تشتغل أوفلاين.
   السيرفر هو اللي بيطبقها في الفاتورة، والنسخة دي للعرض على الشاشة فقط. */
async function loadPromos(){
  if(isCloud() && S.sbToken && navigator.onLine){
    try {
      var rows = await sbRpc("pos_promo_list", { p_token:S.sbToken });
      if(Array.isArray(rows)){
        S.promos = rows;
        await metaSet("promos", rows);
        return;
      }
    } catch(e){ console.warn("[api:loadPromos:server-fetch-cache-fallback]", e); /* بنكمل بالكاش */ }
  }
  try { S.promos = (await metaGet("promos", [])) || []; } catch(e){ S.promos = S.promos || []; }
}

async function loadShift(){
  var shifts = await dbAll("shifts");
  var open = shifts.filter(function(sh){ return sh.store_id===S.store.id && sh.status==="open"; });
  open.sort(function(a,b){ return a.opened_at < b.opened_at ? 1 : -1; });
  S.shift = open[0] || null;
}


/* ===================== شاشة المزامنة ===================== */

var KIND_LABEL = { sale:"فاتورة بيع", return:"مرتجع", exchange:"استبدال", shift_open:"فتح وردية", shift_close:"قفل وردية",
  audit:"سجل تعديل", void:"إلغاء فاتورة", product:"صنف", store:"بيانات المحل",
  delete_sale:"حذف فاتورة", restore_sale:"استرجاع فاتورة" };

function syncRowHtml(row){
  var when = "";
  try{ when = new Date(row.created_at).toLocaleString("ar-EG-u-nu-latn",{hour:"numeric",minute:"2-digit",day:"numeric",month:"numeric"}); }catch(e){ console.warn("[api:syncRowHtml:date-format]", e); }
  var amt = (row.payload && row.payload.total) ? (row.payload.total/100).toFixed(2)+" ج" : "";
  return '<div class="card" style="padding:10px;margin-bottom:8px">'
    + '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">'
    + '<div><b>'+(KIND_LABEL[row.kind]||row.kind)+'</b> '+(amt?'<span style="color:var(--ink2)">'+amt+'</span>':'')
    + '<div class="mini">'+when+' · محاولات: '+fmtN(row.tries||0)+'</div>'
    + (row.waiting?'<div class="mini" style="color:var(--orange);margin-top:4px">'+esc(row.waiting)+'</div>':'')
    + ((row.payload && row.payload.price_notes && row.payload.price_notes.length)
        ? '<div class="mini" style="margin-top:6px">'+row.payload.price_notes.map(function(n){
            return '<div>'+esc(n.name)+': <b>السعر المدفوع</b> '+(n.paid/100).toFixed(2)+' ج · <b>السعر الحالي</b> '+(n.current/100).toFixed(2)+' ج</div>';
          }).join("")+'</div>'
        : '')
    + (needsApproval(row) && (row.blocked || /موافقة/i.test(row.error||"")) ? '<div class="mini" style="color:var(--orange);margin-top:4px;font-weight:800">محتاج موافقة مدير</div>' : '')
    + (row.error?'<div class="mini" style="color:var(--red);margin-top:4px">آخر سبب: '+esc(row.error)+'</div>':'')
    + (row.discarded_at?'<div class="mini" style="color:var(--ink2);margin-top:4px">اتلغت بواسطة '+esc(row.discarded_by||"—")+' — السبب: '+esc(row.discard_reason||"—")+'</div>':'')
    + '</div>'
    + '<div style="display:flex;gap:6px;flex-shrink:0">'
    + '<button type="button" class="btn-ghost btn-sm" data-sync-retry="'+esc(row.id)+'">إعادة المحاولة</button>'
    + '<button type="button" class="btn-ghost btn-sm" data-sync-drop="'+esc(row.id)+'">إلغاء</button>'
    + '</div></div>'
    + (needsApproval(row) ? '<button type="button" class="btn-green btn-sm" data-sync-approve="'+esc(row.id)+'" style="width:100%;margin-top:8px">موافقة مدير</button>' : '')
    + '</div>';
}

async function renderSyncPanel(){
  var box = $("syncList"); if(!box) return;
  var rows = (await dbAll("outbox")).sort(function(a,b){ return a.created_at < b.created_at ? -1 : 1; });
  box.innerHTML = rows.length ? rows.map(syncRowHtml).join("")
    : '<div class="empty-note">مفيش عمليات مستنية — كل حاجة متزامنة.</div>';
  var rs = box.querySelectorAll("[data-sync-retry]");
  for(var i=0;i<rs.length;i++) rs[i].addEventListener("click", async function(){
    var id = this.getAttribute("data-sync-retry");
    var r = await dbGet("outbox", id);
    if(r){ r.tries = 0; r.blocked = false; r.error = null; await dbPut("outbox", r); }
    toast("العملية رجعت للطابور وهنحاول تاني");
    await renderSyncPanel();
  });
  var aps = box.querySelectorAll("[data-sync-approve]");
  for(var a=0;a<aps.length;a++) aps[a].addEventListener("click", async function(){
    var id = this.getAttribute("data-sync-approve");
    var r = await dbGet("outbox", id);
    if(!r) return;
    var oidb = r.ref_id || (r.payload && (r.payload.id || r.payload.ret_id));
    var res = await askApproval("موافقة مدير عشان "+(KIND_LABEL[r.kind]||"العملية")+" المستنية تنزل",
      oidb ? [{kind:r.kind, op_id:oidb, amount:(r.payload && r.payload.total)||null}] : null);
    var tok = normApproval(res, oidb);
    if(!tok) return;
    r.payload = r.payload || {}; r.payload.approval = tok;
    r.blocked = false; r.tries = 0; r.error = null;
    await dbPut("outbox", r);
    toast("اتسجلت موافقة المدير");
    await flushOutbox(false);
    await renderSyncPanel();
  });
  var ds = box.querySelectorAll("[data-sync-drop]");
  for(var k=0;k<ds.length;k++) ds[k].addEventListener("click", async function(){
    var id = this.getAttribute("data-sync-drop");
    var why = window.prompt("سبب إلغاء العملية دي من الطابور؟ (مش هتوصل للسيرفر، والسبب هيتسجل)", "");
    if(why===null) return;
    why = String(why).trim();
    if(!why) return toast("اكتب سبب الإلغاء الأول.");
    var row = await dbGet("outbox", id);
    if(row){
      row.discarded_at = new Date().toISOString();
      row.discard_reason = why;
      row.discarded_by = S.user ? S.user.name : "";
      await dbPut("outbox", row);
      await idbTx(["audit"],"readwrite", function(t){
        auditRecord(t, "outbox_drop", "إلغاء عملية "+(KIND_LABEL[row.kind]||row.kind)+" من الطابور — "+why, "outbox:"+id);
      });
    }
    toast("اتلغت العملية — السبب اتسجل في السجل");
    await renderSyncPanel();
    await refreshPending();
    toast("اتلغت العملية من الطابور");
    await refreshPending(); await renderSyncPanel();
  });
}

function wireSyncPanel(){
  var chip = $("syncChip");
  if(chip && !chip.getAttribute("data-wired")){
    chip.setAttribute("data-wired","1");
    chip.addEventListener("click", async function(){ await renderSyncPanel(); $("syncModal").classList.remove("hidden"); });
  }
  var close = $("syncCloseBtn");
  if(close) close.addEventListener("click", function(){ $("syncModal").classList.add("hidden"); });
  var now = $("syncModalNowBtn");
  if(now) now.addEventListener("click", async function(){
    this.disabled = true; var label = this.textContent; this.textContent = "بيزامن…";
    try{ await flushOutbox(false); } finally { this.disabled = false; this.textContent = label; }
    await renderSyncPanel();
    if(S.pending>0) toast("لسه فيه "+fmtN(S.pending)+" عملية مستنية — شوف السبب تحت");
  });
}
try{ wireSyncPanel(); }catch(e){ console.error("[api:wireSyncPanel]", e); }

/* ---- الفروع ---- */

async function loadBranches(){
  if(!isCloud()) return [];
  try { var r = await sbRpc("pos_branches", { p_token:S.sbToken }); return (r && r.branches) || []; }
  catch(e){ return []; }
}

async function switchBranch(p_store_id){
  var r = await sbRpc("pos_branch_switch", { p_token:S.sbToken, p_store_id:p_store_id });
  if(!r || !r.ok) throw new Error("تبديل الفرع فشل");
  S.sbToken = r.token;
  S.cfg.sb_token = r.token;
  await metaSet("cfg", S.cfg);
  if(r.store) S.store = r.store;
  await loadProducts(); await loadCustomers(); await loadPromos(); await loadShift(); await loadPerms();
  renderAll();
  return true;
}

/* ------------------- نسخة احتياطية على الجهاز ------------------- */
/* النسخة اللي جوه المتصفح بترجع بعد إعادة التحميل، والتصدير بيطلع ملف بره المتصفح
   — ده اللي بيفضل لو الجهاز باظ أو بيانات المتصفح اتمسحت */

function _bkKey(){ return "auto:" + (S.store ? S.store.id : "none"); }

async function _bkBuild(){
  var outbox = (await dbAll("outbox")).filter(function(r){ return !r.discarded_at; });
  var sales = (await dbAll("sales")).filter(function(s){ return S.store && s.store_id === S.store.id; });
  var today = new Date().toISOString().slice(0,10);
  var todaySales = sales.filter(function(s){ return String(s.created_at||"").slice(0,10) === today; });
  var maxNo = 0;
  sales.forEach(function(s){ var n = Number(s.invoice_no||0); if(n > maxNo) maxNo = n; });
  return { at:new Date().toISOString(),
    store: S.store ? { id:S.store.id, name:S.store.name, register_id:S.store.register_id||"1" } : null,
    shift: S.shift ? { id:S.shift.id, opened_at:S.shift.opened_at } : null,
    counts: { pending:outbox.length, sales:sales.length, today:todaySales.length },
    max_invoice_no: maxNo, pending: outbox, today_sales: todaySales };
}

async function snapshotNow(){
  try{
    var snap = await _bkBuild();
    var txt = JSON.stringify(snap);
    await metaSet(_bkKey(), txt);
    try{
      if(navigator.storage && navigator.storage.getDirectory){
        var root = await navigator.storage.getDirectory();
        var dir = await root.getDirectoryHandle("pos-backup", {create:true});
        var fh = await dir.getFileHandle("auto-"+snap.at.slice(0,10)+".json", {create:true});
        var w = await fh.createWritable();
        await w.write(txt); await w.close();
      }
    }catch(e){ console.warn("[api:snapshotNow:opfs-backup-file]", e); }
    return snap;
  }catch(e){ return null; }
}

async function lastSnapshot(){
  try{ var t = await metaGet(_bkKey()); return t ? JSON.parse(t) : null; }catch(e){ return null; }
}

/* ثلاث علامات مع بعض: طابور فاضي، فواتير أقل من آخر نسخة، وآخر رقم فاتورة اتخزن أكبر من اللي على الجهاز */
async function wipedCheck(){
  var snap = await lastSnapshot();
  if(!snap || !snap.counts) return {wiped:false, reason:"no_snapshot"};
  var outbox = (await dbAll("outbox")).filter(function(r){ return !r.discarded_at; });
  var sales = (await dbAll("sales")).filter(function(s){ return S.store && s.store_id === S.store.id; });
  var maxNo = 0;
  sales.forEach(function(s){ var n = Number(s.invoice_no||0); if(n > maxNo) maxNo = n; });
  var s1 = outbox.length === 0;
  var s2 = sales.length < Number(snap.counts.sales||0);
  var s3 = Number(snap.max_invoice_no||0) > maxNo;
  return { wiped: s1 && s2 && s3, signals:{ queue_empty:s1, fewer_sales:s2, invoice_gap:s3 },
    snap_at: snap.at, snap_sales: Number(snap.counts.sales||0), local_sales: sales.length,
    snap_max: Number(snap.max_invoice_no||0), local_max: maxNo };
}

function _bkCsv(snap){
  var head = ["invoice_no","type","created_at","total","pay_method","cashier","customer","synced"];
  var lines = [head.join(",")];
  (snap.today_sales||[]).forEach(function(s){
    var cells = [ s.invoice_no, s.type||"sale", s.created_at||"", (Number(s.total||0)/100).toFixed(2),
      s.pay_method||"", s.cashier_name||"", s.customer_name||"", s.synced ? "yes" : "no" ];
    lines.push(cells.map(csvCell).join(","));
  });
  return lines.join("\r\n");
}

function downloadText(name, text, mime){
  try{
    var b = new Blob(["\ufeff"+text], {type:(mime||"text/csv")+";charset=utf-8"});
    var a = document.createElement("a");
    a.href = URL.createObjectURL(b); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function(){ try{ URL.revokeObjectURL(a.href); a.remove(); }catch(e){ console.warn("[api:downloadText:revoke-url-cleanup]", e); } }, 4000);
    return true;
  }catch(e){ return false; }
}

async function exportDayCsv(){
  var snap = await _bkBuild();
  return downloadText("pos-day-"+snap.at.slice(0,10)+".csv", _bkCsv(snap), "text/csv");
}

/* نسخة كاملة من بيانات المحل على الجهاز ده — بتشتغل في الوضع المحلي ووضع
   المزامنة على السواء. من غير كلمات سر ولا أرقام سرية ولا توكن جلسة.
   صاحب المحل يختار: نسخة عادية، أو نسخة مشفرة برقم سري بيختاره هو
   (مش رقم المدير) — التشفير AES-GCM ومفتاحه من الرقم السري بـ PBKDF2،
   فالملف من غير الرقم السري ملوش أي قيمة، ولو الرقم ضاع النسخة ضاعت. */
var BACKUP_TABLES = ["products","customers","customer_ledger","sales","sale_items","shifts","cash_moves","audit","outbox"];

async function buildFullData(){
  var sid = S.store ? S.store.id : null;
  function mine(rows){ return sid ? rows.filter(function(r){ return !r.store_id || r.store_id===sid; }) : rows; }
  function cleanStore(st){ if(!st) return st; var c=Object.assign({},st); delete c.pass; return c; }
  function cleanUser(u){ var c=Object.assign({},u); delete c.pin; delete c.pin_hash; return c; }
  var data = { app:"supermarket-pos", kind:"pos-full-backup", version:1,
    exported_at:new Date().toISOString(),
    mode: effectiveMode(), pending: S.pending||0,
    store: cleanStore(S.store),
    users: mine(await dbAll("users")).map(cleanUser),
    counts:{} };
  for(var i=0;i<BACKUP_TABLES.length;i++){
    var rows = mine(await dbAll(BACKUP_TABLES[i]));
    data[BACKUP_TABLES[i]] = rows;
    data.counts[BACKUP_TABLES[i]] = rows.length;
  }
  var counters = await dbAll("counters");
  data.counters = sid ? counters.filter(function(c){ return String(c.key||"").indexOf(sid+":")===0; }) : counters;
  data.counts.counters = data.counters.length;
  data.counts.users = data.users.length;
  return data;
}

function _b64encode(buf){
  var bytes = new Uint8Array(buf), out = "";
  for(var i=0;i<bytes.length;i+=32768) out += String.fromCharCode.apply(null, bytes.subarray(i, i+32768));
  return btoa(out);
}
function _b64decode(str){
  var bin = atob(str), bytes = new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
async function _backupKey(password, salt, iterations){
  var base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name:"PBKDF2", salt:salt, iterations:iterations, hash:"SHA-256" },
    base, { name:"AES-GCM", length:256 }, false, ["encrypt","decrypt"]);
}

async function exportFullData(password){
  var data = await buildFullData();
  var stamp = new Date().toISOString().slice(0,10);
  var code = (S.store && S.store.code) ? S.store.code + "-" : "";
  if(password){
    if(!window.crypto || !crypto.subtle) throw new Error("المتصفح ده مش بيدعم تشفير النسخة — جرّب من متصفح حديث أو اعملها من غير رقم سري.");
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var iterations = 210000;
    var key = await _backupKey(password, salt, iterations);
    var cipher = await crypto.subtle.encrypt({ name:"AES-GCM", iv:iv }, key,
      new TextEncoder().encode(JSON.stringify(data)));
    var wrapper = { app:"supermarket-pos", kind:"pos-full-backup", version:1, encrypted:true,
      exported_at:data.exported_at, store_code:(S.store && S.store.code) || null,
      kdf:{ name:"PBKDF2", hash:"SHA-256", iterations:iterations, salt:_b64encode(salt) },
      cipher:{ name:"AES-GCM", iv:_b64encode(iv) },
      data:_b64encode(cipher) };
    return downloadText("pos-full-backup-" + code + stamp + "-protected.json",
      JSON.stringify(wrapper, null, 1), "application/json");
  }
  var plain = { app:"supermarket-pos", kind:"pos-full-backup", version:1, encrypted:false,
    exported_at:data.exported_at, store_code:(S.store && S.store.code) || null, data:data };
  return downloadText("pos-full-backup-" + code + stamp + ".json",
    JSON.stringify(plain, null, 1), "application/json");
}

/* قراءة ملف نسخة: بيرجع {encrypted, needsPassword, data}
   وبيفهم كمان النسخ القديمة اللي كانت البيانات فيها مباشرة من غير غلاف */
async function parseBackupFile(text, password){
  var obj;
  try{ obj = JSON.parse(text); }catch(e){ throw new Error("الملف ده مش ملف نسخة صالح (مش JSON)."); }
  if(!obj || typeof obj!=="object") throw new Error("الملف ده مش ملف نسخة صالح.");
  if(obj.kind==="pos-full-backup" && obj.encrypted){
    if(!password) return { encrypted:true, needsPassword:true, store_code:obj.store_code||null, exported_at:obj.exported_at||null, data:null };
    if(!window.crypto || !crypto.subtle) throw new Error("المتصفح ده مش بيدعم فك تشفير النسخة.");
    try{
      var key = await _backupKey(password, _b64decode(obj.kdf.salt), obj.kdf.iterations||210000);
      var plain = await crypto.subtle.decrypt({ name:"AES-GCM", iv:_b64decode(obj.cipher.iv) }, key, _b64decode(obj.data));
      return { encrypted:true, needsPassword:false, data:JSON.parse(new TextDecoder().decode(plain)) };
    }catch(e){
      var err = new Error("الرقم السري غلط — النسخة دي معمولة برقم سري تاني.");
      err.code = "BAD_PASSWORD";
      throw err;
    }
  }
  var data = (obj.kind==="pos-full-backup" && obj.data) ? obj.data : obj;
  if(!data || data.app!=="supermarket-pos" || !Array.isArray(data.sales) || !Array.isArray(data.products))
    throw new Error("الملف ده مش نسخة كاملة من الكاشير.");
  return { encrypted:false, needsPassword:false, data:data };
}

/* استرجاع نسخة على الجهاز ده: بيستبدل بيانات المحل المحلية ببيانات النسخة.
   ما بيغيرش حاجة على السيرفر، وما بيرجعش كلمات سر/أرقام سرية (مش موجودة
   في النسخة أصلًا فالحالية بتفضل)، وما بيلمسش عدّاد أرقام الفواتير عشان
   ما تتكررش أرقام اتباعت بعد تاريخ النسخة. بعد الاسترجاع المزامنة بتقف
   يدويًا لحد ما المدير يراجع ويرجعها بنفسه. */
async function restoreFullData(data){
  if(!data || data.app!=="supermarket-pos") throw new Error("الملف ده مش نسخة كاملة من الكاشير.");
  var sid = S.store ? S.store.id : null;
  var bCode = data.store && data.store.code;
  if(bCode && S.store && S.store.code && bCode!==S.store.code)
    throw new Error("النسخة دي بتاعة محل تاني ("+bCode+") وانت فاتح محل ("+S.store.code+") — الاسترجاع اتوقف.");
  for(var i=0;i<BACKUP_TABLES.length;i++){
    if(!Array.isArray(data[BACKUP_TABLES[i]])) throw new Error("النسخة ناقصة جدول "+BACKUP_TABLES[i]+" — الاسترجاع اتوقف قبل أي تغيير.");
  }
  for(var t=0;t<BACKUP_TABLES.length;t++){
    var table = BACKUP_TABLES[t];
    var current = await dbAll(table);
    var doomed = current.filter(function(r){ return !sid || !r.store_id || r.store_id===sid; });
    await idbTx([table], "readwrite", function(tx){
      var os = tx.objectStore(table);
      doomed.forEach(function(r){ os.delete(r.id); });
      data[table].forEach(function(r){ if(r && r.id!==undefined) os.put(r); });
    });
  }
  if(data.store && S.store){
    var merged = Object.assign({}, S.store, data.store, { id:S.store.id, code:S.store.code, pass:S.store.pass });
    S.store = merged;
    await dbPut("stores", merged);
  }
  S.syncPaused = true;
  try{ await snapshotNow(); }catch(e){ console.warn("[api:restoreFullData:snapshot]", e); }
  await refreshPending();
  return data.counts || {};
}

async function exportFullJson(){
  var snap = await _bkBuild();
  return downloadText("pos-backup-"+snap.at.slice(0,10)+".json", JSON.stringify(snap,null,1), "application/json");
}

/* ================= النسخ الاحتياطية ================= */

async function serverBackups(){
  if(!isCloud()) return [];
  var r = await sbRpc("pos_backup_list", { p_token:S.sbToken });
  return (r && r.backups) || [];
}
async function serverBackupGet(id){
  var r = await sbRpc("pos_backup_get", { p_token:S.sbToken, p_id:id });
  return (r && r.payload) || null;
}
async function serverBackupRestore(id, pin){
  return await sbRpc("pos_backup_restore", { p_token:S.sbToken, p_id:id, p_pin:pin });
}

function _devBkDay(d){ var x=new Date(d); return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0"); }
function _devBkPrefix(){ return "devbk:" + (S.store ? S.store.id : "none") + ":"; }

async function deviceSnapshotTake(){
  try{
    var now = new Date(), day = _devBkDay(now), sid = S.store ? S.store.id : null;
    var data = { at:now.toISOString(), day:day, store:S.store?{id:S.store.id,name:S.store.name}:null, counts:{} };
    var tables = ["products","customers","customer_ledger","sales","sale_items","shifts","outbox","audit","cash_moves"];
    for(var i=0;i<tables.length;i++){
      var rows = await dbAll(tables[i]);
      if(sid) rows = rows.filter(function(r){ return !r.store_id || r.store_id === sid; });
      data[tables[i]] = rows; data.counts[tables[i]] = rows.length;
    }
    var txt = JSON.stringify(data);
    await metaSet(_devBkPrefix()+day, txt);
    await metaSet("devbk:last:"+(sid||"none"), day);
    try{ await _devBkPrune(); }catch(e){ console.warn("[api:deviceSnapshotTake:prune-old]", e); }
    return { day:day, bytes:txt.length };
  }catch(e){ return null; }
}
async function _devBkPrune(){
  var cutoff = _devBkDay(Date.now() - 30*86400000);
  var all = await dbAll("meta"), pre = _devBkPrefix();
  for(var i=0;i<all.length;i++){
    var k = all[i] && all[i].key;
    if(!k || k.indexOf(pre) !== 0) continue;
    if(k.slice(pre.length) < cutoff) await dbDel("meta", k);
  }
}
async function deviceSnapshots(){
  var out = [], all = await dbAll("meta"), pre = _devBkPrefix();
  for(var i=0;i<all.length;i++){
    var k = all[i] && all[i].key;
    if(!k || k.indexOf(pre) !== 0) continue;
    var v = all[i].value, txt = typeof v === "string" ? v : JSON.stringify(v);
    var meta = null; try{ meta = JSON.parse(txt); }catch(e){ console.warn("[api:deviceSnapshots:parse-meta]", e); }
    out.push({ day:k.slice(pre.length), bytes:txt.length, counts:(meta&&meta.counts)||null, at:(meta&&meta.at)||null });
  }
  out.sort(function(a,b){ return a.day < b.day ? 1 : -1; });
  return out;
}
async function deviceSnapshotGet(day){
  var t = await metaGet(_devBkPrefix()+day);
  if(!t) return null;
  try{ return typeof t === "string" ? JSON.parse(t) : t; }catch(e){ return null; }
}
async function deviceBackupDaily(){
  try{
    var sid = S.store ? S.store.id : "none";
    var day = _devBkDay(new Date());
    var last = await metaGet("devbk:last:"+sid);
    if(last === day) return;
    await deviceSnapshotTake();
  }catch(e){ console.error("[api:deviceBackupDaily]", e); }
}

export { isNetworkError, sbConfigured, withTimeout, effectiveMode, probeConnection, exportFullData, parseBackupFile, restoreFullData, setApprovalPrompt, sbRpc, auditRecord, outboxPut, pendingCount, refreshPending, syncing, flushOutbox, restoreToken, isCloud, loadProducts, loadCustomers, loadPromos, loadPerms, loadShift, renderSyncPanel, loadBranches, switchBranch, deviceId, instanceId, deviceRegister, machinesList, chooseMachine, machinePickerModel, pickMachineAtEntry, resetMachineEntry, showMachineBlocked, scopeLocalStore, claimRegister, ensureInvoiceBlock, blockLeft, snapshotNow, lastSnapshot, wipedCheck, exportDayCsv, exportFullJson, serverBackups, serverBackupGet, serverBackupRestore, deviceSnapshotTake, deviceSnapshots, deviceSnapshotGet, deviceBackupDaily };
