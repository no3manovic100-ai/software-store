/* ============================================================
   الاتصال بـ Supabase (جداول cl_ في مشروع software-store)
   الجهاز هو المصدر الأول للبيانات، والسيرفر بياخد نسخة —
   فلو النت قطع الكاشير بيكمل، ولما يرجع بيتزامن.

   إصلاح تعليق المزامنة (2026-12-20):
   - العمليات كانت بتتبعت كلها في دفعة واحدة وبترتيب عشوائي
     (ترتيب مفاتيح IndexedDB)، فعملية واحدة مرفوضة (فاتورة قبل
     الصنف/الوردية، رقم فاتورة مكرر من جهاز تاني، قسط قبل فاتورته)
     كانت بتوقّع الدفعة كلها وتتكرر للأبد من غير ما يبان السبب.
     دلوقتي: ترتيب حسب الاعتماديات، دفعات صغيرة، ولو دفعة وقعت
     بنجرّب عملياتها واحدة واحدة عشان السامة تتعزل لوحدها
     (بسببها ومحاولاتها) والباقي يعدّي.
   - مرتجع/استبدال/إلغاء/حذف/وردية/تحصيل عميل مكانش ليهم enqueue
     أصلاً في وضع cl_ (كانوا معتمدين على طابور pos_ القديم المقفول).
     دلوقتي reconcile دوري بيقارن بصمة كل صف محلي بآخر نسخة اتبعتت،
     وأي صف اتغيّر أو جديد بيتحط في الطابور — بنفس أنواع العمليات
     اللي السيرفر يعرفها (sale/shift/customer/...) فمفيش نوع جديد
     يسمّم الطابور لو المايجريشن لسه ما اتطبقتش.
   - السحب (pull) كان بيكتب فوق تعديلات محلية لسه ما اترفعتش،
     وبيقدّم علامة آخر سحب حتى لو ساب صفوف، فتحديثات بتضيع.
     دلوقتي الصف اللي له عملية مستنية ما يتكتبش فوقه، والعلامة
     ما تتقدمش طول ما فيه صفوف اتسابت.
   ============================================================ */

import { S } from "./config.js";
import { dbAll, dbDel, dbGet, dbPut, idbTx, metaGet, metaSet } from "./db.js";
import { uid } from "./util.js";

export function cloudOn(){ return !!(S.cfg && S.cfg.sb_url && S.cfg.sb_key); }

async function rpc(fn, body){
  var url = String(S.cfg.sb_url).replace(/\/+$/,"") + "/rest/v1/rpc/" + fn;
  var ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
  var timer = setTimeout(function(){ try{ if(ctrl) ctrl.abort(); }catch(e){} }, 20000);
  var r;
  try{
    r = await fetch(url, {
      method:"POST",
      headers:{ "apikey": S.cfg.sb_key, "Authorization":"Bearer "+S.cfg.sb_key, "Content-Type":"application/json" },
      body: JSON.stringify(body || {}),
      signal: ctrl ? ctrl.signal : undefined
    });
  }catch(e){
    clearTimeout(timer);
    var ne = new Error("مشكلة في الاتصال بالسيرفر — هنحاول تاني");
    ne.network = true;
    throw ne;
  }
  clearTimeout(timer);
  var txt = await r.text(), data = null;
  try{ data = txt ? JSON.parse(txt) : null; }catch(e){ data = txt; }
  if(!r.ok){
    var err = new Error((data && data.message) || ("مشكلة في الاتصال بالسيرفر ("+r.status+")"));
    err.status = r.status;
    if(data && data.code) err.code = data.code;
    throw err;
  }
  return data;
}

/* خطأ شبكة/توكن: نوقف الدفعة كلها من غير ما نحرق محاولات العمليات.
   غير كده الرفض خاص بعملية بعينها وبيتعزل. */
function isStopError(e){
  if(!e) return false;
  if(e.network) return true;
  if(e.status === 401 || e.status === 403 || e.status === 404) return true;
  return /failed to fetch|networkerror|load failed|انتهت مهلة/i.test(String(e.message || e));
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
    "customer_ledger","suppliers","purchases","purchase_items","reservations","instalments","label_jobs"];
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
  /* عدّاد الفواتير مفتاحه فيه معرّف المحل — لو ما اتنقلش الرقم بيبدأ من الأول ويتكرر */
  try{
    var counters = await dbAll("counters");
    for(var ci=0;ci<counters.length;ci++){
      var c = counters[ci];
      if(c && typeof c.key === "string" && c.key.indexOf(oldId + ":") === 0){
        var nk = newId + c.key.slice(oldId.length);
        var exist = await dbGet("counters", nk);
        await dbPut("counters", Object.assign({}, c, exist || {}, { key:nk,
          next: Math.max(Number(c.next||0), Number((exist && exist.next)||0)) }));
        await dbDel("counters", c.key);
      }
    }
  }catch(e){}
  /* عمليات مستنية في الطابور شايلة store_id القديم في الـ payload — دي كانت هتترفض كلها */
  try{
    var ops = await dbAll("outbox");
    for(var oi=0;oi<ops.length;oi++){
      var op = ops[oi];
      if(op && op.payload && op.payload.store_id === oldId){
        op.payload = Object.assign({}, op.payload, { store_id:newId });
        op.fp = null; /* البصمة اتغيّرت — reconcile هيعيد حسابها */
        await dbPut("outbox", op);
      }
    }
  }catch(e){}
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
  if(reg.store.id && reg.store.id !== S.store.id){
    try{ await rekeyLocalStore(S.store.id, reg.store.id); }catch(e){}
  }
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
  /* التسجيل نجح خلاص — فشل الرفعة الأولى ما يرجّعش المحل لحالة «مش متسجل»،
     العمليات بتفضل في الطابور والمزامنة الدورية بتكمّلها */
  try{ await pushEverything(); }
  catch(e){ try{ await metaSet("cl_last_err", String(e && (e.message || e))); }catch(_e){} }
  return reg;
}

/* ============================================================
   طابور الرفع: تطبيع + بصمة + ترتيب اعتماديات + عزل السام
   ============================================================ */

/* حقول ما تدخلش البصمة: بتتغيّر من غير ما المحتوى يتغيّر،
   أو مخزون المتغيّر (السيرفر بيحرّكه من سطور الفاتورة — لو بعتنا
   المخزون المطلق بعد كل بيع هيتخصم مرتين) */
var FP_SKIP = { synced:1, server_no:1, updated_at:1, approval:1,
  device_id:1, instance_id:1, price_notes:1, pass:1, pin:1 };

function stable(v, kind){
  if(v === null || v === undefined) return "null";
  if(Array.isArray(v)) return "[" + v.map(function(x){ return stable(x, kind); }).join(",") + "]";
  if(typeof v === "object"){
    var keys = Object.keys(v).filter(function(k){
      if(FP_SKIP[k]) return false;
      if(kind === "variant" && k === "stock_milli") return false;
      return v[k] !== undefined;
    }).sort();
    return "{" + keys.map(function(k){ return JSON.stringify(k) + ":" + stable(v[k], kind); }).join(",") + "}";
  }
  return JSON.stringify(v);
}

function fingerprint(kind, payload, lines){
  var s = kind + "|" + stable(payload || {}, kind) + "|" + stable(lines || [], kind);
  var h1 = 5381, h2 = 52711;
  for(var i=0;i<s.length;i++){
    var c = s.charCodeAt(i);
    h1 = ((h1 * 33) ^ c) >>> 0;
    h2 = ((h2 * 31) + c) >>> 0;
  }
  return h1.toString(36) + "." + h2.toString(36) + "." + s.length;
}

function clone(v){ try{ return JSON.parse(JSON.stringify(v === undefined ? null : v)); }catch(e){ return v; } }

/* تطبيع الـ payload قبل ما يدخل الطابور:
   - salePayload بتاع الكاشير مكانش فيه store_id أصلاً (عكس صف البيع الكامل)
   - خصم الفاتورة: الصف المحلي فيه discount=إجمالي الخصم وinv_disc=خصم الفاتورة،
     والـ payload القديم كان بيبعت inv_disc في discount — بنثبّت نفس المعنى
   - approval لازم يبقى نص أو يتشال (شكل {first,byOp} كان بيبوّظ عمليات) */
function normalizePayload(kind, payload){
  var p = clone(payload) || {};
  if(S.store && S.store.id && !p.store_id) p.store_id = S.store.id;
  if(kind === "sale" && p.inv_disc !== undefined && p.inv_disc !== null) p.discount = p.inv_disc;
  if(p.approval && typeof p.approval !== "string") delete p.approval;
  delete p.pass; delete p.pin;
  return p;
}

function normalizeLines(lines){
  if(!lines || !lines.length) return null;
  return lines.map(function(l){
    var x = clone(l) || {};
    if(!x.variant_id && x.product_id) x.variant_id = x.product_id;
    if(!x.product_id && x.variant_id) x.product_id = x.variant_id;
    if(x.discount === undefined) x.discount = 0;
    return x;
  });
}

function entityIdOf(payload){
  if(!payload) return null;
  return payload.id || payload.op_id || null;
}

/* ترتيب الاعتماديات: الصنف قبل متغيّراته، العميل والوردية قبل الفاتورة،
   الفاتورة قبل أقساطها. جوّه نفس النوع: الأقدم الأول. */
var KIND_ORDER = { style:0, variant:1, supplier:2, customer:3, shift:4,
  purchase:5, reservation:6, sale:7, instalment:8 };
function orderKey(kind){ return KIND_ORDER[kind] !== undefined ? KIND_ORDER[kind] : 9; }
function sortOps(rows){
  return rows.slice().sort(function(a, b){
    var d = orderKey(String(a.kind || "").slice(3)) - orderKey(String(b.kind || "").slice(3));
    if(d) return d;
    var ca = String(a.created_at || ""), cb = String(b.created_at || "");
    if(ca !== cb) return ca < cb ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : 1;
  });
}

async function clRows(){
  var rows = await dbAll("outbox");
  return (rows || []).filter(function(r){ return r && r.kind && r.kind.indexOf("cl_") === 0; });
}

export async function pendingOps(){
  try{ return (await clRows()).filter(function(r){ return !r.sent && !r.discarded_at; }).length; }
  catch(e){ return 0; }
}

/* إضافة عملية للطابور من غير تكرار:
   - نفس النوع + نفس الصف ولسه مستنية: بنحدّث الـ payload بدل صف جديد
     (قفل وردية بيحل محل فتحها، إلغاء فاتورة بيحل محل بيعها المستني)
   - نفس البصمة اتبعتت قبل كده: مفيش حاجة تتبعت
   opts.defer: ما تشغّلش flush دلوقتي (reconcile بيجمع وبعدين يبعت مرة) */
export async function enqueue(kind, payload, lines, opts){
  if(!cloudOn()) return null;
  try{
    var p = normalizePayload(kind, payload);
    var ls = normalizeLines(lines);
    var eid = entityIdOf(p);
    var fp = fingerprint(kind, p, ls);
    var rows = await clRows();
    var mine = rows.filter(function(r){
      return r.kind === "cl_" + kind && eid && entityIdOf(r.payload) === eid && !r.discarded_at;
    });
    var unsent = mine.filter(function(r){ return !r.sent; })[0];
    if(unsent){
      if(unsent.fp === fp) return unsent.id;
      unsent.payload = p; unsent.lines = ls; unsent.fp = fp; unsent.entity_id = eid;
      unsent.tries = 0; unsent.blocked = false; unsent.error = null; unsent.waiting = null;
      await dbPut("outbox", unsent);
      if(!(opts && opts.defer)) flush().catch(function(){});
      return unsent.id;
    }
    var sentSame = mine.filter(function(r){
      return r.sent && (r.fp === fp ||
        (!r.fp && fingerprint(kind, normalizePayload(kind, r.payload), normalizeLines(r.lines)) === fp));
    })[0];
    if(sentSame) return null;
    var row = { id:uid(), kind:"cl_" + kind, payload:p, lines:ls, fp:fp, entity_id:eid,
      created_at:new Date().toISOString(), sent:false, tries:0, error:null, blocked:false };
    await dbPut("outbox", row);
    if(!(opts && opts.defer)) flush().catch(function(){});
    return row.id;
  }catch(e){ return null; }
}

/* تنضيف طابور قديم عالق: نسخ مكررة لنفس الصف (pushEverything كان بيضيف
   من غير dedupe) — بنسيب الأحدث بس، والباقي بيتمسح من الطابور */
async function dedupeUnsent(rows){
  var byKey = {}, drop = [];
  rows.forEach(function(r){
    var eid = entityIdOf(r.payload);
    if(!eid) return;
    var k = r.kind + "|" + eid;
    var prev = byKey[k];
    if(!prev){ byKey[k] = r; return; }
    var newer = String(r.created_at || "") >= String(prev.created_at || "") ? r : prev;
    drop.push(newer === r ? prev : r);
    byKey[k] = newer;
  });
  for(var i=0;i<drop.length;i++){ try{ await dbDel("outbox", drop[i].id); }catch(e){} }
  var dropIds = {};
  drop.forEach(function(r){ dropIds[r.id] = 1; });
  return rows.filter(function(r){ return !dropIds[r.id]; });
}

async function markSent(rows){
  var now = new Date().toISOString();
  var all = await clRows();
  var keep = {};
  rows.forEach(function(r){ keep[r.id] = 1; });
  /* إيصال واحد لكل صف: بنمسح إيصالات قديمة لنفس الصف عشان الطابور ما يكبرش للأبد.
     الإيصال الباقي هو اللي reconcile بيقارن بصمته. */
  var stale = all.filter(function(r){
    if(!r.sent || keep[r.id]) return false;
    return rows.some(function(n){
      return n.kind === r.kind && entityIdOf(n.payload) &&
        entityIdOf(n.payload) === entityIdOf(r.payload);
    });
  });
  await idbTx(["outbox"], "readwrite", function(tx){
    var st = tx.objectStore("outbox");
    stale.forEach(function(r){ st.delete(r.id); });
    rows.forEach(function(r){
      st.put(Object.assign({}, r, { sent:true, sent_at:now, error:null, blocked:false, waiting:null }));
    });
  });
}

async function markFailed(row, err){
  row.tries = (row.tries || 0) + 1;
  row.error = String((err && err.message) || err || "اترفضت من السيرفر");
  row.last_try_at = new Date().toISOString();
  /* بعد ٥ محاولات بنعزلها: بتفضل باينة في الشريط/الشاشة بسببها،
     ومش بتلف كل ٢٥ ثانية. أي تعديل جديد على الصف أو مزامنة يدوية بيحرّكها. */
  if(row.tries >= 5) row.blocked = true;
  try{ await dbPut("outbox", row); }catch(e){}
  try{ await metaSet("cl_last_err", row.error); }catch(e){}
}

/* رقم فاتورة مكرر (جهاز تاني طلّع نفس الرقم وهو أوفلاين):
   بنرقّم الفاتورة المحلية برقم جديد فوق أعلى رقم معروف ونعيد المحاولة،
   بدل ما العملية تفضل سامة وتعلّق الطابور كله. الرقم القديم بيتحفظ. */
async function renumberSale(row){
  var p = row.payload || {};
  if(!p.id || !S.store) return false;
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id === S.store.id; });
  var maxNo = Number(p.invoice_no || 0);
  sales.forEach(function(s){ if(Number(s.invoice_no || 0) > maxNo) maxNo = Number(s.invoice_no); });
  var reg = String(p.register_id || S.store.register_id || "1");
  var cKey = S.store.id + ":" + reg;
  var c = await dbGet("counters", cKey);
  var next = Math.max(maxNo + 1, Number((c && c.next) || 0), S.store.invoice_start || 1001);
  var local = await dbGet("sales", p.id);
  if(local){
    local.renumbered_from = local.invoice_no;
    local.invoice_no = next;
    await dbPut("sales", local);
  }
  await dbPut("counters", Object.assign({}, c || {}, { key:cKey, next:next + 1 }));
  row.payload = Object.assign({}, p, { invoice_no:next, renumbered_from:p.invoice_no });
  row.fp = fingerprint("sale", row.payload, row.lines);
  row.tries = 0; row.blocked = false; row.error = null;
  await dbPut("outbox", row);
  return true;
}

var _flushing = null;
var _lastFlush = { pushed:0, failed:0, blocked:0, at:null };
export function flushStats(){ return _lastFlush; }

/* flush واحد في المرة: enqueue كان بينده flush مع كل عملية،
   فدفعات متداخلة بتتبعت في نفس الوقت وتتخانق على نفس الصفوف */
export function flush(force){
  if(_flushing) return _flushing;
  _flushing = flushInner(!!force).then(
    function(v){ _flushing = null; return v; },
    function(e){ _flushing = null; throw e; }
  );
  return _flushing;
}

async function flushInner(force){
  if(!cloudOn()) return 0;
  var t = await getToken();
  if(!t) return 0;
  var totalPushed = 0, totalFailed = 0;
  var attempted = {};   /* عملية فشلت في المحاولة دي ما تتجرّبش تاني في نفس الـ flush */
  for(var pass=0; pass<3; pass++){
    var rows = (await clRows()).filter(function(r){ return !r.sent && !r.discarded_at; });
    rows = await dedupeUnsent(rows);
    var ready = sortOps(rows.filter(function(r){ return (force || !r.blocked) && !attempted[r.id]; }));
    if(!ready.length) break;
    var pushedThisPass = 0;
    var CHUNK = 20;
    for(var i=0;i<ready.length;i+=CHUNK){
      var chunk = ready.slice(i, i + CHUNK);
      var ops = chunk.map(function(r){
        return { kind:r.kind.slice(3), payload:r.payload, lines:r.lines || [] };
      });
      try{
        await rpc("cl_push", { p_token:t, p_ops:ops });
        await markSent(chunk);
        pushedThisPass += chunk.length;
        continue;
      }catch(e){
        if(isStopError(e)) throw e;   /* شبكة/توكن: ما نحرقش محاولات، هنحاول بعدين */
        /* الدفعة وقعت: نعزل السامة بتجربة كل عملية لوحدها بنفس الترتيب */
      }
      for(var j=0;j<chunk.length;j++){
        var row = chunk[j];
        try{
          await rpc("cl_push", { p_token:t,
            p_ops:[{ kind:row.kind.slice(3), payload:row.payload, lines:row.lines || [] }] });
          await markSent([row]);
          pushedThisPass++;
        }catch(e2){
          if(isStopError(e2)) throw e2;
          var msg = String((e2 && e2.message) || e2);
          if(row.kind === "cl_sale" && /invoice_no|رقم الفاتورة|فاتورة.*(مكرر|موجود)|duplicate key.*invoice/i.test(msg)
              && !row.payload.renumbered_from){
            var fixed = false;
            try{ fixed = await renumberSale(row); }catch(_e){}
            if(fixed){
              try{
                await rpc("cl_push", { p_token:t,
                  p_ops:[{ kind:"sale", payload:row.payload, lines:row.lines || [] }] });
                await markSent([row]);
                pushedThisPass++;
                continue;
              }catch(e3){
                if(isStopError(e3)) throw e3;
                attempted[row.id] = 1;
                await markFailed(row, e3);
                totalFailed++;
                continue;
              }
            }
          }
          attempted[row.id] = 1;
          await markFailed(row, e2);
          totalFailed++;
        }
      }
    }
    totalPushed += pushedThisPass;
    if(!pushedThisPass) break;   /* مفيش تقدّم: الباقي سام/معزول، ما نلفش */
  }
  var left = (await clRows()).filter(function(r){ return !r.sent && !r.discarded_at; });
  _lastFlush = { pushed:totalPushed, failed:totalFailed,
    blocked:left.filter(function(r){ return r.blocked; }).length,
    pending:left.length, at:new Date().toISOString() };
  if(totalPushed) try{ await metaSet("cl_last_sync", _lastFlush.at); }catch(e){}
  return totalPushed;
}

/* ============================================================
   reconcile: أي صف محلي جديد/متغيّر وما اتبعتش بصمته بيتحط في الطابور.
   ده اللي بيغطي العمليات اللي مكانش ليها enqueue في الشاشات:
   مرتجع واستبدال (صفوف sale بنوع return/sale)، إلغاء وحذف واسترجاع
   فاتورة (نفس صف sale بـ void/deleted_at)، فتح وقفل وردية (shift)،
   تحصيل عميل (رصيد العميل في customer)، وتعديلات الأصناف والحجوزات
   والأقساط والموردين والمشتريات. الأنواع كلها معروفة للسيرفر أصلاً.
   ============================================================ */
var _lastReconcile = 0;

export async function reconcile(force){
  if(!cloudOn() || !S.store) return 0;
  var now = Date.now();
  if(!force && now - _lastReconcile < 60000) return 0;
  _lastReconcile = now;
  var sid = S.store.id;
  function mine(rows){ return (rows || []).filter(function(r){ return r && r.store_id === sid; }); }
  var queued = 0;
  async function put(kind, payload, lines){
    var id = await enqueue(kind, payload, lines, { defer:true });
    if(id) queued++;
  }
  var styles = mine(await dbAll("styles"));
  for(var i=0;i<styles.length;i++) await put("style", styles[i]);
  var vars = mine(await dbAll("products"));
  for(var j=0;j<vars.length;j++) await put("variant", vars[j]);
  var sups = mine(await dbAll("suppliers"));
  for(var k=0;k<sups.length;k++) await put("supplier", sups[k]);
  var custs = mine(await dbAll("customers"));
  for(var c=0;c<custs.length;c++) await put("customer", custs[c]);
  var shifts = mine(await dbAll("shifts"));
  for(var z=0;z<shifts.length;z++) await put("shift", shifts[z]);
  var purs = mine(await dbAll("purchases"));
  for(var q=0;q<purs.length;q++) await put("purchase", purs[q]);
  var res = mine(await dbAll("reservations"));
  for(var w=0;w<res.length;w++) await put("reservation", res[w]);
  var sales = mine(await dbAll("sales"));
  var items = mine(await dbAll("sale_items"));
  var bySale = {};
  items.forEach(function(it){ (bySale[it.sale_id] = bySale[it.sale_id] || []).push(it); });
  for(var r=0;r<sales.length;r++){
    var lines = (bySale[sales[r].id] || []).map(function(it){
      return { sale_id:it.sale_id, variant_id:it.product_id, product_id:it.product_id,
        name:it.name, milli:it.milli, unit_price:it.unit_price,
        line_total:it.line_total, discount:it.discount || 0 };
    });
    await put("sale", sales[r], lines);
  }
  var insts = mine(await dbAll("instalments"));
  for(var n=0;n<insts.length;n++) await put("instalment", insts[n]);
  return queued;
}

/* رفع كل البيانات المحلية للمحل (بعد التسجيل أو أول مزامنة).
   بقى هو نفسه reconcile بالقوة: dedupe بالبصمة فتكراره آمن،
   وبيشمل الأقساط والورديات والعملاء قبل الفواتير (مكانوش مترتبين). */
export async function pushEverything(){
  if(!cloudOn() || !S.store) return 0;
  var t = await getToken();
  if(!t) return 0;
  var n = await reconcile(true);
  await flush();
  return n;
}

export async function isPending(){ try{ return !!(await metaGet("cl_pending", false)); }catch(e){ return false; } }
export async function setPending(v){ await metaSet("cl_pending", !!v); }

/* ---- السحب من السيرفر (فواتير وأصناف وحجوزات من الأجهزة التانية) ---- */
function rowTime(r){
  if(!r) return 0;
  var fields = ["updated_at","voided_at","deleted_at","closed_at","paid_at","created_at"];
  var best = 0;
  fields.forEach(function(f){
    var v = r[f] ? Date.parse(r[f]) : 0;
    if(v && v > best) best = v;
  });
  return best;
}

export async function pull(){
  if(!cloudOn() || !S.store) return null;
  var t = await getToken();
  if(!t) return null;
  /* لو فيه عمليات لسه ما اترفعتش، بنرفعها الأول — عشان ما نكتبش فوق تعديل محلي */
  try{ if(await pendingOps()) await flush(); }catch(e){}
  var unsent = [];
  try{ unsent = (await clRows()).filter(function(r){ return !r.sent && !r.discarded_at; }); }catch(e){}
  var dirtyIds = {};
  unsent.forEach(function(r){
    var eid = entityIdOf(r.payload);
    if(eid) dirtyIds[eid] = 1;
  });
  var since = (await metaGet("cl_last_pull", "1970-01-01T00:00:00Z")) || "1970-01-01T00:00:00Z";
  var d = await rpc("cl_pull", { p_token:t, p_since:since });
  if(!d) return null;
  var storeId = S.store.id;
  var sales = d.sales||[], items = d.sale_items||[], variants = d.variants||[], res = d.reservations||[];
  var styles = d.styles||[], custs = d.customers||[], sups = d.suppliers||[], insts = d.instalments||[];
  var shifts = d.shifts||[], ledger = d.customer_ledger||[];
  /* خرائط محلية: الصف اللي له عملية مستنية أو نسخته المحلية أحدث ما يتكتبش فوقه.
     قبل كده variants بس اللي كانت بتتساب (وكلها مرة واحدة)، وباقي الصفوف
     بتتكتب فوق تعديلات محلية: إلغاء فاتورة يرجع، تحصيل عميل يتلغي، وهكذا. */
  async function localMap(name){
    var m = {};
    try{ (await dbAll(name)).forEach(function(r){ if(r && r.id) m[r.id] = r; }); }catch(e){}
    return m;
  }
  var maps = {
    styles: await localMap("styles"), products: await localMap("products"),
    sales: await localMap("sales"), reservations: await localMap("reservations"),
    customers: await localMap("customers"), suppliers: await localMap("suppliers"),
    instalments: await localMap("instalments"), shifts: await localMap("shifts"),
    customer_ledger: await localMap("customer_ledger")
  };
  var skippedDirty = 0, skippedSales = {};
  function accept(storeName, row){
    if(!row || row.store_id !== storeId) return false;
    if(row.id && dirtyIds[row.id]){ skippedDirty++; return false; }
    var local = row.id ? maps[storeName][row.id] : null;
    if(local && rowTime(local) > rowTime(row) + 1000) return false; /* المحلي أحدث: reconcile هيرفعه */
    return true;
  }
  var took = { sales:0, variants:0, reservations:0, styles:0, customers:0, shifts:0 };
  var storeNames = ["sales","sale_items","products","reservations","styles","customers","suppliers","instalments","shifts","customer_ledger"];
  await idbTx(storeNames, "readwrite", function(tx){
    styles.forEach(function(st){ if(accept("styles", st)){ tx.objectStore("styles").put(st); took.styles++; } });
    variants.forEach(function(v){
      if(accept("products", v)){
        tx.objectStore("products").put(Object.assign({ unit:"piece", carton_factor:1, active:true }, v));
        took.variants++;
      }
    });
    sales.forEach(function(s){
      if(accept("sales", s)){ tx.objectStore("sales").put(s); took.sales++; }
      else if(s && s.id) skippedSales[s.id] = 1;
    });
    items.forEach(function(i){
      if(i.store_id !== storeId || skippedSales[i.sale_id] || dirtyIds[i.sale_id]) return;
      tx.objectStore("sale_items").put({ id:i.id, sale_id:i.sale_id, store_id:i.store_id, product_id:i.variant_id,
        name:i.name, unit:"piece", factor:1, milli:i.milli, unit_price:i.unit_price,
        line_total:i.line_total, discount:i.discount||0 });
    });
    res.forEach(function(r){ if(accept("reservations", r)){ tx.objectStore("reservations").put(r); took.reservations++; } });
    custs.forEach(function(c){ if(accept("customers", c)){ tx.objectStore("customers").put(c); took.customers++; } });
    sups.forEach(function(p){ if(accept("suppliers", p)) tx.objectStore("suppliers").put(p); });
    insts.forEach(function(i){ if(accept("instalments", i)) tx.objectStore("instalments").put(i); });
    shifts.forEach(function(sh){ if(accept("shifts", sh)){ tx.objectStore("shifts").put(sh); took.shifts++; } });
    ledger.forEach(function(l){ if(accept("customer_ledger", l)) tx.objectStore("customer_ledger").put(l); });
  });
  /* ترقيم الفواتير: فاتورة اتعملت على جهاز تاني ما تاخدش نفس الرقم على الجهاز ده،
     والعدّاد ما ينزلش أبداً تحت أعلى رقم محلي معروف */
  var maxNo = 0;
  sales.forEach(function(x){ if(x.store_id===storeId && Number(x.invoice_no||0) > maxNo) maxNo = Number(x.invoice_no); });
  Object.keys(maps.sales).forEach(function(id){
    var s = maps.sales[id];
    if(s.store_id === storeId && Number(s.invoice_no||0) > maxNo) maxNo = Number(s.invoice_no);
  });
  if(maxNo){
    var cKey = storeId + ":" + (S.store.register_id || "1");
    var c = await dbGet("counters", cKey);
    var next = Math.max((c && c.next) || 0, maxNo + 1, S.store.invoice_start || 1001);
    if(!c || next !== c.next) await dbPut("counters", Object.assign({}, c || {}, { key:cKey, next:next }));
  }
  /* العلامة ما تتقدمش لو سِبنا صفوف عشان تعديلات محلية مستنية —
     قبل كده كانت بتتقدم والتحديثات دي بتضيع للأبد */
  if(d.now && !skippedDirty) await metaSet("cl_last_pull", d.now);
  return { sales:took.sales, items:items.length, variants:took.variants,
    reservations:took.reservations, styles:took.styles, customers:took.customers,
    shifts:took.shifts, skipped:skippedDirty };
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
  var pending = false, rows = [];
  try{ pending = await isPending(); }catch(e){}
  try{ rows = (await clRows()).filter(function(r){ return !r.sent && !r.discarded_at; }); }catch(e){}
  var unsent = rows.length;
  var bad = rows.filter(function(r){ return r.blocked || r.error; })[0];
  if(pending){
    chip.textContent = readCreds() ? "فيه بيانات لسه مش مرفوعة — بحاول أرفع" : "فيه بيانات لسه مش مرفوعة · ادخل المحل مرة";
    chip.className = "chip pending bad";
  } else if(unsent > 0){
    chip.textContent = "فيه "+unsent+" عملية مستنية · اضغط للمزامنة"
      + (bad && bad.error ? " · آخر سبب: " + String(bad.error).slice(0, 60) : "");
    chip.className = "chip pending" + (bad ? " bad" : "");
  } else {
    chip.textContent = "متزامن مع السيرفر ✓";
    chip.className = "chip pending ok";
  }
  if(!chip.getAttribute("data-clwired")){
    chip.setAttribute("data-clwired", "1");
    chip.addEventListener("click", function(){
      syncNow(true).then(function(r){
        if(r && r.registered) toast("اتسجل المحل على السيرفر ✓ — البيانات اترفعت");
        else if(r && r.ok) toast("اتزامن ✓");
        else if(r && r.reason === "need-password") toast("اكتب كلمة سر المحل في شاشة الدخول مرة واحدة عشان المزامنة تشتغل");
        else if(r && r.reason === "need-login") toast("ادخل المحل من جديد عشان المزامنة تشتغل");
        else if(r && r.reason === "no-cloud") toast("المزامنة مش متظبطة على الجهاز ده");
        else if(r && r.reason === "partial") toast("جزء اتزامن ولسه فيه عمليات واقفة — شوف سببها في شريط المزامنة");
        else toast("المزامنة مش ناجحة دلوقتي — جرّب تاني");
        renderSyncChip().catch(function(){});
      });
    });
  }
}
/* api.js بينده ده بدل ما يكتب «محلي» فوق حالة المزامنة الحقيقية */
try{ window.__clSyncChip = function(){ renderSyncChip().catch(function(){}); }; }catch(e){}

/* محاولة مزامنة واحدة: تسجيل المحل لو لسه، وبعدها رفع اللي مستني وسحب الجديد.
   force=true (ضغطة يدوية): reconcile فوري وإعادة محاولة العمليات المعزولة.
   عملية سامة ما توقّفش السحب ولا باقي الرفع — النتيجة partial بسببها. */
export async function syncNow(force){
  if(!cloudOn() || !S.store) return { ok:false, reason:"no-cloud" };
  var out = { ok:false, registered:false, pushed:0, failed:0, pending:0 };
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
  }
  var token = await getToken();
  if(!token){
    await renderSyncChip();
    return { ok:false, reason:"need-login", registered:out.registered };
  }
  var flushErr = null;
  try{
    await reconcile(!!force);
    out.pushed = await flush(!!force);
  }catch(e){
    flushErr = e;
    try{ await metaSet("cl_last_err", String(e && (e.message || e))); }catch(_e){}
  }
  /* السحب بيحصل حتى لو الرفع وقع جزئياً — pull نفسه بيحمي الصفوف المستنية */
  try{ await pull(); }catch(e){ if(!flushErr) flushErr = e; }
  var st = flushStats();
  out.failed = st.failed || 0;
  try{ out.pending = await pendingOps(); }catch(e){}
  if(flushErr && !out.pushed){
    await renderSyncChip();
    return { ok:false, reason:"flush-failed", registered:out.registered,
      error:String(flushErr && (flushErr.message || flushErr)), pending:out.pending };
  }
  try{ await metaSet("cl_last_sync", new Date().toISOString()); }catch(e){}
  out.ok = out.pending === 0;
  if(!out.ok) out.reason = "partial";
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
  syncNow(!!force).catch(function(){});
}

export function startAutoSync(){
  if(timer || !cloudOn()) return;
  timer = setInterval(function(){ if(!document.hidden) tick(false); }, 60000);
  window.addEventListener("online", function(){ tick(true); });
  window.addEventListener("focus", function(){ tick(false); });
  document.addEventListener("visibilitychange", function(){ if(!document.hidden) tick(false); });
  /* زرار «زامن دلوقتي» وشاشة المزامنة في api.js بيبعتوا الحدث ده */
  window.addEventListener("cl-sync-now", function(){ tick(true); });
  setTimeout(function(){ tick(true); }, 1200);
  renderSyncChip().catch(function(){});
}

/* للاختبار بس: دوال نقية من غير شبكة/قاعدة */
export var __test = { fingerprint:fingerprint, normalizePayload:normalizePayload,
  normalizeLines:normalizeLines, sortOps:sortOps, orderKey:orderKey, stable:stable };
