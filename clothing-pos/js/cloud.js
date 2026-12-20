/* ============================================================
   الاتصال بـ Supabase (جداول cl_ في مشروع software-store)
   الجهاز هو المصدر الأول للبيانات، والسيرفر بياخد نسخة —
   فلو النت قطع الكاشير بيكمل، ولما يرجع بيتزامن.
   ============================================================ */

import { S } from "./config.js";
import { dbAll, dbGet, dbPut, idbTx, metaGet, metaSet } from "./db.js";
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
    p_store_id: p.store_id || null, p_user_id: p.user_id || null,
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


/* ---- المحل: تسجيل على السيرفر + ربط البيانات المحلية ----
   أي محل اتعمل قبل ما المزامنة تشتغل بيتسجل هنا وبيتاخد له نفس المعرّف،
   وكل الصفوف المحلية بتتنقل للمعرّف الجديد — مش بنعمل محل تاني ولا بنضيع داتا. */
export async function rekeyLocalStore(oldId, newId){
  if(!oldId || !newId || oldId === newId) return 0;
  var stores = ["stores","users","styles","products","sales","sale_items","shifts","audit","customers",
    "customer_ledger","suppliers","purchases","purchase_items","reservations"];
  var moved = 0;
  for(var i=0;i<stores.length;i++){
    var name = stores[i];
    var rows;
    try{ rows = await dbAll(name); }catch(e){ continue; }
    var mine = (rows||[]).filter(function(r){ return r.store_id === oldId; });
    if(!mine.length) continue;
    await idbTx([name], "readwrite", function(tx){
      var st = tx.objectStore(name);
      mine.forEach(function(r){
        if(name === "stores"){ st.delete(oldId); r.id = newId; }
        r.store_id = newId;
        st.put(r);
      });
    });
    moved += mine.length;
  }
  return moved;
}

export async function registerLocalStore(password, pin){
  if(!cloudOn()) throw new Error("مفيش إعدادات سيرفر");
  if(!S.store) throw new Error("مفيش محل على الجهاز");
  var act = await metaGet("cl_activation", "");
  var reg = await registerStore({
    code: S.store.code, name: S.store.name, password: password,
    manager_name: (S.users && S.users[0] ? S.users[0].name : "مدير المحل"),
    pin: pin, activation: act,
    phone: S.store.phone || null, address: S.store.address || null, tax: S.store.tax_reg_no || null,
    register_id: S.store.register_id || "1", vat_bp: S.store.vat_bp || 1400, vat_mode: S.store.vat_mode || "included",
    store_id: S.store.id, user_id: (S.users && S.users[0] ? S.users[0].id : null)
  });
  if(!reg || !reg.store) throw new Error("السيرفر مجابش بيانات المحل");
  S.store = Object.assign({}, S.store, reg.store, { pass: S.store.pass });
  await dbPut("stores", S.store);
  if(reg.user && S.users && S.users[0]){
    var mgr = S.users[0];
    var newMgr = Object.assign({}, mgr, { id: reg.user.id, store_id: reg.store.id });
    if(reg.user.id !== mgr.id){
      try{ await idbTx(["users"],"readwrite", function(tx){ tx.objectStore("users").delete(mgr.id); }); }catch(e){}
      await dbPut("users", newMgr);
      S.users[0] = newMgr;
    }
  }
  await setToken(reg.token);
  await metaSet("cl_pending", false);
  await pushEverything();
  return reg;
}

/* رفع كل البيانات المحلية للمحل (بعد التسجيل أو أول مزامنة) */
export async function pushEverything(){
  if(!cloudOn() || !S.store) return 0;
  var t = await getToken();
  if(!t) return 0;
  var n = 0;
  var styles = (await dbAll("styles")).filter(function(x){ return x.store_id===S.store.id; });
  for(var i=0;i<styles.length;i++){ await enqueue("style", styles[i]); n++; }
  var vars = (await dbAll("products")).filter(function(x){ return x.store_id===S.store.id; });
  for(var j=0;j<vars.length;j++){ await enqueue("variant", vars[j]); n++; }
  var sups = (await dbAll("suppliers")).filter(function(x){ return x.store_id===S.store.id; });
  for(var k=0;k<sups.length;k++){ await enqueue("supplier", sups[k]); n++; }
  var purs = (await dbAll("purchases")).filter(function(x){ return x.store_id===S.store.id; });
  for(var q=0;q<purs.length;q++){ await enqueue("purchase", purs[q]); n++; }
  var sales = (await dbAll("sales")).filter(function(x){ return x.store_id===S.store.id; });
  var items = (await dbAll("sale_items")).filter(function(x){ return x.store_id===S.store.id; });
  for(var r=0;r<sales.length;r++){
    var lines = items.filter(function(it){ return it.sale_id===sales[r].id; }).map(function(it){
      return { sale_id:it.sale_id, variant_id:it.product_id, name:it.name, milli:it.milli,
               unit_price:it.unit_price, line_total:it.line_total, discount:it.discount||0 };
    });
    await enqueue("sale", sales[r], lines); n++;
  }
  var res = (await dbAll("reservations")).filter(function(x){ return x.store_id===S.store.id; });
  for(var w=0;w<res.length;w++){ await enqueue("reservation", res[w]); n++; }
  var shifts = (await dbAll("shifts")).filter(function(x){ return x.store_id===S.store.id; });
  for(var z=0;z<shifts.length;z++){ await enqueue("shift", shifts[z]); n++; }
  var custs = (await dbAll("customers")).filter(function(x){ return x.store_id===S.store.id; });
  for(var c=0;c<custs.length;c++){ await enqueue("customer", custs[c]); n++; }
  await flush();
  return n;
}

export async function isPending(){ try{ return !!(await metaGet("cl_pending", false)); }catch(e){ return false; } }
export async function setPending(v){ await metaSet("cl_pending", !!v); }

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
  if(!cloudOn() || !S.store) return null;
  var t = await getToken();
  if(!t) return null;
  /* لو فيه عمليات لسه ما اترفعتش، بنرفعها الأول — عشان ما نكتبش فوق تعديل محلي */
  try{ if(await pendingOps()) await flush(); }catch(e){}
  var dirty = 0;
  try{ dirty = await pendingOps(); }catch(e){ dirty = 0; }
  var since = (await metaGet("cl_last_pull", "1970-01-01T00:00:00Z")) || "1970-01-01T00:00:00Z";
  var d = await rpc("cl_pull", { p_token:t, p_since:since });
  if(!d) return null;
  var storeId = S.store.id;
  var sales = d.sales||[], items = d.sale_items||[], variants = d.variants||[], res = d.reservations||[];
  var styles = d.styles||[], custs = d.customers||[], sups = d.suppliers||[], insts = d.instalments||[];
  var tookVars = dirty ? 0 : variants.length;
  if(sales.length || items.length || tookVars || res.length || styles.length || custs.length || sups.length || insts.length){
    await idbTx(["sales","sale_items","products","reservations","styles","customers","suppliers","instalments"], "readwrite", function(tx){
      styles.forEach(function(st){ if(st.store_id===storeId) tx.objectStore("styles").put(st); });
      if(!dirty) variants.forEach(function(v){
        if(v.store_id!==storeId) return;
        tx.objectStore("products").put(Object.assign({ unit:"piece", carton_factor:1, active:true }, v));
      });
      sales.forEach(function(s){ if(s.store_id===storeId) tx.objectStore("sales").put(s); });
      items.forEach(function(i){
        if(i.store_id!==storeId) return;
        tx.objectStore("sale_items").put({ id:i.id, sale_id:i.sale_id, store_id:i.store_id, product_id:i.variant_id,
          name:i.name, unit:"piece", factor:1, milli:i.milli, unit_price:i.unit_price,
          line_total:i.line_total, discount:i.discount||0 });
      });
      res.forEach(function(r){ if(r.store_id===storeId) tx.objectStore("reservations").put(r); });
      custs.forEach(function(c){ if(c.store_id===storeId) tx.objectStore("customers").put(c); });
      sups.forEach(function(p){ if(p.store_id===storeId) tx.objectStore("suppliers").put(p); });
      insts.forEach(function(i){ if(i.store_id===storeId) tx.objectStore("instalments").put(i); });
    });
  }
  /* ترقيم الفواتير: فاتورة اتعملت على جهاز تاني ما تاخدش نفس الرقم على الجهاز ده */
  var maxNo = 0;
  sales.forEach(function(x){ if(x.store_id===storeId && Number(x.invoice_no||0) > maxNo) maxNo = Number(x.invoice_no); });
  if(maxNo){
    var cKey = storeId + ":" + (S.store.register_id || "1");
    var c = await dbGet("counters", cKey);
    var next = Math.max((c && c.next) || 0, maxNo + 1, S.store.invoice_start || 1001);
    if(!c || next !== c.next) await dbPut("counters", { key:cKey, next:next });
  }
  if(d.now) await metaSet("cl_last_pull", d.now);
  return { sales:sales.length, items:items.length, variants:tookVars, reservations:res.length, styles:styles.length };
}

/* ---- مزامنة تلقائية: تسجيل المحل لو لسه مش متسجل، ورفع/سحب دوري ---- */

var PENDING_CREDS = null;
function readCreds(){
  if(PENDING_CREDS) return PENDING_CREDS;
  try{ var v = sessionStorage.getItem("cl_pend_creds"); if(v) return JSON.parse(v); }catch(e){}
  return null;
}
/* كلمة سر المحل بتتحفظ في ذاكرة التاب بس (sessionStorage) لحد ما التسجيل ينجح، وبعدها بتتشال */
export function setPendingCreds(pass, pin){
  PENDING_CREDS = { pass:pass, pin:pin };
  try{ sessionStorage.setItem("cl_pend_creds", JSON.stringify(PENDING_CREDS)); }catch(e){}
}
function clearPendingCreds(){
  PENDING_CREDS = null;
  try{ sessionStorage.removeItem("cl_pend_creds"); }catch(e){}
}

export async function renderSyncChip(){
  var chip = document.getElementById("syncChip");
  if(!chip) return;
  if(!cloudOn()){ chip.textContent = "محلي — كل البيانات على الجهاز"; chip.className = "chip"; return; }
  var pending = false, unsent = 0;
  try{ pending = await isPending(); }catch(e){}
  try{ unsent = await pendingOps(); }catch(e){}
  if(pending){
    chip.textContent = readCreds() ? "فيه بيانات لسه مش مرفوعة — بحاول أرفع" : "فيه بيانات لسه مش مرفوعة · ادخل المحل مرة";
    chip.className = "chip pending bad";
  } else if(unsent > 0){
    chip.textContent = "فيه "+unsent+" عملية مستنية · اضغط للمزامنة";
    chip.className = "chip pending";
  } else {
    chip.textContent = "متزامن مع السيرفر ✓";
    chip.className = "chip pending ok";
  }
  if(!chip.getAttribute("data-clwired")){
    chip.setAttribute("data-clwired", "1");
    chip.addEventListener("click", function(){
      syncNow().then(function(r){
        if(r && r.registered) toast("اتسجل المحل على السيرفر ✓ — البيانات اترفعت");
        else if(r && r.ok) toast("اتزامن ✓");
        else if(r && r.reason === "need-password") toast("اكتب كلمة سر المحل في شاشة الدخول مرة واحدة عشان المزامنة تشتغل");
        else if(r && r.reason === "no-cloud") toast("المزامنة مش متظبطة على الجهاز ده");
        else toast("المزامنة مش ناجحة دلوقتي — جرّب تاني");
        renderSyncChip().catch(function(){});
      });
    });
  }
}

/* محاولة مزامنة واحدة: تسجيل المحل لو لسه، وبعدها رفع اللي مستني وسحب الجديد */
export async function syncNow(){
  if(!cloudOn() || !S.store) return { ok:false, reason:"no-cloud" };
  var out = { ok:false, registered:false, pushed:0 };
  var pending = false;
  try{ pending = await isPending(); }catch(e){}
  if(pending){
    var c = readCreds();
    if(!c){ await renderSyncChip(); return { ok:false, reason:"need-password" }; }
    try{
      await registerLocalStore(c.pass, c.pin);
      clearPendingCreds();
      out.registered = true;
    }catch(e){
      try{ await metaSet("cl_last_err", String(e && (e.message || e))); }catch(_e){}
      await renderSyncChip();
      return { ok:false, reason:"register-failed", error:String(e && (e.message || e)) };
    }
  } else {
    try{ out.pushed = await flush(); }
    catch(e){
      try{ await metaSet("cl_last_err", String(e && (e.message || e))); }catch(_e){}
      await renderSyncChip();
      return { ok:false, reason:"flush-failed", error:String(e && (e.message || e)) };
    }
    try{ await pull(); }catch(e){}
  }
  try{ await metaSet("cl_last_sync", new Date().toISOString()); }catch(e){}
  out.ok = true;
  await renderSyncChip();
  return out;
}

/* ---- تشغيل المزامنة الدورية ---- */
var timer = null, lastTry = 0;
function tick(force){
  if(!navigator.onLine) return;
  var now = Date.now();
  if(!force && now - lastTry < 4000) return;   /* مش بنكرر المحاولة كل لحظة */
  lastTry = now;
  syncNow().catch(function(){});
}

export function startAutoSync(){
  if(timer || !cloudOn()) return;
  timer = setInterval(function(){ tick(false); }, 25000);
  window.addEventListener("online", function(){ tick(true); });
  window.addEventListener("focus", function(){ tick(false); });
  document.addEventListener("visibilitychange", function(){ if(!document.hidden) tick(false); });
  setTimeout(function(){ tick(true); }, 1200);
  renderSyncChip().catch(function(){});
}
