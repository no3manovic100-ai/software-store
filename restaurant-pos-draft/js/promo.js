import { S } from "./config.js";
import { lineTotal } from "./money.js";
function promoActive(p, at){
  var d = at ? new Date(at) : new Date(), t=d.getTime();
  var s=p.starts_at?new Date(p.starts_at).getTime():0, e=p.ends_at?new Date(p.ends_at).getTime():null;
  if(p.active===false||s>t||(e!==null&&e<t)) return false;
  if(p.weekdays&&p.weekdays.length&&p.weekdays.indexOf(d.getDay())<0) return false;
  if(p.kind==="happy_hour"&&p.hour_from!=null&&p.hour_to!=null){var h=d.getHours(); if(h<p.hour_from||h>=p.hour_to) return false;}
  if(p.max_uses>0&&(p.uses_count||0)>=p.max_uses) return false;
  if(p.kind==="coupon"){var c=(localStorage.getItem("rpos_coupon")||"").trim().toUpperCase(); if(!c) return false;
   var grp=String(p.code||"").toUpperCase();
   var match=c===grp || (S.promos||[]).some(function(x){return x.kind==="coupon"&&String(x.code||"").toUpperCase()===c&&((x.targets||[]).map(function(t){return String(t).toUpperCase();}).indexOf(grp)>=0);});
   if(!match) return false;}
  return true;
}
function valueDisc(p,gross){
  if(p.value_bp) return Math.round(gross*p.value_bp/10000);
  if(p.value_amount) return Math.min(p.value_amount,gross);
  return 0;
}
function promoDiscFor(p,line,gross){
  var milli=line.milli||0, price=line.unit_price||0;
  if(["percent","amount","coupon","happy_hour"].indexOf(p.kind)>=0) return valueDisc(p,gross);
  if(p.kind==="qty_discount") return milli>=(p.min_qty_milli||0)?valueDisc(p,gross):0;
  if(p.kind==="special_price"&&p.bundle_price) return Math.max(0,gross-Math.round(milli*p.bundle_price/1000));
  if((p.kind==="qty_break"||p.kind==="bundle")&&(p.min_qty_milli||0)>0&&milli>=p.min_qty_milli){
    var b=Math.floor(milli/p.min_qty_milli), rest=milli%p.min_qty_milli;
    return gross-(b*(p.bundle_price||0)+Math.round(rest*price/1000));
  }
  if(p.kind==="bxgy"&&(p.buy_milli||0)>0&&(p.free_milli||0)>0){
    var g=Math.floor(milli/(p.buy_milli+p.free_milli));
    return Math.round(g*p.free_milli*price/1000);
  }
  if(p.kind==="free_gift") return 0;
  return 0;
}
function prodOf(pid){var l=S.products||[];for(var i=0;i<l.length;i++)if(l[i].id===pid)return l[i];return null;}
function targets(p){return p.targets||[];}
function promosFor(line){
  var prod=prodOf(line.pid)||{};
  return (S.promos||[]).filter(function(p){
    if(!promoActive(p)) return false;
    if(p.scope==="product") return p.product_id===line.pid;
    if(p.scope==="products") return targets(p).indexOf(line.pid)>=0;
    if(p.scope==="category") return !!p.category&&p.category===prod.category;
    if(p.scope==="categories") return targets(p).indexOf(prod.category)>=0;
    if(p.scope==="invoice"||p.scope==="all") return true;
    return false;
  }).sort(function(a,b){return (a.priority||10)-(b.priority||10);});
}
function linePromo(line, cartSubtotal){
  var gross=lineTotal(line), disc=0, names=[], usedNonStack=false;
  promosFor(line).forEach(function(p){
    if(p.min_invoice&&cartSubtotal!=null&&cartSubtotal<p.min_invoice) return;
    var d=promoDiscFor(p,line,gross-disc);
    if(d<=0) return;
    if(!p.stackable&&usedNonStack) return;
    disc+=d; names.push(p.name); if(!p.stackable) usedNonStack=true;
  });
  // هدية مجانية: لو صنف الهدية في السلة وشرط الشراء متحقق، خصمه كامل
  (S.promos||[]).forEach(function(p){
    if(p.kind!=="free_gift"||!promoActive(p)||p.gift_product_id!==line.pid) return;
    disc=Math.max(disc,gross); if(names.indexOf(p.name)<0)names.push(p.name);
  });
  if(disc>gross)disc=gross; if(disc<0)disc=0;
  return {disc:disc,name:names.join(" + ")||null,id:null};
}
function promoTotal(lines){
  var sub=(lines||[]).reduce(function(a,l){return a+lineTotal(l);},0);
  return (lines||[]).reduce(function(a,l){return a+linePromo(l,sub).disc;},0);
}
export { promoActive, promoDiscFor, linePromo, promoTotal };
