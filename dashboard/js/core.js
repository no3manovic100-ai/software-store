"use strict";
/* ===== جاهز · داشبورد الإدارة (نسخة تجريبية) =====
   البيانات وهمية ومحفوظة في متصفحك بس. كل تبويب في ملف لوحده جوه js/views */
var VERSION = "2026-12-23.7";

var PLANS = {
  basic:{name:"أساسية",   price:99},
  pro:  {name:"احترافية", price:169},
  full: {name:"كاملة",    price:250}
};
var PLAN_ORDER = {basic:1, pro:2, full:3};

/* مميزات كل نظام: plan = ضمن الباقة دي وطالع، addonPrice = تتفتح لوحدها كإضافة */
var FEATURES = {
  supermarket:[
    {id:"pos",name:"الكاشير ونقطة البيع",desc:"بيع وفواتير وطباعة حرارية",plan:"basic"},
    {id:"inventory",name:"المخزون والأصناف",desc:"أصناف وباركود وتنبيه نفاد",plan:"basic"},
    {id:"customers",name:"العملاء والأرصدة",desc:"آجل وكشف حساب",plan:"basic"},
    {id:"reports_basic",name:"تقارير أساسية",desc:"مبيعات اليوم والوردية",plan:"basic"},
    {id:"suppliers",name:"الموردين والمشتريات",desc:"فواتير شراء ومدفوعات",plan:"pro",addonPrice:40},
    {id:"offers",name:"العروض والخصومات",desc:"عروض تلقائية وخصومات",plan:"pro",addonPrice:30},
    {id:"price_labels",name:"ملصقات الأسعار",desc:"طباعة ملصق سعر وباركود",plan:"pro",addonPrice:25},
    {id:"cash_expenses",name:"مصروفات نقدية",desc:"مصروفات الخزنة اليومية",plan:"pro",addonPrice:20},
    {id:"customer_statement",name:"كشف حساب عميل مفصل",desc:"حركة العميل كاملة وطباعتها",plan:"pro",addonPrice:25},
    {id:"excel_import",name:"استيراد Excel",desc:"استيراد أصناف وأسعار من ملف",plan:"pro",addonPrice:30},
    {id:"multi_cashier",name:"أكتر من كاشير",desc:"مستخدمين وصلاحيات وورديات",plan:"pro",addonPrice:40},
    {id:"delivery",name:"الدليفري الأونلاين",desc:"صفحة طلبات وتتبع أوردرات",plan:"full",addonPrice:70},
    {id:"multi_store",name:"أكتر من فرع",desc:"فروع وتحويلات مخزون",plan:"full",addonPrice:60},
    {id:"scale_barcode",name:"باركود ميزان",desc:"قراءة وزن وسعر من ملصق الميزان",plan:"full",addonPrice:35},
    {id:"camera_barcode",name:"باركود كاميرا",desc:"مسح الباركود بكاميرا الموبايل",plan:"full",addonPrice:25},
    {id:"multi_machines",name:"أجهزة متعددة",desc:"نفس المحل على أكتر من جهاز بمزامنة",plan:"full",addonPrice:50},
    {id:"profit_adv",name:"تقارير أرباح متقدمة",desc:"ربحية أصناف وفروع ومقارنات",plan:"full",addonPrice:40}
  ],
  clothing:[
    {id:"pos",name:"الكاشير ونقطة البيع",desc:"بيع ومرتجعات وفواتير",plan:"basic"},
    {id:"variants",name:"أصناف بمقاسات وألوان",desc:"موديل ومقاس ولون ومخزون لكل تركيبة",plan:"basic"},
    {id:"customers",name:"العملاء والأرصدة",desc:"آجل وكشف حساب",plan:"basic"},
    {id:"reports_basic",name:"تقارير أساسية",desc:"مبيعات اليوم والوردية",plan:"basic"},
    {id:"suppliers",name:"الموردين والمشتريات",desc:"طلبات ومشتريات موسمية",plan:"pro",addonPrice:40},
    {id:"offers",name:"عروض وتخفيضات",desc:"خصومات موسمية وتصفيات",plan:"pro",addonPrice:30},
    {id:"barcode_labels",name:"ملصقات باركود",desc:"طباعة تيكت بالمقاس والسعر",plan:"pro",addonPrice:25},
    {id:"multi_cashier",name:"أكتر من كاشير",desc:"مستخدمين وصلاحيات وورديات",plan:"pro",addonPrice:40},
    {id:"season_reports",name:"تقارير موسمية",desc:"أداء الموسم والموديلات الراكدة",plan:"pro",addonPrice:30},
    {id:"multi_store",name:"أكتر من فرع",desc:"فروع وتحويلات بين المحلات",plan:"full",addonPrice:60},
    {id:"online_catalog",name:"كتالوج أونلاين",desc:"عرض الموديلات للعملاء برابط",plan:"full",addonPrice:50},
    {id:"loyalty",name:"نقاط ولاء",desc:"نقاط ومكافآت للعملاء",plan:"full",addonPrice:30},
    {id:"multi_machines",name:"أجهزة متعددة",desc:"مزامنة بين أجهزة المحل",plan:"full",addonPrice:50}
  ],
  gym:[
    {id:"members",name:"الأعضاء وملف العضو",desc:"بيانات واشتراكات وتجديدات",plan:"basic"},
    {id:"attendance",name:"الحضور",desc:"تسجيل دخول وبحث سريع",plan:"basic"},
    {id:"payments",name:"التحصيل والمديونيات",desc:"دفعات ومتأخرات وتنبيهات",plan:"basic"},
    {id:"reports_basic",name:"تقارير أساسية",desc:"إيراد اليوم والأعضاء الجدد",plan:"basic"},
    {id:"classes",name:"الجدول والكلاسات",desc:"مواعيد وكشف حضور كلاس",plan:"pro",addonPrice:35},
    {id:"trainers",name:"المدربون وPT",desc:"جلسات خاصة وحساب المدرب",plan:"pro",addonPrice:40},
    {id:"whatsapp",name:"واتساب",desc:"قوالب وسجل رسائل للأعضاء",plan:"pro",addonPrice:30},
    {id:"leads",name:"عملاء محتملون",desc:"متابعة المهتمين والتجربة",plan:"pro",addonPrice:25},
    {id:"freeze",name:"تجميد الاشتراك",desc:"إيقاف مؤقت وتمديد تلقائي",plan:"pro",addonPrice:20},
    {id:"pos_store",name:"نقطة بيع منتجات",desc:"بيع مكملات ومنتجات من الاستقبال",plan:"full",addonPrice:45},
    {id:"multi_branch",name:"أكتر من فرع",desc:"عضوية تشتغل في كل الفروع",plan:"full",addonPrice:60},
    {id:"reports_adv",name:"تقارير متقدمة",desc:"احتفاظ بالأعضاء ونمو الاشتراكات",plan:"full",addonPrice:40}
  ]
};
FEATURES.clothes = FEATURES.clothing;
var GENERIC_FEATURES = [
  {id:"pos",name:"الكاشير ونقطة البيع",desc:"بيع وفواتير وطباعة",plan:"basic"},
  {id:"inventory",name:"المخزون والأصناف",desc:"أصناف وكميات وتنبيه نفاد",plan:"basic"},
  {id:"customers",name:"العملاء والأرصدة",desc:"آجل وكشف حساب",plan:"basic"},
  {id:"reports_basic",name:"تقارير أساسية",desc:"مبيعات اليوم والوردية",plan:"basic"},
  {id:"suppliers",name:"الموردين والمشتريات",desc:"فواتير شراء ومدفوعات",plan:"pro",addonPrice:40},
  {id:"offers",name:"العروض والخصومات",desc:"عروض وخصومات تلقائية",plan:"pro",addonPrice:30},
  {id:"multi_cashier",name:"أكتر من كاشير",desc:"مستخدمين وصلاحيات وورديات",plan:"pro",addonPrice:40},
  {id:"reports_adv",name:"تقارير متقدمة",desc:"أرباح ومقارنات",plan:"pro",addonPrice:30},
  {id:"delivery",name:"الدليفري الأونلاين",desc:"صفحة طلبات وتتبع أوردرات",plan:"full",addonPrice:70},
  {id:"multi_store",name:"أكتر من فرع",desc:"فروع وتحويلات مخزون",plan:"full",addonPrice:60},
  {id:"loyalty",name:"نقاط ولاء",desc:"نقاط ومكافآت للعملاء",plan:"full",addonPrice:30}
];
function featuresOf(sysId){ return FEATURES[sysId] || GENERIC_FEATURES; }

var STATUS = {
  trial:{n:"تجربة",c:"b-blue"}, active:{n:"شغال",c:"b-green"},
  grace:{n:"فترة سماح",c:"b-amber"}, expired:{n:"منتهي",c:"b-red"},
  suspended:{n:"موقوف",c:"b-gray"}
};
var PROV = {
  none:{n:"لسه ما اتجهزش",c:"b-gray"}, queued:{n:"طلب تجهيز اتبعت",c:"b-amber"},
  working:{n:"بيتجهز",c:"b-blue"}, ready:{n:"جاهز",c:"b-green"}, failed:{n:"التجهيز وقف",c:"b-red"}
};

var DB = {systems:[], clients:[], trials:[], payments:[], tickets:[], activity:[],
  settings:{storeName:"جاهز",slug:"jahiz",currency:"EGP",desc:"أنظمة كاشير وإدارة جاهزة لنشاطك",
    whatsapp:"",email:"",adminUser:"",recoveryEmail:"",trialDays:14,
    supportHours:"",payMethods:""}};
var LOADED = false;
function save(){ /* البيانات الحقيقية بتتحفظ في Supabase من js/api.js */ }

function uid(){ return "x"+Date.now().toString(36)+Math.random().toString(36).slice(2,7); }
function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g,function(c){
  return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
function money(n){ return Number(n||0).toLocaleString("ar-EG")+" ج"; }
function sysById(id){ return DB.systems.find(function(s){return s.id===id}) || DB.systems[0]; }
function daysLeft(c){ return Math.ceil((new Date(c.end+"T23:59:59") - new Date())/86400000); }
function effStatus(c){
  if(c.status==="suspended") return "suspended";
  var dl = daysLeft(c);
  if(dl < 0) return dl >= -(c.graceDays||0) ? "grace" : "expired";
  return c.status==="trial" ? "trial" : "active";
}
function clientPrice(c){
  if(c.customPrice !== "" && c.customPrice != null && !isNaN(Number(c.customPrice))) return Number(c.customPrice);
  var p = PLANS[c.plan] ? PLANS[c.plan].price : 0;
  (c.addons||[]).forEach(function(id){
    var f = featuresOf(c.system).find(function(x){return x.id===id});
    if(f && f.addonPrice) p += f.addonPrice;
  });
  return p;
}
function logAct(text){
  DB.activity.unshift({text:text, date:new Date().toISOString().slice(0,10)});
  DB.activity = DB.activity.slice(0,30);
  if(typeof apiLog === "function") apiLog(text);
}
function toast(msg){
  var t=document.getElementById("toast");
  t.textContent=msg; t.style.display="block";
  setTimeout(function(){ t.style.display="none"; }, 2800);
}
function td(label, html){ return '<td data-l="'+label+'"><div>'+html+'</div></td>'; }
function field(label, inner){ return '<div><label class="f">'+label+'</label>'+inner+'</div>'; }
function closeModal(){ document.getElementById("overlay").classList.remove("on"); }

/* ===== التنقل: كل تبويب له رابط خاص بيه، وكل نظام له صفحة برابطها ===== */
var VIEWS = [
  {id:"overview",  name:"نظرة عامة",        icon:"🏠", sub:"حالة الشغل كله في مكان واحد"},
  {id:"shared",    name:"عملاء Shared",     icon:"👥", sub:"عملاء على قاعدة بيانات النظام المشتركة، كل عميل معزول عن التاني"},
  {id:"dedicated", name:"عملاء Dedicated",  icon:"🏢", sub:"عملاء بحسابات وبنية مستقلة: Gmail وGitHub وSupabase"},
  {id:"subs",      name:"الاشتراكات",       icon:"📅", sub:"بداية ونهاية كل اشتراك، والتجديد والإيقاف"},
  {id:"trials",    name:"طلبات التجربة",    icon:"🧪", sub:"طلبات جاية من الموقع، حوّلها لعملاء بخطوة واحدة"},
  {id:"systems",   name:"الأنظمة",          icon:"🧩", sub:"الأنظمة المتاحة، ودوس على أي نظام تشوف صفحته"},
  {id:"payments",  name:"المدفوعات",        icon:"💰", sub:"سجل مدفوعات الاشتراكات"},
  {id:"support",   name:"الدعم",            icon:"🎫", sub:"تذاكر دعم العملاء ومتابعتها"},
  {id:"settings",  name:"الإعدادات",        icon:"⚙️", sub:"إعدادات المتجر والنسخ الاحتياطي والتقارير"}
];
var curView = "overview", curSystemPage = null;
var filters = {system:"all", status:"all"};

function go(id){ location.hash = "#/"+id; }
function openSystemPage(id){ location.hash = "#system/"+id; }

function route(){
  var h = location.hash || "#/overview";
  if(h.indexOf("#system/") === 0){
    curSystemPage = h.slice(8); curView = "syspage";
  }else{
    curSystemPage = null;
    var id = h.replace("#/","") || "overview";
    curView = VIEWS.some(function(v){return v.id===id}) ? id : "overview";
  }
  render();
}
function render(){
  /* القائمة الجانبية */
  document.getElementById("nav").innerHTML = VIEWS.map(function(v){
    var cnt = "";
    if(v.id==="shared")    cnt = DB.clients.filter(function(c){return c.type==="shared"}).length;
    if(v.id==="dedicated") cnt = DB.clients.filter(function(c){return c.type==="dedicated"}).length;
    if(v.id==="trials")    cnt = DB.trials.filter(function(t){return t.status==="new"}).length;
    if(v.id==="support")   cnt = DB.tickets.filter(function(t){return t.status==="open"}).length;
    var on = curView===v.id || (curView==="syspage" && v.id==="systems");
    return '<button class="'+(on?"on":"")+'" onclick="go(\''+v.id+'\')"><span>'+v.icon+' '+v.name+'</span>'
      + (cnt!=="" ? '<span class="cnt">'+cnt+'</span>' : "") + '</button>';
  }).join("");

  if(curView === "syspage"){
    var s = sysById(curSystemPage);
    document.getElementById("pageTitle").textContent = "صفحة " + s.name;
    document.getElementById("pageSub").textContent = "دي الصفحة اللي العميل بيشوفها لما يدوس على النظام في موقع العرض";
    document.getElementById("view").innerHTML = vSysPage(s);
    renderBottomNav();
    window.scrollTo(0,0);
    return;
  }
  var v = VIEWS.find(function(x){return x.id===curView});
  document.getElementById("pageTitle").textContent = v.name;
  document.getElementById("pageSub").textContent = v.sub;
  var fn = {overview:vOverview, shared:function(){return vClients("shared")},
    dedicated:function(){return vClients("dedicated")}, subs:vSubs, trials:vTrials,
    systems:vSystems, payments:vPayments, support:vSupport, settings:vSettings}[curView];
  document.getElementById("view").innerHTML = fn();
  renderBottomNav();
}

/* شريط التابات اللي تحت على الموبايل: 4 تابات أساسية + المزيد لباقي التابات */
var BOTTOM_MAIN = ["overview","shared","dedicated","subs"];
function navCount(id){
  if(id==="shared")    return DB.clients.filter(function(c){return c.type==="shared";}).length;
  if(id==="dedicated") return DB.clients.filter(function(c){return c.type==="dedicated";}).length;
  if(id==="trials")    return DB.trials.filter(function(t){return t.status==="new";}).length;
  if(id==="support")   return DB.tickets.filter(function(t){return t.status==="open";}).length;
  return "";
}
function renderBottomNav(){
  var bn = document.getElementById("bottomNav");
  if(!bn) return;
  var moreOn = BOTTOM_MAIN.indexOf(curView) < 0;
  bn.innerHTML = BOTTOM_MAIN.map(function(id){
      var v = VIEWS.find(function(x){ return x.id===id; });
      var cnt = navCount(id);
      return '<button class="'+(curView===id?"on":"")+'" onclick="closeMore();go(\''+id+'\')">'
        + '<span class="bn-ic">'+v.icon+(cnt!=="" && cnt>0 ? '<i class="bn-cnt">'+cnt+'</i>' : "")+'</span>'
        + '<span class="bn-lbl">'+v.name.replace("عملاء ","")+'</span></button>';
    }).join("")
    + '<button class="'+(moreOn?"on":"")+'" onclick="toggleMore()">'
    + '<span class="bn-ic">☰</span><span class="bn-lbl">المزيد</span></button>';
  var rest = VIEWS.filter(function(v){ return BOTTOM_MAIN.indexOf(v.id) < 0; });
  document.getElementById("moreSheet").innerHTML =
    '<div class="more-head"><b>باقي التابات</b>'
    + '<button class="btn sm" onclick="closeMore()">✕</button></div>'
    + rest.map(function(v){
        var cnt = navCount(v.id);
        var on = curView===v.id || (curView==="syspage" && v.id==="systems");
        return '<button class="more-item'+(on?" on":"")+'" onclick="closeMore();go(\''+v.id+'\')">'
          + '<span>'+v.icon+' '+v.name+'</span>'
          + (cnt!=="" && cnt>0 ? '<span class="cnt">'+cnt+'</span>' : "") + '</button>';
      }).join("")
    + '<div class="mut" style="text-align:center;padding:10px 0 2px;font-size:11px">إصدار الداشبورد ' + VERSION + '</div>';
}
function toggleMore(){ document.getElementById("moreSheet").classList.toggle("on"); }
function closeMore(){
  var ms=document.getElementById("moreSheet");
  if(ms) ms.classList.remove("on");
}

/* ===== تسجيل الدخول الحقيقي (نفس حساب admin) + وضع ليلي ===== */
function normalizeUsername(v){
  var u = String(v||"").trim().toLowerCase();
  if(u.slice(-14)==="@shaghal.local") u = u.slice(0,-14);
  if(u.slice(-10)==="@gmail.com") u = u.slice(0,-10);
  return u;
}
async function doLogin(e){
  e.preventDefault();
  var remember = document.getElementById("loginRemember").checked;
  try{ localStorage.setItem("jahiz_remember", remember ? "1" : "0"); }catch(err){}
  initApi();
  var username = normalizeUsername(document.getElementById("loginUser").value);
  var pass = document.getElementById("loginPass").value;
  var errEl = document.getElementById("loginError");
  errEl.textContent = "جاري تسجيل الدخول…";
  var emails = [];
  if(username==="no3manovic") emails.push("no3manovic@gmail.com");
  emails.push(username + "@shaghal.local");
  var res = null;
  for(var i=0;i<emails.length;i++){
    res = await sb.auth.signInWithPassword({email:emails[i], password:pass});
    if(!res.error) break;
  }
  if(!res || res.error){
    errEl.textContent = "تسجيل الدخول فشل: اسم المستخدم أو كلمة السر غلط.";
    return false;
  }
  try{ localStorage.setItem("jahiz_admin_username", username); }catch(err){}
  document.getElementById("loginWrap").classList.remove("on");
  await loadAndRender();
  toast("أهلًا بيك في داشبورد جاهز");
  return false;
}
async function forgotPassword(){
  var username = normalizeUsername(document.getElementById("loginUser").value);
  var errEl = document.getElementById("loginError");
  if(username !== "no3manovic"){
    errEl.textContent = "اكتب اسم المستخدم الأول، ولو له إيميل استرداد هيوصله لينك إعادة تعيين.";
    return;
  }
  initApi();
  await sb.auth.resetPasswordForEmail("no3manovic@gmail.com",
    {redirectTo: location.href.split("#")[0]});
  errEl.textContent = "لو البيانات صح، هيوصلك لينك إعادة تعيين كلمة السر على إيميل الاسترداد.";
}
async function signOut(){
  if(sb) await sb.auth.signOut();
  document.getElementById("loginWrap").classList.add("on");
}
async function loadAndRender(){
  document.getElementById("view").innerHTML = '<div class="empty">جاري تحميل البيانات من قاعدة جاهز…</div>';
  try{
    await loadAll();
    LOADED = true;
    route();
  }catch(err){
    document.getElementById("view").innerHTML =
      '<div class="card"><h3>مش قادر أحمّل البيانات</h3><div class="mut">'+esc(err.message||err)+'</div>'
      + '<div class="mfoot"><button class="btn primary" onclick="loadAndRender()">حاول تاني</button></div></div>';
  }
}
function toggleDark(){
  document.body.classList.toggle("dark");
  var dark = document.body.classList.contains("dark");
  try{ localStorage.setItem("jahiz_dark", dark?"1":"0"); }catch(e){}
  setDarkBtn(dark);
}

async function init(){
  try{
    if(localStorage.getItem("jahiz_dark")==="1"){
      document.body.classList.add("dark");
      setDarkBtn(true);
    }
    var savedUser = localStorage.getItem("jahiz_admin_username");
    if(savedUser) document.getElementById("loginUser").value = savedUser;
  }catch(e){}
  var vf = document.getElementById("verFoot");
  if(vf) vf.textContent = "إصدار الداشبورد " + VERSION;
  document.getElementById("overlay").addEventListener("click", function(e){
    if(e.target===this) closeModal();
  });
  document.getElementById("globalSearch").addEventListener("input", function(){
    if(["shared","dedicated","subs"].indexOf(curView) < 0){ location.hash = "#/subs"; }
    else render();
  });
  window.addEventListener("hashchange", function(){ if(LOADED) route(); });
  initApi();
  /* لينك إعادة تعيين كلمة السر */
  if(/type=recovery/.test(location.hash || "")){
    document.getElementById("loginWrap").classList.add("on");
    document.getElementById("loginError").textContent =
      "ده لينك إعادة تعيين كلمة السر. اكتب كلمة السر الجديدة ودوس تسجيل الدخول بعد ما تغيرها من اللينك.";
  }
  var sess = await sb.auth.getSession();
  if(sess && sess.data && sess.data.session){
    document.getElementById("loginWrap").classList.remove("on");
    await loadAndRender();
  }else{
    document.getElementById("loginWrap").classList.add("on");
    /* الأنظمة ظاهرة للعامة، نحمّلها عشان صفحة أي نظام تشتغل قبل الدخول */
    try{
      var r = await sb.from("systems").select("*").order("sort_order",{ascending:true});
      if(!r.error) DB.systems = (r.data||[]).map(mapSystem);
    }catch(e){}
    LOADED = true;
    route();
  }
}
