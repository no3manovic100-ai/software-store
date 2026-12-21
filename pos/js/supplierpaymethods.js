/* ===================== طرق دفع الموردين =====================
   قائمة مستقلة عن طرق دفع الكاشير. دي الطرق اللي بتتسجل بيها الدفعات
   للموردين (نقدي / تحويل بنكي / شيك / أي طريقة تانية يضيفها المدير من الإعدادات).
   مش بتأثر على الدرج ولا على تقارير الوردية ولا على الفواتير. */

import { metaGet, metaSet } from "./db.js";
import { isCloud, sbRpc } from "./api.js";
import { S } from "./config.js";

var KEY = "supplier_pay_methods";

var DEFAULTS = [
  { key:"cash",  name:"نقدي",       icon:"💵", sort:0, active:true },
  { key:"bank",  name:"تحويل بنكي", icon:"🏦", sort:1, active:true },
  { key:"check", name:"شيك",        icon:"🧾", sort:2, active:true }
];

var methods = null;

function storeKey(){ return (S && S.store && S.store.id) ? S.store.id : "default"; }

export function defaults(){
  return DEFAULTS.map(function(m){ return { key:m.key, name:m.name, icon:m.icon, sort:m.sort, active:m.active }; });
}

function normalize(list){
  return (list || []).map(function(m,i){
    return { key:String(m.key || ""), name:String(m.name || m.key || ""), icon:m.icon || "•",
             sort:(m.sort == null ? i : Number(m.sort)), active:(m.active !== false) };
  }).filter(function(m){ return !!m.key; })
    .sort(function(a,b){ return (a.sort||0)-(b.sort||0); });
}

export function list(){ return methods || defaults(); }

export function activeList(){ return list().filter(function(m){ return m.active !== false; }); }

export function label(key){
  var m = list().filter(function(x){ return x.key === key; })[0];
  if(m) return m.name;
  var d = DEFAULTS.filter(function(x){ return x.key === key; })[0];
  return d ? d.name : (key || "");
}

export function newKey(){
  return "sp_" + Date.now().toString(36) + Math.random().toString(36).slice(2,6);
}

async function cacheSave(){
  var all = null;
  try{ all = await metaGet(KEY); } catch(e){ all = null; }
  all = all || {};
  all[storeKey()] = list();
  try{ await metaSet(KEY, all); } catch(e){}
}

export async function load(){
  var all = null;
  try{ all = await metaGet(KEY); } catch(e){ all = null; }
  all = all || {};
  var cached = all[storeKey()];
  methods = normalize(cached && cached.length ? cached : defaults());

  if(isCloud() && S.sbToken && navigator.onLine){
    try{
      var r = await sbRpc("pos_supplier_pay_methods_list", { p_token:S.sbToken });
      if(r && r.methods && r.methods.length){ methods = normalize(r.methods); await cacheSave(); }
    } catch(e){ /* الكاش المحلي يكفي */ }
  }
  return list();
}

export async function save(newList){
  var clean = normalize(newList).map(function(m,i){ m.sort = i; return m; });
  if(!(isCloud() && S.sbToken && navigator.onLine)){
    throw new Error("تعديل طرق دفع الموردين بيحتاج اتصال بالإنترنت.");
  }
  var r = await sbRpc("pos_supplier_pay_methods_save", { p_token:S.sbToken, p_payload:{ methods: clean } });
  methods = (r && r.methods && r.methods.length) ? normalize(r.methods) : clean;
  await cacheSave();
  return list();
}
