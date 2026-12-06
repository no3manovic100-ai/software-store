import { S } from "./config.js";
import { dbAll, dbDel, dbGet, dbPut, idbTx, metaGet, metaSet } from "./db.js";
import { renderAll } from "./router.js";
import { $, fmtN, toast, uid } from "./util.js";


/* ------------------------- Supabase (REST) ------------------------- */

function isNetworkError(e){
  return /Failed to fetch|NetworkError|Load failed|fetch failed|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|network/i.test(String((e && e.message) || e));
}

function sbConfigured(){ return !!(S.cfg.sb_url && S.cfg.sb_key); }

async function sbRpc(name, body){
  if(!sbConfigured()) throw new Error("إعدادات Supabase مش مكتملة.");
  var url = String(S.cfg.sb_url).replace(/\/+$/,"") + "/rest/v1/rpc/" + name;
  var res = await fetch(url, {
    method:"POST",
    headers:{ "apikey":S.cfg.sb_key, "Authorization":"Bearer "+S.cfg.sb_key, "Content-Type":"application/json" },
    body: JSON.stringify(body||{})
  });
  var text = await res.text();
  if(!res.ok){
    var msg = text;
    try { var j = JSON.parse(text); msg = j.message || j.error_description || j.error || text; } catch(e){}
    throw new Error(msg || ("HTTP "+res.status));
  }
  try { return JSON.parse(text); } catch(e){ return null; }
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

async function pendingCount(){ var rows = await dbAll("outbox"); return rows.length; }

async function refreshPending(){
  S.pending = await pendingCount();
  var chip = $("syncChip");
  if(S.mode!=="supabase"){ chip.textContent="محلي — كل البيانات على الجهاز"; chip.className="chip"; return; }
  if(!S.online){ chip.textContent="أوفلاين · "+fmtN(S.pending)+" عملية مستنية"; chip.className="chip pending bad"; return; }
  if(S.pending>0){
    if(!S.sbToken){ chip.textContent="محتاج تسجيل دخول · "+fmtN(S.pending)+" مستنية"; chip.className="chip pending bad"; return; }
    chip.textContent="مزامنة · "+fmtN(S.pending)+" مستنية"; chip.className="chip pending";
  }
  else { chip.textContent="متزامن مع Supabase ✓"; chip.className="chip pending ok"; }
}

var syncing = false;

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
      } catch(e){ /* بنكمل بتوكن المحل: بيسمح بالبيع والمزامنة */ }
    }
    S.cfg.sb_token = S.sbToken;
    await metaSet("cfg", S.cfg);
    S.offlineLogin = false;
    return true;
  } catch(e){ return false; }
}


async function flushOutbox(silent){
  if(S.mode!=="supabase" || !sbConfigured()) return;
  if(syncing) return;
  if(!navigator.onLine){ S.online=false; refreshPending(); return; }
  if(!S.sbToken && !(await restoreToken())){ refreshPending(); return; }
  syncing = true;
  try {
    var rows = (await dbAll("outbox")).sort(function(a,b){ return a.created_at < b.created_at ? -1 : 1; });
    var touchedStock = false;
    for(var i=0;i<rows.length;i++){
      var row = rows[i];
      if((row.tries||0) >= 8) continue;   // عملية بتفشل باستمرار: منلفش عليها كل مرة
      try {
        if(row.kind==="sale") await sbRpc("pos_sale", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="return") await sbRpc("pos_return", {p_token:S.sbToken, p_payload:row.payload, p_approval:row.payload.approval||null});
        else if(row.kind==="exchange") await sbRpc("pos_exchange", {p_token:S.sbToken, p_payload:row.payload, p_approval:row.payload.approval||null});
        else if(row.kind==="shift_open") await sbRpc("pos_shift_open", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="shift_close") await sbRpc("pos_shift_close", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="audit") await sbRpc("pos_audit", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="void") await sbRpc("pos_void", {p_token:S.sbToken, p_payload:row.payload, p_approval:row.payload.approval});
        else if(row.kind==="product") await sbRpc("pos_product_upsert", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="store") await sbRpc("pos_store_update", {p_token:S.sbToken, p_payload:row.payload});
        await dbDel("outbox", row.id);
        if(row.kind==="sale" || row.kind==="return" || row.kind==="exchange"){
          var s = await dbGet("sales", row.ref_id);
          if(s){ s.synced = true; await dbPut("sales", s); }
          touchedStock = true;
        }
        S.online = true;
      } catch(err){
        row.tries = (row.tries||0)+1;
        row.error = String(err.message||err);
        await dbPut("outbox", row);
        if(isNetworkError(err)){ S.online=false; break; }   // الشبكة راحت: نوقف ونحاول تاني بعدين
        // عملية واحدة فشلت (مثلاً مخزون مش كافي): منقفلش الطابور كله، نكمل الباقي
        continue;
      }
    }
  } finally {
    syncing = false;
    if(touchedStock){
      // المخزون الحقيقي بقى على السيرفر — نحدّث الكاش المحلي فوراً
      try { await loadProducts(); if(typeof renderAll==="function") renderAll(); } catch(e){}
    }
    await refreshPending();
    if(!silent && S.pending===0) toast("تمت مزامنة كل العمليات مع Supabase.");
  }
}

window.addEventListener("online", function(){ S.online=true; refreshPending(); flushOutbox(true); });


window.addEventListener("offline", function(){ S.online=false; refreshPending(); });


setInterval(function(){ if(S.mode==="supabase") flushOutbox(true); }, 30000);



/* الصلاحيات: بتتجاب من السيرفر وبتتخزن للجهاز عشان الشغل أوفلاين.
   السيرفر بيفضل هو الحكم في أي عملية بتتبعت. */
var DEFAULT_CASHIER_PERMS = ["sell","shift_open","shift_close"];

async function loadPerms(){
  var uid = S.user ? S.user.id : "anon";
  var cached = null;
  try { cached = await metaGet("perms_"+uid, null); } catch(e){}
  S.perms = Array.isArray(cached) ? cached
          : (S.user && S.user.role === "manager" ? null : DEFAULT_CASHIER_PERMS.slice());
  if(isCloud() && S.sbToken && navigator.onLine){
    try {
      var r = await sbRpc("pos_me_perms", { p_token:S.sbToken });
      if(r && Array.isArray(r.perms)){
        S.perms = r.perms;
        await metaSet("perms_"+uid, r.perms);
      }
    } catch(e){ /* أوفلاين أو توكن قديم: بنكمل بالكاش */ }
  }
  if(!S.perms) S.perms = [];
  S.permSet = {};
  S.perms.forEach(function(x){ S.permSet[x] = true; });
}


/* ===================== الدخول والتهيئة ===================== */

function isCloud(){ return S.mode==="supabase" && sbConfigured(); }

async function loadProducts(){
  if(isCloud()){
    try {
      var rows = await sbRpc("pos_products", { p_token:S.sbToken });
      if(Array.isArray(rows)){
        await idbTx(["products"],"readwrite", function(t){
          rows.forEach(function(p){ t.objectStore("products").put(p); });
        });
      }
    } catch(e){ /* أوفلاين: نكمل بالكاش المحلي */ }
  }
  S.products = (await dbAll("products")).filter(function(p){ return p.store_id===S.store.id && p.active!==false; });
}

async function loadShift(){
  var shifts = await dbAll("shifts");
  var open = shifts.filter(function(sh){ return sh.store_id===S.store.id && sh.status==="open"; });
  open.sort(function(a,b){ return a.opened_at < b.opened_at ? 1 : -1; });
  S.shift = open[0] || null;
}

export { isNetworkError, sbConfigured, sbRpc, auditRecord, outboxPut, pendingCount, refreshPending, syncing, flushOutbox, restoreToken, isCloud, loadProducts, loadPerms, loadShift };
