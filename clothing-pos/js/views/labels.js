/* ============================================================
   طباعة تيكت الباركود — تيكت لكل متغيّر (مقاس/لون) + معاينة ورقة A4
   ============================================================ */

import { S, can } from "../config.js";
import { $, esc, fmtN, fmtP, normalizeDigits, parseIntNum, toast } from "../util.js";
import { groupProducts, sortSizes } from "../clothing.js";
import { barcodeSVG, printDoc } from "../print.js";

var GROUPS = [];
var SEL = null;
var QTY = {};
var OPT = { w:40, h:30, copies:1, price:true, store:true, barcode:true, name:true };

function ticketHTML(v, style, small){
  var code = String(v.barcode||"");
  var svg = "";
  try{ svg = barcodeSVG(code, small ? 26 : 44); }catch(e){ svg = ""; }
  return '<div class="lbl-ticket" style="'+(small?'width:100%;border:none;padding:2px':'')+'">'
    + (OPT.store ? '<div class="st">'+esc((S.store&&S.store.name)||"ستايل")+'</div>' : '')
    + (OPT.name ? '<div class="nm">'+esc(style?style.name:v.name)+'</div>' : '')
    + '<div class="var">'+esc([v.size?("مقاس "+v.size):"", v.color||""].filter(Boolean).join(" • "))+'</div>'
    + (OPT.price ? '<div class="pr">'+fmtP(v.sell_price)+'</div>' : '')
    + (OPT.barcode ? '<div class="bcv">'+svg+'</div><div class="code">'+esc(code)+'</div>' : '')
    + '</div>';
}

function renderPreview(){
  if(!$("lblPreview")) return;
  if(!SEL || !SEL.variants.length){ $("lblPreview").innerHTML = '<p class="empty-note">اختار صنف الأول عشان تشوف التيكت.</p>'; return; }
  var v = SEL.variants.filter(function(x){ return (QTY[(x.size||"موحد")+"|"+(x.color||"")]||0) > 0; })[0] || SEL.variants[0];
  var total = Object.keys(QTY).reduce(function(a,k){ return a + (QTY[k]||0); }, 0);
  var mini = "";
  try{ mini = barcodeSVG(v.barcode||"",14); }catch(e){ mini = ""; }
  $("lblPreview").innerHTML =
      '<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 10px;font-size:14px">معاينة التيكت</h3>'
    + ticketHTML(v, SEL) + '</div>'
    + '<div class="card"><h3 style="margin:0 0 10px;font-size:14px">معاينة الورقة (A4)</h3>'
    + '<div class="lbl-sheet" style="grid-template-columns:repeat(3,1fr)">'
    + Array.from({length:6}).map(function(){
        return '<div class="cell"><div class="n">'+esc(SEL.name)+'</div><div class="v">'+esc((v.size||"")+" "+(v.color||""))+'</div><div class="p">'+fmtP(v.sell_price)+'</div><div class="b">'+mini+'</div></div>';
      }).join("")
    + '</div>'
    + '<div class="mini" style="margin-top:8px">عدد التيكتات المطلوبة: <b>'+fmtN(total)+'</b> · حجم التيكت: '+OPT.w+'×'+OPT.h+' مم</div></div>';
}

function renderMatrix(){
  if(!$("lblMatrix")) return;
  if(!SEL){ $("lblMatrix").innerHTML = '<p class="empty-note">اختار صنف من فوق.</p>'; return; }
  var sizes = SEL.sizes.length ? SEL.sizes : ["موحد"];
  var colors = SEL.colors.length ? SEL.colors.map(function(c){ return c.name; }) : [""];
  var head = '<tr><th class="rh">المقاس / اللون</th>' + colors.map(function(c){ return '<th>'+esc(c||"—")+'</th>'; }).join("") + '<th>الإجمالي</th></tr>';
  var body = sizes.map(function(s){
    var tot = 0;
    var cells = colors.map(function(c){
      var k = s+"|"+c, q = QTY[k]||0; tot += q;
      var exists = SEL.variants.some(function(v){ return (v.size||"موحد")===s && (v.color||"")===c; });
      return exists
        ? '<td><input type="text" inputmode="numeric" data-lq="'+esc(k)+'" value="'+(q||"")+'" /></td>'
        : '<td class="mini" title="مفيش متغيّر بالمقاس واللون دول">—</td>';
    }).join("");
    return '<tr><td class="rh">'+esc(s)+'</td>'+cells+'<td class="tot">'+tot+'</td></tr>';
  }).join("");
  $("lblMatrix").innerHTML = '<div class="table-wrap"><table class="matrix"><thead>'+head+'</thead><tbody>'+body+'</tbody></table></div>';
  document.querySelectorAll("[data-lq]").forEach(function(inp){
    inp.addEventListener("input", function(){
      var k = this.getAttribute("data-lq");
      QTY[k] = Math.max(0, parseIntNum(this.value));
      renderPreview();
    });
  });
  renderPreview();
}

function selectStyle(key){
  var g = GROUPS.filter(function(x){ return x.key===key; })[0];
  if(!g) return;
  SEL = g; QTY = {};
  g.variants.forEach(function(v){
    if((v.stock_milli||0) > 0) QTY[(v.size||"موحد")+"|"+(v.color||"")] = OPT.copies;
  });
  renderMatrix();
}

function renderStyleList(){
  if(!$("lblStyleList")) return;
  var q = normalizeDigits((($("lblSearch")||{}).value||"").trim());
  var list = GROUPS.filter(function(g){
    if(!q) return true;
    return String(g.name).indexOf(q)>=0 || String(g.brand||"").indexOf(q)>=0
      || g.variants.some(function(v){ return String(v.barcode||"").indexOf(q)>=0; });
  }).slice(0, 40);
  $("lblStyleList").innerHTML = list.map(function(g){
    return '<button type="button" class="btn-ghost btn-sm'+(SEL&&SEL.key===g.key?' active':'')+'" data-lstyle="'+esc(g.key)+'" style="margin:0 6px 6px 0">'
      + esc(g.name)+(g.brand?' · '+esc(g.brand):'')+'</button>';
  }).join("") || '<div class="mini">مفيش أصناف مطابقة.</div>';
  document.querySelectorAll("[data-lstyle]").forEach(function(b){
    b.addEventListener("click", function(){ selectStyle(this.getAttribute("data-lstyle")); renderStyleList(); });
  });
}

function buildSheet(){
  var items = [], seenCombo = {};
  (SEL?SEL.variants:[]).forEach(function(v){
    var k = (v.size||"موحد")+"|"+(v.color||"");
    if(seenCombo[k]) return;   // متغيّر مكرر بنفس المقاس واللون: الكمية بتتطبع مرة واحدة
    seenCombo[k] = true;
    var n = QTY[k]||0;
    for(var i=0;i<n;i++) items.push(v);
  });
  if(!items.length) return "";
  var cols = 3, rows = 8, perPage = cols*rows;
  var pages = [];
  for(var i=0;i<items.length;i+=perPage) pages.push(items.slice(i, i+perPage));
  var one = function(v){
    var svg = ""; try{ svg = barcodeSVG(v.barcode||"", 40); }catch(e){}
    return '<div class="tk">'
      + (OPT.store?'<div class="s">'+esc((S.store&&S.store.name)||"ستايل")+'</div>':'')
      + (OPT.name?'<div class="n">'+esc(SEL.name)+'</div>':'')
      + '<div class="v">'+esc([v.size?("مقاس "+v.size):"", v.color||""].filter(Boolean).join(" • "))+'</div>'
      + (OPT.price?'<div class="p">'+fmtP(v.sell_price)+'</div>':'')
      + (OPT.barcode?'<div class="b">'+svg+'</div><div class="c">'+esc(v.barcode||"")+'</div>':'')
      + '</div>';
  };
  return '<style>'
    + '@page{size:A4;margin:6mm}'
    + '.sheet{display:grid;grid-template-columns:repeat('+cols+',1fr);gap:1.5mm}'
    + '.tk{width:'+OPT.w+'mm;height:'+OPT.h+'mm;border:1px dashed #bbb;box-sizing:border-box;padding:1mm;text-align:center;font-family:"IBM Plex Sans Arabic",Tahoma,Arial,sans-serif;color:#000;overflow:hidden;page-break-inside:avoid}'
    + '.tk .s{font-size:6.5pt;font-weight:700}.tk .n{font-size:7pt;font-weight:700;line-height:1.2}'
    + '.tk .v{font-size:6.5pt}.tk .p{font-size:9pt;font-weight:800}'
    + '.tk .b{margin:0.5mm 0}.tk .b svg{width:100%;height:8mm}'
    + '.tk .c{font-size:5.5pt;direction:ltr;letter-spacing:.5px}'
    + '</style>'
    + pages.map(function(pg){
        return '<div class="sheet" style="page-break-after:always">' + pg.map(one).join("") + '</div>';
      }).join("");
}

var _lblBusy = false;
async function doPrint(){
  if(_lblBusy) return;
  _lblBusy = true;
  var _btn = $("lblPrintBtn"); if(_btn){ _btn.disabled = true; _btn.classList.add("busy"); }
  try{ await doPrintInner(); }
  finally{ _lblBusy = false; if(_btn){ _btn.disabled = false; _btn.classList.remove("busy"); } }
}
async function doPrintInner(){
  if(!SEL) return toast("اختار صنف الأول.");
  var html = buildSheet();
  if(!html) return toast("حدد عدد تيكت واحد على الأقل.");
  await printDoc(html, "labels");
  toast("اتفتحت نافذة الطباعة");
}

export function renderLabels(){
  GROUPS = groupProducts(S.products);
  if(SEL){
    var fresh = GROUPS.filter(function(g){ return g.key===SEL.key; })[0];
    if(fresh) SEL = fresh; else SEL = null;
  }
  if(!SEL && GROUPS.length){
    var pre = null;
    try{ pre = sessionStorage.getItem("label_style"); sessionStorage.removeItem("label_style"); }catch(e){}
    selectStyle(pre || GROUPS[0].key);
  }
  renderStyleList(); renderMatrix();
}

function wire(){
  if(!$("lblSearch")) return;
  var _cp = $("lblCopies");
  if(_cp){ _cp.type = "text"; _cp.setAttribute("inputmode","numeric"); }
  $("lblSearch").addEventListener("input", renderStyleList);
  $("lblPrintBtn").addEventListener("click", doPrint);
  $("lblSize").addEventListener("change", function(){
    var v = this.value.split("x"); OPT.w = Number(v[0]); OPT.h = Number(v[1]); renderPreview();
  });
  $("lblCopies").addEventListener("change", function(){
    OPT.copies = Math.min(20, Math.max(1, parseIntNum(this.value)||1));
    if(SEL) selectStyle(SEL.key);
  });
  ["price","store","barcode","name"].forEach(function(k){
    var el = $("lblOpt"+k);
    if(el) el.addEventListener("change", function(){ OPT[k] = this.checked; renderPreview(); });
  });
}
wire();
