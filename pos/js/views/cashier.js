import { S } from "../config.js";
import { $, esc, fmtP, qtyLabel, toast } from "../util.js";
import { renderCart, setPayMethod, setSplitMode, updateChange } from "./cart.js";

function renderCats(){
  var cats = ["الكل"];
  S.products.forEach(function(p){ if(p.category && cats.indexOf(p.category)<0) cats.push(p.category); });
  $("catChips").innerHTML = cats.map(function(c){
    return '<button class="cat-chip'+(c===S.cat?" active":"")+'" data-cat="'+esc(c)+'">'+esc(c)+'</button>';
  }).join("");
  var bs = document.querySelectorAll(".cat-chip");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){ S.cat = this.getAttribute("data-cat"); renderCats(); renderProducts(); });
  }
}

function renderProducts(){
  // البحث والباركود بيضيّقوا القائمة المحلية كل ما يتكتب حرف — من غير أي اتصال بالسيرفر
  var q = ($("searchInput").value||"").trim() || ($("barcodeInput").value||"").trim();
  var list = S.products.filter(function(p){
    return (S.cat==="الكل" || p.category===S.cat) &&
      (!q || p.name.indexOf(q)>=0 || String(p.barcode).indexOf(q)>=0 || String(p.item_code||"").indexOf(q)>=0);
  });
  $("prodGrid").innerHTML = list.map(function(p){
    var low = (p.stock_milli||0) <= (p.min_milli||0);
    var out = (p.stock_milli||0) <= 0;
    return '<button class="prod'+(out?" out":"")+'" data-pid="'+esc(p.id)+'"><span class="pname">'+esc(p.name)+'</span>'
      +'<span class="pstock'+(low?" low":"")+'">'+(out?"نفد من المخزون":"المخزون: "+qtyLabel(p.stock_milli||0, p.unit))+'</span>'
      +'<span class="pprice">'+fmtP(p.sell_price)+'</span></button>';
  }).join("");
  $("noProd").classList.toggle("hidden", list.length>0);
  var bs = document.querySelectorAll(".prod");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){ addToCart(this.getAttribute("data-pid"), null); });
  }
}

$("searchInput").addEventListener("input", renderProducts);
$("barcodeInput").addEventListener("input", renderProducts);



/* باركود عادي + باركود ميزان 2 + 5 كود + 5 وزن/قيمة */

$("barcodeInput").addEventListener("keydown", function(e){
  if(e.key!=="Enter") return;
  e.preventDefault();
  var code = this.value.trim();
  this.value = ""; this.focus();
  renderProducts();   // القارئ بيكتب بسرعة وينتهي بـ Enter: بعد المسح القائمة بترجع كاملة
  if(!code) return;
  if(/^2\d{10}$/.test(code)){
    var itemCode = code.substr(1,5);
    var val = parseInt(code.substr(6,5),10);
    var p = S.products.filter(function(x){ return String(x.item_code||"")===itemCode || String(x.barcode)===code; })[0];
    if(!p){ toast("كود الميزان " + itemCode + " مش مربوط بأي صنف."); return; }
    var milli;
    if((S.store.scale_mode||"weight")==="weight"){ milli = val; }
    else {
      if(!p.sell_price){ toast("سعر الصنف مش متسجل — مش ممكن أحسب الوزن من القيمة."); return; }
      milli = Math.round(val * 1000 / p.sell_price);
    }
    if(milli<=0){ toast("وزن غير صالح في الباركود."); return; }
    addToCart(p.id, milli);
    toast("اتضاف: "+p.name+" — "+qtyLabel(milli,p.unit));
    return;
  }
  var prod = S.products.filter(function(x){ return String(x.barcode)===code || String(x.item_code||"")===code; })[0];
  if(prod){ addToCart(prod.id, null); toast("اتضاف: "+prod.name); }
  else toast("الباركود ده مش موجود في أصناف المحل.");
});



function prodById(id){ return S.products.filter(function(p){ return p.id===id; })[0]; }

function addToCart(pid, milli){
  var p = prodById(pid);
  if(!p) return;
  var add = milli || 1000;
  var factor = p.unit==="carton" ? (p.carton_factor||1) : 1;
  var line = S.cart.filter(function(l){ return l.pid===pid && l.unit_price===p.sell_price; })[0];
  var have = line ? line.milli : 0;
  var needBase = (have + add) * factor;
  if(needBase > (p.stock_milli||0)){ toast("المخزون مش كافي في "+p.name+" — المتاح "+qtyLabel(p.stock_milli||0,p.unit)); return; }
  if(line) line.milli += add;
  else S.cart.push({ pid:pid, name:p.name, unit:p.unit, factor:factor, milli:add, unit_price:p.sell_price });
  renderCart();
}


var payBtns = document.querySelectorAll(".pay-btn");


for(var pb=0;pb<payBtns.length;pb++){
  payBtns[pb].addEventListener("click", function(){
    setPayMethod(this.getAttribute("data-pay"));
  });
}

var splitBtn = $("splitToggle");
if(splitBtn) splitBtn.addEventListener("click", function(){ setSplitMode(!S.split); });

var splitIns = document.querySelectorAll(".split-in");
for(var si=0;si<splitIns.length;si++) splitIns[si].addEventListener("input", function(){ updateChange(); });

export { renderCats, renderProducts, prodById, addToCart, payBtns };
