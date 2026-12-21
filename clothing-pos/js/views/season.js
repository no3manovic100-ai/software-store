/* ============================================================
   تقرير الموسم والراكد — مبيعات كل صنف في فترة، والمخزون اللي مش بيتحرك
   ============================================================ */

import { S } from "../config.js";
import { dbAll } from "../db.js";
import { $, esc, fmtN, fmtP, dateStr, searchMatch, toast } from "../util.js";
import { groupProducts, styleKey } from "../clothing.js";

var PERIOD = 30;

function daysAgo(n){ var d = new Date(); d.setDate(d.getDate()-n); return d.getTime(); }

export async function renderSeason(){
  if(!$("seasonBody")) return;
  var sales = (await dbAll("sales")).filter(function(s){ return s.store_id===S.store.id; });
  var items = (await dbAll("sale_items")).filter(function(i){ return i.store_id===S.store.id; });
  var styles = (await dbAll("styles")).filter(function(s){ return s.store_id===S.store.id; });
  var styleById = {};
  styles.forEach(function(s){ styleById[s.id] = s; });

  var saleById = {};
  sales.forEach(function(s){ saleById[s.id] = s; });

  var since = daysAgo(PERIOD);
  var sold = {};      // styleKey -> {qty, revenue, last}
  items.forEach(function(it){
    var s = saleById[it.sale_id];
    if(!s) return;
    var t = new Date(s.created_at).getTime();
    var sign = (s.type==="return" || s.type==="exchange") ? -1 : 1;
    var k = it.product_id;
    var prod = S.products.filter(function(p){ return p.id===k; })[0];
    var key = prod ? styleKey(prod) : k;
    if(!sold[key]) sold[key] = { qty:0, revenue:0, last:0 };
    if(t >= since){ sold[key].qty += sign * (it.milli||0)/1000; sold[key].revenue += sign * (it.line_total||0); }
    if(sign>0 && t > sold[key].last) sold[key].last = t;
  });

  var groups = groupProducts(S.products);
  var rows = groups.map(function(g){
    var st = styleById[g.key] || {};
    var sd = sold[g.key] || { qty:0, revenue:0, last:0 };
    var days = sd.last ? Math.floor((Date.now()-sd.last)/86400000) : null;
    var stockValue = g.variants.reduce(function(a,v){ return a + Math.round((v.buy_price||0)*(v.stock_milli||0)/1000); },0);
    var status = g.stock<=0 ? "خلص" : (days===null ? "راكد" : (days<=PERIOD ? "بيتحرك" : "بطيء"));
    return { g:g, season: st.season || "—", qty: sd.qty, revenue: sd.revenue, days: days, stock:g.stock, stockValue:stockValue, status:status };
  });

  var dead = rows.filter(function(r){ return r.status==="راكد" && r.stock>0; });
  var slow = rows.filter(function(r){ return r.status==="بطيء"; });
  var deadValue = dead.reduce(function(a,r){ return a + r.stockValue; },0);

  var q = (($("seasonSearch")||{}).value||"").trim();
  var onlySlow = $("seasonOnlySlow") && $("seasonOnlySlow").checked;
  var list = rows.filter(function(r){
    if(q){
      var fields = [r.g.name, r.g.brand];
      r.g.variants.forEach(function(v){ fields.push(v.barcode, v.code, v.size, v.color); });
      if(!searchMatch(q, fields)) return false;
    }
    if(onlySlow && r.status!=="راكد" && r.status!=="بطيء") return false;
    return true;
  }).sort(function(a,b){ return a.qty - b.qty; });

  if($("seasonKpis")){
    $("seasonKpis").innerHTML = [
      ["أصناف راكدة (مفيش مبيعات)", fmtN(dead.length)],
      ["قيمة المخزون الراكد", fmtP(deadValue)],
      ["أصناف بطيئة (مبيعات قديمة)", fmtN(slow.length)],
      ["الفترة", PERIOD + " يوم"]
    ].map(function(k){ return '<div class="kpi"><div class="num">'+k[1]+'</div><div class="lbl">'+k[0]+'</div></div>'; }).join("");
  }

  $("seasonBody").innerHTML = list.map(function(r){
    var badge = r.status==="بيتحرك" ? '<span class="badge ok">بيتحرك</span>'
      : r.status==="بطيء" ? '<span class="badge warn">بطيء</span>'
      : r.status==="راكد" ? '<span class="badge low">راكد</span>'
      : '<span class="badge">خلص</span>';
    return '<tr><td><b>'+esc(r.g.name)+'</b>'+(r.g.brand?'<div class="mini">'+esc(r.g.brand)+'</div>':'')+'</td>'
      + '<td>'+esc(r.season)+'</td>'
      + '<td>'+fmtN(Math.max(0,r.qty))+'</td>'
      + '<td>'+fmtP(Math.max(0,r.revenue))+'</td>'
      + '<td>'+fmtN(r.stock/1000)+'</td>'
      + '<td>'+(r.days===null?'—':fmtN(r.days)+' يوم')+'</td>'
      + '<td>'+fmtP(r.stockValue)+'</td>'
      + '<td>'+badge+'</td></tr>';
  }).join("") || '<tr><td colspan="8" class="empty-note">مفيش أصناف مطابقة.</td></tr>';
}

function wire(){
  if(!$("seasonSearch")) return;
  $("seasonSearch").addEventListener("input", function(){ renderSeason(); });
  if($("seasonOnlySlow")) $("seasonOnlySlow").addEventListener("change", function(){ renderSeason(); });
  document.querySelectorAll("[data-period]").forEach(function(b){
    b.addEventListener("click", function(){
      PERIOD = Number(this.getAttribute("data-period")) || 30;
      document.querySelectorAll("[data-period]").forEach(function(x){ x.classList.toggle("active", x===this); }, this);
      renderSeason();
    });
  });
}
wire();
