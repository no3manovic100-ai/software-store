import { S } from "./config.js";

function vatBp(){ return Math.round(Number(S.store && S.store.vat_bp!=null ? S.store.vat_bp : 1400)); }

function vatMode(){ return (S.store && S.store.vat_mode) || "included"; }

function vatPctLabel(){ return (vatBp()/100).toLocaleString("ar-EG",{maximumFractionDigits:2})+"٪"; }


/* ------------------------- حسابات الفلوس ------------------------- */

/* كل سطر: line_total = round(unit_price * milli / 1000) */

function lineTotal(line){ return Math.round(line.unit_price * line.milli / 1000); }

function calcTotals(lines, discountPi, promoPi){
  var subtotal = 0;
  lines.forEach(function(l){ subtotal += lineTotal(l); });
  var invDisc = Math.max(0, discountPi||0);
  var promoDisc = Math.max(0, promoPi||0);
  var disc = Math.max(0, Math.min(invDisc + promoDisc, subtotal));
  var net = subtotal - disc;
  var bp = vatBp(), vat, total;
  if(vatMode()==="added"){
    vat = Math.round(net * bp / 10000);
    total = net + vat;
  } else {
    total = net;
    vat = Math.round(total * bp / (10000 + bp));
  }
  return { subtotal:subtotal, invDisc:invDisc, promoDisc:promoDisc, disc:disc, net:net, vat:vat, total:total };
}

export { vatBp, vatMode, vatPctLabel, lineTotal, calcTotals };
