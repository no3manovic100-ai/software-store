/* ------------------------- الحالة ------------------------- */

// رقم إصدار الكاشير — بيتغيّر مع كل نشرة، ولازم يطابق BUILD في sw.js
var APP_VERSION = "2026-12-29.1";

var DEFAULT_CFG = {
  /* باركود الميزان: إعدادات جهاز محلية بتتحفظ مع cfg وبتتعدّل من الإعدادات */
  scale_enabled: true,
  scale_prefix: "2",
  scale_format: "weight",
  scale_item_digits: 5,
  sb_url: "", /* كاشير المطاعم: لسه مفيش مشروع Supabase خاص بيه — الاتصال معطّل عشان ما يكتبش في بيانات السوبر ماركت */
  sb_key: ""
};


var S = {
  mode:"local",
  store:null,
  user:null,
  users:[],
  products:[],
  archivedProducts:[],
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
  syncPaused:false, /* إيقاف يدوي للمزامنة من الإعدادات — بيتصفر مع كل فتح */
  sbToken:null,
  perms:[],
  permSet:{},
  offlineLogin:false,
  offlinePass:null,
  offlinePin:null,
  cfg:{},
  lastTotals:null
};

/* مميزات الباقة من ترخيص جاهز (S.features): لو مفيش باقة/مميزات
   مسجلة (محل لسه مش مربوط بجاهز) كل حاجة مفتوحة زي ما هي.
   لو فيه باقة، الميزة المقفولة أو غير المذكورة تبقى مقفولة. */
var GATED_FEATURES = ["labels","cash_expenses","customer_statement","excel_import","scale_barcode","camera_barcode","multi_machine","profit_reports","online_delivery"];
var FEATURE_UPGRADE_MSG = "الميزة دي مش مفعّلة في باقتك — تواصل معنا للترقية";
function featuresKnown(){
  var f = S.features;
  if(!f || typeof f !== "object") return false;
  if(f.package) return true;
  return GATED_FEATURES.some(function(k){ return k in f; });
}
function featureOn(key){
  if(!featuresKnown()) return true;
  return !!(S.features && S.features[key]);
}
try{ var _cf = JSON.parse(localStorage.getItem("rpos_license_features") || "null"); if(_cf && typeof _cf === "object") S.features = _cf; }catch(e){}

/* الصلاحيات: السيرفر هو الحكم، والافتراضي هنا لو مفيش اتصال */
function can(perm){
  if(S.permSet && S.permSet[perm]) return true;
  return !!(S.user && S.user.role==="manager");
}

export { APP_VERSION, DEFAULT_CFG, S, can, featureOn, featuresKnown, FEATURE_UPGRADE_MSG, GATED_FEATURES };
