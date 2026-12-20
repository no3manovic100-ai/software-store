
/* ------------------------- الحالة ------------------------- */

// رقم إصدار الكاشير — بيتغيّر مع كل نشرة، ولازم يطابق BUILD في sw.js
var APP_VERSION = "2026-12-20.01";

// مشروع Supabase بتاع كاشير الملابس بيتسجل من «الإعدادات» (مشروع مستقل لكل نظام).
// ما دام فاضي: البرنامج بيشتغل محلي على الجهاز (IndexedDB) وأوفلاين بالكامل.
var DEFAULT_CFG = {
  sb_url: "",
  sb_key: ""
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
