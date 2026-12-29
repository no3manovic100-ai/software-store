import { flushOutbox, isCloud, isNetworkError, outboxPut, refreshPending, sbRpc } from "../api.js";
import { clearRemember, rememberStore, rememberUser, startSession } from "../auth.js";
import { S } from "../config.js";
import { dbAll, dbDel, dbGet, dbPut, idbTx, metaSet } from "../db.js";
import { $, esc, isoDay, makeHash, toast, uid, verifyHash } from "../util.js";


function showSetup(){
  $("bootScreen").classList.add("hidden");
  $("storeLogin").classList.add("hidden");
  $("userLogin").classList.add("hidden");
  $("app").classList.add("hidden");
  $("lockScreen").classList.add("hidden");
  $("setupScreen").classList.remove("hidden");
  $("setupModeNote").textContent = isCloud() ? "Supabase (سحابي)" : "محلي على الجهاز (IndexedDB)";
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
    var rr = JSON.parse(localStorage.getItem("rpos_remember_v1") || "null");
    if(rr && rr.storeCode && !$("storeCode").value) $("storeCode").value = rr.storeCode;
  } catch(e){ console.warn("[setup:showStoreLogin:remembered-store-code]", e); }
  $("modeBox").innerHTML = isCloud()
    ? '<b>وضع التشغيل:</b> Supabase — التحقق من كلمة السر والرقم السري بيتم على السيرفر، والعمليات بتتزامن تلقائياً.'
    : '<b>وضع التشغيل:</b> محلي على الجهاز — البيانات محفوظة في قاعدة بيانات المتصفح (IndexedDB)، ومفيش حاجة بتتبعت لحد.';
}


if($("setupForm")) $("setupForm").addEventListener("submit", async function(e){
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
      await idbTx(["stores","users","products"], "readwrite", function(t){
        t.objectStore("stores").put(srvStore);
        users.forEach(function(u){ t.objectStore("users").put(u); });
        if($("suDemo").checked){ demoProducts().forEach(function(p){ p.store_id = reg.store.id; t.objectStore("products").put(p); }); }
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
    qr_payload: "", invoice_start: 1001,
    pass: await makeHash(pass), created_at: new Date().toISOString(),
    subscription_type: null, subscription_ends_at: null
  };
  var mgr = { id: uid(), store_id: storeId, name: mgrName, role:"manager", active:true, pin: await makeHash(mgrPin), created_at:new Date().toISOString() };
  var users = [mgr];
  if(cashName) users.push({ id: uid(), store_id: storeId, name: cashName, role:"cashier", active:true, pin: await makeHash(cashPin), created_at:new Date().toISOString() });

  await idbTx(["stores","users","products"], "readwrite", function(t){
    t.objectStore("stores").put(store);
    users.forEach(function(u){ t.objectStore("users").put(u); });
    if($("suDemo").checked){
      demoProducts().forEach(function(p){ p.store_id = storeId; t.objectStore("products").put(p); });
    }
  });
  await metaSet("mode", S.mode);
  toast("تم إنشاء المحل. ادخل بكود المحل وكلمة السر.");
  $("storeCode").value = code;
  $("storePass").value = "";
  showStoreLogin();
  $("storePass").focus();
});



function demoProducts(){
  var exp = function(days){ var d=new Date(); d.setDate(d.getDate()+days); return isoDay(d); };
  function P(name, barcode, item, cat, unit, factor, buy, sell, qty, min, expiry){
    return { id: uid(), store_id:null, name:name, barcode:barcode, item_code:item, category:cat, unit:unit,
      carton_factor:factor, buy_price:buy, sell_price:sell, stock_milli:qty, min_milli:min,
      expiry_date:expiry, active:true, updated_at:new Date().toISOString() };
  }
  return [
    P("أرز مصري ١ كجم","6221001000011","10001","بقالة","piece",1,2200,2800,64000,10000,exp(180)),
    P("سكر ١ كجم","6221001000028","10002","بقالة","piece",1,2400,3000,48000,10000,exp(240)),
    P("زيت خليط ١ لتر","6221001000035","10003","بقالة","piece",1,5200,6500,7000,10000,exp(90)),
    P("مكرونة ٤٠٠ جم","6221001000042","10004","بقالة","piece",1,1100,1500,120000,20000,exp(300)),
    P("لبن كامل الدسم ١ لتر","6221001000059","10005","ألبان","piece",1,2600,3400,22000,8000,exp(6)),
    P("جبنة بيضاء ٢٥٠ جم","6221001000066","10006","ألبان","piece",1,3000,4200,15000,6000,exp(12)),
    P("زبادي ١٠٥ جم","6221001000073","10007","ألبان","piece",1,500,800,3000,12000,exp(3)),
    P("بيض بلدي ١٠ قطع","6221001000080","10008","ألبان","piece",1,3800,5000,18000,6000,exp(9)),
    P("عصير برتقال ١ لتر","6221001000097","10009","مشروبات","piece",1,1800,2500,36000,10000,exp(150)),
    P("مياه معدنية ١.٥ لتر","6221001000103","10010","مشروبات","piece",1,600,1000,200000,40000,exp(365)),
    P("مشروب غازي ٣٣٠ مل — كرتونة ١٢","6221001000110","10011","مشروبات","carton",12,9600,14400,24000,6000,exp(120)),
    P("شاي ٢٥٠ جم","6221001000127","10012","بقالة","piece",1,3400,4500,26000,8000,exp(280)),
    P("بسكويت شوكولاتة","6221001000134","10013","حلويات","piece",1,700,1000,55000,15000,exp(45)),
    P("موز بلدي","20012300000","12300","خضار وفاكهة","kg",1,1500,2200,35000,5000,exp(5)),
    P("طماطم بلدي","20012400000","12400","خضار وفاكهة","kg",1,900,1400,42000,8000,exp(4)),
    P("منظف أطباق ٥٠٠ مل","6221001000158","10015","منظفات","piece",1,1600,2200,29000,8000,exp(400))
  ];
}


/* ---- دخول المحل ---- */

if($("storeForm")) $("storeForm").addEventListener("submit", async function(e){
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
        if(!r || !r.store) return fail("كود المحل أو كلمة السر غلط. لو المحل ده لسه مااتعملش على السيرفر، اعمل «تهيئة محل جديد على الجهاز ده» من تحت.");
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
      var st = stores.filter(function(s){ return s.code===code; })[0];
      if(!st) return fail("كود المحل غلط — مفيش محل بالكود ده على الجهاز.");
      var ok = await verifyHash(pass, st.pass);
      if(!ok) return fail("كلمة السر غلط.");
      S.store = st;
      S.users = (await dbAll("users")).filter(function(u){ return u.store_id===st.id && u.active!==false; });
    }
  } catch(ex){
    var _m = String(ex && ex.message || ex);
    if(isCloud() && _m.indexOf("كود المحل أو كلمة السر غلط")>=0)
      _m += " — لو المحل ده لسه مااتعملش على السيرفر، اعمل «تهيئة محل جديد على الجهاز ده» من تحت.";
    return fail("تعذّر الدخول: "+_m);
  }
  if(!S.users.length) return fail("مفيش مستخدمين متسجلين على المحل ده. لازم مدير يضيف مستخدم من الإعدادات.");
  var rmS = $("rememberStore");
  if(rmS && rmS.checked) rememberStore(); else clearRemember();
  openUserLogin();
});


if($("backToStore")) $("backToStore").addEventListener("click", function(){
  S.store=null; S.user=null; S.users=[]; S.sbToken=null;
  $("userLogin").classList.add("hidden"); $("storeLogin").classList.remove("hidden");
});


if($("toSetupBtn")) $("toSetupBtn").addEventListener("click", showSetup);


if($("toStoreLoginBtn")) $("toStoreLoginBtn").addEventListener("click", showStoreLogin);


/* ---- استرجاع كلمة سر المحل ---- */

function showRecover(){
  ["setupScreen","storeLogin","userLogin","app"].forEach(function(id){ var el=$(id); if(el) el.classList.add("hidden"); });
  $("recoverScreen").classList.remove("hidden");
  $("recErr").classList.add("hidden");
  $("recNewBox").classList.add("hidden");
  $("recForm").classList.remove("hidden");
  $("recCode").focus();
}

if($("toRecoverBtn")) $("toRecoverBtn").addEventListener("click", showRecover);
if($("recBack")) $("recBack").addEventListener("click", function(){ $("recoverScreen").classList.add("hidden"); showStoreLogin(); });

if($("recForm")) $("recForm").addEventListener("submit", async function(e){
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

if($("userForm")) $("userForm").addEventListener("submit", async function(e){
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
      var ok = await verifyHash(pin, rec && rec.pin);
      if(!ok) throw new Error("الرقم السري غلط.");
      S.user = rec;
    }
  } catch(ex){
    err.textContent = ex.message || "الرقم السري غلط.";
    err.classList.remove("hidden");
    return;
  }
  S.managerUntil = S.user.role==="manager" ? Date.now()+10*60000 : 0;
  var rmU = $("rememberUser");
  if(rmU && rmU.checked) rememberUser(); else clearRemember();
  await startSession();
});

export { showSetup, showStoreLogin, showRecover, demoProducts, selectedUserId, openUserLogin };
