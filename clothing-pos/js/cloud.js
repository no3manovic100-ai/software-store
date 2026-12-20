/* ============================================================
   الاتصال بـ Supabase (جداول cl_ في مشروع software-store)
   الجهاز هو المصدر الأول للبيانات، والسيرفر بياخد نسخة —
   فلو النت قطع الكاشير بيكمل، ولما يرجع بيتزامن.
   ============================================================ */

import { S } from "./config.js";
import { dbAll, dbPut, idbTx, metaGet, metaSet } from "./db.js";
import { uid } from "./util.js";

export function cloudOn(){ return !!(S.cfg && S.cfg.sb_url && S.cfg.sb_key); }

async function rpc(fn, body){
  var url = String(S.cfg.sb_url).replace(/\/+$/,"") + "/rest/v1/rpc/" + fn;
  var r = await fetch(url, {
    method:"POST",
    headers:{ "apikey": S.cfg.sb_key, "Authorization":"Bearer "+S.cfg.sb_key, "Content-Type":"application/json" },
    body: JSON.stringify(body || {})
  });
  var txt = await r.text(), data = null;
  try{ data = txt ? JSON.parse(txt) : null; }catch(e){ data = txt; }
  if(!r.ok) throw new Error((data && data.message) || ("مشكلة في الاتصال بالسيرفر ("+r.status+")"));
  return data;
}

/* ---- الجلسة ---- */
export async function getToken(){ try{ return await metaGet("cl_token", null); }catch(e){ return null; } }
export async function setToken(t){ await metaSet("cl_token", t); }

export async function registerStore(p){
  return rpc("cl_store_register", {
    p_code:p.code, p_name:p.name, p_password:p.password, p_manager_name:p.manager_name,
    p_pin:p.pin, p_activation:p.activation, p_phone:p.phone||null, p_address:p.address||null,
    p_tax:p.tax||null, p_register_id:p.register_id||"1", p_vat_bp:p.vat_bp||1400, p_vat_mode:p.vat_mode||"included"
  });
}

export async function storeLogin(code, pass){
  return rpc("cl_store_login", { p_code:code, p_password:pass });
}

export async function userLogin(token, userId, pin){
  return rpc("cl_user_login", { p_token:token, p_user_id:userId, p_pin:pin });
}

export async function activationCheck(code){
  try{ return await rpc("cl_activation_check", { p_code:code }); }catch(e){ return null; }
}

/* ---- طابور الرفع ---- */
export async function enqueue(kind, payload, lines){
  if(!cloudOn()) return;
  try{
    await dbPut("outbox", { id:uid(), kind:"cl_"+kind, payload:payload, lines:lines||null,
      created_at:new Date().toISOString(), sent:false });
    flush().catch(function(){});
  }catch(e){}
}

export async function pendingOps(){
  try{
    var rows = (await dbAll("outbox")).filter(function(r){ return r.kind && r.kind.indexOf("cl_")===0 && !r.sent; });
    return rows.length;
  }catch(e){ return 0; }
}

export async function flush(){
  if(!cloudOn()) return 0;
  var t = await getToken();
  if(!t) return 0;
  var rows = (await dbAll("outbox")).filter(function(r){ return r.kind && r.kind.indexOf("cl_")===0 && !r.sent; });
  if(!rows.length) return 0;
  var ops = rows.map(function(r){ return { kind:r.kind.slice(3), payload:r.payload, lines:r.lines || [] }; });
  await rpc("cl_push", { p_token:t, p_ops:ops });
  var now = new Date().toISOString();
  await idbTx(["outbox"], "readwrite", function(tx){
    rows.forEach(function(r){ tx.objectStore("outbox").put(Object.assign({}, r, { sent:true, sent_at:now })); });
  });
  return rows.length;
}

/* ---- السحب من السيرفر (فواتير وأصناف وحجوزات من الأجهزة التانية) ---- */
export async function pull(){
  if(!cloudOn()) return null;
  var t = await getToken();
  if(!t) return null;
  var since = (await metaGet("cl_last_pull", "1970-01-01T00:00:00Z")) || "1970-01-01T00:00:00Z";
  var d = await rpc("cl_pull", { p_token:t, p_since:since });
  if(!d) return null;
  var storeId = S.store ? S.store.id : null;
  var sales = d.sales || [], items = d.sale_items || [], variants = d.variants || [], res = d.reservations || [];
  if(sales.length || items.length || variants.length || res.length){
    await idbTx(["sales","sale_items","products","reservations"], "readwrite", function(tx){
      sales.forEach(function(s){ if(storeId && s.store_id===storeId) tx.objectStore("sales").put(s); });
      items.forEach(function(i){ if(storeId && i.store_id===storeId) tx.objectStore("sale_items").put(i); });
      variants.forEach(function(v){ if(storeId && v.store_id===storeId) tx.objectStore("products").put(v); });
      res.forEach(function(r){ if(storeId && r.store_id===storeId) tx.objectStore("reservations").put(r); });
    });
  }
  if(d.now) await metaSet("cl_last_pull", d.now);
  return { sales:sales.length, items:items.length, variants:variants.length, reservations:res.length };
}

/* ---- تشغيل المزامنة الدورية ---- */
var timer = null;
export function startAutoSync(){
  if(timer || !cloudOn()) return;
  timer = setInterval(function(){
    if(!navigator.onLine) return;
    flush().then(function(){ return pull(); }).catch(function(){});
  }, 45000);
  window.addEventListener("online", function(){
    flush().then(function(){ return pull(); }).catch(function(){});
  });
}
