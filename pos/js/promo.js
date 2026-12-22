import { S } from "./config.js";
import { lineTotal } from "./money.js";


/* ===================== العروض (نسخة الجهاز) ===================== */
/* نفس قواعد السيرفر بالظبط. السيرفر هو الحكم في الفاتورة،
   والحساب هنا للعرض على الشاشة وللإيصال وللشغل أوفلاين. */

function promoActive(p, at){
  var t = at ? new Date(at).getTime() : Date.now();
  var s = p.starts_at ? new Date(p.starts_at).getTime() : 0;
  var e = p.ends_at ? new Date(p.ends_at).getTime() : null;
  return p.active !== false && s <= t && (e === null || e >= t);
}

function promoDiscFor(p, line, gross){
  var milli = line.milli || 0, price = line.unit_price || 0;
  if(p.kind === "percent") return Math.round(gross * (p.value_bp || 0) / 10000);
  if(p.kind === "amount") return Math.min(p.value_amount || 0, gross);
  if(p.kind === "qty_break" && (p.min_qty_milli || 0) > 0 && milli >= p.min_qty_milli){
    var bundles = Math.floor(milli / p.min_qty_milli);
    var rest = milli % p.min_qty_milli;
    return gross - (bundles * (p.bundle_price || 0) + Math.round(rest * price / 1000));
  }
  if(p.kind === "bxgy" && (p.buy_milli || 0) > 0 && (p.free_milli || 0) > 0){
    var groups = Math.floor(milli / (p.buy_milli + p.free_milli));
    return Math.round(groups * p.free_milli * price / 1000);
  }
  return 0;
}

function prodOf(pid){
  var list = S.products || [];
  for(var i=0;i<list.length;i++){ if(list[i].id === pid) return list[i]; }
  return null;
}

function promosFor(line){
  var list = S.promos || [];
  var prod = prodOf(line.pid) || {};
  return list.filter(function(p){
    if(!promoActive(p)) return false;
    if(p.scope === "product") return p.product_id === line.pid;
    if(p.scope === "category") return !!p.category && p.category === prod.category;
    return false;
  });
}

function linePromo(line){
  var gross = lineTotal(line);
  var best = { disc:0, name:null, id:null };
  promosFor(line).forEach(function(p){
    var d = promoDiscFor(p, line, gross);
    if(d > best.disc) best = { disc:d, name:p.name, id:p.id };
    else if(!best.name) best = { disc:0, name:p.name, id:p.id };
  });
  if(best.disc > gross) best.disc = gross;
  if(best.disc < 0) best.disc = 0;
  return best;
}

function promoTotal(lines){
  return (lines || []).reduce(function(a, l){ return a + linePromo(l).disc; }, 0);
}

export { promoActive, promoDiscFor, linePromo, promoTotal };
