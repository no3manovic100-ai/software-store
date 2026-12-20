
/* ------------------------- IndexedDB ------------------------- */

var IDB_NAME = "style_store_v1";


var _db = null;
var _opening = null;



function openDB(){
  if(_db) return Promise.resolve(_db);
  if(_opening) return _opening;
  _opening = new Promise(function(res,rej){
    var settled = false;
    function ok(db){ if(settled) return; settled = true; _db = db; res(db); }
    function bad(e){ if(settled) return; settled = true; rej(e); }
    var r = indexedDB.open(IDB_NAME, 4);
    // تاب أو تطبيق تاني ماسك القاعدة: منستناش — بنحاول نفتح الموجود زي ما هو
    r.onblocked = function(){
      setTimeout(function(){
        if(settled) return;
        try{
          var r2 = indexedDB.open(IDB_NAME);
          r2.onsuccess = function(){
            var db = r2.result;
            if(!db.objectStoreNames || !db.objectStoreNames.length){
              try{ db.close(); }catch(e){}
              bad(new Error("قافل البرنامج في نافذة تانية — اقفلها وافتح من جديد"));
              return;
            }
            db.onversionchange = function(){ try{ db.close(); }catch(e){} _db = null; };
            ok(db);
          };
          r2.onerror = function(){ bad(new Error("قافل البرنامج في نافذة تانية — اقفلها وافتح من جديد")); };
          setTimeout(function(){ if(!settled) bad(new Error("قافل البرنامج في نافذة تانية — اقفلها وافتح من جديد")); }, 2500);
        }catch(e){ bad(e); }
      }, 300);
    };
    /* مفيش مهلة رفض هنا: القاعدة ممكن تفتح بعد المهلة، وساعتها التطبيق
       كان بيقف على خطأ وهمي والمزامنة ما تشتغلش. onblocked له مساره فوق. */
    r.onupgradeneeded = function(e){
      var db = e.target.result;
      function mk(name, keyPath, idx){
        if(db.objectStoreNames.contains(name)) return;
        var st = db.createObjectStore(name, {keyPath:keyPath});
        (idx||[]).forEach(function(i){ st.createIndex(i[0], i[1], i[2]||{unique:false}); });
      }
      mk("stores","id",[["code","code",{unique:true}]]);
      mk("users","id",[["store_id","store_id"]]);
      mk("products","id",[["store_id","store_id"],["barcode","barcode"],["item_code","item_code"]]);
      mk("sales","id",[["store_id","store_id"],["shift_id","shift_id"],["created_at","created_at"],["invoice_no","invoice_no"]]);
      mk("sale_items","id",[["sale_id","sale_id"],["store_id","store_id"]]);
      mk("shifts","id",[["store_id","store_id"],["status","status"]]);
      mk("audit","id",[["store_id","store_id"],["at","at"]]);
      mk("counters","key");
      mk("outbox","id",[["created_at","created_at"]]);
      mk("meta","key");
      mk("customers","id",[["store_id","store_id"],["phone","phone"]]);
      mk("customer_ledger","id",[["customer_id","customer_id"],["store_id","store_id"]]);
      mk("styles","id",[["store_id","store_id"],["code","code"]]);
      mk("reservations","id",[["store_id","store_id"],["status","status"],["customer_id","customer_id"]]);
      mk("label_jobs","id",[["store_id","store_id"],["created_at","created_at"]]);
      mk("instalments","id",[["store_id","store_id"],["sale_id","sale_id"],["status","status"]]);
      mk("suppliers","id",[["store_id","store_id"],["name","name"]]);
      mk("purchases","id",[["store_id","store_id"],["created_at","created_at"],["supplier_id","supplier_id"]]);
      mk("purchase_items","id",[["purchase_id","purchase_id"],["store_id","store_id"],["style_id","style_id"]]);
    };
    r.onsuccess = function(){
      var db = r.result;
      // لو تاب تاني طلب نسخة أحدث: نقفل الاتصال عشان مايعطّلوش
      db.onversionchange = function(){ try{ db.close(); }catch(e){} _db = null; };
      ok(db);
    };
    r.onerror = function(){ bad(r.error); };
  });
  _opening.then(function(){ _opening = null; }, function(){ _opening = null; });
  return _opening;
}

/* بعد onversionchange (تاب تاني حدّث النسخة) الاتصال بيقفل، وأي قراءة/كتابة
   بعدها كانت بتضرب على _db فاضي — بنعيد الفتح بدل ما العملية تضيع */
function ensureDB(){ return _db ? Promise.resolve(_db) : openDB(); }

function idbReq(r){ return new Promise(function(res,rej){ r.onsuccess=function(){res(r.result);}; r.onerror=function(){rej(r.error);}; }); }


/* معاملة واحدة (atomic): أي خطأ = إلغاء كل حاجة فيها */

function idbTx(names, mode, fn){
  return ensureDB().then(function(db){
  return new Promise(function(resolve,reject){
    var t, done=false;
    try { t = db.transaction(names, mode); }
    catch(e){ reject(e); return; }
    t.oncomplete = function(){ if(!done){ done=true; resolve(); } };
    t.onerror = function(){ if(!done){ done=true; reject(t.error||new Error("خطأ في قاعدة البيانات")); } };
    t.onabort = function(){ if(!done){ done=true; reject(t.error||new Error("تم إلغاء العملية")); } };
    Promise.resolve().then(function(){ return fn(t); }).catch(function(err){
      try { t.abort(); } catch(e){}
      if(!done){ done=true; reject(err); }
    });
  });
  });
}

async function dbGet(store, key){ var db=await ensureDB(); var t=db.transaction(store,"readonly"); return idbReq(t.objectStore(store).get(key)); }

async function dbAll(store){ var db=await ensureDB(); var t=db.transaction(store,"readonly"); return idbReq(t.objectStore(store).getAll()); }

async function dbPut(store, val){ return idbTx([store],"readwrite", function(t){ t.objectStore(store).put(val); }); }

async function dbDel(store, key){ return idbTx([store],"readwrite", function(t){ t.objectStore(store).delete(key); }); }

async function metaGet(k, def){ var r = await dbGet("meta", k); return r && r.value!==undefined ? r.value : def; }

async function metaSet(k, v){ return dbPut("meta", {key:k, value:v}); }

function closeDB(){
  try{ if(_db){ _db.close(); } }catch(e){}
  _db = null;
}

function deleteDB(){
  return new Promise(function(res,rej){
    closeDB();
    var r = indexedDB.deleteDatabase(IDB_NAME);
    r.onsuccess = function(){ res(true); };
    r.onerror = function(){ rej(r.error || new Error("مقدرناش نمسح قاعدة البيانات")); };
    r.onblocked = function(){ res(false); };
  });
}

export { closeDB, deleteDB, IDB_NAME, _db, openDB, idbReq, idbTx, dbGet, dbAll, dbPut, dbDel, metaGet, metaSet };
