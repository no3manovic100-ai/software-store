import { S } from "./config.js";

function vatBp(){ return Math.round(Number(S.store && S.store.vat_bp!=null ? S.store.vat_bp : 1400)); }

function vatMode(){ return (S.store && S.store.vat_mode) || "included"; }

function vatPctLabel(){ return (vatBp()/100).toLocaleString("ar-EG",{maximumFractionDigits:2})+"٪"; }


/* ------------------------- حسابات الفلوس ------------------------- */

/* كل سطر: line_total = round(unit_price * milli / 1000) */

function lineTotal(line){ return Math.round(line.unit_price * line.milli / 1000); }

function calcTotals(lines, discountPi, promoPi, pointsPi){
  var subtotal = 0;
  lines.forEach(function(l){ subtotal += lineTotal(l); });
  /* كل خصم بيتقص على اللي فاضل من الإجمالي الفرعي: مجموع الخصومات عمره ما يعدّيه */
  var invDisc = Math.min(Math.max(0, discountPi||0), subtotal);
  var promoDisc = Math.min(Math.max(0, promoPi||0), subtotal - invDisc);
  var ptsDisc = Math.min(Math.max(0, pointsPi||0), subtotal - invDisc - promoDisc);
  var disc = invDisc + promoDisc + ptsDisc;
  var net = subtotal - disc;
  var bp = vatBp(), vat, total;
  if(vatMode()==="added"){
    vat = Math.round(net * bp / 10000);
    total = net + vat;
  } else {
    total = net;
    vat = Math.round(total * bp / (10000 + bp));
  }
  return { subtotal:subtotal, invDisc:invDisc, promoDisc:promoDisc, ptsDisc:ptsDisc, disc:disc, net:net, vat:vat, total:total };
}

/* ------------------------- طرق الدفع ------------------------- */

var PAY_METHODS = ["cash","card","visa","wallet","credit"];

function payLabel(m){
  if(m==="cash") return "نقدي";
  if(m==="card") return "شبكة / كارت";
  if(m==="visa") return "فيزا";
  if(m==="wallet") return "محفظة";
  if(m==="credit") return "آجل (على العميل)";
  if(m==="split") return "دفع مقسّم";
  return "نقدي";
}

/* تفصيل دفع الفاتورة: من payments لو موجودة، وإلا من pay_method القديم (فواتير قبل .36) */
function salePayments(sale){
  var out = { cash:0, card:0, visa:0, wallet:0, credit:0, list:[] };
  var total = (sale && sale.total) || 0;
  if(sale && sale.payments && sale.payments.length){
    sale.payments.forEach(function(p){
      var m = p && p.method;
      if(PAY_METHODS.indexOf(m) < 0) return;
      var a = Number(p.amount) || 0;
      if(a <= 0) return;
      out[m] += a;
      out.list.push({ method:m, amount:a });
    });
    return out;
  }
  var m2 = (sale && sale.pay_method) || "cash";
  if(PAY_METHODS.indexOf(m2) < 0) m2 = "cash";
  out[m2] = total;
  if(total > 0) out.list.push({ method:m2, amount:total });
  return out;
}

export { vatBp, vatMode, vatPctLabel, lineTotal, calcTotals, PAY_METHODS, payLabel, salePayments };
