
/* ------------------------- الحالة ------------------------- */

// رقم إصدار الكاشير — بيتغيّر مع كل نشرة، ولازم يطابق BUILD في sw.js
var APP_VERSION = "2026-12-21.1";

// مشروع Supabase المستقل بتاع كاشير الملابس (اتنقل من مشروع جاهز 2026-12-21).
// ما دام فاضي: البرنامج بيشتغل محلي على الجهاز (IndexedDB) وأوفلاين بالكامل.
var DEFAULT_CFG = {
  sb_url: "https://pnnclknvchfpuebdohgr.supabase.co",
  sb_key: "sb_publishable_u4Kg_MWDa4X_gv4JVT65Wg_qOKPdrXv"
};


var S = {
  mode:"local",
  store:null,
  user:null,
  users:[],
  products:[],
  shift:null,
  cart:[],
  ret:null,
  retSel:{},
  ex:null,
  pay:"cash",
  split:false,
  cat:"الكل",
  view:"pos",
  managerUntil:0,
  pending:0,
  online:navigator.onLine,
  sbToken:null,
  perms:[],
  permSet:{},
  offlineLogin:false,
  offlinePass:null,
  offlinePin:null,
  cfg:{},
  lastTotals:null
};

/* الصلاحيات: السيرفر هو الحكم، والافتراضي هنا لو مفيش اتصال */
function can(perm){
  if(S.permSet && S.permSet[perm]) return true;
  return !!(S.user && S.user.role==="manager");
}

export { APP_VERSION, DEFAULT_CFG, S, can };
