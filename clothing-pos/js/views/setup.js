import { flushOutbox, isCloud, isNetworkError, outboxPut, refreshPending, sbRpc } from "../api.js";
import { clearRemember, rememberStore, rememberUser, startSession } from "../auth.js";
import { APP_VERSION, S } from "../config.js";
import { dbAll, dbDel, dbGet, dbPut, idbTx, metaGet, metaSet } from "../db.js";
import { activationCheck, cloudOn, getToken as getCloudToken, isPending, pull, pushEverything, registerLocalStore, setPending, setPendingCreds, setToken as setCloudToken, startAutoSync, storeLogin, userLogin, renderSyncChip } from "../cloud.js";
import { $, esc, isoDay, makeHash, toast, uid, verifyHash } from "../util.js";


function showSetup(){
  $("bootScreen").classList.add("hidden");
  $("storeLogin").classList.add("hidden");
  $("userLogin").classList.add("hidden");
  $("app").classList.add("hidden");
  $("lockScreen").classList.add("hidden");
  $("setupScreen").classList.remove("hidden");
  $("setupModeNote").textContent = (isCloud() ? "Supabase (سحابي)" : "محلي على الجهاز (IndexedDB)") + " · إصدار " + APP_VERSION;
}

function showStoreLogin(){
  $("bootScreen").classList.add("hidden");
  $("setupScreen").classList.add("hidden");
  $("userLogin").classList.add("hidden");
  $("app").classList.add("hidden");
  $("lockScreen").classList.add("hidden");
  $("storeLogin").classList.remove("hidden");
  /* الفرع اللي كان مفتوح بيتفضل مكتوب في كود المحل بعد إعادة التحميل */
  try {
    var rr = JSON.parse(localStorage.getItem("pos_remember_v1") || "null");
    if(rr && rr.storeCode && !$("storeCode").value) $("storeCode").value = rr.storeCode;
  } catch(e){}
  $("modeBox").innerHTML = isCloud()
    ? '<b>وضع التشغيل:</b> Supabase — التحقق من كلمة السر والرقم السري بيتم على السيرفر، والعمليات بتتزامن تلقائياً.'
    : '<b>وضع التشغيل:</b> محلي على الجهاز — البيانات محفوظة في قاعدة بيانات المتصفح (IndexedDB)، ومفيش حاجة بتتبعت لحد.';
}


$("setupForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var errBox = $("setupErr");
  errBox.classList.add("hidden");
  function fail(msg){ errBox.textContent=msg; errBox.classList.remove("hidden"); }
  var name = $("suName").value.trim();
  var code = $("suCode").value.trim();
  var pass = $("suPass").value, pass2 = $("suPass2").value;
  var mgrName = $("suMgrName").value.trim(), mgrPin = $("suMgrPin").value.trim();
  var act = $("suActivation").value.trim();
  if(!name || !code) return fail("اسم المحل وكود المحل مطلوبين.");
  if(pass.length<4) return fail("كلمة سر المحل لازم ٤ حروف أو أكتر.");
  if(pass!==pass2) return fail("كلمة السر والتأكيد مش متطابقين.");
  if(!act) return fail("كود التفعيل مطلوب — اطلبه من صاحب البرنامج.");
  /* التفعيل بيتحقق على السيرفر بس (cl_activation_check) وقبل أي كتابة محلية —
     مفيش كود ثابت في التطبيق، وأي رد غير «صح» صريح (غلط/مفيش نت/السيرفر واقع)
     بيوقف الإنشاء: fail-closed، مش بنعدّي على أمل إن التسجيل يظبط بعدين. */
  if(!cloudOn()) return fail("إنشاء محل جديد بيحتاج اتصال بالسيرفر للتحقق من كود التفعيل — وصّل النت وجرّب تاني.");
  var _actOk = null;
  try{ _actOk = await activationCheck(act); }catch(_ae){ _actOk = null; }
  if(_actOk !== true) return fail(_actOk === false
    ? "كود التفعيل غير صحيح — اتأكد من الكود اللي وصلك من صاحب البرنامج وجرّب تاني."
    : "مقدرناش نتحقق من كود التفعيل على السيرفر — اتأكد من النت وجرّب تاني. المحل ما اتعملش.");
  if(!mgrName) return fail("اسم المدير مطلوب.");
  if(mgrPin.length<4) return fail("رقم سر المدير لازم ٤ أرقام أو أكتر.");
  var existing = await dbAll("stores");
  if(existing.some(function(s){ return s.code===code; })) return fail("كود المحل ده مستخدم بالفعل على الجهاز.");
  var cashName = $("suCashName").value.trim(), cashPin = $("suCashPin").value.trim();
  if(cashName && cashPin.length<4) return fail("رقم سر الكاشير لازم ٤ أرقام أو أكتر.");

  if(isCloud()){
    try {
      var reg = await sbRpc("pos_register_store", {
        p_code: code, p_password: pass, p_name: name, p_manager_name: mgrName, p_pin: mgrPin,
        p_phone: $("suPhone").value.trim() || null, p_address: $("suAddress").value.trim() || null,
        p_tax: $("suTax").value.trim() || null, p_register_id: $("suRegister").value.trim() || "1",
        p_vat_bp: Math.round((parseFloat($("suVat").value)||0)*100), p_vat_mode: $("suVatMode").value,
        p_activation: act
      });
      if(!reg || !reg.token) throw new Error("السيرفر رجّع رد غير متوقع.");
      S.cfg.sb_token = reg.token;
      await metaSet("cfg", S.cfg);
      S.sbToken = reg.token;
      var srvStore = Object.assign({}, reg.store, { pass: await makeHash(pass), cached_at:new Date().toISOString() });
      var mgr = { id: reg.user.id, store_id: reg.store.id, name: reg.user.name, role:"manager", active:true,
                  pin: await makeHash(mgrPin), created_at:new Date().toISOString() };
      var users = [mgr];
      if(cashName){
        var cu = await sbRpc("pos_user_add", { p_token: reg.token, p_name: cashName, p_role:"cashier", p_pin: cashPin });
        users.push({ id: cu.id, store_id: reg.store.id, name: cu.name, role:"cashier", active:true,
                     pin: await makeHash(cashPin), created_at:new Date().toISOString() });
      }
      var seed = $("suDemo").checked ? demoSeed() : { styles:[], products:[] };
      await idbTx(["stores","users","styles","products"], "readwrite", function(t){
        t.objectStore("stores").put(srvStore);
        users.forEach(function(u){ t.objectStore("users").put(u); });
        seed.styles.forEach(function(st){ st.store_id = reg.store.id; t.objectStore("styles").put(st); });
        seed.products.forEach(function(p){ p.store_id = reg.store.id; t.objectStore("products").put(p); });
      });
      await metaSet("mode", "supabase");
      S.store = srvStore;
      // الأصناف اللي اتزرعت محلياً لازم تتبعت للسيرفر قبل أي بيع
      var seeded = await dbAll("products");
      if(seeded.length){
        await idbTx(["outbox"], "readwrite", function(t){
          seeded.forEach(function(p){ if(p.store_id === reg.store.id) outboxPut(t, "product", p, p.id); });
        });
        // مش بنبعت الأصناف هنا: التوكن الحالي توكن محل من غير مستخدم،
        // وإضافة الأصناف محتاجة صلاحية inventory_edit — هتتبعت أول ما المدير يدخل.
        await refreshPending();
      }
      toast("اتعمل المحل على Supabase ✓ — ادخل بالكود والرقم السري");
      if(reg.recovery_code){
        $("recShowCode").textContent = reg.recovery_code;
        $("setupForm").classList.add("hidden");
        $("recShowPanel").classList.remove("hidden");
        $("recShowDone").addEventListener("click", function(){
          $("recShowPanel").classList.add("hidden");
          $("setupForm").classList.remove("hidden");
          $("storeCode").value = code; $("storePass").value = "";
          showStoreLogin(); $("storePass").focus();
        }, { once:true });
        return;
      }
      $("storeCode").value = code; $("storePass").value = "";
      showStoreLogin(); $("storePass").focus();
      return;
    } catch(ex) {
      var m = String(ex.message || ex);
      fail("مقدرناش نعمل المحل على السيرفر: " + m);
      if(/متسجل بالفعل|already/i.test(m)){ $("storeCode").value = code; showStoreLogin(); $("storePass").focus(); }
      return;
    }
  }

  var storeId = uid();
  var store = {
    id: storeId, code: code, name: name, address: $("suAddress").value.trim(), phone: $("suPhone").value.trim(),
    tax_reg_no: $("suTax").value.trim(), register_id: ($("suRegister").value.trim()||"1"),
    vat_bp: Math.round((parseFloat($("suVat").value)||0)*100), vat_mode: $("suVatMode").value,
    scale_mode: "weight", qr_payload: "", invoice_start: 1001,
    pass: await makeHash(pass), created_at: new Date().toISOString(),
    subscription_type: null, subscription_ends_at: null
  };
  var mgr = { id: uid(), store_id: storeId, name: mgrName, role:"manager", active:true, pin: await makeHash(mgrPin), created_at:new Date().toISOString() };
  var users = [mgr];
  if(cashName) users.push({ id: uid(), store_id: storeId, name: cashName, role:"cashier", active:true, pin: await makeHash(cashPin), created_at:new Date().toISOString() });

  var seed = $("suDemo").checked ? demoSeed() : { styles:[], products:[] };
  await idbTx(["stores","users","styles","products"], "readwrite", function(t){
    t.objectStore("stores").put(store);
    users.forEach(function(u){ t.objectStore("users").put(u); });
    seed.styles.forEach(function(st){ st.store_id = storeId; t.objectStore("styles").put(st); });
    seed.products.forEach(function(p){ p.store_id = storeId; t.objectStore("products").put(p); });
  });
  await metaSet("mode", S.mode);
  await metaSet("cl_activation", act);
  S.store = store; S.users = users;
  if(cloudOn()){
    try{
      await registerLocalStore(pass, mgrPin);
      toast("اتعمل المحل على السيرفر ✓ — بياناته محفوظة أونلاين");
    }catch(e){
      await setPending(true);
      try{ await metaSet("cl_last_err", String(e && (e.message||e))); }catch(_e){}
      try{ setPendingCreds(pass, mgrPin); }catch(_e){}
      try{ startAutoSync(); }catch(_e){}
      try{ renderSyncChip(); }catch(_e){}
      toast("المحل اتعمل على الجهاز — المزامنة بتحاول لوحدها، وأول ما النت يرجع هيتسجل على السيرفر");
    }
  }
  toast("تم إنشاء المحل. ادخل بكود المحل وكلمة السر.");
  $("storeCode").value = code;
  $("storePass").value = "";
  showStoreLogin();
  $("storePass").focus();
});



/* أصناف تجريبية لمحل ملابس: كل صنف بمقاساته وألوانه وباركود لكل متغيّر */
function demoSeed(){
  var now = new Date().toISOString();
  var styles = [], products = [];
  var bc = 2990000000001;
  function ST(name, brand, cat, sizes, colors, price, cost, stock){
    var styleId = uid();
    var code = "ST-" + String(styles.length+1).padStart(4,"0");
    styles.push({ id:styleId, store_id:null, code:code, name:name, brand:brand, category:cat,
      price:price, cost:cost, sizes:sizes.slice(), colors:colors.slice(), created_at:now, updated_at:now });
    sizes.forEach(function(sz){
      colors.forEach(function(c){
        products.push({ id:uid(), store_id:null, style_id:styleId, code:code, name:name, brand:brand, category:cat,
          size:sz, color:c.name, color_hex:c.hex, barcode:String(bc++), sell_price:price, buy_price:cost,
          stock_milli:stock*1000, min_milli:2000, unit:"piece", carton_factor:1, active:true,
          created_at:now, updated_at:now });
      });
    });
  }
  var C = {
    black:{name:"أسود",hex:"#14181F"}, white:{name:"أبيض",hex:"#FFFFFF"}, beige:{name:"بيج",hex:"#D8C7AE"},
    navy:{name:"كحلي",hex:"#1E2A5A"}, maroon:{name:"خمري",hex:"#6B1F2A"}, sky:{name:"أزرق فاتح",hex:"#8FB8DE"},
    sand:{name:"بيج رملي",hex:"#CBB79A"}, brown:{name:"بني",hex:"#7B4B2A"}, pink:{name:"وردي",hex:"#D98BA6"},
    blue:{name:"أزرق",hex:"#2F6FB5"}
  };
  ST("تيشيرت قطن أوفرسايز","كوتون هاوس","رجالي",["S","M","L","XL"],[C.black,C.white,C.beige],45000,21000,4);
  ST("جاكيت جينز","أوربان جينز","رجالي",["S","M","L","XL"],[C.navy],85000,48000,2);
  ST("فستان سواريه","نوار بوتيك","حريمي",["S","M","L"],[C.maroon,C.black],125000,70000,2);
  ST("حذاء رياضي","ستيب ون","أحذية",["40","41","42","43"],[C.white,C.black],78000,42000,3);
  ST("قميص كلاسيك","كلاسيك مود","رجالي",["S","M","L","XL"],[C.sky,C.white],52000,26000,3);
  ST("بنطلون شينو","تيلور إيجيبت","رجالي",["S","M","L","XL"],[C.sand,C.navy],43000,22000,3);
  ST("شنطة كتف","ليذر كرافت","شنط",["موحد"],[C.brown,C.black],64000,33000,3);
  ST("طقم أطفال","كيدز زون","أطفال",["2","4","6","8"],[C.blue,C.pink],39000,19000,3);
  try{ metaSet("style_seq", styles.length); metaSet("barcode_seq", 100000); }catch(e){}
  return { styles:styles, products:products };
}

function demoProducts(){ return demoSeed().products; }


/* ---- دخول المحل ---- */

$("storeForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var err = $("storeErr");
  err.classList.add("hidden");
  function fail(m){ err.textContent=m; err.classList.remove("hidden"); }
  var code = $("storeCode").value.trim(), pass = $("storePass").value;
  if(!code || !pass) return fail("ادخل كود المحل وكلمة السر.");
  try {
    if(isCloud()){
      try {
        var r = await sbRpc("pos_store_login", { p_code:code, p_password:pass });
        if(!r || !r.store) return fail("كود المحل أو كلمة السر غلط.");
        S.store = r.store;
        S.users = (r.users||[]).map(function(u){ return { id:u.id, store_id:r.store.id, name:u.name, role:u.role, active:true }; });
        S.sbToken = r.token || null;
        if(S.sbToken){ S.cfg.sb_token = S.sbToken; await metaSet("cfg", S.cfg); }
        // خزّن نسخة محلية من بيانات المحل والمستخدمين
        // نخزّن hash كلمة السر اللي اتكتبت دلوقتي، عشان دخول المحل يشتغل من غير نت بعد كده
        // نسخة قديمة بنفس كود المحل على الجهاز (محل اتشال واتعمل تاني): تتشال الأول
        // عشان فهرس الكود الفريد مايرفضش الحفظ ويدّي «خطأ في قاعدة البيانات»
        var _dups = (await dbAll("stores")).filter(function(s){ return s.code===r.store.code && s.id!==r.store.id; });
        for(var _d=0;_d<_dups.length;_d++){ await dbDel("stores", _dups[_d].id); }
        await dbPut("stores", Object.assign({}, r.store, { pass: await makeHash(pass), cached_at:new Date().toISOString() }));
        for(var i=0;i<S.users.length;i++){
          var oldU = await dbGet("users", S.users[i].id);
          if(oldU && oldU.pin) S.users[i].pin = oldU.pin;
          await dbPut("users", S.users[i]);
        }
      } catch(netEx){
        if(!isNetworkError(netEx)) throw netEx;
        // مفيش نت: نفتح بالنسخة المحفوظة على الجهاز
        var cachedStores = await dbAll("stores");
        var cst = cachedStores.filter(function(s){ return s.code===code; })[0];
        if(!cst) return fail("مفيش اتصال بالإنترنت، ومفيش نسخة محفوظة من المحل ده على الجهاز. افتحه مرة واحدة والنت شغال الأول.");
        var okLocal = await verifyHash(pass, cst.pass);
        if(!okLocal) return fail("كلمة السر غلط.");
        S.store = cst;
        S.users = (await dbAll("users")).filter(function(u){ return u.store_id===cst.id && u.active!==false; });
        S.offlineLogin = true;
        S.offlinePass = pass;   // في الذاكرة بس، عشان نجدّد التوكن أول ما النت يرجع
        toast("دخلت من النسخة المحفوظة على الجهاز — المزامنة هتشتغل أول ما النت يرجع");
      }
    } else {
      var stores = await dbAll("stores");
      var st = stores.filter(function(s){ return s.code===code; })[0] || stores.filter(function(s){ return String(s.code||"").toLowerCase()===code.toLowerCase(); })[0];
      if(!st && cloudOn()){
        /* جهاز جديد: المحل متسجل على السيرفر — بننزّل بياناته ونسجّل نسخة محلية بنفس المعرّف */
        var r2;
        try { r2 = await storeLogin(code, pass); }
        catch(ex2){ return fail("مقدرناش نفتح المحل من السيرفر: " + (ex2.message || ex2)); }
        if(!r2 || !r2.store) return fail("كود المحل أو كلمة السر غلط.");
        var localStore = Object.assign({}, r2.store, { pass: await makeHash(pass), invoice_start: 1001,
          scale_mode:"weight", qr_payload:"", cached_at:new Date().toISOString() });
        var _dups2 = (await dbAll("stores")).filter(function(x){ return x.code===r2.store.code && x.id!==r2.store.id; });
        for(var _d2=0; _d2<_dups2.length; _d2++){ await dbDel("stores", _dups2[_d2].id); }
        await dbPut("stores", localStore);
        var freshUsers = (r2.users||[]).map(function(u){ return { id:u.id, store_id:r2.store.id, name:u.name, role:u.role, active:true }; });
        for(var _u=0; _u<freshUsers.length; _u++) await dbPut("users", freshUsers[_u]);
        await setCloudToken(r2.token);
        await setPending(false);
        S._storePass = pass;
        S.store = localStore; S.users = freshUsers;
        var got = null;
        try { got = await pull(); }
        catch(ex3){ toast("اتفتح المحل، بس تنزيل البيانات مشي ناقص — افتح الصفحة تاني والنت شغال"); }
        if(got) toast("اتفتح المحل من السيرفر ✓ — " + got.sales + " فاتورة و" + got.variants + " صنف");
      } else {
        if(!st) return fail("كود المحل غلط — مفيش محل بالكود ده على الجهاز.");
        var ok = await verifyHash(pass, st.pass);
        if(!ok && cloudOn()){
          /* كلمة السر ممكن تكون اتغيّرت على السيرفر/جهاز تاني: جرّب cl_store_login
             وحدّث النسخة المحلية لو نجحت، بدل رفض نهائي */
          try{
            var _r3 = await storeLogin(st.code, pass);
            if(_r3 && _r3.store){
              st.pass = await makeHash(pass); await dbPut("stores", st);
              if(_r3.token) await setCloudToken(_r3.token);
              ok = true;
            }
          }catch(_e3){}
        }
        if(!ok) return fail("كلمة السر غلط.");
        S._storePass = pass;   /* في الذاكرة بس — بنستخدمها لو المحل لسه مش متسجل على السيرفر */
        S.store = st;
        S.users = (await dbAll("users")).filter(function(u){ return u.store_id===st.id && u.active!==false; });
      }
    }
  } catch(ex){
    return fail("تعذّر الدخول: "+(ex.message||ex));
  }
  if(!S.users.length) return fail("مفيش مستخدمين متسجلين على المحل ده. لازم مدير يضيف مستخدم من الإعدادات.");
  var rmS = $("rememberStore");
  if(rmS && rmS.checked) rememberStore(); else clearRemember();
  openUserLogin();
});


$("backToStore").addEventListener("click", function(){
  S.store=null; S.user=null; S.users=[]; S.sbToken=null;
  S.approval=null; S.approvalsByOp={}; S.managerUntil=0; S.offlinePass=null; S.offlinePin=null; S._storePass=null;
  if(S.cfg && S.cfg.sb_token){ delete S.cfg.sb_token; metaSet("cfg", S.cfg).catch(function(){}); }
  $("userLogin").classList.add("hidden"); $("storeLogin").classList.remove("hidden");
});


$("toSetupBtn").addEventListener("click", showSetup);


$("toStoreLoginBtn").addEventListener("click", showStoreLogin);


/* ---- استرجاع كلمة سر المحل ---- */

function showRecover(){
  ["setupScreen","storeLogin","userLogin","app"].forEach(function(id){ var el=$(id); if(el) el.classList.add("hidden"); });
  $("recoverScreen").classList.remove("hidden");
  $("recErr").classList.add("hidden");
  $("recNewBox").classList.add("hidden");
  $("recForm").classList.remove("hidden");
  $("recCode").focus();
}

$("toRecoverBtn").addEventListener("click", showRecover);
$("recBack").addEventListener("click", function(){ $("recoverScreen").classList.add("hidden"); showStoreLogin(); });

$("recForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var err = $("recErr");
  err.classList.add("hidden");
  var p1 = $("recPass").value, p2 = $("recPass2").value;
  if(p1.length < 4) { err.textContent = "كلمة السر الجديدة لازم ٤ خانات أو أكتر."; err.classList.remove("hidden"); return; }
  if(p1 !== p2) { err.textContent = "كلمة السر والتأكيد مش متطابقين."; err.classList.remove("hidden"); return; }
  if(!isCloud()){ err.textContent = "الاسترجاع بيحتاج اتصال بالإنترنت."; err.classList.remove("hidden"); return; }
  try{
    var r = await sbRpc("pos_store_recover", { p_code: $("recCode").value.trim(), p_recovery: $("recRecovery").value.trim(), p_new_password: p1 });
    if(!r || !r.ok) throw new Error("مقدرناش نغيّر كلمة السر.");
    var stores = await dbAll("stores");
    var st = stores.filter(function(x){ return x.code === $("recCode").value.trim(); })[0];
    if(st){
      st.pass = await makeHash(p1);
      await idbTx(["stores"], "readwrite", function(t){ t.objectStore("stores").put(st); });
    }
    $("recNewCode").textContent = r.recovery_code || "—";
    $("recNewBox").classList.remove("hidden");
    $("recForm").classList.add("hidden");
    $("recPass").value = ""; $("recPass2").value = "";
  } catch(ex){
    var m = String(ex.message || ex);
    err.textContent = /غلط/.test(m) ? "كود المحل أو كود الاسترجاع غلط." : m;
    err.classList.remove("hidden");
  }
});



/* ---- دخول المستخدم ---- */

var selectedUserId = null;


function openUserLogin(){
  $("storeLogin").classList.add("hidden");
  $("lockScreen").classList.add("hidden");
  $("userLogin").classList.remove("hidden");
  $("userLoginStoreName").textContent = S.store.name;
  $("userPick").innerHTML = S.users.map(function(u,i){
    return '<button type="button" class="user-btn '+(u.role==="cashier"?"cashier":"")+(i===0?" sel":"")+'" data-uid="'+esc(u.id)+'">'
      +'<span class="avatar">'+esc(u.name.trim().charAt(0))+'</span><span><b>'+esc(u.name)+'</b><br><span class="role">'
      +(u.role==="manager"?"مدير المحل":"كاشير")+'</span></span></button>';
  }).join("");
  selectedUserId = S.users[0].id;
  var hint = $("pinHint");
  if(hint){
    var noPin = S.users.filter(function(u){ return !u.pin; }).length;
    if(noPin){
      hint.classList.remove("hidden");
      hint.innerHTML = "أول دخول للمستخدم ده على الجهاز ده — اكتب رقمه السري المسجل على السيرفر، وهيتتحقق منه أونلاين قبل ما يتحفظ على الجهاز ده.";
    } else hint.classList.add("hidden");
  }
  $("userPin").value="";
  $("userErr").classList.add("hidden");
  var btns = document.querySelectorAll("#userPick .user-btn");
  for(var i=0;i<btns.length;i++){
    btns[i].addEventListener("click", function(){
      for(var j=0;j<btns.length;j++) btns[j].classList.remove("sel");
      this.classList.add("sel"); selectedUserId = this.getAttribute("data-uid"); $("userPin").focus();
    });
  }
}

$("userForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var err=$("userErr");
  err.classList.add("hidden");
  var u = S.users.filter(function(x){ return x.id===selectedUserId; })[0];
  if(!u){ err.textContent="اختار المستخدم."; err.classList.remove("hidden"); return; }
  var pin = $("userPin").value.trim();
  try {
    if(isCloud()){
      try {
        var r = await sbRpc("pos_user_login", { p_token:S.sbToken, p_user_id:u.id, p_pin:pin });
        if(!r || !r.user) throw new Error("الرقم السري غلط.");
        S.user = r.user;
        if(r.token){ S.sbToken = r.token; S.cfg.sb_token = r.token; await metaSet("cfg", S.cfg); }
        // نخزّن الـ hash محلياً عشان الدخول يشتغل من غير نت
        var recOk = await dbGet("users", u.id);
        // مستخدم جديد اتضاف من شاشة المستخدمين: مفيش له سجل محلي، فنعمله هنا عشان يقدر يدخل من غير نت بعد كده
        if(!recOk) recOk = { id:u.id, store_id:S.store.id, name:u.name, role:u.role, active:true };
        recOk.pin = await makeHash(pin); recOk.name = S.user.name; recOk.role = S.user.role; await dbPut("users", recOk);
      } catch(exNet){
        if(!isNetworkError(exNet)) throw exNet;
        var recOff = await dbGet("users", u.id);
        var okOff = await verifyHash(pin, recOff && recOff.pin);
        if(!okOff) throw new Error("مفيش اتصال، والرقم السري مش متحقق منه على الجهاز ده. دخل مرة والنت شغال الأول.");
        S.user = recOff;
        S.offlineLogin = true;
        S.offlinePin = pin;     // في الذاكرة بس، عشان نجدّد التوكن أول ما النت يرجع
      }
    } else {
      var rec = await dbGet("users", u.id);
      if(rec && rec.pin && await verifyHash(pin, rec.pin)){
        /* جهاز معروف: الرقم اتتحقق منه على السيرفر قبل كده واتحفظ hash محلي */
        S.user = Object.assign({}, rec); delete S.user.pin;
      } else {
        /* الرقم المحفوظ على الجهاز مش مطابق (اتغيّر على السيرفر أو جهاز تاني):
           ما نرفضش نهائي، نتحقق من السيرفر تحت ونحدّث النسخة المحلية لو صح */
        /* جهاز جديد / مستخدم لسه ما دخلش هنا: ممنوع يخترع رقم سري محلي —
           لازم الرقم المسجل على السيرفر يتحقق منه بـ cl_user_login الأول،
           وبعد النجاح بس بنحفظ hash على الجهاز للدخول الأوفلاين بعد كده. */
        if(pin.length < 4) throw new Error("الرقم السري غلط.");
        if(!cloudOn()) throw new Error("المستخدم ده لسه ما دخلش على الجهاز ده، ومفيش إعدادات سيرفر للتحقق من رقمه السري.");
        var _tok = null;
        try{ _tok = await getCloudToken(); }catch(_te){}
        var _srv = null, _srvErr = null;
        async function _tryLogin(tok){
          var r = await userLogin(tok, u.id, pin);
          if(!r || r.ok === false || !(r === true || r.id || r.user || r.token || r.ok === true)) throw new Error("الرقم السري غلط.");
          return r;
        }
        try{ if(_tok) _srv = await _tryLogin(_tok); }catch(_e1){ _srvErr = _e1; }
        if(!_srv && S._storePass && S.store && S.store.code){
          /* التوكن المحفوظ ممكن يكون منتهي/مش موجود: نجدّده بكلمة سر المحل اللي لسه مكتوبة */
          try{
            var _sl = await storeLogin(S.store.code, S._storePass);
            if(_sl && _sl.token){ await setCloudToken(_sl.token); _srv = await _tryLogin(_sl.token); _srvErr = null; }
          }catch(_e2){ _srvErr = _e2; }
        }
        if(!_srv) throw new Error(_srvErr && /غلط|invalid|pin/i.test(String(_srvErr.message||_srvErr))
          ? "الرقم السري غلط."
          : "مقدرناش نتحقق من الرقم السري على السيرفر — أول دخول على الجهاز ده بيحتاج نت. جرّب والنت شغال.");
        if(_srv && _srv.token){ try{ await setCloudToken(_srv.token); }catch(_e3){} }
        var _su = (_srv && (_srv.user || _srv)) || {};
        var nrec = Object.assign({}, rec || { id:u.id, store_id:S.store.id, active:true },
          { name:_su.name || u.name, role:_su.role || u.role, pin: await makeHash(pin) });
        await dbPut("users", nrec);
        S.user = Object.assign({}, nrec); delete S.user.pin;
        toast("اتتحقق من رقمك السري على السيرفر واتحفظ على الجهاز ده");
      }
    }
  } catch(ex){
    err.textContent = ex.message || "الرقم السري غلط.";
    err.classList.remove("hidden");
    return;
  }
  /* محل اتعمل على الجهاز قبل ما المزامنة تشتغل: بيتسجل على السيرفر أول ما المدير يدخل،
     وبنرفع معاه كل البيانات المحلية بدل ما نعمل محل تاني */
  if(cloudOn() && S.store && S.user && S.user.role === "manager" && S._storePass){
    try{
      if(await isPending()){
        await registerLocalStore(S._storePass, pin);
        toast("اتسجل المحل على السيرفر ✓ — البيانات المحلية اترفعت");
      }
    }catch(_e){
      try{ await metaSet("cl_last_err", String(_e && (_e.message || _e))); }catch(__e){}
    }
  }
  /* رفعة تأسيسية مرة واحدة لكل محل: بترفع أي بيانات اتعملت قبل ما المزامنة بتاعتها تتظبط
     (زي العملاء القدام) — والرفع كله upsert فمفيش تكرار على السيرفر */
  if(cloudOn() && S.store && S.user && S.user.role === "manager"){
    try{
      var _done = await metaGet("cl_backfill_v1", false);
      if(!_done){ await pushEverything(); await metaSet("cl_backfill_v1", true); }
    }catch(_e2){}
  }
  S.managerUntil = S.user.role==="manager" ? Date.now()+10*60000 : 0;
  var rmU = $("rememberUser");
  if(rmU && rmU.checked) rememberUser(); else clearRemember();
  await startSession();
});

export { showSetup, showStoreLogin, showRecover, demoProducts, selectedUserId, openUserLogin };
