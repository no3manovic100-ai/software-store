/* ============================================================
   ستايل — أدوات المقاس واللون (المتغيّرات)
   كل «صنف» (ستايل) ليه متغيّرات: مقاس × لون.
   كل متغيّر بيتخزن كصف في مخزن products: باركود ورصيد وسعر خاص بيه،
   وده بيخلي البيع والمرتجعات والتقارير تشتغل على المتغيّر نفسه.
   ============================================================ */

import { S } from "./config.js";
import { dbAll, dbGet, metaGet, metaSet } from "./db.js";

/* لون مقاس افتراضي لو الصنف مش متقسم */
export function styleKey(p){ return p.style_id || p.id; }

export function varSuffix(p){
  var a = [];
  if(p.size) a.push("مقاس " + p.size);
  if(p.color) a.push(p.color);
  return a.join(" • ");
}

export function fullName(p){
  var s = varSuffix(p);
  return s ? (p.name + " — " + s) : p.name;
}

/* تجميع صفوف المتغيّرات في أصناف (ستايلات) */
export function groupProducts(list){
  var map = {}, out = [];
  (list || []).forEach(function(p){
    if(!p || p.active === false) return;
    var k = styleKey(p);
    if(!map[k]){
      map[k] = { key:k, style_id:p.style_id||null, name:p.name, brand:p.brand||"", category:p.category||"",
                 price:p.sell_price||0, variants:[], stock:0, sizes:[], colors:[], min_price:null };
      out.push(map[k]);
    }
    var g = map[k];
    g.variants.push(p);
    g.stock += (p.stock_milli||0);
    if(p.sell_price && (g.min_price===null || p.sell_price < g.min_price)) g.min_price = p.sell_price;
    if(p.size && g.sizes.indexOf(p.size) < 0) g.sizes.push(p.size);
    if(p.color && !g.colors.some(function(c){ return c.name === p.color; })) g.colors.push({ name:p.color, hex:p.color_hex||"#C9C4BB" });
  });
  out.forEach(function(g){
    g.price = g.min_price != null ? g.min_price : g.price;
    g.sizes = sortSizes(g.sizes);
  });
  return out;
}

var SIZE_ORDER = ["XS","S","M","L","XL","2XL","3XL","4XL","5XL","XXL","XXXL","36","38","40","42","44","46","48","50","52","54","56","58","60","موحد","Free"];

export function sortSizes(arr){
  return (arr||[]).slice().sort(function(a,b){
    var ia = SIZE_ORDER.indexOf(String(a).toUpperCase()), ib = SIZE_ORDER.indexOf(String(b).toUpperCase());
    if(ia < 0 && ib < 0) return String(a).localeCompare(String(b),"ar");
    if(ia < 0) return 1;
    if(ib < 0) return -1;
    return ia - ib;
  });
}

/* ألوان جاهزة للمحل */
export var COLORS = [
  { name:"أسود", hex:"#14181F" }, { name:"أبيض", hex:"#FFFFFF" }, { name:"بيج", hex:"#D8C7AE" },
  { name:"بني", hex:"#7B4B2A" }, { name:"كحلي", hex:"#1E2A5A" }, { name:"أزرق", hex:"#2F6FB5" },
  { name:"أزرق فاتح", hex:"#8FB8DE" }, { name:"رمادي", hex:"#9AA0A6" }, { name:"أحمر", hex:"#B3261E" },
  { name:"خمري", hex:"#6B1F2A" }, { name:"أخضر", hex:"#3F6B4A" }, { name:"أخضر زيتي", hex:"#6E7A45" },
  { name:"أصفر", hex:"#E0B341" }, { name:"موف", hex:"#6B4E8E" }, { name:"وردي", hex:"#D98BA6" },
  { name:"برتقالي", hex:"#D2691E" }, { name:"تركواز", hex:"#3A9E9E" }, { name:"بيج رملي", hex:"#CBB79A" }
];

export function colorHex(name){
  var c = COLORS.filter(function(x){ return x.name === String(name||"").trim(); })[0];
  return c ? c.hex : "#C9C4BB";
}

/* باركود تسلسلي 13 رقم: 2 + 12 رقم */
export async function nextBarcode(count){
  count = Math.max(1, count||1);
  var seq = Number(await metaGet("barcode_seq", 100000)) || 100000;
  var out = [];
  for(var i=0;i<count;i++){ out.push("2" + String(seq+i).padStart(12,"0")); }
  await metaSet("barcode_seq", seq + count);
  return out;
}

/* كود الصنف: ST-0001 */
export async function nextStyleCode(){
  var seq = Number(await metaGet("style_seq", 0)) || 0;
  var code = "ST-" + String(seq+1).padStart(4,"0");
  await metaSet("style_seq", seq+1);
  return code;
}

export async function loadStylesLocal(){
  try{ return (await dbAll("styles")).filter(function(s){ return s.store_id === S.store.id; }); }
  catch(e){ return []; }
}

export async function getStyle(id){ try{ return await dbGet("styles", id); }catch(e){ return null; } }

/* كل متغيّرات صنف */
export function variantsOf(styleId, list){
  return (list||S.products).filter(function(p){ return styleKey(p) === styleId; });
}

/* إجمالي المخزون لصنف */
export function stockOf(styleId, list){
  return variantsOf(styleId, list).reduce(function(a,p){ return a + (p.stock_milli||0); }, 0);
}
