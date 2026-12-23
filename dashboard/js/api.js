"use strict";
/* ===== ربط الداشبورد بقاعدة «جاهز» الحقيقية على Supabase =====
   نفس مشروع وجداول admin.html، فأي تعديل هنا يظهر هناك والعكس.
   المفتاح اللي هنا هو المفتاح العام (anon) بس، والحماية بـ RLS وتسجيل الدخول. */
var SB_URL = "https://usvjempuolhcfqokssby.supabase.co";
var SB_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVzdmplbXB1b2xoY2Zxb2tzc2J5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MDAyOTIsImV4cCI6MjExMjA3NjI5Mn0.Qmhjcq_ePOehHr3XWpSpPDEqeESnb0MARSaCPv_R4aQ";
var sb = null;

function initApi(){
  var remember = true;
  try{ remember = localStorage.getItem("jahiz_remember") !== "0"; }catch(e){}
  sb = window.supabase.createClient(SB_URL, SB_ANON_KEY, {
    auth:{ storage: remember ? window.localStorage : window.sessionStorage,
           persistSession:true, autoRefreshToken:true }
  });
  return sb;
}
function apiErr(prefix, err){
  console.error(prefix, err);
  toast(prefix + ": " + ((err && err.message) || "حصلت مشكلة، حاول تاني"));
}

/* ---------- تحويل صفوف القاعدة لشكل الداشبورد ---------- */
var SYS_ICONS = {supermarket:"🛒", clothes:"👕", clothing:"👕", gym:"🏋️", beauty:"💄",
  center:"🎓", clinic:"🏥", laundry:"🧺", library:"📚", pharmacy:"💊", cafe:"☕", mobile:"📱"};
function mapSystem(r){
  return {
    dbId:r.id, id:r.slug, name:r.name, owner:"", icon:r.icon || SYS_ICONS[r.slug] || "🧩",
    category:r.category || "", priceM:Number(r.monthly_price)||0,
    priceY:Number(r.yearly_price)|| (Number(r.monthly_price)||0)*10,
    trialDays:r.trial_days || 14, version:r.current_version || "",
    status:r.product_status || "active", visible:!!r.visible, order:r.sort_order || 0,
    desc:r.description || "", appUrl:r.app_url || "", backendRef:r.backend_ref || "",
    featuresText:Array.isArray(r.features) ? r.features : [],
    shots:(Array.isArray(r.screenshots) ? r.screenshots : []).map(function(sh){
      if(typeof sh === "string") return sh;
      return (sh.url || "") + "|" + (sh.caption || "شاشة من النظام");
    }).filter(function(x){ return x && x !== "|"; })
  };
}
function normFeatures(f){
  if(Array.isArray(f)) return f;
  if(f && typeof f === "object")
    return Object.keys(f).filter(function(k){ return f[k]; });
  return [];
}
function mapClient(cp, cust){
  cust = cust || {};
  return {
    id:cp.id, customerId:cp.customer_id,
    name:cust.name || "عميل", phone:cust.phone || "", email:cust.email || "",
    type:cp.hosting_type || "shared", system:cp.system_slug,
    plan:["basic","pro","full"].indexOf(cp.package)>=0 ? cp.package : "basic",
    billing:cp.plan || "monthly",
    features:normFeatures(cp.features),
    addons:Array.isArray(cp.addons) ? cp.addons : [],
    customPrice:(cp.custom_price==null ? "" : Number(cp.custom_price)),
    start:cp.starts_at || "", end:cp.ends_at || "",
    status:cp.status || "trial", graceDays:cp.grace_days==null ? 5 : cp.grace_days,
    loginCode:cp.login_code || cp.tenant_ref || "",
    gmail:cp.gmail || "", github:cp.github_url || "", supabase:cp.supabase_url || "",
    liveUrl:cp.live_url || "", version:"", prov:cp.prov_status || "none",
    notes:cp.notes || ""
  };
}
async function loadAll(){
  var res = await Promise.all([
    sb.from("systems").select("*").order("sort_order",{ascending:true}),
    sb.from("platform_customers").select("*"),
    sb.from("customer_products").select("*").order("created_at",{ascending:false}),
    sb.from("platform_payments").select("*").order("paid_at",{ascending:false}),
    sb.from("trial_requests").select("*").order("created_at",{ascending:false}),
    sb.from("support_tickets").select("*").order("created_at",{ascending:false}),
    sb.from("settings").select("*"),
    sb.from("dashboard_activity").select("*").order("created_at",{ascending:false}).limit(30)
  ]);
  var names = ["الأنظمة","العملاء","الاشتراكات","المدفوعات","طلبات التجربة","الدعم","الإعدادات","سجل النشاط"];
  for(var i=0;i<res.length;i++){
    if(res[i].error && i!==7) throw new Error("مش قادر أقرأ "+names[i]+": "+res[i].error.message);
  }
  var customers = {};
  (res[1].data||[]).forEach(function(c){ customers[c.id]=c; });
  DB.systems = (res[0].data||[]).map(mapSystem);
  DB.clients = (res[2].data||[]).map(function(cp){ return mapClient(cp, customers[cp.customer_id]); });
  DB.payments = (res[3].data||[]).map(function(p){
    return {id:p.id, clientId:p.customer_product_id, amount:Number(p.amount)||0,
            method:p.method||"", date:(p.paid_at||"").slice(0,10), note:p.notes||""};
  });
  DB.trials = (res[4].data||[]).map(function(t){
    return {id:t.id, name:t.name, phone:t.phone||"", email:t.email||"",
            system:t.system_slug, plan:t.preferred_plan||"basic",
            date:(t.created_at||"").slice(0,10), status:t.status||"new",
            source:t.source||"الموقع", notes:t.notes||""};
  });
  DB.tickets = (res[5].data||[]).map(function(t){
    var cust = t.customer_id ? customers[t.customer_id] : null;
    return {id:t.id, title:t.title, system:t.system_slug,
            client:t.client_name || (cust ? cust.name : ""),
            date:(t.created_at||"").slice(0,10), status:t.status||"open"};
  });
  (res[6].data||[]).forEach(function(r){ DB.settings[r.key] = r.value; });
  DB.settings.trialDays = Number(DB.settings.trialDays) || 14;
  DB.activity = ((res[7] && res[7].data) || []).map(function(a){
    return {text:a.text, date:(a.created_at||"").slice(0,10)};
  });
}

/* ---------- حفظ التعديلات في القاعدة ---------- */
function clientProductRow(c){
  var sys = DB.systems.find(function(s){ return s.id===c.system; });
  var featObj = {};
  (c.features||[]).forEach(function(id){ featObj[id]=true; });
  return {
    customer_id:c.customerId, system_id:sys ? sys.dbId : null, system_slug:c.system,
    tenant_ref:c.loginCode || null, plan:c.billing || "monthly", package:c.plan,
    hosting_type:c.type, status:c.status,
    starts_at:c.start || null, ends_at:c.end || null,
    features:featObj, addons:c.addons || [],
    custom_price:(c.customPrice==="" || c.customPrice==null) ? null : Number(c.customPrice),
    grace_days:c.graceDays==null ? 5 : c.graceDays,
    login_code:c.loginCode || null,
    gmail:c.gmail || null, github_url:c.github || null,
    supabase_url:c.supabase || null, live_url:c.liveUrl || null,
    prov_status:c.prov || "none", notes:c.notes || null
  };
}
async function apiSaveClient(c){
  var custRow = {name:c.name, phone:c.phone||null, email:c.email||null};
  if(c.customerId){
    var u = await sb.from("platform_customers").update(custRow).eq("id", c.customerId);
    if(u.error) throw u.error;
  }else{
    var ins = await sb.from("platform_customers").insert(custRow).select().single();
    if(ins.error) throw ins.error;
    c.customerId = ins.data.id;
  }
  var row = clientProductRow(c);
  var isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.id||"");
  if(isUuid){
    var up = await sb.from("customer_products").update(row).eq("id", c.id);
    if(up.error) throw up.error;
  }else{
    var ni = await sb.from("customer_products").insert(row).select().single();
    if(ni.error) throw ni.error;
    c.id = ni.data.id;
  }
  return c;
}
async function apiDeleteClient(c){
  var r = await sb.from("customer_products").delete().eq("id", c.id);
  if(r.error) throw r.error;
}
async function apiUpdateProduct(id, fields){
  var r = await sb.from("customer_products").update(fields).eq("id", id);
  if(r.error) apiErr("مش قادر أحفظ التعديل", r.error);
}
async function apiInsertPayment(p){
  var r = await sb.from("platform_payments").insert({
    customer_product_id:p.clientId, amount:p.amount, method:p.method, notes:p.note
  }).select().single();
  if(r.error){ apiErr("مش قادر أسجل الدفعة", r.error); return null; }
  return r.data.id;
}
async function apiSaveSystem(s){
  var row = {
    name:s.name, slug:s.id, category:s.category || null,
    monthly_price:Number(s.priceM)||0, yearly_price:Number(s.priceY)||0,
    one_time_price:Number(s.priceY)||0,
    features:s.featuresText || [], visible:!!s.visible,
    description:s.desc || "", icon:s.icon || "",
    sort_order:Number(s.order)||0, trial_days:Number(s.trialDays)||14,
    screenshots:(s.shots||[]).map(function(sh){
      var p=String(sh).split("|");
      return /^https?:\/\//.test(p[0]) ? {url:p[0], caption:p[1]||""} : {url:"", caption:p[1]||p[0]};
    }).filter(function(x){ return x.url; }),
    app_url:s.appUrl || null, backend_ref:s.backendRef || null,
    product_status:s.status || "active"
  };
  if(s.dbId){
    var u = await sb.from("systems").update(row).eq("id", s.dbId);
    if(u.error) throw u.error;
  }else{
    var ins = await sb.from("systems").insert(row).select().single();
    if(ins.error) throw ins.error;
    s.dbId = ins.data.id;
  }
  return s;
}
async function apiSaveTrial(t){
  var r = await sb.from("trial_requests").insert({
    name:t.name, phone:t.phone, email:t.email||null, system_slug:t.system,
    status:"new", preferred_plan:t.plan, source:t.source||"صفحة النظام", notes:t.notes||null
  }).select().single();
  if(r.error) throw r.error;
  return r.data.id;
}
async function apiUpdateTrial(id, status){
  var r = await sb.from("trial_requests").update({status:status}).eq("id", id);
  if(r.error) apiErr("مش قادر أحدّث طلب التجربة", r.error);
}
async function apiSaveTicket(t){
  var r = await sb.from("support_tickets").insert({
    title:t.title, system_slug:t.system, client_name:t.client||null, status:"open"
  }).select().single();
  if(r.error) throw r.error;
  return r.data.id;
}
async function apiUpdateTicket(id, status){
  var r = await sb.from("support_tickets").update({status:status}).eq("id", id);
  if(r.error) apiErr("مش قادر أحدّث التذكرة", r.error);
}
async function apiSaveSettings(){
  var rows = Object.keys(DB.settings).map(function(k){
    return {key:k, value:String(DB.settings[k])};
  });
  var r = await sb.from("settings").upsert(rows);
  if(r.error) apiErr("مش قادر أحفظ الإعدادات", r.error);
  else toast("اتحفظت الإعدادات ✅");
}
function apiLog(text){
  if(!sb) return;
  sb.from("dashboard_activity").insert({text:text}).then(function(r){
    if(r.error) console.error("activity", r.error);
  });
}
