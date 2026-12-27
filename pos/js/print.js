import { S } from "./config.js";
import { requireManager } from "./auth.js";
import { isCloud, sbRpc } from "./api.js";
import { metaGet, metaSet } from "./db.js";
import { $, esc, genModal, toast } from "./util.js";



/* =====================================================================
   الطباعة — نسخة ٢
   - طباعة المتصفح على ورق ٥٨ أو ٨٠ مم.
   - طباعة مباشرة على طابعات ESC/POS عبر WebUSB أو Web Bluetooth
     (الفاتورة بتتحوّل صورة نقطية، فالطباعة عربي شغالة على أي طابعة).
   - إعدادات الطابعة لكل محل على الجهاز ده.
   - أي فشل في الطباعة مايوقفش البيع أبداً.
   ===================================================================== */

var DEF = { mode:"browser", paper:80, auto:false, name:"" };
var cfgCache = null, cfgKeyUsed = null;

function cfgKey(){ return "printcfg:" + ((S.store && S.store.id) || "x"); }

async function loadPrintCfg(){
  var k = cfgKey();
  if(cfgCache && cfgKeyUsed === k) return cfgCache;
  var v = null;
  try { v = await metaGet(k); } catch(e){ v = null; }
  /* إعدادات الفرع بقت في السيرفر؛ قيم الجهاز هي الاحتياطي لو الفرع مالوش إعدادات */
  var merged = Object.assign({}, DEF, v || {});
  if(isCloud() && S.sbToken){
    try {
      var srv = await sbRpc("pos_printer_get", { p_token:S.sbToken });
      if(srv && typeof srv === "object" && Object.keys(srv).length) merged = Object.assign({}, merged, srv);
    } catch(e){}
  }
  cfgCache = merged;
  cfgKeyUsed = k;
  return cfgCache;
}

function printCfgNow(){ return cfgCache || Object.assign({}, DEF); }

async function savePrintCfg(next){
  cfgCache = Object.assign({}, printCfgNow(), next || {});
  cfgKeyUsed = cfgKey();
  await metaSet(cfgKeyUsed, cfgCache);
  if(isCloud() && S.sbToken){
    try { await sbRpc("pos_printer_save", { p_token:S.sbToken, p_payload:cfgCache }); } catch(e){}
  }
  return cfgCache;
}

function paperMm(){ return printCfgNow().paper === 58 ? 58 : 80; }
function dotsWide(){ return paperMm() === 58 ? 384 : 576; }


/* ===================== طباعة المتصفح ===================== */

function ensurePageStyle(){
  var st = document.getElementById("pageStyle");
  if(!st){ st = document.createElement("style"); st.id = "pageStyle"; document.head.appendChild(st); }
  return st;
}

function pageCss(kind, paper, heightMm){
  if(kind !== "receipt") return "@page{size:A4;margin:10mm}";
  var w = paper === 58 ? 58 : 80;
  var m = w === 58 ? 1 : 2;
  /* الطول بيتحسب من الفاتورة نفسها ويتبعت رقم صريح بالمليمتر،
     لأن درايفرات الطابعات الحرارية بتتجاهل "auto" وبتطبع ورقة طويلة فاضية */
  var h = heightMm && heightMm > 20 ? Math.ceil(heightMm) + m * 2 : 297;
  return "@page{size:" + w + "mm " + h + "mm;margin:" + m + "mm}"
    + "@media print{html,body{height:auto!important;min-height:0!important}"
    + "#printArea .receipt-v2,#printArea .receipt{width:" + (w - m * 2) + "mm!important;padding:" + m + "mm!important}}";
}

function measureReceiptMm(area, paper){
  var w = paper === 58 ? 58 : 80;
  var prev = area.getAttribute("style") || "";
  area.style.cssText = "display:block!important;position:fixed;left:-10000px;top:0;width:" + w + "mm;background:#fff;color:#000";
  var px = area.scrollHeight || area.getBoundingClientRect().height || 0;
  area.setAttribute("style", prev);
  return px * 25.4 / 96;
}

async function printHTML(html, kind){
  var c = await loadPrintCfg();
  var area = $("printArea");
  if(!area) throw new Error("منطقة الطباعة مش موجودة في الصفحة.");
  area.innerHTML = html;
  var hMm = kind === "receipt" ? measureReceiptMm(area, c.paper) : 0;
  ensurePageStyle().textContent = pageCss(kind, c.paper, hMm);
  await new Promise(function(r){ setTimeout(r, 120); });
  window.print();
}


/* ===================== ESC/POS ===================== */

var ESC_INIT = [0x1b, 0x40];
function escFeed(n){ return [0x1b, 0x64, (n || 3)]; }
var ESC_CUT = [0x1d, 0x56, 0x42, 0x00];

function rasterFromCanvas(cv){
  var g = cv.getContext("2d");
  var w = cv.width, h = cv.height;
  var px = g.getImageData(0, 0, w, h).data;
  var bpr = Math.ceil(w / 8);
  var out = [];
  for(var y = 0; y < h; y++){
    for(var bx = 0; bx < bpr; bx++){
      var b = 0;
      for(var bit = 0; bit < 8; bit++){
        var x = bx * 8 + bit;
        if(x < w){
          var i = (y * w + x) * 4;
          var lum = px[i] * 0.299 + px[i+1] * 0.587 + px[i+2] * 0.114;
          if(lum < 128) b |= (0x80 >> bit);
        }
      }
      out.push(b);
    }
  }
  return [0x1d, 0x76, 0x30, 0x00, bpr & 0xff, (bpr >> 8) & 0xff, h & 0xff, (h >> 8) & 0xff].concat(out);
}

var cssCache = null;
async function appCss(){
  if(cssCache) return cssCache;
  var r = await fetch("css/app.css");
  cssCache = await r.text();
  return cssCache;
}

async function rasterize(html, widthDots){
  var css = await appCss();
  var box = document.createElement("div");
  box.setAttribute("dir", "rtl");
  box.style.cssText = "position:fixed;left:-10000px;top:0;width:" + widthDots + "px;background:#fff;color:#000;"
    + "font-family:Tahoma,Arial,sans-serif;--ink:#000;--ink2:#333;--line:#999;--surface2:#fff;--green:#000;--red:#000;--orange:#000;--blue:#000";
  box.innerHTML = html;
  document.body.appendChild(box);
  var h = Math.max(60, Math.ceil(box.getBoundingClientRect().height));
  var inner = box.innerHTML;
  box.remove();
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + widthDots + '" height="' + h + '">'
    + '<foreignObject x="0" y="0" width="100%" height="100%">'
    + '<div xmlns="http://www.w3.org/1999/xhtml" dir="rtl" style="width:' + widthDots + 'px;background:#fff;color:#000;'
    + 'font-family:Tahoma,Arial,sans-serif;--ink:#000;--ink2:#333;--line:#999;--surface2:#fff;--green:#000;--red:#000;--orange:#000;--blue:#000">'
    + '<style><![CDATA[' + css.split(']]>').join(']] >') + ']]></style>' + inner + '</div></foreignObject></svg>';
  var url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  var img = new Image();
  await new Promise(function(res, rej){ img.onload = res; img.onerror = function(){ rej(new Error("تعذّر تجهيز صورة الفاتورة.")); }; img.src = url; });
  var cv = document.createElement("canvas");
  cv.width = widthDots; cv.height = h;
  var g = cv.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, widthDots, h);
  g.drawImage(img, 0, 0);
  return cv;
}


/* ===================== التوصيل: USB / Bluetooth ===================== */

var usbDev = null, usbEp = null, btDev = null, btChar = null;

function usbSupported(){ return !!navigator.usb; }
function btSupported(){ return !!navigator.bluetooth; }

async function connectUSB(){
  if(!usbSupported()) throw new Error("المتصفح ده مش بيدعم WebUSB. استخدم Chrome أو Edge (كمبيوتر أو أندرويد).");
  var dev = await navigator.usb.requestDevice({ filters:[{}] });
  await dev.open();
  if(!dev.configuration) await dev.selectConfiguration(1);
  await dev.claimInterface(0);
  var ep = null;
  (dev.configuration.interfaces || []).forEach(function(it){
    (it.alternate.endpoints || []).forEach(function(e){
      if(ep === null && e.direction === "out" && e.type === "bulk") ep = e.endpointNumber;
    });
  });
  if(ep === null) throw new Error("الطابعة مش فيها منفذ إرسال. جرّب طابعة تانية أو وضع المتصفح.");
  usbDev = dev; usbEp = ep;
  return dev.productName || "طابعة USB";
}

async function usbSend(bytes){
  if(!usbDev) throw new Error("وصّل طابعة USB الأول من الإعدادات.");
  var CH = 64;
  for(var i = 0; i < bytes.length; i += CH){
    await usbDev.transferOut(usbEp, new Uint8Array(bytes.slice(i, i + CH)));
  }
}

var BT_SVCS = [0x18f0, 0xff00, 0xffe0, 0x1101, 0x49535343 & 0xffff];

async function connectBT(){
  if(!btSupported()) throw new Error("المتصفح ده مش بيدعم Web Bluetooth. استخدم Chrome على أندرويد أو كمبيوتر فيه بلوتوث.");
  var dev = await navigator.bluetooth.requestDevice({ acceptAllDevices:true, optionalServices: BT_SVCS });
  var srv = await dev.gatt.connect();
  var svcs = await srv.getPrimaryServices();
  var ch = null;
  for(var i = 0; i < svcs.length && !ch; i++){
    var chs = await svcs[i].getCharacteristics();
    for(var j = 0; j < chs.length; j++){
      var pr = chs[j].properties || {};
      if(pr.writeWithoutResponse || pr.write){ ch = chs[j]; break; }
    }
  }
  if(!ch) throw new Error("مش لاقي قناة كتابة على الطابعة دي.");
  btDev = dev; btChar = ch;
  return dev.name || "طابعة بلوتوث";
}

async function btSend(bytes){
  if(!btChar) throw new Error("وصّل طابعة البلوتوث الأول من الإعدادات.");
  var CH = 100;
  for(var i = 0; i < bytes.length; i += CH){
    var part = new Uint8Array(bytes.slice(i, i + CH));
    if(btChar.properties && btChar.properties.writeWithoutResponse) await btChar.writeValueWithoutResponse(part);
    else await btChar.writeValue(part);
    await new Promise(function(r){ setTimeout(r, 25); });
  }
}

async function sendRaw(bytes){
  var m = printCfgNow().mode;
  if(m === "usb") return usbSend(bytes);
  if(m === "bt") return btSend(bytes);
  throw new Error("الطباعة المباشرة مش مفعّلة.");
}


/* ---------- الطباعة التجريبية المباشرة: تلات أسطر بتخلي الطابعة تجاوب بنفسها ----------
   ١) سطر لاتيني وأرقام — يثبت إن الوصلة شغالة والمحاذاة مظبوطة
   ٢) نفس الكلام بالعربي كـ UTF-8 خام — لو طلع صح يبقى الطابعة بتفهم العربي من غير صورة
   ٣) نفس السطر العربي كصورة نقطية — دي الطريقة اللي بتشتغل على أي طابعة */
function strBytes(s){
  var out = [];
  var enc = new TextEncoder().encode(s);
  for(var i = 0; i < enc.length; i++) out.push(enc[i]);
  return out;
}

function arabicSampleCanvas(txt){
  var w = dotsWide();
  var cv = document.createElement("canvas");
  cv.width = w; cv.height = 96;
  var g = cv.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, cv.height);
  g.fillStyle = "#000";
  g.font = "26px Tahoma, Arial, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  try{ g.direction = "rtl"; }catch(e){}
  g.fillText(txt, w / 2, 48);
  return cv;
}

async function testPrintEscpos(){
  var bytes = ESC_INIT.slice();
  bytes = bytes.concat([0x1b, 0x61, 0x01]);              // توسيط
  bytes = bytes.concat(strBytes("TEST 1234 ABCD"));
  bytes = bytes.concat([0x0a]);
  bytes = bytes.concat([0x1b, 0x61, 0x00]);              // شمال
  bytes = bytes.concat(strBytes("AR-UTF8: فاتورة تجريبية ١٢٣٤"));
  bytes = bytes.concat([0x0a]);
  bytes = bytes.concat(rasterFromCanvas(arabicSampleCanvas("فاتورة تجريبية ١٢٣٤")));
  bytes = bytes.concat(escFeed(3)).concat(ESC_CUT);
  await sendRaw(bytes);
}

/* ===================== الطباعة الفعلية ===================== */

async function printDirect(html){
  var cv = await rasterize(html, dotsWide());
  var bytes = ESC_INIT.concat(rasterFromCanvas(cv)).concat(escFeed(3)).concat(ESC_CUT);
  await sendRaw(bytes);
}

/* أي طلب طباعة بيعدي من هنا: لو فشل، بيرجع خطأ للمستدعي اللي بيتعامل معاه، ومابيرميش استثناء */
async function printDoc(html, kind, opts){
  var c = await loadPrintCfg();
  opts = opts || {};
  var direct = (c.mode === "usb" || c.mode === "bt") && !opts.forceBrowser;
  if(!direct){ await printHTML(html, kind); return "browser"; }
  try {
    await printDirect(html);
    return "direct";
  } catch(err){
    if(opts.silent) throw err;
    toast("الطباعة المباشرة فشلت (" + (err.message || err) + ") — بندبع على طباعة المتصفح.");
    await printHTML(html, kind);
    return "browser-fallback";
  }
}

/* الطباعة بعد البيع: عمرها ما توقف البيع ولا ترجّع خطأ للسلة */
async function autoPrint(html, kind){
  var c = await loadPrintCfg();
  if(!c.auto) return false;
  try { await printDoc(html, kind || "receipt", { silent:true }); return true; }
  catch(err){
    try { toast("الفاتورة اتسجلت، بس الطباعة فشلت — تقدر تطبعها من شاشة الفواتير."); } catch(e){}
    return false;
  }
}


/* ===================== الباركود ===================== */

var C128 = ["11011001100", "11001101100", "11001100110", "10010011000", "10010001100", "10001001100", "10011001000", "10011000100", "10001100100", "11001001000", "11001000100", "11000100100", "10110011100", "10011011100", "10011001110", "10111001100", "10011101100", "10011100110", "11001110010", "11001011100", "11001001110", "11011100100", "11001110100", "11101101110", "11101001100", "11100101100", "11100100110", "11101100100", "11100110100", "11100110010", "11011011000", "11011000110", "11000110110", "10100011000", "10001011000", "10001000110", "10110001000", "10001101000", "10001100010", "11010001000", "11000101000", "11000100010", "10110111000", "10110001110", "10001101110", "10111011000", "10111000110", "10001110110", "11101110110", "11010001110", "11000101110", "11011101000", "11011100010", "11011101110", "11101011000", "11101000110", "11100010110", "11101101000", "11101100010", "11100011010", "11101111010", "11001000010", "11110001010", "10100110000", "10100001100", "10010110000", "10010000110", "10000101100", "10000100110", "10110010000", "10110000100", "10011010000", "10011000010", "10000110100", "10000110010", "11000010010", "11001010000", "11110111010", "11000010100", "10001111010", "10100111100", "10010111100", "10010011110", "10111100100", "10011110100", "10011110010", "11110100100", "11110010100", "11110010010", "11011011110", "11011110110", "11110110110", "10101111000", "10100011110", "10001011110", "10111101000", "10111100010", "11110101000", "11110100010", "10111011110", "10111101110", "11101011110", "11110101110", "11010000100", "11010010000", "11010011100", "1100011101011"];

function code128Bits(text){
  text = String(text || "");
  if(!text) throw new Error("مفيش رقم باركود.");
  var codes = [104], i;
  for(i = 0; i < text.length; i++){
    var cc = text.charCodeAt(i);
    if(cc < 32 || cc > 126) throw new Error("الباركود فيه حروف مش مدعومة.");
    codes.push(cc - 32);
  }
  var sum = 104;
  for(i = 1; i < codes.length; i++) sum += codes[i] * i;
  codes.push(sum % 103);
  codes.push(106);
  var bits = "";
  for(i = 0; i < codes.length; i++) bits += C128[codes[i]];
  return bits;
}

function barcodeSVG(text, heightPx){
  var bits = code128Bits(text);
  var mw = 2, h = heightPx || 60; bits='0000000000'+bits+'0000000000';
  var w = bits.length * mw;
  var rects = "", x = 0;
  while(x < bits.length){
    if(bits.charAt(x) === "1"){
      var j = x;
      while(j < bits.length && bits.charAt(j) === "1") j++;
      rects += '<rect x="' + (x * mw) + '" y="0" width="' + ((j - x) * mw) + '" height="' + h + '"/>';
      x = j;
    } else x++;
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" direction="ltr" style="display:block;direction:ltr">'
    + '<rect width="' + w + '" height="' + h + '" fill="#fff"/><g fill="#000">' + rects + '</g></svg>';
}

function labelHTML(p, opts){
  opts = opts || {};
  var store = (S.store && S.store.name) || "";
  var code = String(p.barcode || p.code || p.id || "");
  var price = (p.sell_price || 0) / 100;
  var svg = "";
  try { svg = barcodeSVG(code, 52); } catch(e){ svg = '<div style="font-size:10px">' + esc(code) + '</div>'; }
  return '<div class="label-print" style="width:' + (opts.w || 40) + 'mm;padding:1mm;text-align:center;font-family:Tahoma,Arial,sans-serif;color:#000">'
    + '<div style="font-size:8px">' + esc(store) + '</div>'
    + '<div style="font-size:9px;font-weight:bold;margin:1px 0">' + esc(p.name || "") + '</div>'
    + '<div style="line-height:0">' + svg + '</div>'
    + '<div style="font-size:8px;letter-spacing:1px">' + esc(code) + '</div>'
    + '<div style="font-size:11px;font-weight:bold">' + price.toLocaleString("ar-EG-u-nu-latn", { minimumFractionDigits:2, maximumFractionDigits:2 }) + ' ج</div>'
    + '</div>';
}

function labelsHTML(products, opts){
  return products.map(function(p){ return labelHTML(p, opts); }).join("");
}

async function printLabels(products, opts){
  var html = labelsHTML(products, opts);
  return printDoc(html, "receipt");
}


/* ===================== إعدادات الطابعة في الشاشة ===================== */

function guideHTML(){
  return '<div style="line-height:1.9;font-size:14px">'
    + '<b>١) ورق ٥٨ ولا ٨٠ مم؟</b><div class="hint-line">ده عرض ورق الطابعة الحرارية. ٨٠ مم أشهر في المحلات، و٥٨ مم في الطابعات الصغيرة. اختار نفس المقاس اللي في الطابعة عندك.</div>'
    + '<b>٢) طباعة المتصفح</b><div class="hint-line">أسهل طريقة ومابتخسرش حاجة: أي طابعة متوصلة بالكمبيوتر أو الموبايل ومسطّبة في النظام هتظهر في نافذة الطباعة. اضغط «طباعة تجريبية» وشوف النتيجة، وبعدها فعّل «طباعة مباشرة بعد البيع» لو عايز الفاتورة تطلع لوحدها.</div>'
    + '<b>٣) طباعة مباشرة USB</b><div class="hint-line">افتح التطبيق على Chrome أو Edge (كمبيوتر أو أندرويد بوصلة OTG). اختار «USB» في نوع الطباعة، اضغط «توصيل الطابعة»، واختار الطابعة من النافذة اللي هتفتح، ووافق على الوصول. بعدها اضغط «طباعة تجريبية».</div>'
    + '<b>٤) طباعة مباشرة بلوتوث</b><div class="hint-line">شغّل البلوتوث في الموبايل أو الكمبيوتر، وشغّل الطابعة، وخلّيها في وضع الاقتران. اختار «بلوتوث» واضغط «توصيل الطابعة» واختار الطابعة. لو الطابعة مش ظاهرة، اقفلها وافتحها تاني وقرّب منها.</div>'
    + '<b>٥) لو الطباعة ماشتغلتش</b><div class="hint-line">البيع بيتم ويتسجل عادي جداً — الطباعة عمرها ما توقف الفاتورة. تقدر تطبع الفاتورة بعد كده من شاشة الفواتير، أو ترجع لوضع «المتصفح» في أي وقت.</div>'
    + '</div>';
}

function openGuide(){
  genModal("دليل توصيل الطابعة", guideHTML(), [{ label:"تمام", cls:"btn-green", cb:function(){ return true; } }]);
}

var panelBuilt = false;

async function renderPrintPanel(){
  var host = $("setSec-store") || $("view-settings");
  if(!host) return;
  var c = await loadPrintCfg();
  var old = $("printPanel");
  if(old) old.remove();
  var card = document.createElement("div");
  card.className = "card";
  card.id = "printPanel";
  card.style.marginBottom = "16px";
  card.innerHTML = '<h3 style="margin-top:0">الطباعة</h3>'
    + '<p class="hint-line">إعدادات الطابعة بتتخزن لكل فرع على حدة وبتتزامن مع السيرفر، وقيم الجهاز احتياطي لو الفرع مالوش إعدادات.</p>'
    + '<div class="form-grid">'
    + '<div><label for="prMode">نوع الطباعة</label><select id="prMode">'
    + '<option value="browser">طباعة المتصفح</option>'
    + '<option value="usb">طباعة مباشرة — USB</option>'
    + '<option value="bt">طباعة مباشرة — بلوتوث</option></select></div>'
    + '<div><label for="prPaper">عرض الورق</label><select id="prPaper">'
    + '<option value="80">٨٠ مم</option><option value="58">٥٨ مم</option></select></div>'
    + '<div><label for="prName">اسم الطابعة (اختياري)</label><input id="prName" placeholder="مثال: Xprinter XP-80" /></div>'
    + '<div><label for="prAuto">طباعة بعد البيع</label><select id="prAuto">'
    + '<option value="1">طباعة مباشرة بعد كل فاتورة</option><option value="0">معاينة بس — الطباعة يدوي</option></select></div>'
    + '</div>'
    + '<div class="toolbar" style="margin-top:12px">'
    + '<button class="btn-green btn-sm" id="prSaveBtn">حفظ إعدادات الطباعة</button>'
    + '<button class="btn-ghost btn-sm" id="prTestBtn">طباعة تجريبية</button>'
    + '<button class="btn-ghost btn-sm" id="prConnectBtn">توصيل الطابعة</button>'
    + '<button class="btn-ghost btn-sm" id="prGuideBtn">دليل الاتصال</button>'
    + '</div>'
    + '<div id="prStatus" class="hint-line" style="margin-top:8px"></div>';
  host.appendChild(card);
  $("prMode").value = c.mode; $("prPaper").value = String(c.paper);
  $("prName").value = c.name || ""; $("prAuto").value = c.auto ? "1" : "0";
  /* حفظ إعدادات الطباعة تعديل على إعدادات موجودة بره شاشة الكاشير:
     رقم سر المدير (force) حتى لو اللي داخل مدير. الطباعة نفسها
     (تجريبية أو فاتورة) من غير رقم سر. */
  $("prSaveBtn").addEventListener("click", function(){
    var next = { mode:$("prMode").value, paper:parseInt($("prPaper").value, 10) || 80, name:$("prName").value.trim(), auto:$("prAuto").value === "1" };
    requireManager("حفظ إعدادات الطباعة — محتاج رقم سر المدير", async function(){
      await savePrintCfg(next);
      toast("اتحفظت إعدادات الطباعة.");
      renderPrintPanel();
    }, true);
  });
  $("prGuideBtn").addEventListener("click", openGuide);
  $("prConnectBtn").addEventListener("click", async function(){
    var m = $("prMode").value;
    $("prStatus").textContent = "جاري التوصيل…";
    try {
      var name = m === "usb" ? await connectUSB() : (m === "bt" ? await connectBT() : "");
      if(m === "browser"){ $("prStatus").textContent = "وضع المتصفح مابيحتاجش توصيل — اختار الطابعة من نافذة الطباعة نفسها."; return; }
      $("prStatus").textContent = "اتوصلت: " + name;
      toast("اتوصلت الطابعة: " + name);
    } catch(err){
      $("prStatus").textContent = "فشل التوصيل: " + (err.message || err);
    }
  });
  $("prTestBtn").addEventListener("click", async function(){
    $("prStatus").textContent = "جاري الطباعة…";
    try {
      var _m = printCfgNow().mode;
      if(_m === "usb" || _m === "bt"){
        await testPrintEscpos();
        $("prStatus").textContent = "اتبعتت الطباعة التجريبية (تلات أسطر) للطابعة ✓";
      } else {
        var html = testReceiptHTML();
        var how = await printDoc(html, "receipt");
        $("prStatus").textContent = how === "direct" ? "اتبعتت للطابعة مباشرة ✓" : "اتفتحت نافذة الطباعة ✓";
      }
    } catch(err){
      $("prStatus").textContent = "فشلت الطباعة: " + (err.message || err);
    }
  });
}

function testReceiptHTML(){
  var store = S.store || {};
  return '<div class="receipt-v2">'
    + '<h4>' + esc(store.name || "المحل") + '</h4>'
    + '<div class="c small">' + (store.address ? esc(store.address) : "") + '</div>'
    + '<div class="c" style="font-weight:900;margin:6px 0">طباعة تجريبية</div>'
    + '<div class="sep"></div>'
    + '<div class="r"><span>ورق</span><span>' + paperMm() + ' مم</span></div>'
    + '<div class="r"><span>الطريقة</span><span>' + (printCfgNow().mode === "browser" ? "المتصفح" : (printCfgNow().mode === "usb" ? "USB" : "بلوتوث")) + '</span></div>'
    + '<div class="r"><span>التاريخ</span><span>' + new Date().toLocaleString("ar-EG-u-nu-latn") + '</span></div>'
    + '<div class="sep"></div>'
    + '<div class="r"><span>صنف تجريبي</span><span>٢ × ١٥٫٠٠ = ٣٠٫٠٠</span></div>'
    + '<div class="tot r"><span>الإجمالي</span><span>٣٠٫٠٠ ج</span></div>'
    + '<div class="sep"></div>'
    + '<div class="c small">لو الورقة دي طلعت سليمة، الطباعة جاهزة ✓</div>'
    + '</div>';
}

export { loadPrintCfg, printCfgNow, savePrintCfg, printHTML, printDoc, autoPrint, printDirect,
  rasterize, rasterFromCanvas, code128Bits, barcodeSVG, labelHTML, labelsHTML, printLabels,
  renderPrintPanel, testReceiptHTML, openGuide, connectUSB, connectBT, usbSupported, btSupported, pageCss };
