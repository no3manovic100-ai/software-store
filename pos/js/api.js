import { S } from "./config.js";
import { dbAll, dbDel, dbGet, dbPut, idbTx } from "./db.js";
import { renderAll } from "./router.js";
import { $, fmtN, toast, uid } from "./util.js";


/* ------------------------- Supabase (REST) ------------------------- */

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
  if(S.pending>0){ chip.textContent="مزامنة · "+fmtN(S.pending)+" مستنية"; chip.className="chip pending"; }
  else { chip.textContent="متزامن مع Supabase ✓"; chip.className="chip pending ok"; }
}

var syncing = false;


async function flushOutbox(silent){
  if(S.mode!=="supabase" || !sbConfigured() || !S.sbToken) return;
  if(syncing) return;
  if(!navigator.onLine){ S.online=false; refreshPending(); return; }
  syncing = true;
  try {
    var rows = (await dbAll("outbox")).sort(function(a,b){ return a.created_at < b.created_at ? -1 : 1; });
    var touchedStock = false;
    for(var i=0;i<rows.length;i++){
      var row = rows[i];
      try {
        if(row.kind==="sale") await sbRpc("pos_sale", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="return") await sbRpc("pos_return", {p_token:S.sbToken, p_payload:row.payload, p_approval:row.payload.approval||null});
        else if(row.kind==="shift_open") await sbRpc("pos_shift_open", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="shift_close") await sbRpc("pos_shift_close", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="audit") await sbRpc("pos_audit", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="void") await sbRpc("pos_void", {p_token:S.sbToken, p_payload:row.payload, p_approval:row.payload.approval});
        else if(row.kind==="product") await sbRpc("pos_product_upsert", {p_token:S.sbToken, p_payload:row.payload});
        else if(row.kind==="store") await sbRpc("pos_store_update", {p_token:S.sbToken, p_payload:row.payload});
        await dbDel("outbox", row.id);
        if(row.kind==="sale" || row.kind==="return"){
          var s = await dbGet("sales", row.ref_id);
          if(s){ s.synced = true; await dbPut("sales", s); }
          touchedStock = true;
        }
        S.online = true;
      } catch(err){
        row.tries = (row.tries||0)+1;
        row.error = String(err.message||err);
        await dbPut("outbox", row);
        if(/Failed to fetch|NetworkError|Load failed/i.test(row.error)){ S.online=false; }
        break;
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

export { sbConfigured, sbRpc, auditRecord, outboxPut, pendingCount, refreshPending, syncing, flushOutbox, isCloud, loadProducts, loadShift };
