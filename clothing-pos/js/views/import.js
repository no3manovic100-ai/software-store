/* ============================================================
   استيراد الأصناف من Excel / CSV — من شاشة الأصناف والمخزون
   كل سطر في الملف = متغيّر واحد (ستايل × مقاس × لون).
   المطابقة: بالباركود الأول، وبعدها الستايل (بالكود أو الاسم)
   + المقاس + اللون. الموجود بيتحدّث والجديد بيتنشأ (ستايل ومتغيّر).
   مفيش مكتبات: قراءة xlsx بـ zip + DecompressionStream،
   وكتابة قالب xlsx بـ zip مخزّن (stored) + CRC32.
   الخانة الفاضية في سطر تحديث = سيب القيمة الحالية زي ما هي.
   ============================================================ */

import { S, can } from "../config.js";
import { dbAll, idbTx } from "../db.js";
import { $, esc, fmtN, fmtPnum, normalizeDigits, parseNum, toast, uid } from "../util.js";
import { colorHex, nextBarcode, nextStyleCode, sortSizes } from "../clothing.js";

/* ===================== أعمدة الملف ===================== */

var IMP_COLS = [
  { key:"name",     label:"اسم الصنف",        names:["اسم الصنف","اسم الستايل","الستايل","الصنف","اسم","name","style","style name","product","product name","item"] },
  { key:"code",     label:"كود الصنف",        names:["كود الصنف","كود الستايل","الكود","كود","style code","code","sku","item code"] },
  { key:"category", label:"القسم",            names:["القسم","قسم","التصنيف","تصنيف","الفئة","فئة","category","cat"] },
  { key:"brand",    label:"الماركة",          names:["الماركة","ماركة","brand"] },
  { key:"size",     label:"المقاس",           names:["المقاس","مقاس","size"] },
  { key:"color",    label:"اللون",            names:["اللون","لون","color","colour"] },
  { key:"barcode",  label:"الباركود",         names:["الباركود","باركود","barcode","ean","upc"] },
  { key:"cost",     label:"سعر الشراء",       names:["سعر الشراء","سعر التكلفة","التكلفة","تكلفة","شراء","cost","buy","buy price","purchase price"] },
  { key:"sell",     label:"سعر البيع",        names:["سعر البيع","بيع","السعر","sell","sell price","price","sale price"] },
  { key:"stock",    label:"المخزون",          names:["المخزون","مخزون","الرصيد","رصيد","الكمية","كمية","stock","qty","quantity","opening stock"] },
  { key:"minStock", label:"حد أدنى للمخزون",  names:["حد أدنى للمخزون","الحد الأدنى للمخزون","الحد الأدنى","حد أدنى","حد التنبيه","min stock","min_stock","minimum stock","reorder point","min"] }
];

var TEMPLATE_HEADERS = ["اسم الصنف","كود الصنف","القسم","المقاس","اللون","الباركود","سعر الشراء","سعر البيع","المخزون","حد أدنى للمخزون"];
var TEMPLATE_ROWS = [
  ["تيشيرت قطن أوفرسايز","TS-001","رجالي","M","أسود","6221001000011",180,299,12,2],
  ["تيشيرت قطن أوفرسايز","TS-001","رجالي","L","أسود","6221001000028",180,299,9,2],
  ["تيشيرت قطن أوفرسايز","TS-001","رجالي","M","أبيض","6221001000035",180,299,7,2],
  ["بنطلون جينز سليم","JN-010","رجالي","32","كحلي","",350,549,5,1]
];

/* توحيد للمقارنة بس — القيمة المخزّنة بتفضل زي ما اتكتبت */
function normKey(s){
  var t = normalizeDigits(String(s == null ? "" : s));
  try{ t = t.normalize("NFC"); }catch(e){}
  return t.replace(/\u0640/g,"")
    .replace(/[\u064B-\u0652\u0670]/g,"")
    .replace(/[\u0623\u0625\u0622\u0671]/g,"\u0627")
    .replace(/\u0649/g,"\u064A").replace(/\u0629/g,"\u0647")
    .replace(/[\s_\-]+/g," ").trim().toLowerCase();
}
function normHeader(s){ return normKey(s).replace(/[^\p{L}\p{N} ]/gu,"").replace(/\s+/g," ").trim(); }
function normSize(v){ return normalizeDigits(String(v == null ? "" : v)).trim().toUpperCase(); }
function normCode(v){ return normalizeDigits(String(v == null ? "" : v)).trim().toUpperCase(); }

function mapHeader(headerRow){
  var norm = (headerRow || []).map(normHeader);
  var map = {}, missing = [];
  IMP_COLS.forEach(function(c){
    var aliases = c.names.map(normHeader), idx = -1;
    for(var i = 0; i < norm.length; i++){ if(aliases.indexOf(norm[i]) >= 0){ idx = i; break; } }
    if(idx >= 0) map[c.key] = idx; else missing.push(c.key);
  });
  return { map:map, missing:missing };
}

/* ===================== قراءة CSV ===================== */

function parseCsvRows(text){
  var t = String(text == null ? "" : text);
  if(t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  t = t.replace(/\r\n/g,"\n").replace(/\r/g,"\n");
  var firstLine = t.split("\n")[0] || "";
  var delim = ",";
  [",",";","\t"].forEach(function(d){
    if(firstLine.split(d).length > firstLine.split(delim).length) delim = d;
  });
  var rows = [], row = [], field = "", q = false, line = 1, rowLine = 1;
  function pushRow(){
    row.push(field); field = "";
    if(row.some(function(c){ return String(c).trim() !== ""; })){ row.line = rowLine; rows.push(row); }
    row = [];
  }
  for(var i = 0; i < t.length; i++){
    var ch = t[i];
    if(q){
      if(ch === '"'){ if(t[i+1] === '"'){ field += '"'; i++; } else q = false; }
      else { if(ch === "\n") line++; field += ch; }
    } else if(ch === '"') q = true;
    else if(ch === delim){ row.push(field); field = ""; }
    else if(ch === "\n"){ pushRow(); line++; rowLine = line; }
    else field += ch;
  }
  if(field.length || row.length) pushRow();
  return rows;
}

/* ===================== قراءة xlsx (zip + XML من غير مكتبات) ===================== */

function decodeXml(s){
  return String(s == null ? "" : s)
    .replace(/&#x([0-9a-fA-F]+);/g, function(_, h){ return String.fromCodePoint(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function(_, d){ return String.fromCodePoint(parseInt(d, 10)); })
    .replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&apos;/g,"'")
    .replace(/&amp;/g,"&");
}
function xmlAttr(attrs, name){
  var m = new RegExp("(?:^|\\s)" + name.replace(":","\\:") + '\\s*=\\s*"([^"]*)"').exec(attrs || "");
  if(!m) m = new RegExp("(?:^|\\s)" + name.replace(":","\\:") + "\\s*=\\s*'([^']*)'").exec(attrs || "");
  return m ? decodeXml(m[1]) : "";
}
function xmlTexts(xml){
  var out = "", re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, m;
  while((m = re.exec(xml))) out += decodeXml(m[1].replace(/<[^>]+>/g,""));
  return out;
}

async function unzipEntries(buf){
  var dv = new DataView(buf), u8 = new Uint8Array(buf), files = {};
  var eocd = -1;
  for(var i = u8.length - 22; i >= 0 && i > u8.length - 66000; i--){
    if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
  }
  if(eocd < 0) throw new Error("مش ملف xlsx سليم — احفظه من Excel بصيغة xlsx أو CSV وارفعه تاني");
  var count = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true);
  var dec = new TextDecoder();
  for(var n = 0; n < count; n++){
    if(off + 46 > u8.length || dv.getUint32(off, true) !== 0x02014b50) break;
    var method = dv.getUint16(off + 10, true);
    var compSize = dv.getUint32(off + 20, true);
    var nameLen = dv.getUint16(off + 28, true), extraLen = dv.getUint16(off + 30, true), commentLen = dv.getUint16(off + 32, true);
    var localOff = dv.getUint32(off + 42, true);
    var name = dec.decode(u8.subarray(off + 46, off + 46 + nameLen));
    if(localOff + 30 <= u8.length){
      var lNameLen = dv.getUint16(localOff + 26, true), lExtraLen = dv.getUint16(localOff + 28, true);
      var dataStart = localOff + 30 + lNameLen + lExtraLen;
      files[name] = { method:method, data:u8.subarray(dataStart, dataStart + compSize) };
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  async function read(name){
    var f = files[name]; if(!f) return null;
    if(f.method === 0) return new TextDecoder().decode(f.data);
    if(f.method !== 8 || typeof DecompressionStream === "undefined")
      throw new Error("المتصفح مش بيدعم فك ضغط xlsx — احفظ الملف CSV وارفعه");
    var stream = new Blob([f.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(stream).text();
  }
  return { names:Object.keys(files), read:read };
}

async function parseXlsxRows(buf){
  var zip = await unzipEntries(buf);
  var shared = [];
  var ssXml = await zip.read("xl/sharedStrings.xml");
  if(ssXml){
    var siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g, sm;
    while((sm = siRe.exec(ssXml))) shared.push(xmlTexts(sm[1].replace(/<rPh[\s\S]*?<\/rPh>/g,"")));
  }
  /* أول ورقة بترتيب workbook.xml، ولو معرفناش نوصلها ناخد أول sheet */
  var sheetName = null;
  try{
    var wb = await zip.read("xl/workbook.xml");
    var rels = await zip.read("xl/_rels/workbook.xml.rels");
    if(wb && rels){
      var sheetM = /<sheet\b([^>]*)\/?>/.exec(wb);
      var rid = sheetM ? xmlAttr(sheetM[1], "r:id") : "";
      if(rid){
        var relRe = /<Relationship\b([^>]*)\/?>/g, rm;
        while((rm = relRe.exec(rels))){
          if(xmlAttr(rm[1], "Id") === rid){
            var target = xmlAttr(rm[1], "Target").replace(/^\//,"");
            sheetName = target.indexOf("xl/") === 0 ? target : "xl/" + target.replace(/^\.\//,"");
            break;
          }
        }
      }
    }
  }catch(e){}
  if(!sheetName || zip.names.indexOf(sheetName) < 0)
    sheetName = zip.names.filter(function(n){ return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); }).sort()[0];
  if(!sheetName) throw new Error("مفيش ورقة بيانات في الملف");
  var doc = await zip.read(sheetName);
  var rows = [], seq = 0;
  /* بديل الـ self-closing الأول: لو جه التاني، الخلية الفاضية <c .../> هتبلع اللي بعدها لحد أول </c> */
  var rowRe = /<row\b([^>]*)\/>|<row\b([^>]*)>([\s\S]*?)<\/row>/g, rowM;
  while((rowM = rowRe.exec(doc))){
    seq++;
    var rowAttrs = rowM[1] || rowM[2] || "", inner = rowM[3] || "";
    var row = [], nextCol = 0;
    var cellRe = /<c\b([^>]*)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g, cellM;
    while((cellM = cellRe.exec(inner))){
      var attrs = cellM[1] || cellM[2] || "", body = cellM[3] || "";
      var ref = xmlAttr(attrs, "r"), letters = ref.replace(/[^A-Za-z]/g,"").toUpperCase(), col = 0;
      if(letters){ for(var k = 0; k < letters.length; k++) col = col * 26 + (letters.charCodeAt(k) - 64); col -= 1; }
      else col = nextCol;
      nextCol = col + 1;
      var t = xmlAttr(attrs, "t");
      var vM = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body);
      var val = "";
      if(t === "s") val = shared[parseInt(vM ? vM[1] : "0", 10)] || "";
      else if(t === "inlineStr") val = xmlTexts(body);
      else if(vM) val = decodeXml(vM[1]);
      row[col] = val;
    }
    for(var m = 0; m < row.length; m++) if(row[m] === undefined) row[m] = "";
    if(row.some(function(x){ return String(x).trim() !== ""; })){
      var rNum = parseInt(xmlAttr(rowAttrs, "r"), 10);
      row.line = rNum > 0 ? rNum : seq;
      rows.push(row);
    }
  }
  return rows;
}

/* ===================== كتابة قالب xlsx (zip مخزّن + CRC32) ===================== */

var CRC_TABLE = null;
function crc32(u8){
  if(!CRC_TABLE){
    CRC_TABLE = [];
    for(var n = 0; n < 256; n++){
      var c = n;
      for(var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c >>> 0;
    }
  }
  var crc = 0xFFFFFFFF;
  for(var i = 0; i < u8.length; i++) crc = CRC_TABLE[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function zipStored(entries){
  var enc = new TextEncoder(), chunks = [], central = [], offset = 0;
  var now = new Date();
  var dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((Math.floor(now.getSeconds() / 2)) & 31);
  var dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
  entries.forEach(function(e){
    var nameBytes = enc.encode(e.name), data = enc.encode(e.text), crc = crc32(data);
    var local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);              /* أسماء UTF-8 */
    local.setUint16(8, 0, true);                   /* stored */
    local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);
    var cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true);
    cen.setUint16(12, dosTime, true); cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  });
  var centralSize = central.reduce(function(a, c){ return a + c.length; }, 0);
  var end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  var all = chunks.concat(central, [new Uint8Array(end.buffer)]);
  var total = all.reduce(function(a, c){ return a + c.length; }, 0);
  var out = new Uint8Array(total), pos = 0;
  all.forEach(function(c){ out.set(c, pos); pos += c.length; });
  return out;
}

function xmlEsc(s){
  return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"");
}
function colName(i){
  var s = ""; i += 1;
  while(i > 0){ var r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
  return s;
}
function sheetXml(rows, widths, headerRow){
  var cols = widths.map(function(w, i){
    return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
  }).join("");
  var body = rows.map(function(row, r){
    var cells = row.map(function(v, c){
      var ref = colName(c) + (r + 1);
      var style = (headerRow && r === 0) ? ' s="1"' : "";
      if(typeof v === "number") return '<c r="' + ref + '"' + style + '><v>' + v + '</v></c>';
      if(v === "" || v == null) return '<c r="' + ref + '"' + style + '/>';
      return '<c r="' + ref + '"' + style + ' t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
    }).join("");
    return '<row r="' + (r + 1) + '">' + cells + '</row>';
  }).join("");
  var lastRef = colName(Math.max(0, widths.length - 1)) + rows.length;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetViews><sheetView workbookViewId="0" rightToLeft="1">'
    + (headerRow ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : '')
    + '</sheetView></sheetViews>'
    + '<sheetFormatPr defaultRowHeight="15"/><cols>' + cols + '</cols>'
    + '<sheetData>' + body + '</sheetData>'
    + (headerRow ? '<autoFilter ref="A1:' + lastRef + '"/>' : '')
    + '</worksheet>';
}

function buildTemplateXlsx(){
  var data = [TEMPLATE_HEADERS].concat(TEMPLATE_ROWS);
  var notes = [
    ["تعليمات استيراد الأصناف"],
    ["كل سطر = متغيّر واحد: صنف (ستايل) + مقاس + لون. كرّر اسم الصنف وكوده في كل سطر من سطوره."],
    ["الباركود: لو موجود على متغيّر في النظام، السطر بيحدّث المتغيّر ده. لو فاضي، النظام بيولّد باركود جديد للمتغيّر الجديد."],
    ["المطابقة من غير باركود: كود الصنف (أو اسمه) + المقاس + اللون."],
    ["الخانة الفاضية في سطر تحديث = سيب القيمة الحالية زي ما هي (السعر أو المخزون أو الحد الأدنى)."],
    ["المخزون: عند الاستيراد بتختار «استبدال الرصيد» أو «إضافة على الرصيد الحالي»."],
    ["الأرقام العربية (١٢٣) مقبولة، والأسعار بالجنيه (مثال 299.50)."],
    ["امسح سطور الأمثلة أو عدّلها قبل ما ترفع الملف."]
  ];
  var entries = [
    { name:"[Content_Types].xml", text:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + '</Types>' },
    { name:"_rels/.rels", text:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>' },
    { name:"xl/workbook.xml", text:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
      + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<sheets><sheet name="الأصناف" sheetId="1" r:id="rId1"/><sheet name="تعليمات" sheetId="2" r:id="rId2"/></sheets>'
      + '</workbook>' },
    { name:"xl/_rels/workbook.xml.rels", text:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
      + '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      + '</Relationships>' },
    { name:"xl/styles.xml", text:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>'
      + '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'
      + '<fills count="3"><fill><patternFill patternType="none"/></fill>'
      + '<fill><patternFill patternType="gray125"/></fill>'
      + '<fill><patternFill patternType="solid"><fgColor rgb="FF14181F"/><bgColor rgb="FF14181F"/></patternFill></fill></fills>'
      + '<borders count="1"><border/></borders>'
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
      + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>'
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
      + '</styleSheet>' },
    { name:"xl/worksheets/sheet1.xml", text:sheetXml(data, [26,13,13,10,12,17,13,13,11,16], true) },
    { name:"xl/worksheets/sheet2.xml", text:sheetXml(notes, [110], false) }
  ];
  return zipStored(entries);
}

function buildTemplateCsv(){
  function cell(v){
    var s = String(v == null ? "" : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s;
  }
  var lines = [TEMPLATE_HEADERS].concat(TEMPLATE_ROWS).map(function(r){ return r.map(cell).join(","); });
  return "\ufeff" + lines.join("\r\n") + "\r\n";
}

/* ===================== التحقق والمطابقة (دالة صافية للاختبار) ===================== */

/* رقم من خانة: فاضي = null (سيب الحالي)، مش رقم = NaN */
function impNum(raw){
  var s = normalizeDigits(String(raw == null ? "" : raw)).trim()
    .replace(/[\s\u00A0]/g,"").replace(/(جنيه|ج\.?م\.?|EGP|ج)$/i,"").replace(/%$/,"");
  if(!s) return null;
  if(!/^-?[\d.,]+$/.test(s) || !/\d/.test(s)) return NaN;
  return parseNum(s);
}
function impBarcode(raw){
  var s = normalizeDigits(String(raw == null ? "" : raw)).trim().replace(/[\s\-]/g,"");
  if(/^\d+\.0+$/.test(s)) s = s.split(".")[0];
  if(/^\d+(\.\d+)?e\+?\d+$/i.test(s)){
    var n = Number(s);
    if(isFinite(n) && Math.floor(n) === n && n < 1e21) s = String(Math.round(n));
  }
  return s;
}

function validateImportRows(rows, existing){
  existing = existing || {};
  var styles = existing.styles || [], variants = existing.variants || [];
  if(!rows || rows.length < 2)
    return { fatal:"الملف فاضي أو فيه سطر العناوين بس.", ok:[], bad:[], total:0 };
  var hdr = mapHeader(rows[0]);
  if(hdr.map.name === undefined && hdr.map.barcode === undefined)
    return { fatal:"مفيش عمود «اسم الصنف» ولا «الباركود» في الملف — نزّل النموذج واملأه بنفس العناوين.", ok:[], bad:[], total:rows.length - 1 };

  /* فهارس الموجود: ستايلات (ومتغيّرات من غير سجل ستايل بتولّد ستايل ضمني) */
  var styleById = {}, styleByCode = {}, styleByName = {};
  styles.forEach(function(st){
    if(!st || !st.id) return;
    styleById[st.id] = st;
    if(st.code && !styleByCode[normCode(st.code)]) styleByCode[normCode(st.code)] = st;
    if(st.name && !styleByName[normKey(st.name)]) styleByName[normKey(st.name)] = st;
  });
  var variantByBarcode = {}, variantByCombo = {};
  variants.forEach(function(v){
    if(!v || !v.id) return;
    var sid = v.style_id || v.id;
    if(!styleById[sid]){
      var synth = { id:sid, store_id:v.store_id, name:v.name || "", brand:v.brand || "",
        category:v.category || "", code:v.code || "", price:v.sell_price || 0, cost:v.buy_price || 0,
        sizes:[], colors:[], created_at:v.created_at || null, _synth:true };
      styleById[sid] = synth;
      if(synth.code && !styleByCode[normCode(synth.code)]) styleByCode[normCode(synth.code)] = synth;
      if(synth.name && !styleByName[normKey(synth.name)]) styleByName[normKey(synth.name)] = synth;
    }
    if(v.barcode && !variantByBarcode[String(v.barcode)]) variantByBarcode[String(v.barcode)] = v;
    var ck = sid + "|" + normSize(v.size) + "|" + normKey(v.color);
    if(!variantByCombo[ck]) variantByCombo[ck] = v;
  });

  var ok = [], bad = [], groups = [], seenBarcode = {}, seenCombo = {};
  function findGroup(styleId, codeN, nameN){
    for(var i = 0; i < groups.length; i++){
      var g = groups[i];
      if(styleId && g.styleId === styleId) return g;
      if(!styleId && !g.styleId && codeN && g.codeN === codeN) return g;
      if(!styleId && !g.styleId && nameN && g.nameN === nameN && (!codeN || !g.codeN || g.codeN === codeN)) return g;
    }
    return null;
  }

  for(var r = 1; r < rows.length; r++){
    var raw = rows[r];
    var cell = function(k){
      var i = hdr.map[k];
      return i === undefined ? "" : String(raw[i] == null ? "" : raw[i]).trim();
    };
    var line = raw.line || (r + 1);
    var name = cell("name"), code = cell("code"), category = cell("category"), brand = cell("brand");
    var size = normSize(cell("size")), color = cell("color");
    var barcode = impBarcode(cell("barcode"));
    var costN = impNum(cell("cost")), sellN = impNum(cell("sell"));
    var stockN = impNum(cell("stock")), minN = impNum(cell("minStock"));
    var errs = [], warns = [];

    if(name.length > 120) errs.push("اسم الصنف أطول من 120 حرف");
    if(size.length > 30) errs.push("المقاس طويل أوي");
    if(color.length > 60) errs.push("اللون طويل أوي");
    if(category.length > 60) errs.push("القسم طويل أوي");
    if(barcode && !/^[A-Za-z0-9][A-Za-z0-9]{2,31}$/.test(barcode)) errs.push("الباركود لازم حروف/أرقام من 3 لـ 32");
    if(isNaN(costN) || (costN !== null && costN < 0)) errs.push("سعر الشراء مش رقم صحيح");
    if(isNaN(sellN) || (sellN !== null && sellN <= 0)) errs.push("سعر البيع لازم يكون رقم أكبر من صفر");
    if(isNaN(stockN) || (stockN !== null && (stockN < 0 || Math.floor(stockN) !== stockN))) errs.push("المخزون لازم عدد قطع صحيح (صفر أو أكتر)");
    if(isNaN(minN) || (minN !== null && (minN < 0 || Math.floor(minN) !== minN))) errs.push("الحد الأدنى لازم عدد قطع صحيح (صفر أو أكتر)");

    /* المطابقة: باركود، وبعدها ستايل بالكود/الاسم */
    var bcVariant = barcode ? (variantByBarcode[barcode] || null) : null;
    var byCode = code ? (styleByCode[normCode(code)] || null) : null;
    var byName = name ? (styleByName[normKey(name)] || null) : null;
    if(byCode && byName && byCode.id !== byName.id)
      errs.push("الكود بتاع «" + (byCode.name || code) + "» والاسم بتاع «" + (byName.name || name) + "» — راجع السطر");
    var style = byCode || byName || null;
    if(bcVariant){
      var bcStyle = styleById[bcVariant.style_id || bcVariant.id] || null;
      if(style && bcStyle && style.id !== bcStyle.id)
        errs.push("الباركود مسجل على صنف تاني («" + (bcVariant.name || "") + "») — راجع الباركود أو الاسم/الكود");
      else if(!style) style = bcStyle;
      if(!name && bcVariant.name) name = bcVariant.name;
    }
    if(!name) errs.push("اسم الصنف فاضي");
    if(!size) size = bcVariant ? normSize(bcVariant.size) : "موحد";
    if(!color && bcVariant) color = bcVariant.color || "";

    var variant = bcVariant;
    if(style){
      var comboHit = variantByCombo[style.id + "|" + size + "|" + normKey(color)] || null;
      if(comboHit && variant && comboHit.id !== variant.id)
        errs.push("المقاس واللون دول مسجلين على متغيّر تاني بباركود مختلف");
      else if(!variant) variant = comboHit;
    }
    if(!variant && sellN === null) errs.push("سعر البيع مطلوب للمتغيّر الجديد");

    /* تجميع سطور نفس الستايل جوّه الملف */
    var group = findGroup(style ? style.id : null, code ? normCode(code) : "", name ? normKey(name) : "");
    if(!group){
      group = { key: style ? ("style:" + style.id) : ("new:" + groups.length),
        styleId: style ? style.id : null, codeN: code ? normCode(code) : "",
        nameN: name ? normKey(name) : "", category: category || "" };
      groups.push(group);
    } else {
      if(!group.codeN && code) group.codeN = normCode(code);
      if(!group.styleId && group.nameN && name && group.nameN !== normKey(name))
        errs.push("نفس كود الصنف مكتوب باسمين مختلفين في الملف");
      if(category && group.category && normKey(category) !== normKey(group.category))
        warns.push("قسم مختلف عن أول سطر لنفس الصنف — هيتاخد «" + group.category + "»");
      if(!group.category && category) group.category = category;
    }

    if(barcode && seenBarcode[barcode]) errs.push("باركود مكرر في الملف (سطر " + seenBarcode[barcode] + ")");
    var comboKey = group.key + "|" + size + "|" + normKey(color);
    if(seenCombo[comboKey]) errs.push("نفس الصنف والمقاس واللون مكررين في الملف (سطر " + seenCombo[comboKey] + ")");

    var rec = {
      line:line, name:name, code:code, category:category, brand:brand,
      size:size, color:color, barcode:barcode,
      costPi: costN === null || isNaN(costN) ? null : Math.round(costN * 100),
      sellPi: sellN === null || isNaN(sellN) ? null : Math.round(sellN * 100),
      stock: stockN === null || isNaN(stockN) ? null : stockN,
      minStock: minN === null || isNaN(minN) ? null : minN,
      groupKey:group.key, styleId: style ? style.id : null,
      variantId: variant ? variant.id : null,
      existingStyle: style || null, existingVariant: variant || null,
      existingStock: variant ? Math.round((variant.stock_milli || 0) / 1000) : 0,
      warnings:warns
    };
    if(errs.length) bad.push({ line:line, name:name, errors:errs });
    else {
      ok.push(rec);
      if(barcode) seenBarcode[barcode] = line;
      seenCombo[comboKey] = line;
    }
  }
  return { map:hdr.map, missing:hdr.missing, ok:ok, bad:bad, total:rows.length - 1 };
}

/* ===================== الشاشة ===================== */

var IMP = { res:null, name:"", onDone:null, busy:false };

function impOut(html){ var o = $("impOut"); if(o) o.innerHTML = html; }
function stockMode(){
  var r = document.querySelector('input[name="impStockMode"]:checked');
  return r && r.value === "add" ? "add" : "set";
}
function resultStock(rec, mode){
  if(rec.stock === null) return rec.existingStock;
  return mode === "add" ? rec.existingStock + rec.stock : rec.stock;
}

function ensureImportModal(){
  if($("importModal")) return;
  var d = document.createElement("div");
  d.id = "importModal";
  d.className = "modal-bg hidden";
  d.innerHTML = '<div class="modal" style="max-width:900px"><h3>استيراد الأصناف من Excel</h3>'
    + '<p class="mini" style="margin:0 0 10px">ملف Excel ‏(.xlsx) أو CSV — كل سطر متغيّر واحد (صنف + مقاس + لون). '
    + 'الموجود بيتحدّث بالباركود، أو بالصنف والمقاس واللون، والجديد بيتنشأ. '
    + 'مفيش حاجة بتتكتب قبل ما تراجع المعاينة وتدوس «استيراد». الحد الأقصى لحجم الملف 10 ميجا.</p>'
    + '<div class="toolbar" style="flex-wrap:wrap">'
    + '<button type="button" class="btn-ghost btn-sm" id="impTplXlsx">⬇ نموذج Excel ‏(.xlsx)</button>'
    + '<button type="button" class="btn-ghost btn-sm" id="impTplCsv">⬇ نموذج CSV</button>'
    + '<input type="file" id="impFile" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="max-width:280px" />'
    + '</div>'
    + '<div style="display:flex;gap:16px;flex-wrap:wrap;margin:10px 0">'
    + '<label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="radio" name="impStockMode" value="set" checked /> المخزون في الملف = الرصيد النهائي (استبدال)</label>'
    + '<label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="radio" name="impStockMode" value="add" /> المخزون في الملف = كمية تتضاف على الرصيد الحالي</label>'
    + '</div>'
    + '<div id="impOut"></div>'
    + '<div class="actions"><button type="button" class="btn-green" id="impRunBtn" disabled>استيراد الصفوف السليمة</button>'
    + '<button type="button" class="btn-ghost" id="impCloseBtn">إغلاق</button></div></div>';
  document.body.appendChild(d);
  $("impCloseBtn").addEventListener("click", function(){ d.classList.add("hidden"); });
  $("impTplXlsx").addEventListener("click", function(){
    downloadBlob(new Blob([buildTemplateXlsx()], { type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
      "نموذج-استيراد-الأصناف.xlsx");
    toast("اتنزل نموذج Excel — املأه وارفعه هنا");
  });
  $("impTplCsv").addEventListener("click", function(){
    downloadBlob(new Blob([buildTemplateCsv()], { type:"text/csv;charset=utf-8" }), "نموذج-استيراد-الأصناف.csv");
    toast("اتنزل نموذج CSV — املأه وارفعه هنا");
  });
  $("impFile").addEventListener("change", function(){ impPreview().catch(function(e){ impOut('<div class="notice">' + esc(e.message || "مش قادر أقرا الملف") + '</div>'); }); });
  d.querySelectorAll('input[name="impStockMode"]').forEach(function(r){
    r.addEventListener("change", function(){ if(IMP.res) renderPreview(); });
  });
  $("impRunBtn").addEventListener("click", function(){
    impRun().catch(function(e){ toast(e.message || "فشل الاستيراد"); });
  });
}

function downloadBlob(blob, filename){
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function openImportModal(onDone){
  if(!can("inventory_edit")) return toast("مالكش صلاحية تعديل المخزون.");
  ensureImportModal();
  IMP.onDone = onDone || null;
  IMP.res = null; IMP.name = "";
  if($("impFile")) $("impFile").value = "";
  if($("impRunBtn")) $("impRunBtn").disabled = true;
  impOut('<p class="mini">نزّل النموذج لو أول مرة، وبعدين اختار الملف — المعاينة هتظهر هنا على طول.</p>');
  $("importModal").classList.remove("hidden");
}

async function loadExisting(){
  var styles = (await dbAll("styles")).filter(function(s){ return s.store_id === S.store.id; });
  var variants = (await dbAll("products")).filter(function(p){ return p.store_id === S.store.id; });
  return { styles:styles, variants:variants };
}

async function impPreview(){
  var f = $("impFile");
  if(!f || !f.files || !f.files[0]) return;
  var file = f.files[0];
  IMP.res = null;
  if($("impRunBtn")) $("impRunBtn").disabled = true;
  if(file.size > 10 * 1024 * 1024){
    impOut('<div class="notice">الملف أكبر من الحد الأقصى (10 ميجا) — قسّمه أو صغّره وجرّب تاني.</div>');
    f.value = "";
    return;
  }
  impOut('<p class="mini">بنقرا الملف…</p>');
  IMP.name = file.name || "";
  var rows;
  try{
    if(/\.xlsx$/i.test(IMP.name)) rows = await parseXlsxRows(await file.arrayBuffer());
    else if(/\.csv$/i.test(IMP.name) || file.type === "text/csv") rows = parseCsvRows(await file.text());
    else throw new Error("صيغة الملف مش مدعومة — ارفع xlsx أو CSV");
  }catch(e){
    impOut('<div class="notice">' + esc(e.message || "مش قادر أقرا الملف") + '</div>');
    return;
  }
  var res = validateImportRows(rows, await loadExisting());
  if(res.fatal){ impOut('<div class="notice">' + esc(res.fatal) + '</div>'); return; }
  IMP.res = res; IMP.rows = rows;
  if($("impRunBtn")) $("impRunBtn").disabled = !res.ok.length;
  renderPreview();
}

function renderPreview(){
  var res = IMP.res; if(!res) return;
  var mode = stockMode();
  var newVars = res.ok.filter(function(r){ return !r.variantId; }).length;
  var newStyles = {};
  res.ok.forEach(function(r){ if(!r.styleId) newStyles[r.groupKey] = 1; });
  var html = '<p class="mini" style="margin:0 0 8px">ملف: <b>' + esc(IMP.name) + '</b> · صفوف: ' + fmtN(res.total)
    + ' · متغيّرات جديدة: <b>' + fmtN(newVars) + '</b> (منها أصناف جديدة: ' + fmtN(Object.keys(newStyles).length) + ')'
    + ' · تحديث موجود: <b>' + fmtN(res.ok.length - newVars) + '</b>'
    + ' · مرفوضة: <b style="color:var(--red)">' + fmtN(res.bad.length) + '</b>'
    + ' · المخزون: ' + (mode === "add" ? "إضافة على الحالي" : "استبدال الرصيد") + '</p>';
  if(res.bad.length){
    html += '<b style="color:var(--red)">صفوف مرفوضة (' + fmtN(res.bad.length) + ') — مش هتستورد:</b>'
      + '<div class="table-wrap" style="margin:6px 0 12px"><table><thead><tr><th>سطر</th><th>الصنف</th><th>السبب</th></tr></thead><tbody>'
      + res.bad.slice(0, 100).map(function(b){
          return '<tr><td>' + fmtN(b.line) + '</td><td>' + esc(b.name || "—") + '</td><td>' + esc(b.errors.join(" · ")) + '</td></tr>';
        }).join("")
      + '</tbody></table></div>'
      + (res.bad.length > 100 ? '<p class="mini">… و' + fmtN(res.bad.length - 100) + ' صف مرفوض كمان</p>' : '');
  }
  if(res.ok.length){
    html += '<b>الصفوف اللي هتستورد (' + fmtN(res.ok.length) + '):</b>'
      + '<div class="table-wrap" style="margin-top:6px"><table><thead><tr>'
      + '<th>سطر</th><th>الإجراء</th><th>الصنف</th><th>مقاس</th><th>لون</th><th>باركود</th><th>بيع</th><th>مخزون</th>'
      + '</tr></thead><tbody>'
      + res.ok.slice(0, 200).map(function(r){
          var sell = r.sellPi !== null ? r.sellPi : (r.existingVariant ? r.existingVariant.sell_price : 0);
          return '<tr><td>' + fmtN(r.line) + '</td>'
            + '<td>' + (r.variantId ? "تحديث" : (r.styleId ? "متغيّر جديد" : "صنف جديد")) + '</td>'
            + '<td><b>' + esc(r.name) + '</b>' + (r.code ? '<div class="mini">' + esc(r.code) + '</div>' : '')
            + (r.warnings.length ? '<div class="mini" style="color:var(--orange,#b45309)">' + esc(r.warnings.join(" · ")) + '</div>' : '') + '</td>'
            + '<td>' + esc(r.size) + '</td><td>' + esc(r.color || "—") + '</td>'
            + '<td dir="ltr" style="text-align:left">' + esc(r.barcode || "(هيتولد)") + '</td>'
            + '<td>' + fmtPnum(sell || 0) + '</td>'
            + '<td>' + fmtN(r.existingStock) + ' ← <b>' + fmtN(resultStock(r, mode)) + '</b></td></tr>';
        }).join("")
      + '</tbody></table></div>'
      + (res.ok.length > 200 ? '<p class="mini">… و' + fmtN(res.ok.length - 200) + ' صف كمان هيستوردوا</p>' : '');
  } else {
    html += '<div class="notice">مفيش صفوف سليمة للاستيراد — صلّح الأخطاء وارفع الملف تاني.</div>';
  }
  impOut(html);
}

/* ===================== التنفيذ ===================== */

async function impRun(){
  if(IMP.busy) return;
  if(!can("inventory_edit")) return toast("مالكش صلاحية تعديل المخزون.");
  if(!IMP.res || !IMP.res.ok.length) return toast("اختار ملف وراجع المعاينة الأول.");
  IMP.busy = true;
  var btn = $("impRunBtn");
  if(btn){ btn.disabled = true; btn.classList.add("busy"); }
  try{
    /* إعادة تحقق على أحدث بيانات قبل الكتابة — لو اتغيّرت النتيجة نرجع للمعاينة */
    var existing = await loadExisting();
    var res = validateImportRows(IMP.rows, existing);
    if(res.fatal || res.ok.length !== IMP.res.ok.length || res.bad.length !== IMP.res.bad.length){
      IMP.res = res.fatal ? null : res;
      if(res.fatal) impOut('<div class="notice">' + esc(res.fatal) + '</div>');
      else renderPreview();
      toast("البيانات اتغيّرت من وقت المعاينة — راجع المعاينة الجديدة ودوس استيراد تاني.");
      return;
    }
    var mode = stockMode();
    var now = new Date().toISOString();

    /* تجميع حسب الستايل وبناء السجلات قبل أي كتابة */
    var groups = {}, order = [];
    res.ok.forEach(function(r){
      if(!groups[r.groupKey]){ groups[r.groupKey] = []; order.push(r.groupKey); }
      groups[r.groupKey].push(r);
    });
    var takenBarcodes = {};
    existing.variants.forEach(function(v){ if(v.barcode) takenBarcodes[String(v.barcode)] = 1; });
    res.ok.forEach(function(r){ if(r.barcode) takenBarcodes[r.barcode] = 1; });
    var needBarcodes = res.ok.filter(function(r){ return !r.variantId && !r.barcode; }).length;
    var generated = [];
    while(generated.length < needBarcodes){
      var batch = await nextBarcode(needBarcodes - generated.length);
      batch.forEach(function(b){ if(!takenBarcodes[b]){ takenBarcodes[b] = 1; generated.push(b); } });
    }

    var styleRecs = [], variantRecs = [], added = 0, updated = 0, addedStyles = 0;
    for(var gi = 0; gi < order.length; gi++){
      var recs = groups[order[gi]];
      var first = recs[0];
      var oldStyle = first.existingStyle;
      var styleId = first.styleId || uid();
      if(!first.styleId) addedStyles++;
      var code = "";
      recs.forEach(function(r){ if(!code && r.code) code = r.code; });
      if(!code && oldStyle && oldStyle.code) code = oldStyle.code;
      if(!code) code = await nextStyleCode();
      var name = "", category = "", brand = "";
      recs.forEach(function(r){
        if(!name && r.name) name = r.name;
        if(!category && r.category) category = r.category;
        if(!brand && r.brand) brand = r.brand;
      });
      var sell0 = null, cost0 = null;
      recs.forEach(function(r){
        if(sell0 === null && r.sellPi !== null) sell0 = r.sellPi;
        if(cost0 === null && r.costPi !== null) cost0 = r.costPi;
      });
      /* المقاسات والألوان: اتحاد الموجود والمستورد */
      var sizes = [], colors = [];
      function addSize(s){ var v = normSize(s); if(v && !sizes.some(function(x){ return normSize(x) === v; })) sizes.push(v); }
      function addColor(n, hex){
        if(!n) return;
        if(!colors.some(function(c){ return normKey(c.name) === normKey(n); }))
          colors.push({ name:n, hex:hex || colorHex(n) });
      }
      if(oldStyle){
        (oldStyle.sizes || []).forEach(addSize);
        (oldStyle.colors || []).forEach(function(c){ if(c) addColor(typeof c === "string" ? c : c.name, typeof c === "string" ? null : c.hex); });
      }
      existing.variants.forEach(function(v){
        if((v.style_id || v.id) === styleId){ addSize(v.size); addColor(v.color, v.color_hex); }
      });
      recs.forEach(function(r){ addSize(r.size); addColor(r.color, null); });

      var styleRec = Object.assign({}, oldStyle || {}, {
        id:styleId, store_id:S.store.id,
        name:name || (oldStyle && oldStyle.name) || "",
        brand:brand || (oldStyle && oldStyle.brand) || "",
        category:category || (oldStyle && oldStyle.category) || "بدون قسم",
        code:code,
        price:sell0 !== null ? sell0 : ((oldStyle && oldStyle.price) || 0),
        cost:cost0 !== null ? cost0 : ((oldStyle && oldStyle.cost) || 0),
        season:(oldStyle && oldStyle.season) || "",
        sizes:sortSizes(sizes), colors:colors,
        created_at:(oldStyle && oldStyle.created_at) || now, updated_at:now
      });
      delete styleRec._synth;
      styleRecs.push(styleRec);

      recs.forEach(function(r){
        var old = r.existingVariant;
        if(old) updated++; else added++;
        variantRecs.push(Object.assign({}, old || {}, {
          id:(old && old.id) || uid(),
          store_id:S.store.id, style_id:styleId, code:code,
          name:styleRec.name, brand:styleRec.brand, category:styleRec.category,
          size:r.size, color:r.color,
          color_hex:(colors.filter(function(c){ return normKey(c.name) === normKey(r.color); })[0] || {}).hex || colorHex(r.color),
          barcode:r.barcode || (old && old.barcode) || generated.shift(),
          sell_price:r.sellPi !== null ? r.sellPi : (old ? old.sell_price : 0),
          buy_price:r.costPi !== null ? r.costPi : (old ? old.buy_price : 0),
          stock_milli:resultStock(r, mode) * 1000,
          min_milli:r.minStock !== null ? r.minStock * 1000 : ((old && old.min_milli) || 2000),
          unit:"piece", carton_factor:1,
          active:true, created_at:(old && old.created_at) || now, updated_at:now
        }));
      });
    }

    var api = await import("../api.js");
    await idbTx(["styles","products","audit"], "readwrite", function(t){
      styleRecs.forEach(function(s){ t.objectStore("styles").put(s); });
      variantRecs.forEach(function(v){ t.objectStore("products").put(v); });
      api.auditRecord(t, "price_edit",
        "استيراد من ملف " + IMP.name + ": " + added + " متغيّر جديد (" + addedStyles + " صنف جديد) و"
        + updated + " تحديث، مخزون " + (mode === "add" ? "إضافة" : "استبدال")
        + (res.bad.length ? "، واتخطى " + res.bad.length + " صف مرفوض" : ""),
        "import:" + IMP.name);
    });

    /* مزامنة: enqueue لكل ستايل ومتغيّر (defer) وبعدين flush مرة واحدة؛
       reconcile الدوري هو الشبكة الاحتياطية لو أي enqueue وقع */
    try{
      var cloud = await import("../cloud.js");
      for(var si = 0; si < styleRecs.length; si++) await cloud.enqueue("style", styleRecs[si], null, { defer:true });
      for(var vi = 0; vi < variantRecs.length; vi++) await cloud.enqueue("variant", variantRecs[vi], null, { defer:true });
      cloud.flush().catch(function(){});
    }catch(e){}

    await api.loadProducts();
    try{
      var cashier = await import("./cashier.js");
      cashier.renderCats(); cashier.renderProducts();
    }catch(e){}
    if(IMP.onDone) await IMP.onDone();

    IMP.res = null;
    if($("impFile")) $("impFile").value = "";
    impOut('<div class="notice"><b>خلص الاستيراد ✓</b>'
      + '<div class="mini" style="margin-top:6px">متغيّرات جديدة: <b>' + fmtN(added) + '</b>'
      + ' (أصناف جديدة: ' + fmtN(addedStyles) + ') · اتحدّث موجود: <b>' + fmtN(updated) + '</b>'
      + ' · اتخطى مرفوض: ' + fmtN(res.bad.length) + '</div></div>');
    toast("الاستيراد خلص: " + fmtN(added) + " جديد و" + fmtN(updated) + " تحديث");
  } finally {
    IMP.busy = false;
    if(btn){ btn.classList.remove("busy"); btn.disabled = !(IMP.res && IMP.res.ok.length); }
  }
}

export { parseCsvRows, parseXlsxRows, validateImportRows, buildTemplateXlsx, buildTemplateCsv, mapHeader, TEMPLATE_HEADERS, TEMPLATE_ROWS };
