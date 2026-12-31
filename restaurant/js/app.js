'use strict';
/* كاشير المطاعم — جاهز | frontend فقط: Supabase REST أو بيانات تجريبية محلية */
const CFG = window.RESTAURANT_CONFIG || {};
const VERSION = CFG.version || 'v2026-12-31.7';
const TABLES = ['tenants','branches','app_users','categories','menu_items','item_variants','modifier_groups','modifiers','item_modifier_groups','dining_areas','dining_tables','customers','customer_addresses','orders','order_items','order_item_modifiers','payments','kitchen_stations','ingredients','recipes','recipe_lines','stock_movements','suppliers','purchase_orders','purchase_order_items','drivers','delivery_zones','deliveries','reservations','waitlist_entries','shifts','cash_movements','coupons','expenses','settings','audit_logs',
  /* جداول دفعة v2026-12-29.10 — اختيارية: السيستم يشتغل محليًا لو SQL لسه ما اتنفذش */
  'order_channels','order_channel_links','held_orders','refunds','gift_cards','gift_card_ledger',
  'loyalty_ledger','stock_counts','stock_count_items','coupon_redemptions','app_settings',
  /* جداول دفعة v2026-12-29.11 — اختيارية لحد تنفيذ SQL phase3 */
  'offers','offer_items','combos','combo_items','bill_splits','table_transfers','customer_reviews',
  'whatsapp_campaigns','campaign_recipients','integration_settings','branch_item_prices',
  'ingredient_batches','print_jobs','tenant_members','customer_favorites',
  /* جداول دفعة v2026-12-31.2 phase4 — اختيارية لحد تنفيذ SQL */
  'order_status_history','discounts_applied','customer_credit_ledger','driver_settlements','notifications',
  /* جداول دفعة v2026-12-31.4 phase5 — اختيارية لحد تنفيذ SQL */
  'supplier_invoices','supplier_payments','supplier_payment_methods','customer_payment_methods',
  /* جداول دفعة v2026-12-31.7 phase6 — عدادات الترقيم على السيرفر */
  'numbering_counters',
  /* دفعة v2026-12-31.11 phase8 — شكاوى العملاء (تسجيل العملاء) */
  'customer_complaints'];
const OPTIONAL_TABLES = ['order_channels','order_channel_links','held_orders','refunds','gift_cards','gift_card_ledger','loyalty_ledger','stock_counts','stock_count_items','coupon_redemptions','app_settings',
  'offers','offer_items','combos','combo_items','bill_splits','table_transfers','customer_reviews',
  'whatsapp_campaigns','campaign_recipients','integration_settings','branch_item_prices',
  'ingredient_batches','print_jobs','tenant_members','customer_favorites',
  'order_status_history','discounts_applied','customer_credit_ledger','driver_settlements','notifications',
  'supplier_invoices','supplier_payments','supplier_payment_methods','customer_payment_methods',
  'numbering_counters','customer_complaints'];
const PHASE3_TABLES = OPTIONAL_TABLES.slice(11,26);
const PHASE4_TABLES = OPTIONAL_TABLES.slice(26,31);
const PHASE5_TABLES = OPTIONAL_TABLES.slice(31,35);
const PHASE6_TABLES = OPTIONAL_TABLES.slice(35,36);
const PHASE8_TABLES = OPTIONAL_TABLES.slice(36);
const SERVER_MISSING = new Set(); /* جداول لسه مش موجودة على السيرفر — حفظها محلي بس */
let EXT_SQL = false; /* أعمدة/قيود migration phase2 موجودة؟ (كوبونات + دفع هدية/ولاء) */
const CACHE_KEY = 'restaurant_db_v2026_12_29_2';
const SESSION_KEY = 'restaurant_session_v1';
const LICENSE_KEY = 'restaurant_license_v1';
/* ترخيص منصة «جاهز» — نفس نمط كاشير السوبر ماركت/الملابس:
   الهوية = المنتج restaurant + كود المطعم، وغير المسجل (unknown) يكمل شغل عادي */
const JAHIZ_URL = 'https://usvjempuolhcfqokssby.supabase.co';
const JAHIZ_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVzdmplbXB1b2xoY2Zxb2tzc2J5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MDAyOTIsImV4cCI6MjExMjA3NjI5Mn0.Qmhjcq_ePOehHr3XWpSpPDEqeESnb0MARSaCPv_R4aQ';
let licenseState = null;
function showLicenseExpired(lic){
  const ends = lic && lic.ends_at ? String(lic.ends_at).slice(0,10) : '';
  $('#app').innerHTML =
  '<div class="login-wrap"><div class="login-card" style="text-align:center">' +
    '<div style="font-size:54px">⏰</div>' +
    '<h1 style="margin:8px 0">انتهى الاشتراك</h1>' +
    '<p class="muted">اشتراك المطعم '+(lic&&lic.status==='suspended'?'موقوف':'انتهى')+(ends?' — تاريخ الانتهاء: <b>'+esc(ends)+'</b>':'')+'</p>' +
    '<p style="margin-top:12px">لتجديد الاشتراك تواصل معنا على<br><b dir="ltr" style="font-size:20px">01000064045</b></p>' +
    '<button class="btn btn-primary btn-block mt" style="min-height:56px" onclick="location.reload()">إعادة المحاولة بعد التجديد</button>' +
    '<button class="btn btn-block btn-sm mt" id="lic-logout">تسجيل خروج</button>' +
  '</div></div>';
  const b=$('#lic-logout'); if(b) b.onclick=()=>{ session=null; localStorage.removeItem(SESSION_KEY); renderLogin(); };
}
const licenseBlocks = lic => !!lic && lic.status!=='unknown' && !lic.active;
async function checkPlatformLicense(){
  const t = tenant(); const code = t && t.code;
  if(!code) return;
  /* الحالة المحفوظة محليًا تشتغل أوفلاين */
  try{
    const saved = JSON.parse(localStorage.getItem(LICENSE_KEY)||'null');
    if(saved && saved.code===code && saved.lic){
      licenseState = saved.lic;
      if(licenseBlocks(saved.lic)){ showLicenseExpired(saved.lic); return; }
    }
  }catch(e){}
  if(!navigator.onLine) return;
  try{
    const r = await fetch(JAHIZ_URL+'/rest/v1/rpc/platform_license_status',{method:'POST',
      headers:{apikey:JAHIZ_ANON,Authorization:'Bearer '+JAHIZ_ANON,'Content-Type':'application/json'},
      body:JSON.stringify({p_system_slug:'restaurant',p_tenant_ref:code})});
    if(!r.ok) return;
    const lic = await r.json();
    licenseState = lic;
    try{ localStorage.setItem(LICENSE_KEY, JSON.stringify({code:code,lic:lic,checked_at:nowISO()})); }catch(e){}
    if(licenseBlocks(lic)) showLicenseExpired(lic);
  }catch(e){ /* أوفلاين: نكمل بالحالة المحفوظة */ }
}

const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const r2 = v => Math.round(num(v) * 100) / 100;
const money = v => { const n = r2(v); return (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})) + ' ج.م'; };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random()*16|0; return (c=='x'?r:(r&0x3|0x8)).toString(16); }));
const sid = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const nowISO = () => new Date().toISOString();
const todayStr = () => { const d = new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); };
const isToday = iso => iso && String(iso).slice(0,10) === todayStr();
const timeOf = iso => iso ? new Date(iso).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}) : '';
const dateOf = iso => iso ? new Date(iso).toLocaleDateString('en-GB') : '';
const fmtDT = iso => iso ? dateOf(iso)+' '+timeOf(iso) : '';
const minsAgo = iso => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
function toast(msg, isErr){
  const t = document.createElement('div');
  t.className = 'toast' + (isErr ? ' err-t' : ''); t.textContent = msg;
  $('#toast-root').appendChild(t);
  setTimeout(() => t.remove(), 3400);
}

const L = {
  status:{new:'جديد',accepted:'تم القبول',preparing:'بيتحضر',ready:'جاهز',out_for_delivery:'خرج للتوصيل',delivered:'تم التوصيل',completed:'مكتمل',cancelled:'ملغي'},
  statusCls:{new:'orange',accepted:'blue',preparing:'amber',ready:'green',out_for_delivery:'blue',delivered:'green',completed:'gray',cancelled:'red'},
  type:{dine_in:'صالة',takeaway:'تيك أواي',delivery:'دليفري',pickup:'استلام من المحل'},
  channel:{pos:'كاشير',online:'أونلاين',phone:'تليفون',whatsapp:'واتساب',talabat:'طلبات',elmenus:'المنيوز',qr:'QR طاولة'},
  pay:{cash:'كاش',instapay:'انستاباي',wallet:'محفظة',credit:'آجل',gift_card:'بطاقة هدية',loyalty:'نقاط ولاء',card_terminal:'ماكينة كارت خارجية',bank_transfer:'تحويل بنكي',aggregator:'مجمع عند التطبيق'}, /* تسجيل فقط — مافيش بوابة دفع بالكارت */
  role:{admin:'مدير',cashier:'كاشير',waiter:'ويتر',kitchen:'مطبخ',driver:'طيار'},
  table:{free:'فاضية',occupied:'مشغولة',bill_requested:'طلبت الحساب',dirty:'محتاجة تنظيف',reserved:'محجوزة'}, /* نفس قيم check في dining_tables بالسكيما */
  res:{pending:'بانتظار التأكيد',confirmed:'مؤكد',seated:'قعدوا',no_show:'ما جوش',cancelled:'ملغي'},
  wait:{waiting:'منتظر',seated:'قعدوا',left:'مشيوا',cancelled:'ملغي'},
  po:{draft:'مسودة',pending:'مُرسل',received:'تم الاستلام',partial:'استلام جزئي',cancelled:'ملغي'},
  del:{assigned:'تم التعيين',picked_up:'استلم الطلب',delivered:'تم التوصيل',failed:'فشل',returned:'رجع'},
  move:{purchase:'شراء',consumption:'بيع (وصفة)',waste:'هالك',adjustment:'تسوية',count:'جرد',transfer_in:'تحويل وارد',transfer_out:'تحويل صادر'}
};

const PAY_METHODS = ['cash','instapay','wallet','credit','card_terminal','bank_transfer','aggregator'];
const NEW_PAY_METHODS = ['card_terminal','bank_transfer','aggregator'];
const DISCOUNT_REASONS = ['خصم عميل دائم','تعويض عن تأخير','تعويض عن خطأ','عرض خاص من المدير','طلب شركة / كمية كبيرة','عيد ميلاد','أخرى'];
const payLabel = m => {
  const row=(typeof DB!=='undefined' && DB && DB.customer_payment_methods||[]).find(x=>x.code===m);
  return (row && row.name) || L.pay[m] || 'طريقة دفع أخرى';
};
const effectivePayMethod = p => {
  const ref = String((p && p.reference) || '');
  if(ref.startsWith('gift:')) return 'gift_card';
  if(ref.startsWith('loyalty:')) return 'loyalty';
  if(ref.startsWith('pay:')) return ref.slice(4).split(';')[0];
  return p && p.method;
};
const payLabelOf = p => payLabel(effectivePayMethod(p));

/* ---------- بيانات تجريبية (نفس بيانات seed) ---------- */
function seedDB(){
  const T=sid(1), B=sid(2), mins=m=>new Date(Date.now()-m*60000).toISOString();
  const db = {}; TABLES.forEach(t=>db[t]=[]);
  db.tenants=[{id:T,code:'demo',name:'مطعم سفرة'}];
  db.branches=[{id:B,tenant_id:T,name:'الفرع الرئيسي',address:'شارع التسعين، التجمع الخامس، القاهرة',phone:'01000064045',whatsapp:'01000064045'}];
  db.app_users=[
    {id:sid(11),tenant_id:T,branch_id:B,username:'admin',password_demo:'1234',pin:'1234',full_name:'محمد المدير',role:'admin',is_active:true},
    {id:sid(12),tenant_id:T,branch_id:B,username:'cashier',password_demo:'1234',pin:'1234',full_name:'أحمد الكاشير',role:'cashier',is_active:true},
    {id:sid(13),tenant_id:T,branch_id:B,username:'waiter',password_demo:'1234',pin:'1234',full_name:'كريم الويتر',role:'waiter',is_active:true},
    {id:sid(14),tenant_id:T,branch_id:B,username:'kitchen',password_demo:'1234',pin:'1234',full_name:'الشيف محمود',role:'kitchen',is_active:true}
  ];
  const cats=[['مشويات',1],['بيتزا',2],['برجر وساندويتش',3],['مقبلات وسلطات',4],['مشروبات',5],['حلويات',6]];
  db.categories=cats.map((c,i)=>({id:sid(100+i),tenant_id:T,name:c[0],sort_order:c[1],is_active:true}));
  const C=i=>sid(100+i);
  const items=[
    ['فراخ مشوية على الفحم','نص فرخة متبلة بتتبيلة سفرة الخاصة مع عيش وسلطة',220,C(0),'grill'],
    ['كباب وكفتة مشكل','ربع كيلو كباب وكفتة مع رز بسمتي وطحينة',340,C(0),'grill'],
    ['ريش ضاني','ريش متبلة على الفحم مع بطاطس',420,C(0),'grill'],
    ['بيتزا مارجريتا','صوص طماطم وموزاريلا وريحان',150,C(1),'oven'],
    ['بيتزا فراخ باربكيو','فراخ مشوية وصوص باربكيو وبصل مكرمل',230,C(1),'oven'],
    ['بيتزا سي فود','جمبري وكاليماري وموزاريلا',310,C(1),'oven'],
    ['برجر سفرة كلاسيك','لحم بقري 180 جرام وشيدر وصوص خاص',165,C(2),'grill'],
    ['برجر دبل تشيز','قطعتين لحم ودبل شيدر',235,C(2),'grill'],
    ['ساندويتش فراخ كريسبي','فراخ مقرمشة وخس وصوص رانش',120,C(2),'fryer'],
    ['بطاطس محمرة','بطاطس ذهبية مع بهارات',55,C(3),'fryer'],
    ['سلطة سيزر بالفراخ','خس روماني وفراخ مشوية وبارميزان',110,C(3),'cold'],
    ['شوربة كريمة مشروم','شوربة كريمية بالمشروم الطازج',75,C(3),'cold'],
    ['حمص بالطحينة','حمص مهروس بزيت الزيتون مع عيش محمص',60,C(3),'cold'],
    ['عصير برتقال فريش','برتقال طبيعي 100%',65,C(4),'drinks'],
    ['ليمون بالنعناع','ليمون فريش مع نعناع',55,C(4),'drinks'],
    ['كوكاكولا كانز','330 مل',25,C(4),'drinks'],
    ['أم علي','أم علي بالمكسرات والقشطة',85,C(5),'cold'],
    ['تشيز كيك فراولة','تشيز كيك بصوص الفراولة',95,C(5),'cold'],
    ['كنافة نابلسية','كنافة بالجبنة والقطر',90,C(5),'oven']
  ];
  db.menu_items=items.map((it,i)=>({id:sid(200+i),tenant_id:T,category_id:it[3],name:it[0],description:it[1],price:it[2],image_url:'',station:it[4],is_available:i!==5,show_online:i!==16,sort_order:i+1}));
  const I=i=>sid(200+i);
  db.item_variants=[
    {id:sid(301),item_id:I(0),name:'نص فرخة',price:220},{id:sid(302),item_id:I(0),name:'فرخة كاملة',price:390},
    {id:sid(303),item_id:I(3),name:'وسط',price:150},{id:sid(304),item_id:I(3),name:'كبيرة',price:210},
    {id:sid(305),item_id:I(4),name:'وسط',price:230},{id:sid(306),item_id:I(4),name:'كبيرة',price:300},
    {id:sid(307),item_id:I(9),name:'صغيرة',price:55},{id:sid(308),item_id:I(9),name:'كبيرة',price:80}
  ];
  db.modifier_groups=[
    {id:sid(401),tenant_id:T,name:'إضافات',min_select:0,max_select:5,is_required:false},
    {id:sid(402),tenant_id:T,name:'درجة التسوية',min_select:1,max_select:1,is_required:true},
    {id:sid(403),tenant_id:T,name:'الصوص',min_select:0,max_select:2,is_required:false}
  ];
  db.modifiers=[
    {id:sid(411),group_id:sid(401),name:'جبنة إضافية',price:25},{id:sid(412),group_id:sid(401),name:'بطاطس إضافية',price:35},
    {id:sid(413),group_id:sid(401),name:'مشروم',price:30},{id:sid(414),group_id:sid(401),name:'بيكون بقري',price:45},
    {id:sid(421),group_id:sid(402),name:'مستوي كويس',price:0},{id:sid(422),group_id:sid(402),name:'نص سوا',price:0},
    {id:sid(423),group_id:sid(402),name:'ني شوية',price:0},
    {id:sid(431),group_id:sid(403),name:'صوص رانش',price:15},{id:sid(432),group_id:sid(403),name:'صوص باربكيو',price:15},
    {id:sid(433),group_id:sid(403),name:'صوص حار',price:10}
  ];
  db.item_modifier_groups=[
    {item_id:I(6),group_id:sid(401)},{item_id:I(6),group_id:sid(402)},{item_id:I(6),group_id:sid(403)},
    {item_id:I(7),group_id:sid(401)},{item_id:I(7),group_id:sid(402)},
    {item_id:I(3),group_id:sid(401)},{item_id:I(4),group_id:sid(401)},
    {item_id:I(8),group_id:sid(403)},{item_id:I(1),group_id:sid(402)}
  ];
  db.kitchen_stations=[['grill','المشويات'],['oven','الفرن والبيتزا'],['fryer','القلي'],['cold','البارد والسلطات'],['drinks','المشروبات']]
    .map((s,i)=>({id:sid(500+i),branch_id:B,name:s[1],code:s[0]}));
  db.dining_areas=[{id:sid(601),branch_id:B,name:'الصالة الرئيسية'},{id:sid(602),branch_id:B,name:'التراس'},{id:sid(603),branch_id:B,name:'VIP'}];
  const tstat=['free','occupied','occupied','free','bill_requested','free','occupied','dirty','free','reserved','occupied','free'];
  db.dining_tables=tstat.map((s,i)=>({id:sid(610+i),branch_id:B,area_id:sid(601+(i<6?0:i<10?1:2)),label:String(i+1),capacity:i%3===0?6:4,status:s}));
  db.delivery_zones=[
    {id:sid(701),branch_id:B,name:'التجمع الخامس',fee:25,min_order:100,eta_minutes:40,is_active:true},
    {id:sid(702),branch_id:B,name:'مدينة نصر',fee:35,min_order:150,eta_minutes:55,is_active:true},
    {id:sid(703),branch_id:B,name:'مصر الجديدة',fee:40,min_order:150,eta_minutes:60,is_active:true},
    {id:sid(704),branch_id:B,name:'الرحاب',fee:30,min_order:120,eta_minutes:45,is_active:true}
  ];
  db.drivers=[
    {id:sid(711),branch_id:B,name:'عمرو الطيار',phone:'01012345678',vehicle:'موتوسيكل',is_active:true},
    {id:sid(712),branch_id:B,name:'يوسف الطيار',phone:'01123456789',vehicle:'موتوسيكل',is_active:true},
    {id:sid(713),branch_id:B,name:'سامح الطيار',phone:'01234567890',vehicle:'عربية',is_active:false}
  ];
  db.customers=[
    {id:sid(801),tenant_id:T,name:'أحمد محمود',phone:'01098765432',phone2:'01198765432',loyalty_points:340,credit_balance:0,credit_limit:1000,notes:'بيحب الأكل حار'},
    {id:sid(802),tenant_id:T,name:'سارة علي',phone:'01155556666',loyalty_points:120,credit_balance:250,credit_limit:500,notes:''},
    {id:sid(803),tenant_id:T,name:'شركة النور',phone:'01277778888',loyalty_points:980,credit_balance:1400,credit_limit:5000,notes:'طلبات شركات — فاتورة مجمعة آخر الشهر'},
    {id:sid(804),tenant_id:T,name:'منى حسن',phone:'01533334444',loyalty_points:45,credit_balance:0,credit_limit:0,notes:''}
  ];
  db.customer_complaints=[
    {id:sid(1601),tenant_id:T,customer_id:sid(802),order_id:null,subject:'تأخير التوصيل',details:'الطلب وصل بعد ساعة وربع والبيتزا كانت باردة',status:'resolved',resolution:'اعتذار + خصم 20% على الطلب الجاي',created_at:mins(60*24*3),resolved_at:mins(60*24*3-40)},
    {id:sid(1602),tenant_id:T,customer_id:sid(801),order_id:null,subject:'نسيان إضافة',details:'طلبت جبنة زيادة وما جاتش مع البرجر',status:'open',resolution:'',created_at:mins(60*5),resolved_at:null}
  ];
  db.customer_addresses=[
    {id:sid(811),customer_id:sid(801),label:'البيت',zone_id:sid(701),address:'شارع 90، عمارة 12، شقة 5',landmark:'جنب صيدلية العزبي'},
    {id:sid(812),customer_id:sid(802),label:'الشغل',zone_id:sid(702),address:'عباس العقاد، برج 3، الدور 4',landmark:'قدام سيتي ستارز'},
    {id:sid(813),customer_id:sid(803),label:'المقر',zone_id:sid(701),address:'المنطقة الصناعية، مبنى 7',landmark:''}
  ];
  const ing=[['لحم بقري مفروم','كجم',38,10,420],['صدور فراخ','كجم',52,12,210],['جبنة موزاريلا','كجم',7,8,320],
    ['دقيق بيتزا','كجم',90,20,32],['بطاطس','كجم',65,25,18],['طماطم','كجم',4,10,22],
    ['زيت قلي','لتر',28,10,68],['عيش برجر','قطعة',140,40,9],['رز بسمتي','كجم',45,15,58],['سكر','كجم',30,10,34]];
  db.ingredients=ing.map((g,i)=>({id:sid(900+i),tenant_id:T,name:g[0],unit:g[1],stock_qty:g[2],low_threshold:g[3],cost_per_unit:g[4]}));
  db.recipes=[{id:sid(951),item_id:I(6)},{id:sid(952),item_id:I(3)},{id:sid(953),item_id:I(0)}];
  db.recipe_lines=[
    {id:sid(961),recipe_id:sid(951),ingredient_id:sid(900),qty:0.18},{id:sid(962),recipe_id:sid(951),ingredient_id:sid(907),qty:1},
    {id:sid(963),recipe_id:sid(952),ingredient_id:sid(903),qty:0.3},{id:sid(964),recipe_id:sid(952),ingredient_id:sid(902),qty:0.15},
    {id:sid(965),recipe_id:sid(952),ingredient_id:sid(905),qty:0.1},
    {id:sid(966),recipe_id:sid(953),ingredient_id:sid(901),qty:0.6}
  ];
  db.suppliers=[
    {id:sid(971),tenant_id:T,name:'مورد اللحوم الذهبي',phone:'01011112222',balance:3200,opening_balance:0,address:'سوق العبور، القاهرة',notes:'بيسلم كل يوم الصبح',is_active:true},
    {id:sid(972),tenant_id:T,name:'خضار وفاكهة السوق',phone:'01133334444',balance:850,opening_balance:0,address:'سوق الجملة',notes:'',is_active:true},
    {id:sid(973),tenant_id:T,name:'ألبان الريف',phone:'01255556666',balance:0,opening_balance:0,address:'طريق مصر إسكندرية الزراعي',notes:'',is_active:true}
  ];
  db.purchase_orders=[
    {id:sid(981),branch_id:B,supplier_id:sid(971),po_number:1,status:'received',total:8400,payment_type:'credit',received_at:mins(60*26),notes:'لحوم الأسبوع',created_at:mins(60*26)},
    {id:sid(982),branch_id:B,supplier_id:sid(972),po_number:2,status:'pending',total:1260,notes:'خضار اليوم',created_at:mins(180)},
    {id:sid(983),branch_id:B,supplier_id:sid(973),po_number:3,status:'draft',total:1600,notes:'مسودة — لسه ما اتبعتتش',created_at:mins(60)}
  ];
  db.purchase_order_items=[
    {id:sid(991),po_id:sid(981),ingredient_id:sid(900),qty:20,unit_cost:420},
    {id:sid(992),po_id:sid(982),ingredient_id:sid(904),qty:50,unit_cost:18},
    {id:sid(993),po_id:sid(982),ingredient_id:sid(905),qty:30,unit_cost:12},
    {id:sid(994),po_id:sid(983),ingredient_id:sid(902),qty:5,unit_cost:320}
  ];
  db.coupons=[
    {id:sid(1001),tenant_id:T,code:'WELCOME10',discount_type:'percent',value:10,min_order:200,is_active:true,max_uses:100,used_count:1,channels:'online,whatsapp'},
    {id:sid(1002),tenant_id:T,code:'SAVE50',discount_type:'fixed',value:50,min_order:400,is_active:true,max_uses:0,used_count:0,channels:'pos,phone'},
    {id:sid(1003),tenant_id:T,code:'FREEDEL',discount_type:'free_delivery',value:0,min_order:300,is_active:true,max_uses:50,used_count:0,channels:'online'}
  ];
  db.settings=[{id:sid(1011),tenant_id:T,branch_id:B,tax_rate:14,service_rate:12,online_enabled:true,whatsapp:'01000064045',instapay:'sofra@instapay',wallet_number:'01000064045',instapay_enabled:true,wallet_enabled:true,printer_width:80}];
  db.shifts=[{id:sid(1021),branch_id:B,shift_number:1,user_id:sid(12),opening_float:500,expected_cash:0,counted_cash:0,status:'open',opened_at:mins(300),closed_at:null}];
  db.expenses=[
    {id:sid(1031),branch_id:B,category:'غاز',amount:180,note:'أنبوبة غاز للمطبخ',created_at:mins(240)},
    {id:sid(1032),branch_id:B,category:'مستلزمات',amount:95,note:'أكياس وعلب تيك أواي',created_at:mins(120)}
  ];
  db.cash_movements=[
    {id:sid(1041),shift_id:sid(1021),type:'out',amount:180,reason:'مصروف غاز',created_at:mins(240)},
    {id:sid(1042),shift_id:sid(1021),type:'out',amount:95,reason:'مستلزمات تغليف',created_at:mins(120)}
  ];
  db.reservations=[
    {id:sid(1051),branch_id:B,customer_name:'خالد سمير',phone:'01066667777',party_size:6,table_id:sid(619),reserved_at:new Date(Date.now()+3*3600000).toISOString(),status:'confirmed',notes:'عيد ميلاد — كيكة من عندنا'},
    {id:sid(1052),branch_id:B,customer_name:'ريم وليد',phone:'01188889999',party_size:2,table_id:null,reserved_at:new Date(Date.now()+5*3600000).toISOString(),status:'pending',notes:''}
  ];
  db.waitlist_entries=[
    {id:sid(1061),branch_id:B,customer_name:'طارق نبيل',phone:'01222223333',party_size:4,status:'waiting',created_at:mins(14)},
    {id:sid(1062),branch_id:B,customer_name:'هبة عمر',phone:'01544445555',party_size:3,status:'waiting',created_at:mins(6)}
  ];
  /* طلبات اليوم */
  const mkOrder=(n,minsAgoVal,channel,type,status,extra,lines,payments)=>{
    const subtotal=lines.reduce((s,l)=>s+l.qty*l.unit_price,0);
    const discount=extra.discount||0;
    const service=type==='dine_in'?r2((subtotal-discount)*0.12):0;
    const tax=r2((subtotal-discount+service)*0.14);
    const fee=extra.delivery_fee||0;
    const total=r2(subtotal-discount+service+tax+fee);
    const paid=(payments||[]).reduce((s,p)=>s+p.amount,0);
    const oid=sid(2000+n);
    db._typeCounts=db._typeCounts||{}; db._typeCounts[type]=(db._typeCounts[type]||0)+1;
    db.orders.push(Object.assign({id:oid,tenant_id:T,branch_id:B,order_number:1000+n,type_number:db._typeCounts[type],invoice_number:n,channel:channel,order_type:type,status:status,
      table_id:null,customer_id:null,customer_name:'',customer_phone:'',driver_id:null,zone_id:null,
      subtotal:subtotal,discount:discount,service_charge:service,tax:tax,delivery_fee:fee,total:total,paid:paid,
      notes:'',created_at:mins(minsAgoVal)},extra,{subtotal:subtotal,service_charge:service,tax:tax,total:total,paid:paid}));
    lines.forEach((l,i)=>{
      const liid=sid(3000+n*20+i);
      db.order_items.push({id:liid,order_id:oid,item_id:l.item_id,item_name:l.item_name,variant_name:l.variant_name||'',
        qty:l.qty,unit_price:l.unit_price,line_total:r2(l.qty*l.unit_price),station:l.station||'grill',
        status:l.status||(status==='completed'||status==='delivered'?'ready':'pending'),notes:l.notes||''});
      (l.mods||[]).forEach((m,j)=>db.order_item_modifiers.push({id:sid(4000+n*20+i*5+j),order_item_id:liid,name:m[0],price:m[1],qty:1}));
    });
    (payments||[]).forEach((p,i)=>db.payments.push({id:sid(5000+n*10+i),order_id:oid,shift_id:sid(1021),method:p.method,amount:p.amount,created_at:mins(Math.max(1,minsAgoVal-20))}));
    return oid;
  };
  const LN=(i,qty,price,extra)=>Object.assign({item_id:I(i),item_name:items[i][0],qty:qty,unit_price:price||items[i][2],station:items[i][4]},extra||{});
  mkOrder(1,280,'pos','dine_in','completed',{table_id:sid(611)},[LN(0,1),LN(9,2),LN(13,2)],[{method:'cash',amount:492.24}]);
  mkOrder(2,240,'online','delivery','completed',{customer_id:sid(801),customer_name:'أحمد محمود',customer_phone:'01098765432',zone_id:sid(701),delivery_fee:25,discount:30},[LN(6,2),LN(9,1)],[{method:'instapay',amount:420.3}]);
  mkOrder(3,200,'pos','takeaway','completed',{},[LN(4,1,300,{variant_name:'كبيرة'}),LN(15,2)],[{method:'wallet',amount:399}]);
  mkOrder(4,150,'phone','delivery','delivered',{customer_name:'سارة علي',customer_phone:'01155556666',zone_id:sid(702),delivery_fee:35,driver_id:sid(711)},[LN(1,1),LN(12,1)],[{method:'cash',amount:491}]);
  mkOrder(5,95,'pos','dine_in','completed',{table_id:sid(613)},[LN(2,1),LN(10,2),LN(16,2)],[{method:'cash',amount:900}]);
  mkOrder(6,42,'pos','dine_in','preparing',{table_id:sid(611)},[LN(6,2,190,{mods:[['جبنة إضافية',25],['مستوي كويس',0]]}),LN(9,1,80,{variant_name:'كبيرة'}),LN(14,2)],[]);
  mkOrder(7,26,'pos','dine_in','preparing',{table_id:sid(616)},[LN(0,1,390,{variant_name:'فرخة كاملة'}),LN(11,2)],[]);
  mkOrder(8,16,'online','delivery','new',{customer_name:'منى حسن',customer_phone:'01533334444',zone_id:sid(704),delivery_fee:30,notes:'العنوان: الرحاب، مجموعة 42، عمارة 8، شقة 3 | الدفع: انستاباي | رقم مرجعي: IP20261231001',pay_method:'instapay',pay_status:'pending_confirmation',pay_reference:'IP20261231001'},[LN(7,1),LN(9,1),LN(15,1)],[]);
  mkOrder(9,9,'whatsapp','delivery','accepted',{customer_name:'شركة النور',customer_phone:'01277778888',zone_id:sid(701),delivery_fee:25},[LN(8,6),LN(9,3)],[]);
  mkOrder(10,34,'phone','delivery','out_for_delivery',{customer_name:'عمر فاروق',customer_phone:'01022223333',zone_id:sid(702),delivery_fee:35,driver_id:sid(712)},[LN(3,1,210,{variant_name:'كبيرة'}),LN(17,2)],[]);
  mkOrder(11,5,'pos','takeaway','ready',{},[LN(8,2),LN(14,1)],[]);
  db.deliveries=[
    {id:sid(6001),order_id:sid(2004),driver_id:sid(711),status:'delivered',cash_to_collect:491,cash_collected:491},
    {id:sid(6002),order_id:sid(2010),driver_id:sid(712),status:'picked_up',cash_to_collect:0,cash_collected:0}
  ];
  const o10=db.orders.find(o=>o.id===sid(2010)); if(o10) db.deliveries[1].cash_to_collect=o10.total;
  db.stock_movements=[
    {id:sid(7001),branch_id:B,ingredient_id:sid(900),type:'purchase',qty:20,reason:'أمر شراء مورد اللحوم',created_at:mins(60*26)},
    {id:sid(7002),branch_id:B,ingredient_id:sid(905),type:'waste',qty:-3,reason:'طماطم باظت',created_at:mins(200)}
  ];
  db.audit_logs=[{id:sid(8001),tenant_id:T,user_id:sid(11),action:'login',details:'تسجيل دخول المدير',created_at:mins(300)}];
  /* ---- دفعة v2026-12-29.10 تجريبي ---- */
  db.order_channels=[
    {id:sid(1101),tenant_id:T,branch_id:B,code:'talabat',name:'طلبات Talabat',commission_rate:20,is_active:true,sort_order:1},
    {id:sid(1102),tenant_id:T,branch_id:B,code:'elmenus',name:'المنيوز elmenus',commission_rate:15,is_active:true,sort_order:2},
    {id:sid(1103),tenant_id:T,branch_id:B,code:'whatsapp',name:'واتساب مباشر',commission_rate:0,is_active:true,sort_order:3}];
  const o9=db.orders.find(o=>o.id===sid(2009));
  db.order_channel_links=o9?[{id:sid(1111),order_id:o9.id,channel_id:sid(1101),aggregator_ref:'TLB-88412',
    commission_rate:20,commission_amount:r2(o9.total*0.2),created_at:mins(9)}]:[];
  db.held_orders=[{id:sid(1121),tenant_id:T,branch_id:B,label:'عميل التليفون — هيأكد بعد 10 دقايق',user_id:sid(12),created_at:mins(12),
    cart:{lines:[{item_id:I(6),item_name:items[6][0],variant_name:'',qty:2,unit_price:165,station:'grill',notes:'',mods:[]}],
      type:'delivery',table_id:'',customer_id:'',customer_name:'حسام',customer_phone:'01055554444',zone_id:sid(701),
      discount:0,discount_reason:'',coupon:'',notes:'',editing_order_id:null,channel:'phone',channel_id:'',aggregator_ref:''}}];
  db.gift_cards=[
    {id:sid(1131),tenant_id:T,code:'GIFT500',initial_balance:500,balance:500,status:'active',customer_name:'بطاقة تجريبية',customer_phone:'',created_at:mins(60*24)},
    {id:sid(1132),tenant_id:T,code:'GIFT200',initial_balance:200,balance:140,status:'active',customer_name:'سارة علي',customer_phone:'01155556666',created_at:mins(60*30)}];
  db.gift_card_ledger=[
    {id:sid(1141),gift_card_id:sid(1131),order_id:null,type:'issue',amount:500,balance_after:500,note:'إصدار بطاقة',created_at:mins(60*24)},
    {id:sid(1142),gift_card_id:sid(1132),order_id:sid(2004),type:'redeem',amount:-60,balance_after:140,note:'استخدام في طلب',created_at:mins(150)}];
  db.loyalty_ledger=[
    {id:sid(1151),tenant_id:T,customer_id:sid(801),order_id:sid(2002),points:42,type:'earn',note:'نقاط طلب #1002',created_at:mins(240)},
    {id:sid(1152),tenant_id:T,customer_id:sid(803),order_id:null,points:980,type:'adjust',note:'رصيد افتتاحي',created_at:mins(60*24)}];
  db.refunds=[{id:sid(1161),tenant_id:T,branch_id:B,refund_number:1,order_id:sid(2003),amount:50,method:'wallet',
    reason:'صنف وصل بارد — تعويض جزئي',user_id:sid(12),approved_by:sid(11),shift_id:sid(1021),created_at:mins(180)}];
  db.stock_counts=[{id:sid(1171),branch_id:B,status:'completed',note:'جرد صباحي',user_id:sid(11),
    completed_at:mins(60*5),created_at:mins(60*5)}];
  db.stock_count_items=[
    {id:sid(1181),count_id:sid(1171),ingredient_id:sid(902),system_qty:9,counted_qty:7,variance:-2,unit_cost:320},
    {id:sid(1182),count_id:sid(1171),ingredient_id:sid(905),system_qty:7,counted_qty:4,variance:-3,unit_cost:22}];
  db.coupon_redemptions=[{id:sid(1191),tenant_id:T,coupon_id:sid(1001),order_id:sid(2002),
    customer_phone:'01098765432',discount_amount:30,created_at:mins(240)}];
  db.app_settings=[
    {id:sid(1201),tenant_id:T,branch_id:B,key:'busy_mode',value:'0'},
    {id:sid(1202),tenant_id:T,branch_id:B,key:'busy_extra_minutes',value:'20'},
    {id:sid(1203),tenant_id:T,branch_id:B,key:'prep_minutes',value:'25'},
    {id:sid(1204),tenant_id:T,branch_id:B,key:'loyalty_earn_divisor',value:'10'},
    {id:sid(1205),tenant_id:T,branch_id:B,key:'loyalty_point_value',value:'0.1'}];

  /* ---- دفعة v2026-12-29.11 تجريبي: عروض/كومبو/تقسيم/نقل/تقييمات/حملات/تكاملات/فروع/دفعات/طباعة ---- */
  const B2=sid(1300);
  db.branches.push({id:B2,tenant_id:T,name:'فرع مدينة نصر',address:'عباس العقاد، مدينة نصر، القاهرة',phone:'01000064045',whatsapp:'01000064045',code:'nasr',is_active:true});
  db.dining_areas.push({id:sid(1301),branch_id:B2,name:'صالة مدينة نصر'});
  [1,2,3,4].forEach(n=>db.dining_tables.push({id:sid(1301+n),branch_id:B2,area_id:sid(1301),label:String(n),capacity:4,status:n===2?'occupied':'free'}));
  db.delivery_zones.push({id:sid(1306),branch_id:B2,name:'مدينة نصر (فرع عباس العقاد)',fee:20,min_order:100,eta_minutes:35,is_active:true});
  db.offers=[
    {id:sid(1311),tenant_id:T,branch_id:B,name:'خصم 20% على المشويات',description:'كل يوم من 2 لـ 6 العصر على قسم المشويات',discount_type:'percent',value:20,min_order:0,starts_at:null,ends_at:null,days_of_week:'0,1,2,3,4,5,6',start_time:'14:00',end_time:'18:00',is_active:true,sort_order:1,created_at:mins(60*24)},
    {id:sid(1312),tenant_id:T,branch_id:B,name:'بيتزا + بطاطس مجانًا',description:'اشتري أي بيتزا وخد بطاطس محمرة مجانًا',discount_type:'buy_x_get_y',value:0,min_order:0,starts_at:null,ends_at:null,days_of_week:'',start_time:null,end_time:null,is_active:true,sort_order:2,created_at:mins(60*24)},
    {id:sid(1313),tenant_id:T,branch_id:B,name:'توصيل مجاني فوق 300',description:'طلبات الدليفري فوق 300 ج.م توصيلها مجاني',discount_type:'free_delivery',value:0,min_order:300,starts_at:null,ends_at:null,days_of_week:'',start_time:null,end_time:null,is_active:true,sort_order:3,created_at:mins(60*24)}];
  db.offer_items=[
    {id:sid(1321),offer_id:sid(1311),item_id:null,category_id:C(0),qty_required:1,is_free:false},
    {id:sid(1322),offer_id:sid(1312),item_id:null,category_id:C(1),qty_required:1,is_free:false},
    {id:sid(1323),offer_id:sid(1312),item_id:I(9),category_id:null,qty_required:1,is_free:true}];
  db.combos=[
    {id:sid(1331),tenant_id:T,branch_id:B,name:'كومبو عائلي',description:'فرخة كاملة + 2 بطاطس كبيرة + 4 كوكاكولا',price:520,station:'grill',is_active:true,sort_order:1,created_at:mins(60*24)},
    {id:sid(1332),tenant_id:T,branch_id:B,name:'كومبو برجر سفرة',description:'برجر كلاسيك + بطاطس + ليمون بالنعناع',price:240,station:'grill',is_active:true,sort_order:2,created_at:mins(60*24)}];
  db.combo_items=[
    {id:sid(1341),combo_id:sid(1331),item_id:I(0),variant_name:'فرخة كاملة',qty:1,price_delta:0},
    {id:sid(1342),combo_id:sid(1331),item_id:I(9),variant_name:'كبيرة',qty:2,price_delta:0},
    {id:sid(1343),combo_id:sid(1331),item_id:I(15),variant_name:'',qty:4,price_delta:0},
    {id:sid(1344),combo_id:sid(1332),item_id:I(6),variant_name:'',qty:1,price_delta:0},
    {id:sid(1345),combo_id:sid(1332),item_id:I(9),variant_name:'صغيرة',qty:1,price_delta:0},
    {id:sid(1346),combo_id:sid(1332),item_id:I(14),variant_name:'',qty:1,price_delta:0}];
  db.bill_splits=[
    {id:sid(1351),tenant_id:T,branch_id:B,order_id:sid(2006),label:'نصيب أحمد',amount:200,paid_amount:200,status:'paid',split_type:'amount',items:[],created_by:sid(12),created_at:mins(40),paid_at:mins(38)},
    {id:sid(1352),tenant_id:T,branch_id:B,order_id:sid(2006),label:'نصيب سارة',amount:200,paid_amount:0,status:'open',split_type:'amount',items:[],created_by:sid(12),created_at:mins(40),paid_at:null}];
  db.table_transfers=[{id:sid(1361),tenant_id:T,branch_id:B,order_id:sid(2007),from_table_id:sid(615),to_table_id:sid(616),
    transfer_type:'move',merged_order_id:null,note:'العميل طلب يقعد جنب الشباك',user_id:sid(13),created_at:mins(30)}];
  db.customer_reviews=[
    {id:sid(1371),tenant_id:T,branch_id:B,customer_id:sid(801),order_id:sid(2002),customer_name:'أحمد محمود',customer_phone:'01098765432',rating:5,comment:'البرجر تحفة والتوصيل سريع',status:'approved',reply:'شكرًا يا أحمد ❤️',created_at:mins(220)},
    {id:sid(1372),tenant_id:T,branch_id:B,customer_id:null,order_id:sid(2003),customer_name:'عميل تيك أواي',customer_phone:'',rating:4,comment:'البيتزا حلوة بس اتأخرت شوية',status:'pending',reply:'',created_at:mins(180)},
    {id:sid(1373),tenant_id:T,branch_id:B,customer_id:sid(804),order_id:sid(2008),customer_name:'منى حسن',customer_phone:'01533334444',rating:5,comment:'أول مرة أطلب ومش آخر مرة',status:'approved',reply:'',created_at:mins(10)}];
  db.whatsapp_campaigns=[{id:sid(1381),tenant_id:T,branch_id:B,name:'عرض نهاية الأسبوع',
    message:'أهلًا {name} 👋 خصم 20% على المشويات النهاردة من 2 لـ 6 في مطعم سفرة. اطلب من هنا: {link}',
    audience:'all',status:'draft',scheduled_at:null,sent_count:0,created_by:sid(11),created_at:mins(60)}];
  db.campaign_recipients=db.customers.map((c,i)=>({id:sid(1391+i),campaign_id:sid(1381),customer_id:c.id,phone:c.phone,status:'queued',sent_at:null,error:''}));
  db.integration_settings=[
    {id:sid(1401),tenant_id:T,branch_id:B,provider:'talabat',is_enabled:false,settings:{restaurant_id:'',auto_accept:false},last_sync_at:null,status:'not_connected',created_at:mins(60*24),updated_at:mins(60*24)},
    {id:sid(1402),tenant_id:T,branch_id:B,provider:'elmenus',is_enabled:false,settings:{restaurant_id:'',auto_accept:false},last_sync_at:null,status:'not_connected',created_at:mins(60*24),updated_at:mins(60*24)},
    {id:sid(1403),tenant_id:T,branch_id:B,provider:'whatsapp_business',is_enabled:false,settings:{phone_number_id:'',display_number:''},last_sync_at:null,status:'not_connected',created_at:mins(60*24),updated_at:mins(60*24)},
    {id:sid(1404),tenant_id:T,branch_id:B,provider:'silent_print',is_enabled:false,settings:{printer_name:'طابعة الكاشير',kitchen_printer:'طابعة المطبخ',copies:1},last_sync_at:null,status:'local_only',created_at:mins(60*24),updated_at:mins(60*24)}];
  db.branch_item_prices=[
    {id:sid(1411),branch_id:B2,item_id:I(6),price:175,is_available:true},
    {id:sid(1412),branch_id:B2,item_id:I(3),price:160,is_available:true},
    {id:sid(1413),branch_id:B2,item_id:I(5),price:310,is_available:false}];
  db.ingredient_batches=[
    {id:sid(1421),tenant_id:T,branch_id:B,ingredient_id:sid(900),supplier_id:sid(971),batch_code:'MEAT-2601',qty_remaining:18,unit_cost:420,expiry_date:new Date(Date.now()+3*86400000).toISOString().slice(0,10),received_at:mins(60*26)},
    {id:sid(1422),tenant_id:T,branch_id:B,ingredient_id:sid(902),supplier_id:sid(973),batch_code:'MOZ-114',qty_remaining:5,unit_cost:320,expiry_date:new Date(Date.now()+86400000).toISOString().slice(0,10),received_at:mins(60*30)},
    {id:sid(1423),tenant_id:T,branch_id:B,ingredient_id:sid(905),supplier_id:sid(972),batch_code:'TOM-77',qty_remaining:4,unit_cost:22,expiry_date:todayStr(),received_at:mins(60*12)}];
  db.print_jobs=[{id:sid(1431),tenant_id:T,branch_id:B,order_id:sid(2006),job_type:'kitchen',printer_name:'طابعة المطبخ',
    status:'queued',payload:{order_number:1006},attempts:0,created_at:mins(42),printed_at:null,error:''}];
  db.tenant_members=[];
  db.customer_favorites=[
    {id:sid(1441),tenant_id:T,customer_id:sid(801),item_id:I(6),created_at:mins(60*24)},
    {id:sid(1442),tenant_id:T,customer_id:sid(801),item_id:I(9),created_at:mins(60*24)}];
  /* ---- دفعة v2026-12-31.2 phase4 تجريبي ---- */
  if(db.payments[0]) db.payments[0].tip_amount=20;
  db.order_status_history=[
    {id:sid(1501),tenant_id:T,branch_id:B,order_id:sid(2006),from_status:'new',to_status:'accepted',note:'قبول من الكاشير',user_id:sid(12),created_at:mins(40)},
    {id:sid(1502),tenant_id:T,branch_id:B,order_id:sid(2006),from_status:'accepted',to_status:'preparing',note:'بدأ التحضير في المطبخ',user_id:sid(14),created_at:mins(38)},
    {id:sid(1503),tenant_id:T,branch_id:B,order_id:sid(2008),from_status:null,to_status:'new',note:'طلب أونلاين جديد — مستني القبول',user_id:null,created_at:mins(16)},
    {id:sid(1504),tenant_id:T,branch_id:B,order_id:sid(2010),from_status:'ready',to_status:'out_for_delivery',note:'خرج مع الطيار يوسف',user_id:sid(12),created_at:mins(20)}];
  db.discounts_applied=[
    {id:sid(1511),tenant_id:T,branch_id:B,order_id:sid(2002),source:'coupon',code:'WELCOME10',reason:'كوبون ترحيبي',amount:30,user_id:sid(12),created_at:mins(240)},
    {id:sid(1512),tenant_id:T,branch_id:B,order_id:sid(2006),source:'manual',code:'',reason:'خصم عميل دائم',amount:25,user_id:sid(11),created_at:mins(42)}];
  db.customer_credit_ledger=[
    {id:sid(1521),tenant_id:T,branch_id:B,customer_id:sid(802),order_id:null,type:'charge',amount:250,balance_after:250,method:'credit',note:'طلب آجل — سارة علي',user_id:sid(12),created_at:mins(60*24)},
    {id:sid(1522),tenant_id:T,branch_id:B,customer_id:sid(803),order_id:null,type:'charge',amount:1900,balance_after:1900,method:'credit',note:'طلبات شركة النور خلال الشهر',user_id:sid(12),created_at:mins(60*48)},
    {id:sid(1523),tenant_id:T,branch_id:B,customer_id:sid(803),order_id:null,type:'payment',amount:-500,balance_after:1400,method:'bank_transfer',note:'سداد جزئي بتحويل بنكي',user_id:sid(11),created_at:mins(60*20)}];
  db.driver_settlements=[
    {id:sid(1531),tenant_id:T,branch_id:B,driver_id:sid(711),shift_id:sid(1021),amount_expected:491,amount_settled:491,difference:0,note:'تسوية طلب #1004 كاملة',created_by:sid(12),created_at:mins(120)},
    {id:sid(1532),tenant_id:T,branch_id:B,driver_id:sid(712),shift_id:sid(1021),amount_expected:300,amount_settled:280,difference:-20,note:'باقي 20 ج.م هيسلمها مع التسوية الجاية',created_by:sid(12),created_at:mins(60)}];
  db.notifications=[
    {id:sid(1541),tenant_id:T,branch_id:B,type:'online_order',title:'طلب أونلاين جديد #1008',body:'منى حسن — مستني القبول من صفحة طلبات أونلاين',order_id:sid(2008),is_read:false,created_at:mins(16)},
    {id:sid(1542),tenant_id:T,branch_id:B,type:'low_stock',title:'مخزون منخفض: جبنة موزاريلا',body:'الباقي أقل من حد التنبيه — راجع المخزون',order_id:null,is_read:false,created_at:mins(90)},
    {id:sid(1543),tenant_id:T,branch_id:B,type:'settlement',title:'تسوية طيار ناقصة',body:'يوسف الطيار سلّم 280 من 300 ج.م',order_id:null,is_read:true,created_at:mins(55)}];
  /* ---- دفعة v2026-12-31.4 phase5 تجريبي: فواتير ومدفوعات موردين وطرق دفع ---- */
  db.supplier_payment_methods=[
    {id:sid(1601),tenant_id:T,branch_id:B,code:'cash',name:'نقدي',sort_order:1,is_active:true,created_at:mins(60*24)},
    {id:sid(1602),tenant_id:T,branch_id:B,code:'bank_transfer',name:'تحويل بنكي',sort_order:2,is_active:true,created_at:mins(60*24)},
    {id:sid(1603),tenant_id:T,branch_id:B,code:'cheque',name:'شيك',sort_order:3,is_active:true,created_at:mins(60*24)}];
  db.customer_payment_methods=[
    ['cash','كاش',1,1,0],['instapay','انستاباي',2,0,0],['wallet','محفظة',3,0,0],
    ['card_terminal','ماكينة كارت خارجية',4,0,0],['bank_transfer','تحويل بنكي',5,0,0],
    ['credit','آجل',6,0,1],['aggregator','مجمع عند التطبيق',7,0,0]
  ].map((m,i)=>({id:sid(1611+i),tenant_id:T,branch_id:B,code:m[0],name:m[1],sort_order:m[2],
    is_cash:!!m[3],is_credit:!!m[4],is_active:true,created_at:mins(60*24)}));
  db.supplier_invoices=[
    {id:sid(1621),tenant_id:T,branch_id:B,supplier_id:sid(971),po_id:sid(981),invoice_number:'PO-1',source:'purchase_order',total:8400,invoice_date:todayStr(),notes:'فاتورة تلقائية من استلام أمر شراء PO-1',created_at:mins(60*26)},
    {id:sid(1622),tenant_id:T,branch_id:B,supplier_id:sid(972),po_id:null,invoice_number:'4521',source:'manual',total:850,invoice_date:todayStr(),notes:'خضار اليوم (يدوية)',created_at:mins(60*5)},
    {id:sid(1623),tenant_id:T,branch_id:B,supplier_id:sid(973),po_id:null,invoice_number:'778',source:'manual',total:1200,invoice_date:todayStr(),notes:'أجبان وألبان',created_at:mins(60*30)}];
  db.supplier_payments=[
    {id:sid(1631),tenant_id:T,branch_id:B,supplier_id:sid(971),po_id:null,invoice_id:sid(1621),method_id:sid(1602),method_name:'تحويل بنكي',amount:5200,payment_date:todayStr(),notes:'سداد جزئي من فاتورة اللحوم',created_at:mins(60*20)},
    {id:sid(1632),tenant_id:T,branch_id:B,supplier_id:sid(973),po_id:null,invoice_id:sid(1623),method_id:sid(1601),method_name:'نقدي',amount:1200,payment_date:todayStr(),notes:'سداد كامل',created_at:mins(60*28)}];
  db.supplier_invoices.forEach((inv,i)=>{ inv.doc_number=i+1; });
  db.numbering_counters=[
    ['dine_in','صالة-',3],['takeaway','تيك-',2],['pickup','استلام-',0],['delivery','دليفري-',5],
    ['sales_invoice','مبيعات-',11],['purchase_invoice','مشتريات-',3],['refund','مرتجع-',1],['shift','وردية-',1]
  ].map((c,i)=>({id:sid(1701+i),tenant_id:T,branch_id:B,counter_key:c[0],prefix:c[1],start_number:1,last_number:c[2],created_at:mins(60*24)}));
  delete db._typeCounts;
  return db;
}

/* ---------- طبقة البيانات: Supabase REST أو محلي ---------- */
let DB = null;
let MODE = 'demo'; /* demo | live */
let session = null;
try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch(e){ session = null; }
const hasKey = () => CFG.supabaseAnonKey && CFG.supabaseAnonKey !== '__ANON_KEY__' && CFG.supabaseUrl;
/* حالة الاتصال لأيقونة السحابة: online أخضر / offline أحمر / local رمادي */
let connState = 'local';
const CONN_TITLE = {online:'متصل بالسيرفر — البيانات بتتحفظ على السيرفر', offline:'مش متصل بالسيرفر — البيانات محفوظة محليًا لحد ما الاتصال يرجع', local:'شغال محلي — وضع تجريبي من غير سيرفر'};
function setConn(state){
  connState = state;
  const el = document.getElementById('cloud-ic');
  if(el){ el.className = 'cloud-ic ' + state; el.title = CONN_TITLE[state]; el.setAttribute('aria-label', CONN_TITLE[state]); }
}
window.addEventListener('offline', ()=>{ if(MODE==='live' || hasKey()) setConn('offline'); });
window.addEventListener('online', ()=>{ if(MODE==='live') setConn('online'); });
const clockStr = () => { const d=new Date(); return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')+':'+String(d.getSeconds()).padStart(2,'0'); };
setInterval(()=>{ const c=document.getElementById('top-clock'); if(c) c.textContent=clockStr();
  const dt=document.getElementById('top-date'); if(dt) dt.textContent=todayStr(); }, 1000);
/* دخول حقيقي Supabase Auth (اختياري لحد ما محمد ينشئ حسابات Auth ويربطها في tenant_members):
   لو فيه JWT محفوظ بنستخدمه بدل anon، فسياسات RLS الحقيقية تشتغل فور تفعيلها من غير تعديل كود. */
const AUTH_KEY='restaurant_auth_v1';
let authSession=null;
try{ authSession=JSON.parse(localStorage.getItem(AUTH_KEY)||'null'); }catch(e){ authSession=null; }
const authToken=()=>authSession&&authSession.access_token&&(!authSession.expires_at||authSession.expires_at*1000>Date.now())?authSession.access_token:null;
function sbHeaders(extra){
  return Object.assign({'apikey':CFG.supabaseAnonKey,'Authorization':'Bearer '+(authToken()||CFG.supabaseAnonKey),'Content-Type':'application/json'}, extra||{});
}
async function supabaseAuthLogin(email,password){
  const r=await fetch(CFG.supabaseUrl.replace(/\/$/,'')+'/auth/v1/token?grant_type=password',{method:'POST',
    headers:{apikey:CFG.supabaseAnonKey,'Content-Type':'application/json'},
    body:JSON.stringify({email:email,password:password})});
  if(!r.ok) throw new Error('auth '+r.status);
  const d=await r.json();
  authSession={access_token:d.access_token,refresh_token:d.refresh_token,expires_at:d.expires_at,
    user_id:d.user&&d.user.id,email:d.user&&d.user.email};
  try{ localStorage.setItem(AUTH_KEY,JSON.stringify(authSession)); }catch(e){}
  return authSession;
}
function supabaseAuthLogout(){ authSession=null; try{ localStorage.removeItem(AUTH_KEY); }catch(e){} }
async function sbFetch(path, opts){
  opts = Object.assign({}, opts || {});
  const timeoutMs = opts.timeoutMs || 12000; delete opts.timeoutMs;
  let res;
  const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const timer = ctrl ? setTimeout(()=>ctrl.abort(), timeoutMs) : null;
  try{ res = await fetch(CFG.supabaseUrl.replace(/\/$/,'') + '/rest/v1/' + path,
    ctrl ? Object.assign({}, opts, {signal:ctrl.signal}) : opts); }
  catch(e){ if(timer) clearTimeout(timer); if(MODE==='live') setConn('offline'); throw e; }
  if(timer) clearTimeout(timer);
  if(!res.ok){ if(MODE==='live' && res.status>=500) setConn('offline');
    const err = new Error('Supabase ' + res.status); err.status = res.status;
    try{ const t = await res.text(); err.body = t;
      const j = JSON.parse(t); err.code = j.code || '';
      err.message = (j.code?j.code+' ':'') + (j.message || err.message) +
        (j.details ? ' | ' + j.details : '') + (j.hint ? ' | ' + j.hint : '');
    }catch(e){}
    throw err; }
  if(MODE==='live') setConn('online');
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}
const CACHE_META_KEY = 'restaurant_db_meta_v1';
function readCache(){
  try{
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if(!cached || !Array.isArray(cached.tenants) || !cached.tenants.length || !Array.isArray(cached.orders)) return null;
    let meta = null;
    try{ meta = JSON.parse(localStorage.getItem(CACHE_META_KEY) || 'null'); }catch(e){}
    /* كاش قديم من غير meta: بيانات الـ seed المحلية معروفة بمعرف المطعم sid(1) */
    const mode = meta && meta.mode ? meta.mode
      : (cached.tenants[0].id === sid(1) ? 'demo' : 'live');
    return {db:cached, mode:mode};
  }catch(e){ return null; }
}
function normalizeDB(db){
  TABLES.forEach(t=>{ if(!Array.isArray(db[t])) db[t]=[]; });
  (db.payments||[]).forEach(pay=>{
    const ref = String(pay.reference || '');
    if(ref.startsWith('pay:')){
      pay.method = ref.slice(4).split(';')[0];
      const m = ref.match(/;tip:([0-9.]+)/);
      if(m && pay.tip_amount==null) pay.tip_amount = num(m[1]);
    }
    if(pay.tip_amount==null) pay.tip_amount = 0;
  });
  return db;
}
/* جلب كل الجداول من السيرفر — بيرجع null لو السيرفر مش متاح، من غير ما يلمس DB الحالي */
async function fetchServerDB(){
  const db = {}; TABLES.forEach(t=>db[t]=[]);
  const missing = new Set();
  const results = await Promise.all(TABLES.map(async t=>{
    try{ return {t:t, rows: await sbFetch(t + '?select=*&limit=1000', {headers:sbHeaders()}) || []}; }
    catch(e){ return {t:t, err:e}; }
  }));
  for(const r of results){
    if(r.err){
      if(!OPTIONAL_TABLES.includes(r.t)) throw r.err;
      missing.add(r.t); db[r.t]=[];
    } else db[r.t] = r.rows;
  }
  if(!db.tenants.length || !db.app_users.length) throw new Error('empty');
  return {db:normalizeDB(db), missing:missing};
}
/* دمج بيانات السيرفر مع المحلي: الجداول الاختيارية الناقصة على السيرفر تفضل محلية،
   ولو جدول اختياري ظهر فاضي على السيرفر وعندنا بياناته محليًا نرفعها،
   وحقول الطلب المحلية (حالة خصم المخزون/سبب الخصم) ما تضيعش */
function mergeServerDB(server, missing){
  const db = server;
  const prev = DB;
  if(prev){
    OPTIONAL_TABLES.forEach(t=>{
      const rows = Array.isArray(prev[t]) ? prev[t] : [];
      if(!rows.length) return;
      if(missing.has(t)){ db[t]=rows; return; }
      if(!db[t].length){
        const tid = db.tenants[0] && db.tenants[0].id;
        const ok = rows.every(r=>!r.tenant_id || r.tenant_id===tid);
        if(ok){ db[t]=rows; rows.forEach(r=>enqueueSync({table:t,method:'POST',path:t,body:serverRow(t,r)})); }
      }
    });
    const localFields = ['stock_state','stock_restored','discount_reason','tip_amount'];
    (db.orders||[]).forEach(o=>{
      const old = (prev.orders||[]).find(x=>x.id===o.id);
      if(old) localFields.forEach(k=>{ if(o[k]==null && old[k]!=null) o[k]=old[k]; });
    });
  }
  SERVER_MISSING.clear();
  missing.forEach(t=>SERVER_MISSING.add(t));
  /* عمود كان ناقص واتنفذ SQL بتاعه: نشيله من قائمة الناقص عشان بياناته ما تتشالش */
  let mcChanged=false;
  Array.from(MISSING_COLS).forEach(k=>{
    const i=k.indexOf('.'); if(i<0) return;
    const tbl=k.slice(0,i), col=k.slice(i+1);
    if((db[tbl]||[]).some(r=>r && col in r)){ MISSING_COLS.delete(k); mcChanged=true; }
  });
  if(mcChanged){ try{ localStorage.setItem('restaurant_missing_cols_v1', JSON.stringify(Array.from(MISSING_COLS))); }catch(e){} }
  return db;
}
async function detectExtSql(db){
  try{
    if(db.coupons.length && 'max_uses' in db.coupons[0]) EXT_SQL = true;
    else { await sbFetch('coupons?select=max_uses&limit=1', {headers:sbHeaders()}); EXT_SQL = true; }
  }catch(e){ EXT_SQL = false; }
}
let backgroundRefreshing = false, pendingServerSwap = null;
async function backgroundRefresh(){
  if(MODE!=='live' || !hasKey() || backgroundRefreshing) return;
  backgroundRefreshing = true;
  try{
    const {db, missing} = await fetchServerDB();
    await detectExtSql(db);
    pendingServerSwap = {db:db, missing:missing};
    tryApplyServerSwap();
  }catch(e){
    /* فشل التحديث: نفضل على الكاش زي ما هو — ممنوع نقلب demo أو نزرع seed فوق كاش live */
    setConn('offline');
  }
  backgroundRefreshing = false;
}
function swapSafe(){
  if(!pendingServerSwap) return false;
  if($('#modal-root') && $('#modal-root').innerHTML.trim()) return false;
  if(typeof cart !== 'undefined' && cart && cart.lines && cart.lines.length) return false;
  if(outbox.length) return false; /* تعديلات محلية لسه ما وصلتش السيرفر */
  const ae = document.activeElement;
  if(ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName) && ae.closest && ae.closest('#content')) return false;
  return true;
}
function tryApplyServerSwap(){
  if(!swapSafe()) return false;
  const {db, missing} = pendingServerSwap;
  pendingServerSwap = null;
  DB = mergeServerDB(db, missing);
  MODE = 'live';
  fillPhase3Demo(); fillPhase4Demo(); fillPhase5Demo();
  cacheDB(); setConn('online');
  if(session) render();
  return true;
}
async function loadData(){
  if(hasKey()){
    const cached = readCache();
    if(cached && cached.mode==='live'){
      /* رسم فوري من الكاش المحلي، والتحديث من السيرفر في الخلفية */
      DB = normalizeDB(cached.db); MODE = 'live';
      connState = navigator.onLine===false ? 'offline' : 'online';
      EXT_SQL = true;
      setTimeout(()=>backgroundRefresh(), 50);
      return;
    }
    try{
      const {db, missing} = await fetchServerDB();
      MODE = 'live'; connState = navigator.onLine===false ? 'offline' : 'online';
      DB = mergeServerDB(db, missing);
      await detectExtSql(DB);
      fillPhase3Demo(); fillPhase4Demo(); fillPhase5Demo();
      cacheDB(); return;
    }catch(e){ connState = 'offline'; }
  }
  MODE = 'demo';
  if(!hasKey()) connState = 'local';
  EXT_SQL = true;
  const cached = readCache();
  DB = cached ? normalizeDB(cached.db) : seedDB();
  TABLES.forEach(t=>{ if(!Array.isArray(DB[t])) DB[t]=[]; });
  if(MODE==='demo'){
    const fresh = seedDB();
    OPTIONAL_TABLES.forEach(t=>{ if(!DB[t].length && fresh[t] && fresh[t].length) DB[t]=fresh[t]; });
    if(DB.branches.length<2 && fresh.branches.length>1){
      fresh.branches.slice(1).forEach(b=>{ if(!DB.branches.some(x=>x.id===b.id)) DB.branches.push(b); });
      ['dining_areas','dining_tables','delivery_zones'].forEach(t=>fresh[t].forEach(r=>{
        if(r.branch_id!==fresh.branches[0].id && !DB[t].some(x=>x.id===r.id)) DB[t].push(r); }));
    }
  }
  try{
    const pending = JSON.parse(localStorage.getItem('restaurant_online_pending_v1') || '[]');
    let merged = false;
    pending.forEach(p=>{
      if(p.order && !DB.orders.some(o=>o.id===p.order.id)){
        DB.orders.push(p.order);
        (p.items||[]).forEach(i=>DB.order_items.push(i));
        merged = true;
      }
    });
    if(merged) localStorage.removeItem('restaurant_online_pending_v1');
  }catch(e){}
  cacheDB();
}
/* قبل تنفيذ SQL phase3 على السيرفر: بيانات تجريبية محلية للجداول الجديدة مربوطة ببيانات السيرفر الحقيقية */
function fillPhase3Demo(){
  if(!SERVER_MISSING.size || (DB.offers||[]).length) return;
  const T=(DB.tenants[0]||{}).id, B=(DB.branches[0]||{}).id;
  if(!T||!B) return;
  const itemBy=n=>DB.menu_items.find(i=>i.name.includes(n));
  const catBy=n=>DB.categories.find(c=>c.name.includes(n));
  const pizzaCat=catBy('بيتزا'), grillCat=catBy('مشويات');
  const fries=itemBy('بطاطس'), burger=itemBy('برجر سفرة')||itemBy('برجر'), chicken=itemBy('فراخ مشوية');
  const cola=itemBy('كوكاكولا'), lemonade=itemBy('ليمون');
  const mk=(t,row)=>{ if(SERVER_MISSING.has(t)) DB[t].push(Object.assign({id:uid()},row)); };
  const o1=uid(),o2=uid(),o3=uid();
  mk('offers',{id:o1,tenant_id:T,branch_id:B,name:'خصم 20% على المشويات',description:'كل يوم من 2 لـ 6 العصر على قسم المشويات',discount_type:'percent',value:20,min_order:0,days_of_week:'0,1,2,3,4,5,6',start_time:'14:00',end_time:'18:00',is_active:true,sort_order:1,created_at:nowISO()});
  mk('offers',{id:o2,tenant_id:T,branch_id:B,name:'بيتزا + بطاطس مجانًا',description:'اشتري أي بيتزا وخد بطاطس محمرة مجانًا',discount_type:'buy_x_get_y',value:0,min_order:0,is_active:true,sort_order:2,created_at:nowISO()});
  mk('offers',{id:o3,tenant_id:T,branch_id:B,name:'توصيل مجاني فوق 300',description:'طلبات الدليفري فوق 300 ج.م توصيلها مجاني',discount_type:'free_delivery',value:0,min_order:300,is_active:true,sort_order:3,created_at:nowISO()});
  if(grillCat) mk('offer_items',{offer_id:o1,item_id:null,category_id:grillCat.id,qty_required:1,is_free:false});
  if(pizzaCat) mk('offer_items',{offer_id:o2,item_id:null,category_id:pizzaCat.id,qty_required:1,is_free:false});
  if(fries) mk('offer_items',{offer_id:o2,item_id:fries.id,category_id:null,qty_required:1,is_free:true});
  const c1=uid(),c2=uid();
  mk('combos',{id:c1,tenant_id:T,branch_id:B,name:'كومبو عائلي',description:'فرخة كاملة + 2 بطاطس كبيرة + 4 كوكاكولا',price:520,station:'grill',is_active:true,sort_order:1,created_at:nowISO()});
  mk('combos',{id:c2,tenant_id:T,branch_id:B,name:'كومبو برجر سفرة',description:'برجر كلاسيك + بطاطس + ليمون بالنعناع',price:240,station:'grill',is_active:true,sort_order:2,created_at:nowISO()});
  [[c1,chicken,1,'فرخة كاملة'],[c1,fries,2,'كبيرة'],[c1,cola,4,''],[c2,burger,1,''],[c2,fries,1,'صغيرة'],[c2,lemonade,1,'']]
    .forEach(x=>{ if(x[1]) mk('combo_items',{combo_id:x[0],item_id:x[1].id,variant_name:x[3],qty:x[2],price_delta:0}); });
  [['talabat','not_connected'],['elmenus','not_connected'],['whatsapp_business','not_connected'],['silent_print','local_only']]
    .forEach(x=>mk('integration_settings',{tenant_id:T,branch_id:B,provider:x[0],is_enabled:false,settings:{},status:x[1],created_at:nowISO(),updated_at:nowISO()}));
  mk('customer_reviews',{tenant_id:T,branch_id:B,customer_id:null,order_id:null,customer_name:'أحمد محمود',customer_phone:'01098765432',rating:5,comment:'البرجر تحفة والتوصيل سريع',status:'approved',reply:'شكرًا يا أحمد ❤️',created_at:nowISO()});
  mk('customer_reviews',{tenant_id:T,branch_id:B,customer_id:null,order_id:null,customer_name:'منى حسن',customer_phone:'01533334444',rating:5,comment:'أول مرة أطلب ومش آخر مرة',status:'approved',reply:'',created_at:nowISO()});
  const camp=uid();
  mk('whatsapp_campaigns',{id:camp,tenant_id:T,branch_id:B,name:'عرض نهاية الأسبوع',
    message:'أهلًا {name} 👋 خصم 20% على المشويات النهاردة من 2 لـ 6. اطلب من هنا: {link}',
    audience:'all',status:'draft',sent_count:0,created_at:nowISO()});
  DB.customers.filter(c=>c.phone).forEach(c=>mk('campaign_recipients',{campaign_id:camp,customer_id:c.id,phone:c.phone,status:'queued'}));
  DB.ingredients.slice(0,3).forEach((g,i)=>mk('ingredient_batches',{tenant_id:T,branch_id:B,ingredient_id:g.id,
    supplier_id:null,batch_code:'BATCH-'+(i+1),qty_remaining:Math.max(1,Math.round(num(g.stock_qty)/2)),
    unit_cost:num(g.cost_per_unit),expiry_date:new Date(Date.now()+(i+1)*86400000).toISOString().slice(0,10),received_at:nowISO()}));
}
/* قبل تنفيذ SQL phase4: بيانات تجريبية محلية للجداول الجديدة مربوطة ببيانات السيرفر */
function fillPhase4Demo(){
  if(!PHASE4_TABLES.some(t=>SERVER_MISSING.has(t))) return;
  if((DB.notifications||[]).length || (DB.order_status_history||[]).length) return;
  const T=(DB.tenants[0]||{}).id, B=(DB.branches[0]||{}).id;
  if(!T||!B) return;
  const mk=(t,row)=>{ if(SERVER_MISSING.has(t)) DB[t].push(Object.assign({id:uid()},row)); };
  const anyOrder=DB.orders.find(o=>o.status!=='cancelled') || DB.orders[0];
  const cust=DB.customers.find(c=>num(c.credit_balance)>0) || DB.customers[0];
  const drv=DB.drivers[0];
  if(anyOrder){
    mk('order_status_history',{tenant_id:T,branch_id:B,order_id:anyOrder.id,from_status:'new',to_status:anyOrder.status,
      note:'سجل حالة تجريبي — هيتسجل تلقائيًا مع كل تغيير حالة',user_id:session?session.user_id:null,created_at:nowISO()});
    mk('discounts_applied',{tenant_id:T,branch_id:B,order_id:anyOrder.id,source:'manual',code:'',
      reason:'خصم عميل دائم (تجريبي)',amount:25,user_id:session?session.user_id:null,created_at:nowISO()});
    mk('notifications',{tenant_id:T,branch_id:B,type:'online_order',title:'طلب أونلاين جديد '+orderLabel(anyOrder),
      body:'إشعار داخلي تجريبي — الطلبات الجديدة هتظهر هنا مع صوت تنبيه',order_id:anyOrder.id,is_read:false,created_at:nowISO()});
  }
  if(cust) mk('customer_credit_ledger',{tenant_id:T,branch_id:B,customer_id:cust.id,order_id:null,type:'charge',
    amount:num(cust.credit_balance)||250,balance_after:num(cust.credit_balance)||250,method:'credit',
    note:'رصيد آجل افتتاحي (تجريبي)',user_id:session?session.user_id:null,created_at:nowISO()});
  if(drv) mk('driver_settlements',{tenant_id:T,branch_id:B,driver_id:drv.id,shift_id:null,
    amount_expected:300,amount_settled:280,difference:-20,note:'تسوية تجريبية — باقي 20 ج.م',
    created_by:session?session.user_id:null,created_at:nowISO()});
}
/* قبل تنفيذ SQL phase5: طرق دفع افتراضية وفواتير سابقة مربوطة بالموردين الموجودين عشان الرصيد يفضل مظبوط */
function fillPhase5Demo(){
  if(!PHASE5_TABLES.some(t=>SERVER_MISSING.has(t))) return;
  if((DB.supplier_payment_methods||[]).length || (DB.customer_payment_methods||[]).length) return;
  const T=(DB.tenants[0]||{}).id, B=(DB.branches[0]||{}).id;
  if(!T||!B) return;
  const mk=(t,row)=>{ if(SERVER_MISSING.has(t)) DB[t].push(Object.assign({id:uid()},row)); };
  [['cash','نقدي'],['bank_transfer','تحويل بنكي'],['cheque','شيك']]
    .forEach((m,i)=>mk('supplier_payment_methods',{tenant_id:T,branch_id:B,code:m[0],name:m[1],
      sort_order:i+1,is_active:true,created_at:nowISO()}));
  [['cash','كاش',1,0],['instapay','انستاباي',0,0],['wallet','محفظة',0,0],
   ['card_terminal','ماكينة كارت خارجية',0,0],['bank_transfer','تحويل بنكي',0,0],
   ['credit','آجل',0,1],['aggregator','مجمع عند التطبيق',0,0]]
    .forEach((m,i)=>mk('customer_payment_methods',{tenant_id:T,branch_id:B,code:m[0],name:m[1],
      sort_order:i+1,is_cash:!!m[2],is_credit:!!m[3],is_active:true,created_at:nowISO()}));
  DB.suppliers.forEach(sup=>{
    if(sup.opening_balance==null) sup.opening_balance=0;
    const bal=num(sup.balance);
    if(bal>0 && !(DB.supplier_invoices||[]).some(i=>i.supplier_id===sup.id))
      mk('supplier_invoices',{tenant_id:T,branch_id:B,supplier_id:sup.id,po_id:null,
        invoice_number:'سابق',source:'manual',total:bal,invoice_date:todayStr(),
        notes:'رصيد مستحق سابق — اتسجل تلقائيًا قبل تفعيل كشف حساب الموردين',created_at:nowISO()});
  });
  DB.purchase_orders.forEach((po,i)=>{ if(!po.po_number) po.po_number=i+1; });
}
function cacheDB(){ try{ localStorage.setItem(CACHE_KEY, JSON.stringify(DB)); localStorage.setItem(CACHE_META_KEY, JSON.stringify({mode:MODE,saved_at:nowISO()})); }catch(e){} }
function persist(){
  cacheDB();
  if(MODE==='live') processOutbox();
}
/* ---------- مزامنة آمنة: outbox دائم محفوظ محليًا ---------- */
const OUTBOX_KEY = 'restaurant_outbox_v1';
let outbox = [];
try{ outbox = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); if(!Array.isArray(outbox)) outbox=[]; }catch(e){ outbox=[]; }
function saveOutbox(){ try{ localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox)); }catch(e){} updateOutboxBadge(); }
/* عمليات مستحيلة (خطأ دائم من السيرفر): بتتركن هنا برسالتها بدل ما تسد
   الطابور للأبد — تتشاف من شاشة السحابة وتتعاد أو تتشال يدويًا */
const DEAD_KEY = 'restaurant_outbox_dead_v1';
let deadOps = [];
try{ deadOps = JSON.parse(localStorage.getItem(DEAD_KEY) || '[]'); if(!Array.isArray(deadOps)) deadOps=[]; }catch(e){ deadOps=[]; }
function saveDead(){ try{ localStorage.setItem(DEAD_KEY, JSON.stringify(deadOps.slice(-50))); }catch(e){} }
function parkDead(op, e){
  deadOps.push(Object.assign({}, op, {dead_at:nowISO(),
    last_error:String((e && (e.message||e.body)) || e || '')}));
  saveDead();
}
/* عدّاد السحابة: أحمر بعدد العمليات المستنية (طلب محمد) بدل شارة نصية */
function updateOutboxBadge(){
  const el = document.getElementById('cloud-ic');
  if(!el) return;
  el.classList.toggle('pending', outbox.length>0);
  const cnt = el.querySelector('.cnt');
  if(cnt){ cnt.style.display = outbox.length ? '' : 'none'; cnt.textContent = outbox.length; }
  el.title = outbox.length
    ? outbox.length + ' عملية مستنية مزامنة — دوس على السحابة تشوفها'
    : CONN_TITLE[connState];
}
const phase4Ready = () => MODE!=='live' || !SERVER_MISSING.has('order_status_history');
/* تحويل الصف لشكل السيرفر: شيل الحقول المحلية، ولو phase4 لسه ما اتنفذش
   طرق الدفع الجديدة والبقشيش بيتسجلوا بمرجع واضح بدل ما الطلب يترفض */
const MISSING_COLS = new Set();
try{ (JSON.parse(localStorage.getItem('restaurant_missing_cols_v1')||'[]')||[]).forEach(k=>MISSING_COLS.add(k)); }catch(e){}
const payColsReady=()=> (DB.settings||[]).some(x=>'instapay_enabled' in x || 'wallet_enabled' in x) || (DB.orders||[]).some(x=>'pay_status' in x && x.pay_status!=null);
function serverRow(table, row){
  const o = {};
  Object.keys(row||{}).forEach(k=>{ if(k[0]!=='_') o[k]=row[k]; });
  if(table) MISSING_COLS.forEach(k=>{ if(k.startsWith(table + '.')) delete o[k.slice(table.length + 1)]; });
  if(table==='orders' && !payColsReady()){ delete o.pay_method; delete o.pay_status; delete o.pay_reference; delete o.pay_proof_url; delete o.pay_reject_reason; delete o.pay_confirmed_at; }
  if(table==='settings' && !payColsReady()){ delete o.instapay_enabled; delete o.wallet_enabled; }
  if(table==='orders' && !phase4Ready()){ delete o.discount_reason; delete o.tip_amount; delete o.stock_state; delete o.stock_restored;
    if(o.order_type==='pickup') o.order_type='takeaway'; }
  if(table==='stock_movements' && !phase4Ready()) delete o.order_id;
  if(SERVER_MISSING.has('numbering_counters')){
    if(table==='orders'){ delete o.type_number; delete o.invoice_number; }
    if(table==='menu_items') delete o.show_online;
    if(table==='coupons') delete o.channels;
    if(table==='refunds') delete o.refund_number;
    if(table==='shifts') delete o.shift_number;
    if(table==='supplier_invoices') delete o.doc_number;
  }
  if(!phase5Ready()){
    if(table==='suppliers') delete o.opening_balance;
    if(table==='purchase_orders'){ delete o.po_number; delete o.received_at; delete o.payment_type;
      delete o.supplier_invoice_id; if(o.status==='draft') o.status='pending'; }
    if(table==='purchase_order_items'){ delete o.expiry_date; delete o.received_qty; }
  }
  if(table==='payments' && !phase4Ready()){
    if(NEW_PAY_METHODS.includes(o.method)){
      o.reference = 'pay:' + o.method + (num(o.tip_amount)>0 ? ';tip:'+num(o.tip_amount) : '');
      o.method = 'wallet';
    } else if(num(o.tip_amount)>0 && !o.reference){
      o.reference = 'tip:' + num(o.tip_amount);
    }
    delete o.tip_amount;
  }
  return o;
}
const cleanRow = row => serverRow('', row);
function enqueueSync(op){
  if(MODE!=='live') return;
  if(op.table && SERVER_MISSING.has(op.table)) return;
  const rowId = (op.body && op.body.id) || ((op.path.match(/id=eq\.([^&]+)/)||[])[1] || '');
  /* دمج العمليات على نفس الصف عشان الـ outbox ما يكبرش على الفاضي */
  if(rowId){
    const idx = outbox.findIndex(x=>x.table===op.table &&
      (((x.body&&x.body.id)||((x.path.match(/id=eq\.([^&]+)/)||[])[1]||''))===rowId));
    if(idx>=0){
      const prev = outbox[idx];
      if(op.method==='DELETE' && prev.method==='POST'){ outbox.splice(idx,1); saveOutbox(); return; }
        /* ممنوع دمج PATCH في POST: حراس السيرفر بيرفضوا طلب جديد مدفوع
           أو بنود لطلب مكتمل — التعديل يروح عملية لوحده بعد الإضافة */
      if(op.method==='PATCH' && prev.method==='PATCH'){
        prev.body = Object.assign({}, prev.body, op.body); saveOutbox(); processOutbox(); return;
      }
      if(op.method==='DELETE' && prev.method==='PATCH'){ outbox.splice(idx,1); }
    }
  }
  outbox.push({id:uid(),table:op.table||'',method:op.method,path:op.path,body:op.body||null,
    created_at:nowISO(),tries:0});
  saveOutbox();
  processOutbox();
}
/* توافق مع الاستدعاءات القديمة اللي بتمرر دالة — اتحولت كلها لوصف عملية، ودي شبكة أمان */
function queueSync(fn){ if(MODE!=='live') return; Promise.resolve().then(fn).catch(()=>setConn('offline')); }
let outboxRunning = false, outboxRetryTimer = null;
/* أعمدة مش موجودة على السيرفر لسه (migration ما اتنفذش): نشيلها من العملية
   ونكمل، بدل ما عملية واحدة واقعة تسد الطابور كله والسحابة تحمر على طول */
function noteMissingCol(table, col){
  const k = table + '.' + col;
  if(!MISSING_COLS.has(k)){ MISSING_COLS.add(k);
    try{ localStorage.setItem('restaurant_missing_cols_v1', JSON.stringify(Array.from(MISSING_COLS))); }catch(e){} }
  outbox.forEach(o=>{ if(o.table===table && o.body) delete o.body[col]; });
  saveOutbox();
}
function missingColOf(e){
  const txt = String((e && (e.body || e.message)) || '');
  let m = txt.match(/column\s+"([a-z_0-9]+)"\s+of\s+relation/i)
       || txt.match(/Could not find the '([a-z_0-9]+)' column/i)
       || txt.match(/column\s+([a-z_0-9]+)\s+does not exist/i);
  return m ? m[1] : '';
}
const isSchemaError = e => e && (e.code==='PGRST204' || e.code==='42703' || e.code==='42P01' || e.status===400 || e.status===404);
const isFkError = e => e && (e.code==='23503' || e.code==='23502' || e.code==='23514' || e.code==='22P02');
async function processOutbox(){
  if(outboxRunning) return {sent:0, parked:0, left:outbox.length};
  if(MODE!=='live') return {sent:0, parked:0, left:outbox.length, demo:true};
  outboxRunning = true;
  let sent=0, parked=0, guard=0;
  try{
  while(outbox.length && guard++ < 500){
    const op = outbox[0];
    if(!op || !op.path){ outbox.shift(); saveOutbox(); continue; }
    /* عملية على جدول مش موجود على السيرفر: محلية بس، ما تسدش الطابور */
    if(op.table && SERVER_MISSING.has(op.table)){ outbox.shift(); saveOutbox(); continue; }
    /* العمليات القديمة الواقفة: نطبق عليها قواعد شكل السيرفر الحالية
       (شيل أعمدة الدفع والتوجلز والأعمدة الناقصة) قبل الإرسال بدل ما تترفض */
    if(op.body && op.table && typeof op.body==='object' && !Array.isArray(op.body)){
      try{ op.body = serverRow(op.table, op.body); }catch(e){}
      MISSING_COLS.forEach(k=>{
        if(k.startsWith(op.table + '.')) delete op.body[k.slice(op.table.length + 1)]; });
    }
    /* عملية قديمة مدموجة: طلب جديد بمدفوع > 0 بيرفضه حارس السيرفر —
       نبعت الإضافة بمدفوع صفر وبعدها تعديل بالمدفوع والحالة */
    if(op.method==='POST' && op.table==='orders' && op.body && num(op.body.paid)>0){
      const paidPatch={paid:op.body.paid};
      if(op.body.status) paidPatch.status=op.body.status;
      op.body=Object.assign({},op.body,{paid:0,status:'new'});
      outbox.splice(1,0,{id:uid(),table:'orders',method:'PATCH',
        path:'orders?id=eq.'+encodeURIComponent(op.body.id),body:paidPatch,
        created_at:nowISO(),tries:0});
      saveOutbox();
    }
    try{
      await sbFetch(op.path,{method:op.method,headers:sbHeaders({'Prefer':'return=minimal'}),
        body:op.body?JSON.stringify(op.body):undefined});
      outbox.shift(); sent++; saveOutbox(); setConn('online');
    }catch(e){
      if(e && e.status===409 && e.code==='23505'){ /* الصف وصل قبل كده */
        outbox.shift(); sent++; saveOutbox(); continue;
      }
      /* عمود مش موجود على السيرفر: نشيله من العملية دي وكل اللي زيها ونعيد */
      const col = missingColOf(e);
      if(col && op.table && op.body && col in op.body && isSchemaError(e)){
        noteMissingCol(op.table, col); continue;
      }
      /* جدول مش موجود: العملية محلية بس */
      if(e && (e.code==='42P01' || e.code==='PGRST205') && op.table){
        SERVER_MISSING.add(op.table);
        outbox.shift(); saveOutbox(); continue;
      }
      /* دفعة اتحسبت خلاص في مدفوع الطلب (إعادة بعد ما التعديل وصل):
         حارس السيرفر بيرفضها «تتجاوز المتبقي» للأبد — نتحقق ونشيلها */
      if(op.method==='POST' && op.table==='payments' && e && e.code==='42501' &&
         String(e.message||'').includes('يتجاوز المتبقي') && op.body && op.body.order_id){
        try{
          const ord=await sbFetch('orders?select=paid,total&id=eq.'+encodeURIComponent(op.body.order_id),{headers:sbHeaders()});
          const pays=await sbFetch('payments?select=amount&order_id=eq.'+encodeURIComponent(op.body.order_id),{headers:sbHeaders()});
          const paidSum=(pays||[]).reduce((s,x)=>s+num(x.amount),0);
          if(ord && ord[0] && num(ord[0].paid) >= paidSum + num(op.body.amount) - 0.01){
            outbox.shift(); sent++; saveOutbox(); continue;
          }
        }catch(_){}
      }
      op.tries = num(op.tries)+1;
      op.last_error = String((e && (e.message||e.body)) || e);
      saveOutbox();
      const permanent = e && e.status>=400 && e.status<500 && e.status!==429;
      if(permanent){
        /* خطأ دائم (RLS/FK/قيد/بيانات): العملية دي عمرها ما هتوصل بشكلها
           الحالي — نجرّب مرتين كمان (يمكن عملية قبلها توصل وتصلحها)،
           وبعدين تتركن في قائمة الواقفة برسالتها والطابور يكمل */
        if(op.tries >= 3 || outbox.length===1){
          parkDead(outbox.shift(), e); parked++; saveOutbox(); continue;
        }
        outbox.push(outbox.shift()); saveOutbox(); continue;
      }
      /* نت مقطوع أو خطأ سيرفر مؤقت: نقف ونحاول بعد شوية */
      if(!e || !e.status || e.status>=500) setConn('offline');
      clearTimeout(outboxRetryTimer);
      outboxRetryTimer = setTimeout(()=>processOutbox(), 30000);
      break;
    }
  }
  }finally{ outboxRunning = false; }
  updateOutboxBadge();
  if(!outbox.length){ setConn('online'); tryApplyServerSwap(); }
  if(parked) toast(parked + ' عملية ما وصلتش واتركّنت — دوس على السحابة تشوفها', true);
  return {sent:sent, parked:parked, left:outbox.length};
}
window.addEventListener('online', ()=>{ processOutbox(); backgroundRefresh(); });
/* شاشة العمليات المستنية مزامنة — دوسة السحابة (طلب محمد) */
const OP_TABLE_AR = {orders:'طلبات',order_items:'أصناف طلبات',payments:'مدفوعات',settings:'إعدادات',
  customers:'عملاء',customer_complaints:'شكاوى عملاء',menu_items:'أصناف منيو',shifts:'ورديات',
  audit_logs:'سجل تدقيق',stock_movements:'حركات مخزون',ingredients:'مكونات',suppliers:'موردين',
  purchase_orders:'أوامر شراء',notifications:'إشعارات',dining_tables:'ترابيزات'};
const OP_METHOD_AR = {POST:'إضافة',PATCH:'تعديل',DELETE:'حذف'};
function opLine(o){
  const when = o.created_at ? fmtDT(o.created_at) : '';
  const err = o.last_error ? '<div class="small" style="color:var(--red);word-break:break-word">'+esc(String(o.last_error))+'</div>' : '';
  const oid = (o.body && o.body.id) || ((String(o.path||'').match(/id=eq\.([^&]+)/)||[])[1] || '');
  return '<div class="card mb" style="padding:10px 12px"><b>'+esc(OP_METHOD_AR[o.method]||o.method||'')+
    ' — '+esc(OP_TABLE_AR[o.table]||o.table||'عملية')+'</b>'+
    '<div class="small muted">'+esc(when)+(o.tries?' · محاولات: '+o.tries:'')+(oid?' · '+esc(oid):'')+'</div>'+err+'</div>';
}
function openSyncModal(){
  const pend = outbox.length
    ? outbox.map(opLine).join('')
    : '<p class="muted">مافيش عمليات مستنية — كل حاجة وصلت السيرفر ✅</p>';
  const dead = deadOps.length
    ? '<h4 class="mt mb">عمليات ما وصلتش ('+deadOps.length+')</h4>' + deadOps.map(opLine).join('') +
      '<div class="row mt"><button class="btn btn-primary" id="dead-retry" style="flex:1">حاول تاني</button>' +
      '<button class="btn" id="dead-clear" style="flex:1">شيلها خلاص</button></div>'
    : '';
  openModal('المزامنة', '<h4 class="mb">مستنية توصل السيرفر ('+outbox.length+')</h4>'+pend+dead+
    '<button class="btn btn-block btn-primary mt" id="sync-modal-now">🔄 مزامنة دلوقتي</button>',
    {onOpen:()=>{
      $('#sync-modal-now').onclick=async ev=>{
        ev.target.disabled=true; ev.target.textContent='بنزامن…';
        const r=await processOutbox(); backgroundRefresh();
        toast(r.left? ('لسه مستني '+r.left+' عملية') : 'اتزامن كله ✅', !!r.left);
        openSyncModal();
      };
      const dr=$('#dead-retry'), dc=$('#dead-clear');
      if(dr) dr.onclick=async()=>{
        deadOps.forEach(o=>{ if(outbox.some(x=>x.id===o.id)) return;
          o.tries=0; delete o.dead_at; outbox.push(o); });
        deadOps=[]; saveDead(); saveOutbox();
        await processOutbox(); openSyncModal();
      };
      if(dc) dc.onclick=()=>{ deadOps=[]; saveDead(); openSyncModal(); };
    }});
}
function dbInsert(table, row){
  if(!Array.isArray(DB[table])) DB[table]=[];
  DB[table].push(row); persist();
  if(SERVER_MISSING.has(table)) return row;
  enqueueSync({table:table,method:'POST',path:table,body:serverRow(table,row)});
  return row;
}
function dbUpdate(table, id, patch){
  const row = DB[table].find(r=>r.id===id);
  if(row) Object.assign(row, patch);
  persist();
  if(SERVER_MISSING.has(table)) return row;
  enqueueSync({table:table,method:'PATCH',path:table+'?id=eq.'+encodeURIComponent(id),
    body:serverRow(table,patch)});
  return row;
}
function dbDelete(table, id){
  DB[table] = (DB[table]||[]).filter(r=>r.id!==id); persist();
  if(SERVER_MISSING.has(table)) return;
  enqueueSync({table:table,method:'DELETE',path:table+'?id=eq.'+encodeURIComponent(id),body:null});
}
function audit(action, details){
  if(!session) return;
  dbInsert('audit_logs',{id:uid(),tenant_id:session.tenant_id,user_id:session.user_id,action:action,details:details,created_at:nowISO()});
}

/* ---------- اختصارات ---------- */
const tenant = () => DB.tenants.find(t=>session && t.id===session.tenant_id) || DB.tenants[0] || {};
const BRANCH_KEY='restaurant_branch_v1';
const branch = () => {
  const mine=DB.branches.filter(b=>b.tenant_id===tenant().id && b.is_active!==false);
  let sel=''; try{ sel=localStorage.getItem(BRANCH_KEY)||''; }catch(e){}
  return mine.find(b=>b.id===sel) || mine.find(b=>session && b.id===session.branch_id) || mine[0] || DB.branches[0] || {};
};
const setBranch = id => { try{ localStorage.setItem(BRANCH_KEY,id); }catch(e){} resetCart(); render(); };
const branchPrice = item => {
  const r=(DB.branch_item_prices||[]).find(x=>x.branch_id===branch().id && x.item_id===item.id);
  return r && r.price!=null ? num(r.price) : num(item.price);
};
const branchAvailable = item => {
  const r=(DB.branch_item_prices||[]).find(x=>x.branch_id===branch().id && x.item_id===item.id);
  return item.is_available!==false && (!r || r.is_available!==false);
};
const settings = () => DB.settings.find(s=>s.tenant_id===tenant().id) || {tax_rate:14,service_rate:12,online_enabled:true,whatsapp:'',instapay:'',wallet_number:'',printer_width:80};
const byId = (t,id) => (DB[t]||[]).find(r=>r.id===id);
/* إعدادات إضافية مفتاح/قيمة (app_settings) */
const appSetting = (key, def) => { const r=(DB.app_settings||[]).find(x=>x.key===key && x.tenant_id===tenant().id);
  return r && r.value!=null && r.value!=='' ? r.value : def; };
function setAppSetting(key, value){
  const r=(DB.app_settings||[]).find(x=>x.key===key && x.tenant_id===tenant().id);
  if(r) dbUpdate('app_settings', r.id, {value:String(value)});
  else dbInsert('app_settings', {id:uid(), tenant_id:tenant().id, branch_id:branch().id, key:key, value:String(value)});
}
const onlinePaused = () => { const u=appSetting('online_paused_until',''); return u && new Date(u).getTime()>Date.now(); };
const busyMode = () => appSetting('busy_mode','0')==='1';
const loyaltyDivisor = () => Math.max(1, num(appSetting('loyalty_earn_divisor','10'))||10);
const loyaltyPointValue = () => Math.max(0, num(appSetting('loyalty_point_value','0.1')));
const isBlacklisted = phone => !!phone && appSetting('blacklist:'+String(phone).trim(),'0')==='1';
/* قنوات الطلبات والعمولة */
const channelLinkOf = oid => (DB.order_channel_links||[]).find(l=>l.order_id===oid);
const channelOf = o => { const l=channelLinkOf(o.id); return l ? byId('order_channels', l.channel_id) : null; };
const channelLabelOf = o => { const c=channelOf(o); return c ? c.name : (L.channel[o.channel]||o.channel); };
const commissionOf = o => { const l=channelLinkOf(o.id); return l ? num(l.commission_amount) : 0; };
const refundsOf = oid => (DB.refunds||[]).filter(r=>r.order_id===oid);
const refundedTotal = oid => r2(refundsOf(oid).reduce((s,r)=>s+num(r.amount),0));
/* اعتماد مدير بـ PIN لعمليات حساسة (إلغاء مدفوع / استرجاع / خصم كبير) */
function requireManager(actionLabel, cb){
  if(!session || session.role==='admin'){ cb(session?session.user_id:null); return; }
  openModal('🔐 اعتماد مدير', '<p class="mb" style="font-weight:700;line-height:1.9">العملية دي ('+esc(actionLabel)+') محتاجة PIN المدير.</p>' +
    '<label>PIN المدير</label><input id="mgr-pin" type="password" inputmode="numeric" dir="ltr" placeholder="••••">' +
    '<button class="btn btn-primary btn-block mt" id="mgr-go" style="min-height:56px">اعتماد وتنفيذ</button>');
  $('#mgr-go').onclick=()=>{
    const pin=$('#mgr-pin').value.trim();
    const mgr=DB.app_users.find(u=>u.role==='admin' && u.is_active!==false && String(u.pin||'')===pin && pin!=='');
    if(!mgr){ toast('PIN المدير غلط', true); return; }
    closeModal(); cb(mgr.id);
  };
}
/* تصدير CSV (Excel بيفتحه بالعربي صح مع BOM) */
function downloadCSV(filename, rows){
  const cell=v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"';
  const csv='\uFEFF'+rows.map(r=>r.map(cell).join(',')).join('\r\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  a.download=filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
  toast('اتنزل ملف '+filename+' ⬇️');
}
const itemName = id => (byId('menu_items',id)||{}).name || 'صنف';
const tableLabel = id => { const t=byId('dining_tables',id); if(!t) return ''; const l=String(t.label||''); return l.startsWith('طاولة') ? l : 'طاولة '+l; };
const orderLines = oid => DB.order_items.filter(l=>l.order_id===oid);
const lineMods = lid => DB.order_item_modifiers.filter(m=>m.order_item_id===lid);
const openShift = () => DB.shifts.find(s=>s.status==='open' && s.branch_id===branch().id);
function calcTotals(lines, type, discount, deliveryFee){
  const st = settings();
  const subtotal = r2(lines.reduce((s,l)=>s + l.qty*l.unit_price, 0));
  const disc = Math.min(r2(discount||0), subtotal);
  const service = type==='dine_in' ? r2((subtotal-disc) * num(st.service_rate)/100) : 0;
  const fee = type==='delivery' ? r2(deliveryFee||0) : 0;
  if(appSetting('tax_inclusive','0')==='1'){
    const gross=r2(subtotal-disc+service);
    const tax=r2(gross-gross/(1+num(st.tax_rate)/100));
    return {subtotal:subtotal, discount:disc, service_charge:service, tax:tax, delivery_fee:fee,
      total:r2(gross+fee)};
  }
  const tax = r2((subtotal-disc+service) * num(st.tax_rate)/100);
  return {subtotal:subtotal, discount:disc, service_charge:service, tax:tax, delivery_fee:fee,
    total:r2(subtotal-disc+service+tax+fee)};
}
/* ---------- العروض والكومبو ---------- */
function offerActiveNow(o){
  if(!o || o.is_active===false) return false;
  const now=new Date();
  if(o.starts_at && new Date(o.starts_at)>now) return false;
  if(o.ends_at && new Date(o.ends_at)<now) return false;
  if(o.days_of_week && String(o.days_of_week).trim()){
    const days=String(o.days_of_week).split(',').map(x=>x.trim());
    if(!days.includes(String(now.getDay()))) return false;
  }
  const hm=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
  if(o.start_time && hm<String(o.start_time).slice(0,5)) return false;
  if(o.end_time && hm>String(o.end_time).slice(0,5)) return false;
  return true;
}
const activeOffers=()=>(DB.offers||[]).filter(o=>o.tenant_id===tenant().id && (!o.branch_id||o.branch_id===branch().id) && offerActiveNow(o))
  .sort((a,b)=>num(a.sort_order)-num(b.sort_order));
function offerDiscount(lines,type,deliveryFee){
  const subtotal=r2(lines.reduce((x,l)=>x+l.qty*l.unit_price,0));
  let best={amount:0,label:''};
  activeOffers().forEach(o=>{
    if(subtotal<num(o.min_order)) return;
    const rows=(DB.offer_items||[]).filter(r=>r.offer_id===o.id);
    const eligible=l=>!rows.length || rows.some(r=>!r.is_free && ((r.item_id&&r.item_id===l.item_id)||
      (r.category_id && l.item_id && (byId('menu_items',l.item_id)||{}).category_id===r.category_id)));
    let amt=0;
    if(o.discount_type==='percent') amt=r2(lines.filter(eligible).reduce((x,l)=>x+l.qty*l.unit_price,0)*num(o.value)/100);
    else if(o.discount_type==='fixed') amt=num(o.value);
    else if(o.discount_type==='free_delivery') amt=type==='delivery'?num(deliveryFee):0;
    else if(o.discount_type==='buy_x_get_y'){
      const buy=rows.filter(r=>!r.is_free), free=rows.filter(r=>r.is_free);
      const qualQty=lines.filter(l=>buy.some(r=>(r.item_id&&r.item_id===l.item_id)||
        (r.category_id&&l.item_id&&(byId('menu_items',l.item_id)||{}).category_id===r.category_id)))
        .reduce((x,l)=>x+num(l.qty),0);
      const per=Math.max(1,num((buy[0]||{}).qty_required)||1);
      const sets=Math.floor(qualQty/per);
      free.forEach(fr=>{
        const fl=lines.find(l=>l.item_id===fr.item_id);
        if(fl && sets>0) amt+=Math.min(num(fl.qty),sets*Math.max(1,num(fr.qty_required)||1))*num(fl.unit_price);
      });
      amt=r2(amt);
    }
    amt=Math.min(r2(amt),subtotal);
    if(amt>best.amount) best={amount:amt,label:o.name,offer_id:o.id};
  });
  return best;
}
const comboContents=c=>(DB.combo_items||[]).filter(x=>x.combo_id===c.id)
  .map(x=>num(x.qty)+' × '+itemName(x.item_id)+(x.variant_name?' ('+x.variant_name+')':'')).join(' + ');
const nextOrderNumber = () => DB.orders.reduce((m,o)=>Math.max(m,num(o.order_number)),Math.max(1,num(appSetting('order_start','1001'))||1001)-1)+1;
/* ---------- الترقيم المنفصل لكل نوع (v2026-12-31.7) ----------
   عداد مستقل: صالة/تيك أواي/استلام/دليفري/فاتورة مبيعات/فاتورة مشتريات/مرتجع/وردية.
   الرقم بييجي من السيرفر (RPC next_doc_number على جدول numbering_counters)
   عشان الكاشير والأونلاين ما يكرروش، والبادئة والبداية من تاب الترقيم. */
const NUMBERING=[
  ['dine_in','طلبات الصالة','صالة-'],['takeaway','طلبات التيك أواي','تيك-'],
  ['pickup','طلبات الاستلام من المحل','استلام-'],['delivery','طلبات الدليفري','دليفري-'],
  ['sales_invoice','فواتير المبيعات','مبيعات-'],['purchase_invoice','فواتير المشتريات','مشتريات-'],
  ['refund','المرتجعات','مرتجع-'],['shift','الورديات','وردية-']];
const numPrefix=key=>{ const d=(NUMBERING.find(x=>x[0]===key)||[])[2]||'';
  return String(appSetting('num_'+key+'_prefix',d)); };
const numStart=key=>Math.max(1,num(appSetting('num_'+key+'_start','1'))||1);
const counterRow=key=>(DB.numbering_counters||[]).find(c=>c.counter_key===key && c.tenant_id===tenant().id);
function localLastNumber(key){
  const c=counterRow(key); let last=c?num(c.last_number):0;
  const scan=(rows,field,filter)=>{ (rows||[]).forEach(r=>{ if(!filter||filter(r)) last=Math.max(last,num(r[field])); }); };
  if(['dine_in','takeaway','pickup','delivery'].includes(key)) scan(DB.orders,'type_number',o=>o.order_type===key);
  else if(key==='sales_invoice') scan(DB.orders,'invoice_number');
  else if(key==='purchase_invoice') scan(DB.supplier_invoices,'doc_number');
  else if(key==='refund') scan(DB.refunds,'refund_number');
  else if(key==='shift') scan(DB.shifts,'shift_number');
  return last;
}
const peekNextNumber=key=>Math.max(localLastNumber(key)+1,numStart(key));
const docLabel=(key,n)=>n?numPrefix(key)+n:'—';
const orderLabel=o=>o&&num(o.type_number)?docLabel(o.order_type,o.type_number):'#'+((o&&o.order_number)||'—');
const invoiceLabel=o=>o&&num(o.invoice_number)?docLabel('sales_invoice',o.invoice_number):'#'+((o&&o.order_number)||'—');
async function claimDocNumber(key){
  const start=numStart(key), prefix=numPrefix(key);
  if(MODE==='live' && !SERVER_MISSING.has('numbering_counters')){
    try{
      const r=await sbFetch('rpc/next_doc_number',{method:'POST',headers:sbHeaders(),
        body:JSON.stringify({p_tenant:tenant().id,p_key:key,p_prefix:prefix,p_start:start})});
      const n=num(Array.isArray(r)?r[0]:r);
      if(n>0){
        const c=counterRow(key);
        if(c){ c.last_number=Math.max(num(c.last_number),n); c.prefix=prefix; c.start_number=start; }
        else DB.numbering_counters.push({id:uid(),tenant_id:tenant().id,branch_id:branch().id,
          counter_key:key,prefix:prefix,start_number:start,last_number:n,created_at:nowISO()});
        cacheDB(); return n;
      }
    }catch(e){ /* نكمل محلي — الرقم هيتزامن مع الصف نفسه */ }
  }
  const n=peekNextNumber(key);
  const c=counterRow(key);
  if(c) dbUpdate('numbering_counters',c.id,{last_number:n,prefix:prefix,start_number:start});
  else dbInsert('numbering_counters',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,
    counter_key:key,prefix:prefix,start_number:start,last_number:n,created_at:nowISO()});
  return n;
}
/* قنوات البرومو كود: فاضي = كل القنوات */
const COUPON_CHANNELS=[['online','🌐 أونلاين'],['pos','🧾 كاشير'],['phone','📞 تليفون المحل'],
  ['whatsapp','💬 واتساب'],['talabat','📡 طلبات'],['qr','🪑 QR طاولة']];
const couponChannels=c=>{
  if(!c||c.channels==null||c.channels==='') return [];
  if(Array.isArray(c.channels)) return c.channels.map(String);
  return String(c.channels).split(',').map(x=>x.trim()).filter(Boolean);
};
const couponChannelLabel=c=>{ const ch=couponChannels(c);
  return ch.length?ch.map(k=>(COUPON_CHANNELS.find(x=>x[0]===k)||[k,k])[1]).join(' · '):'كل القنوات'; };
function cartChannelKey(){
  if(cart.channel_id){ const ch=byId('order_channels',cart.channel_id);
    return ch&&ch.code?String(ch.code).toLowerCase():'online'; }
  return cart.channel||'pos';
}
const couponAllowedOn=(c,key)=>{ const ch=couponChannels(c); return !ch.length||ch.includes(key); };
/* الرقم بييجي من السيرفر (sequence) عشان الكاشير والأونلاين ما يكرروش نفس الرقم.
   لو الـ migration لسه ما اتنفذتش، بنطالب برقم فاضي من السيرفر وبنتأكد إنه مش مستخدم. */
async function claimOrderNumber(orderId){
  for(let tries=0; tries<20; tries++){
    const last = await sbFetch('orders?select=order_number&order=order_number.desc&limit=1',{headers:sbHeaders()});
    let n = Math.max(last && last.length ? num(last[0].order_number) : 1000, nextOrderNumber()-1) + 1;
    const clash = await sbFetch('orders?select=id&order_number=eq.'+n,{headers:sbHeaders()});
    if(clash && clash.some(r=>r.id!==orderId)) continue;
    await sbFetch('orders?id=eq.'+encodeURIComponent(orderId),{method:'PATCH',headers:sbHeaders({'Prefer':'return=minimal'}),body:JSON.stringify({order_number:n})});
    const check = await sbFetch('orders?select=id,created_at&order_number=eq.'+n+'&order=created_at.asc',{headers:sbHeaders()});
    if(!check || check.length<2 || check[0].id===orderId) return n;
  }
  return nextOrderNumber();
}
async function insertOrderOnServer(order){
  const payload = serverRow('orders', order); delete payload.order_number;
  const rows = await sbFetch('orders',{method:'POST',headers:sbHeaders({'Prefer':'return=representation'}),body:JSON.stringify(cleanRow(payload))});
  let n = rows && rows[0] ? num(rows[0].order_number) : 0;
  if(!n) n = await claimOrderNumber(order.id);
  order.order_number = n;
  const local = byId('orders', order.id); if(local) local.order_number = n;
  cacheDB();
  return order;
}
const statusBadge = s => '<span class="badge '+(L.statusCls[s]||'gray')+'">'+esc(L.status[s]||s)+'</span>';
const typeBadge = o => '<span class="badge '+(o.order_type==='delivery'?'blue':o.order_type==='dine_in'?'orange':'gray')+'">'+esc(L.type[o.order_type]||o.order_type)+'</span> <span class="badge gray">'+esc(channelLabelOf(o))+'</span>' +
  (commissionOf(o)?' <span class="badge amber">عمولة '+money(commissionOf(o))+'</span>':'');

/* ---------- مودال وفورمات ---------- */
function openModal(title, bodyHTML, opts){
  opts = opts || {};
  $('#modal-root').innerHTML =
    '<div class="modal-back" id="modal-back"><div class="modal'+(opts.wide?' wide':'')+'" role="dialog" aria-label="'+esc(title)+'">' +
    '<div class="modal-head"><h2>'+esc(title)+'</h2><button class="x" data-close aria-label="إغلاق">✕</button></div>' +
    '<div id="modal-body">'+bodyHTML+'</div></div></div>';
  $('#modal-back').addEventListener('click', e=>{ if(e.target.id==='modal-back' || e.target.closest('[data-close]')) closeModal(); });
  if(opts.onOpen) opts.onOpen($('#modal-body'));
  const first = $('#modal-body input, #modal-body select, #modal-body textarea');
  if(first && opts.focus !== false) setTimeout(()=>first.focus(), 60);
}
function closeModal(){ $('#modal-root').innerHTML=''; }
function confirmBox(msg, onYes, yesLabel){
  openModal('تأكيد', '<p style="font-weight:700;line-height:1.9">'+esc(msg)+'</p>' +
    '<div class="row mt"><button class="btn btn-primary" id="cf-yes" style="flex:1">'+esc(yesLabel||'أيوه، نفذ')+'</button>' +
    '<button class="btn" data-close style="flex:1">لأ، رجوع</button></div>');
  $('#cf-yes').onclick = ()=>{ closeModal(); onYes(); };
}
/* fields: [{k,label,type,value,options:[{v,l}],full,step,required,placeholder}] */
function formModal(title, fields, onSave, saveLabel){
  const html = '<div class="form-grid">' + fields.map(f=>{
    const v = f.value==null?'':f.value;
    let input='';
    if(f.type==='select'){
      input='<select name="'+f.k+'">'+(f.options||[]).map(o=>'<option value="'+esc(o.v)+'"'+(String(o.v)===String(v)?' selected':'')+'>'+esc(o.l)+'</option>').join('')+'</select>';
    } else if(f.type==='switch'){
      input='<div class="set-row" style="padding:4px 0"><span class="bold">'+esc(f.label)+'</span><span class="switch"><input type="checkbox" name="'+f.k+'"'+(v?' checked':'')+'><span class="tr"></span></span></div>';
      return '<div class="'+(f.full?'full':'')+'">'+input+'</div>';
    } else if(f.type==='textarea'){
      input='<textarea name="'+f.k+'" placeholder="'+esc(f.placeholder||'')+'">'+esc(v)+'</textarea>';
    } else {
      input='<input name="'+f.k+'" type="'+(f.type||'text')+'" value="'+esc(v)+'" placeholder="'+esc(f.placeholder||'')+'"'+(f.step?' step="'+f.step+'"':'')+(f.min!=null?' min="'+f.min+'"':'')+' dir="'+(f.ltr?'ltr':'auto')+'">';
    }
    return '<div class="'+(f.full?'full':'')+'"><label>'+esc(f.label)+(f.required?' *':'')+'</label>'+input+'</div>';
  }).join('') + '</div>' +
  '<div class="row mt"><button class="btn btn-primary" id="fm-save" style="flex:1">'+esc(saveLabel||'حفظ')+'</button>' +
  '<button class="btn" data-close style="flex:1">إلغاء</button></div>';
  openModal(title, html);
  $('#fm-save').onclick = ()=>{
    const out={}; let bad=null;
    fields.forEach(f=>{
      const el = $('#modal-body [name="'+f.k+'"]');
      if(!el) return;
      if(f.type==='switch') out[f.k]=el.checked;
      else if(f.type==='number') out[f.k]=num(el.value);
      else out[f.k]=el.value.trim();
      if(f.required && (out[f.k]==='' || out[f.k]==null)) bad=f.label;
    });
    if(bad){ toast('لازم تملأ: '+bad, true); return; }
    if(onSave(out) !== false) closeModal();
  };
}
const optsOf = (rows, labelFn, emptyLabel) =>
  (emptyLabel?[{v:'',l:emptyLabel}]:[]).concat(rows.map(r=>({v:r.id,l:labelFn(r)})));

/* ---------- تسجيل الدخول ---------- */
function renderLogin(errMsg, keep){
  keep = keep || {};
  $('#app').innerHTML =
  '<div class="login-wrap"><div class="login-card">' +
    '<div class="logo-mark">ج</div>' +
    '<h1 style="text-align:center">كاشير المطاعم</h1>' +
    '<p class="muted" style="text-align:center;margin:6px 0 22px">من منصة «جاهز» · '+esc(VERSION)+'</p>' +
    '<div class="err'+(errMsg?' show':'')+'">'+esc(errMsg||'')+'</div>' +
    '<form id="li-form" autocomplete="on">' +
    '<div class="field"><label>كود المطعم</label><input id="li-code" name="organization" value="'+esc(keep.code||'demo')+'" autocomplete="organization"></div>' +
    '<div class="field"><label>اسم المستخدم</label><input id="li-user" name="username" value="'+esc(keep.user||'admin')+'" autocomplete="username" dir="ltr" style="text-align:right"></div>' +
    '<div class="field"><label>كلمة السر</label><input id="li-pass" name="password" type="password" value="'+esc(keep.pass||'1234')+'" placeholder="••••" autocomplete="current-password" dir="ltr" style="text-align:right"></div>' +
    '<button class="btn btn-primary btn-block" id="li-go" type="submit" style="min-height:58px;font-size:17px">دخول</button>' +
    '</form>' +
    '<div class="login-hint mt">بيانات تجريبية — كود المطعم: <b>demo</b><br>' +
    'مدير: <b>admin / 1234</b> · كاشير: <b>cashier / 1234</b><br>' +
    'ويتر: <b>waiter / 1234</b> · مطبخ: <b>kitchen / 1234</b></div>' +
    (MODE==='demo' ? '<p class="small muted" style="text-align:center;margin-top:14px">وضع تجريبي — البيانات محلية لحين ربط السيرفر</p>' : '') +
  '</div></div>';
  /* تطبيع الأرقام العربية ١٢٣٤ والمسافات عشان أول محاولة صحيحة تنجح */
  const norm = v => String(v||'').trim().replace(/[٠-٩]/g, d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  const go = e=>{
    if(e) e.preventDefault();
    const code=norm($('#li-code').value).toLowerCase(), user=norm($('#li-user').value).toLowerCase(), pass=norm($('#li-pass').value);
    const keepVals={code:code,user:user,pass:pass};
    const t = DB.tenants.find(x=>String(x.code||'').trim().toLowerCase()===code);
    if(!t){ renderLogin('كود المطعم مش موجود', keepVals); return; }
    const u = DB.app_users.find(x=>x.tenant_id===t.id && String(x.username||'').trim().toLowerCase()===user && norm(x.password_demo)===pass && x.is_active!==false);
    if(!u){ renderLogin('اسم المستخدم أو كلمة السر غلط', keepVals); return; }
    session = {tenant_id:t.id, user_id:u.id, username:u.username, full_name:u.full_name, role:u.role};
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    audit('login','تسجيل دخول '+u.full_name);
    route = homeForRole(u.role);
    render();
    toast('أهلًا يا '+u.full_name);
    checkPlatformLicense();
  };
  $('#li-form').addEventListener('submit', go);
}
function homeForRole(role){
  return {admin:'dashboard',cashier:'pos',waiter:'tables',kitchen:'kds',driver:'delivery'}[role] || 'dashboard';
}
function logout(){
  session=null; localStorage.removeItem(SESSION_KEY); renderLogin();
}

/* ---------- الهيكل والتنقل ---------- */
let route = 'dashboard';
const NAV = [
  ['dashboard','📊','لوحة التحكم',['admin','cashier']],
  ['pos','🧾','الكاشير',['admin','cashier','waiter']],
  ['tables','🪑','الطاولات',['admin','cashier','waiter']],
  ['floor','🗺️','خريطة الصالة',['admin','cashier','waiter']],
  ['orders','📋','الطلبات المفتوحة',['admin','cashier','waiter']],
  ['online','🌐','طلبات أونلاين',['admin','cashier']],
  ['kds','👨‍🍳','المطبخ KDS',['admin','kitchen','cashier']],
  ['menu','🍽️','المنيو',['admin']],
  ['inventory','📦','المخزون',['admin','kitchen']],
  ['suppliers','🚚','الموردين والمشتريات',['admin']],
  ['customers','👥','العملاء',['admin','cashier']],
  ['marketing','🎁','التسويق والولاء',['admin','cashier']],
  ['delivery','🛵','الدليفري',['admin','cashier','driver']],
  ['reservations','📅','الحجوزات والانتظار',['admin','cashier','waiter']],
  ['shifts','💰','الورديات والخزنة',['admin','cashier']],
  ['reports','📈','التقارير',['admin']],
  ['audit','🕵️','سجل التدقيق',['admin']],
  ['users','🔐','المستخدمين والصلاحيات',['admin']],
  ['settings','⚙️','الإعدادات',['admin']]
];
const newOnlineCount = () => DB.orders.filter(o=>o.channel!=='pos' && o.status==='new').length;
let sidebarScroll = 0;
function render(){
  const staleScrim=$('#scrim'); if(staleScrim) staleScrim.remove();
  const oldNav = document.querySelector('#sidebar .nav');
  if(oldNav) sidebarScroll = oldNav.scrollTop;
  if(!session){ renderLogin(); return; }
  const nav = NAV.filter(n=>n[3].includes(session.role));
  if(!nav.some(n=>n[0]===route)) route = nav[0][0];
  const title = (NAV.find(n=>n[0]===route)||[])[2] || '';
  $('#app').innerHTML =
  '<div class="shell">' +
    '<aside class="sidebar" id="sidebar">' +
      '<div class="brand"><div class="logo-mark">ج</div><div><div class="bold">'+esc(tenant().name||'كاشير المطاعم')+'</div>' +
      '<div class="small muted">'+esc(branch().name||'')+' · '+esc(VERSION)+'</div></div></div>' +
      (DB.branches.filter(b=>b.tenant_id===tenant().id && b.is_active!==false).length>1
        ? '<div style="padding:0 14px 10px"><label class="small muted">الفرع الحالي</label><select id="branch-switch" style="min-height:48px">' +
          DB.branches.filter(b=>b.tenant_id===tenant().id && b.is_active!==false)
            .map(b=>'<option value="'+b.id+'"'+(branch().id===b.id?' selected':'')+'>🏬 '+esc(b.name)+'</option>').join('') +
          '</select></div>' : '') +
      '<nav class="nav">' + nav.map(n=>
        '<button data-route="'+n[0]+'" class="'+(route===n[0]?'on':'')+'"><span class="ic">'+n[1]+'</span>'+esc(n[2])+
        (n[0]==='online' && newOnlineCount() ? '<span class="cnt">'+newOnlineCount()+'</span>' : '')+'</button>').join('') +
      '</nav>' +
      '<div class="side-foot"><div class="bold">'+esc(session.full_name)+'</div>' +
      '<div class="small muted mb">'+esc(L.role[session.role]||session.role)+' · '+esc(session.username)+'</div>' +
      '<button class="btn btn-block btn-sm" id="logout">تسجيل خروج</button></div>' +
    '</aside>' +
    '<div class="main">' +
      '<header class="topbar"><button class="burger" id="burger" aria-label="القائمة">☰</button>' +
      '<h2>'+esc(title)+'</h2><span style="flex:1"></span>' +
      '<span class="badge '+(openShift()?'green':'red')+'">'+(openShift()?'وردية مفتوحة':'مافيش وردية مفتوحة')+'</span>' +
      '<button class="btn btn-sm btn-ghost" id="notif-bell" title="الإشعارات الداخلية" aria-label="الإشعارات الداخلية">🔔<span class="cnt" id="notif-cnt" style="display:none"></span></button>' +
      '<button class="cloud-ic '+connState+'" id="cloud-ic" title="'+esc(CONN_TITLE[connState])+'" aria-label="حالة المزامنة">' +
      '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19.35 10.04A7.49 7.49 0 0 0 12 4a7.5 7.5 0 0 0-7.35 6.04A5 5 0 0 0 6 20h13a5 5 0 0 0 .35-9.96z"/></svg>' +
      '<span class="cnt" style="display:none"></span></button>' +
      '<span class="badge gray"><span class="date-part" id="top-date">'+esc(todayStr())+'</span> <span class="top-clock" id="top-clock" dir="ltr">'+clockStr()+'</span></span></header>' +
      '<main class="content" id="content"></main>' +
    '</div>' +
  '</div>';
  const navEl = document.querySelector('#sidebar .nav');
  if(navEl){ navEl.scrollTop = sidebarScroll;
    navEl.onscroll = ()=>{ sidebarScroll = navEl.scrollTop; }; }
  $$('#sidebar [data-route]').forEach(b=>b.onclick=()=>{ route=b.dataset.route; render(); });
  const bsw=$('#branch-switch');
  if(bsw) bsw.onchange=()=>{ setBranch(bsw.value); toast('بقيت شغال على فرع '+branch().name+' 🏬'); };
  $('#logout').onclick = logout;
  const cloudBtn=$('#cloud-ic'); if(cloudBtn) cloudBtn.onclick=openSyncModal;
  updateOutboxBadge();
  $('#burger').onclick = ()=>{
    const sb=$('#sidebar'); sb.classList.toggle('open');
    if(sb.classList.contains('open')){
      const sc=document.createElement('div'); sc.className='scrim'; sc.id='scrim';
      sc.onclick=()=>{ sb.classList.remove('open'); sc.remove(); };
      document.body.appendChild(sc);
    } else { const sc=$('#scrim'); if(sc) sc.remove(); }
  };
  const views={dashboard:vDashboard,pos:vPOS,tables:vTables,floor:vFloor,orders:vOrders,online:vOnline,kds:vKDS,menu:vMenu,
    inventory:vInventory,suppliers:vSuppliers,customers:vCustomers,delivery:vDelivery,reservations:vReservations,
    shifts:vShifts,reports:vReports,users:vUsers,settings:vSettings,marketing:vMarketing,audit:vAudit};
  (views[route]||vDashboard)($('#content'));
  augmentView(route, $('#content'));
  applySubtabs(route, $('#content'));
  updateOutboxBadge(); updateNotifBadge();
  const bell=$('#notif-bell'); if(bell) bell.onclick=openNotifications;
  checkOnlineSound();
}

/* ---------- لوحة التحكم ---------- */
function vDashboard(el){
  const todays = DB.orders.filter(o=>isToday(o.created_at) && o.status!=='cancelled');
  const sales = todays.reduce((s,o)=>s+num(o.total),0);
  const paidSum = DB.payments.filter(p=>isToday(p.created_at)).reduce((s,p)=>s+num(p.amount),0);
  const open = DB.orders.filter(o=>!['completed','cancelled','delivered'].includes(o.status));
  const avg = todays.length ? sales/todays.length : 0;
  const itemQty={};
  DB.order_items.forEach(l=>{ const o=byId('orders',l.order_id); if(o && isToday(o.created_at) && o.status!=='cancelled') itemQty[l.item_name]=(itemQty[l.item_name]||0)+num(l.qty); });
  const top = Object.entries(itemQty).sort((a,b)=>b[1]-a[1]).slice(0,6);
  const maxQ = top.length?top[0][1]:1;
  const low = DB.ingredients.filter(g=>num(g.stock_qty)<=num(g.low_threshold));
  const byChannel={}; todays.forEach(o=>{ const k=channelLabelOf(o); byChannel[k]=(byChannel[k]||0)+num(o.total); });
  const maxCh = Math.max(1,...Object.values(byChannel));
  const kpi=(ic,l,v,sub)=>'<div class="card kpi"><div class="row spread"><span class="l">'+l+'</span><span class="ic">'+ic+'</span></div><div class="v">'+v+'</div><div class="small muted">'+sub+'</div></div>';
  el.innerHTML =
  '<div class="grid kpis">' +
    kpi('💵','مبيعات اليوم',money(sales),todays.length+' طلب') +
    kpi('🧾','متوسط الفاتورة',money(avg),'من طلبات اليوم') +
    kpi('⏳','طلبات مفتوحة',open.length,newOnlineCount()+' أونلاين جديد') +
    kpi('💳','المحصل اليوم',money(paidSum),'كل طرق الدفع') +
    kpi('🪑','طاولات مشغولة',DB.dining_tables.filter(t=>['occupied','bill_requested'].includes(t.status)).length+' / '+DB.dining_tables.length,'في الصالة دلوقتي') +
  '</div>' +
  '<div class="grid mt" style="grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));align-items:start">' +
    '<div class="card"><h3 class="mb">🏆 أكثر أصناف مبيعًا النهاردة</h3>' +
      (top.length?top.map(t=>'<div class="bar-row"><span>'+esc(t[0])+'</span><div class="bar-track"><div class="bar-fill" style="width:'+Math.round(t[1]/maxQ*100)+'%"></div></div><span>'+t[1]+' طلب</span></div>').join(''):'<div class="empty">لسه مافيش مبيعات النهاردة</div>') +
    '</div>' +
    '<div class="card"><h3 class="mb">📡 المبيعات حسب القناة</h3>' +
      Object.entries(byChannel).map(([c,v])=>'<div class="bar-row"><span>'+esc(c)+'</span><div class="bar-track"><div class="bar-fill" style="width:'+Math.round(v/maxCh*100)+'%"></div></div><span class="money">'+money(v)+'</span></div>').join('') +
      '<div class="row mt"><button class="btn btn-orange" id="d-pos">🧾 طلب جديد</button><button class="btn" id="d-online">🌐 طلبات أونلاين'+(newOnlineCount()?' ('+newOnlineCount()+')':'')+'</button></div>' +
    '</div>' +
    '<div class="card"><h3 class="mb">⚠️ تنبيهات مخزون منخفض</h3>' +
      (low.length?low.map(g=>'<div class="spread" style="padding:9px 0;border-bottom:1px dashed var(--line)"><span class="bold">'+esc(g.name)+'</span><span class="badge red">'+num(g.stock_qty)+' '+esc(g.unit)+' — الحد '+num(g.low_threshold)+'</span></div>').join(''):'<div class="empty">المخزون تمام ✅</div>') +
      (low.length?'<button class="btn btn-block mt" id="d-inv">فتح المخزون</button>':'') +
    '</div>' +
  '</div>';
  $('#d-pos').onclick=()=>{ route='pos'; render(); };
  $('#d-online').onclick=()=>{ route='online'; render(); };
  const di=$('#d-inv'); if(di) di.onclick=()=>{ route='inventory'; render(); };
}

/* ---------- الكاشير POS ---------- */
let cart = {lines:[], type:'dine_in', table_id:'', customer_id:'', customer_name:'', customer_phone:'',
  zone_id:'', discount:0, discount_reason:'', coupon:'', notes:'', editing_order_id:null, channel:'pos', channel_id:'', aggregator_ref:''};
let posCat = 'all', posSearch = '';
function resetCart(){ cart={lines:[],type:'dine_in',table_id:'',customer_id:'',customer_name:'',customer_phone:'',zone_id:'',discount:0,discount_reason:'',coupon:'',notes:'',editing_order_id:null,channel:'pos',channel_id:'',aggregator_ref:''}; }
function cartTotals(){
  const zone = byId('delivery_zones', cart.zone_id);
  const fee = zone?zone.fee:0;
  const offer = cart.coupon ? {amount:0,label:''} : offerDiscount(cart.lines, cart.type, fee);
  const t = calcTotals(cart.lines, cart.type, num(cart.discount)+offer.amount, fee);
  t.offer_amount=offer.amount; t.offer_label=offer.label;
  return t;
}
function vPOS(el){
  const cats = DB.categories.filter(c=>c.is_active!==false).sort((a,b)=>num(a.sort_order)-num(b.sort_order));
  el.innerHTML =
  '<div class="pos-wrap">' +
    '<section class="pos-menu">' +
      '<div class="pos-tools">' +
        '<div class="seg" id="pos-type">' +
          [['dine_in','🪑 صالة'],['takeaway','🥡 تيك أواي'],['pickup','🛍️ استلام من المحل'],['delivery','🛵 دليفري']].map(t=>
            '<button data-type="'+t[0]+'" class="'+(cart.type===t[0]?'on':'')+'">'+t[1]+'</button>').join('') +
        '</div>' +
        '<div class="row mt" id="pos-context"></div>' +
        '<input id="pos-search" class="mt" placeholder="🔍 دور على صنف بالاسم…" value="'+esc(posSearch)+'">' +
      '</div>' +
      '<div class="cats" id="pos-cats">' +
        '<button class="chip'+(posCat==='all'?' on':'')+'" data-cat="all">الكل</button>' +
        '<button class="chip'+(posCat==='offers'?' on':'')+'" data-cat="offers">🎁 عروض وكومبو</button>' +
        (quickItemIds().length?'<button class="chip'+(posCat==='quick'?' on':'')+'" data-cat="quick">⭐ السريعة</button>':'') +
        cats.map(c=>'<button class="chip'+(posCat===c.id?' on':'')+'" data-cat="'+c.id+'">'+esc(c.name)+'</button>').join('') +
      '</div>' +
      '<div class="items" id="pos-items"></div>' +
    '</section>' +
    '<aside class="cart">' +
      '<div class="cart-table-pick" id="cart-table-pick"></div>' +
      '<div class="cart-head spread"><h3>🛒 الطلب الحالي'+(cart.editing_order_id?' <span class="badge orange">تعديل طلب</span>':'')+'</h3>' +
      '<button class="btn btn-sm btn-ghost" id="cart-clear">تفريغ</button></div>' +
      '<div class="cart-lines" id="cart-lines"></div>' +
      '<div class="cart-foot" id="cart-foot"></div>' +
    '</aside>' +
  '</div>';
  $$('#pos-type button').forEach(b=>b.onclick=()=>{ cart.type=b.dataset.type; renderPOSContext(); renderCartTablePick(); renderCart(); $$('#pos-type button').forEach(x=>x.classList.toggle('on',x===b)); });
  $$('#pos-cats .chip').forEach(b=>b.onclick=()=>{ posCat=b.dataset.cat; $$('#pos-cats .chip').forEach(x=>x.classList.toggle('on',x===b)); renderPOSItems(); });
  $('#pos-search').oninput = e=>{ posSearch=e.target.value; renderPOSItems(); };
  $('#cart-clear').onclick = ()=>{ if(cart.lines.length) confirmBox('تفرغ السلة وتلغي الطلب الحالي؟', ()=>{ resetCart(); render(); }); };
  renderPOSContext(); renderCartTablePick(); renderPOSItems(); renderCart();
}
/* قناة الطلب: زرار واحد «القناة» تحت الفاتورة يفتح شاشة اختيار (طلب محمد) */
function channelCurrentLabel(){
  if(cart.channel_id){ const c=byId('order_channels',cart.channel_id); if(c) return c.name; }
  return L.channel[cart.channel]||cart.channel||'كاشير';
}
function channelButtonsHTML(){
  const held=(DB.held_orders||[]).length;
  return '<div class="mt"><div class="row" style="gap:7px">' +
    '<button class="btn btn-sm" id="pos-channel" style="min-height:48px;flex:1 1 auto">📡 القناة: '+esc(channelCurrentLabel())+'</button>' +
    '<button class="btn btn-sm" id="pos-held" style="min-height:48px;flex:1 1 auto">⏸️ المعلّقة'+(held?' ('+held+')':'')+'</button>' +
    '</div>' +
    (cart.channel_id?'<input id="pos-agg-ref" class="mt" placeholder="رقم الطلب عندهم" value="'+esc(cart.aggregator_ref||'')+'" style="min-height:48px">':'') +
    '</div>';
}
function openChannelPicker(){
  const chans=(DB.order_channels||[]).filter(c=>c.is_active!==false).sort((a,b)=>num(a.sort_order)-num(b.sort_order));
  const opt=(val,label,on)=>'<button class="btn'+(on?' btn-primary':'')+'" data-chan-pick="'+esc(val)+'" style="min-height:56px">'+label+'</button>';
  openModal('📡 الطلب جاي من أنهي قناة؟',
    '<div class="opt-grid">' +
    opt('pos','🧾 كاشير',cart.channel==='pos'&&!cart.channel_id) +
    opt('phone','📞 تليفون المحل',cart.channel==='phone'&&!cart.channel_id) +
    opt('whatsapp','💬 واتساب',cart.channel==='whatsapp'&&!cart.channel_id) +
    opt('online','🌐 أون لاين',cart.channel==='online'&&!cart.channel_id) +
    chans.map(c=>opt('ch:'+c.id,'📡 '+esc(c.name)+(num(c.commission_rate)?' · عمولة '+num(c.commission_rate)+'%':''),cart.channel_id===c.id)).join('') +
    '</div>');
  $$('#modal-body [data-chan-pick]').forEach(b=>b.onclick=()=>{
    const v=b.dataset.chanPick;
    if(v.startsWith('ch:')){ cart.channel_id=v.slice(3); cart.channel='online'; if(cart.type==='dine_in') cart.type='delivery'; }
    else { cart.channel_id=''; cart.channel=v; }
    if(cart.coupon){
      const c=DB.coupons.find(x=>x.code===cart.coupon);
      if(c && !couponAllowedOn(c,cartChannelKey())){
        cart.coupon=''; cart.discount=0; cart.discount_reason='';
        toast('الكوبون اتشال — مش شغال على القناة دي',true);
      }
    }
    closeModal(); render();
  });
}
function wireChannelButtons(){
  const ch=$('#pos-channel'); if(ch) ch.onclick=openChannelPicker;
  const ref=$('#pos-agg-ref'); if(ref) ref.oninput=e=>{ cart.aggregator_ref=e.target.value; };
  const held=$('#pos-held'); if(held) held.onclick=openHeldOrders;
}
function holdCart(){
  if(!cart.lines.length){ toast('السلة فاضية — مافيش حاجة تتعّلق',true); return; }
  formModal('⏸️ تعليق الطلب',[{k:'label',label:'اسم/وصف الطلب المعلّق',value:cart.customer_name||'',placeholder:'مثال: عميل التليفون — هيأكد كمان شوية',full:true}],
    v=>{
      dbInsert('held_orders',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,label:v.label||'طلب معلّق',
        cart:JSON.parse(JSON.stringify(cart)),user_id:session.user_id,created_at:nowISO()});
      audit('hold','تعليق طلب: '+(v.label||''));
      resetCart(); toast('اتعلّق الطلب ⏸️ هتلاقيه في «المعلّقة»'); render();
    },'تعليق');
}
function openHeldOrders(){
  const held=(DB.held_orders||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  openModal('⏸️ الطلبات المعلّقة ('+held.length+')',
    held.length?held.map(h=>{
      const c=h.cart||{}; const tot=(c.lines||[]).reduce((s,l)=>s+l.qty*l.unit_price,0);
      return '<div class="spread" style="padding:11px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(h.label||'طلب معلّق')+'</b>' +
        '<br><span class="small muted">'+(c.lines||[]).length+' صنف · '+money(tot)+' · من '+minsAgo(h.created_at)+' دقيقة</span></span>' +
        '<span class="row"><button class="btn btn-sm btn-green" data-held-open="'+h.id+'">استدعاء</button>' +
        '<button class="btn btn-sm btn-ghost" data-held-del="'+h.id+'" style="color:var(--red)">حذف</button></span></div>';
    }).join(''):'<div class="empty">مافيش طلبات معلّقة</div>',{focus:false});
  $$('#modal-body [data-held-open]').forEach(b=>b.onclick=()=>{
    const h=byId('held_orders',b.dataset.heldOpen); if(!h) return;
    cart=Object.assign({lines:[],type:'takeaway',table_id:'',customer_id:'',customer_name:'',customer_phone:'',
      zone_id:'',discount:0,discount_reason:'',coupon:'',notes:'',editing_order_id:null,channel:'pos',channel_id:'',aggregator_ref:''},h.cart);
    dbDelete('held_orders',h.id);
    closeModal(); route='pos'; render(); toast('رجع الطلب المعلّق للسلة ✅');
  });
  $$('#modal-body [data-held-del]').forEach(b=>b.onclick=()=>{ dbDelete('held_orders',b.dataset.heldDel); openHeldOrders(); });
}
function renderPOSContextHint(){
  const hint=$('#ctx-cust-hint'); if(!hint) return;
  const known = cart.customer_id ? byId('customers',cart.customer_id) : null;
  hint.innerHTML = known
    ? '<span class="badge green">👥 عميل متسجل: '+esc(known.name)+' · '+customerOrders(known).length+' طلب قبل كده · ⭐ '+num(known.loyalty_points)+'</span> ' +
      '<button class="btn btn-sm" id="ctx-cust-profile">ملف العميل</button>'
    : (cart.customer_phone ? '<span class="badge amber">عميل جديد — هيتسجل تلقائيًا مع الطلب</span>' : '');
  const b=$('#ctx-cust-profile'); if(b) b.onclick=()=>openCustomerProfile(cart.customer_id);
}
function renderPOSContext(){
  const box=$('#pos-context'); if(!box) return;
  if(cart.type==='dine_in'){
    box.innerHTML='';
    box.style.display='none';
  } else {
    /* دليفري/استلام/تيك أواي: الطلب باسم العميل — بحث بالموبايل أو الاسم،
       والعميل الجديد بيتسجل لوحده وطلباته وشكاواه بتتجمع على ملفه */
    box.style.display='';
    const zones=DB.delivery_zones.filter(z=>z.is_active!==false);
    const known = cart.customer_id ? byId('customers',cart.customer_id) : null;
    box.innerHTML=
      '<input id="ctx-phone" placeholder="📞 موبايل العميل (بحث/تسجيل)" value="'+esc(cart.customer_phone)+'" style="flex:1;min-width:150px" dir="ltr">' +
      '<input id="ctx-name" placeholder="اسم العميل" value="'+esc(cart.customer_name)+'" style="flex:1;min-width:130px">' +
      (cart.type==='delivery'
        ? '<select id="ctx-zone" style="flex:1;min-width:160px"><option value="">— منطقة التوصيل —</option>'+
          zones.map(z=>'<option value="'+z.id+'"'+(cart.zone_id===z.id?' selected':'')+'>'+esc(z.name)+' · رسوم '+money(z.fee)+' · حد أدنى '+money(z.min_order)+'</option>').join('')+'</select>'
        : '') +
      '<div id="ctx-cust-hint" style="flex-basis:100%">' +
      (known ? '<span class="badge green">👥 عميل متسجل: '+esc(known.name)+' · '+customerOrders(known).length+' طلب قبل كده · ⭐ '+num(known.loyalty_points)+'</span> ' +
               '<button class="btn btn-sm" id="ctx-cust-profile">ملف العميل</button>'
             : (cart.customer_phone ? '<span class="badge amber">عميل جديد — هيتسجل تلقائيًا مع الطلب</span>' : '')) +
      '</div>';
    const hintProfile=()=>{ const b=$('#ctx-cust-profile'); if(b) b.onclick=()=>openCustomerProfile(cart.customer_id); };
    hintProfile();
    $('#ctx-phone').oninput=e=>{
      cart.customer_phone=e.target.value;
      const c=findCustomerByPhone(e.target.value);
      if(c){ cart.customer_id=c.id; cart.customer_name=c.name; $('#ctx-name').value=c.name;
        toast('عميل معروف: '+c.name+' · '+customerOrders(c).length+' طلب قبل كده · نقاطه '+num(c.loyalty_points)); }
      else cart.customer_id='';
      if(isBlacklisted(e.target.value.trim())) toast('⛔ الرقم ده في قائمة الحظر — راجع المدير قبل ما تكمل',true);
      renderPOSContextHint();
    };
    $('#ctx-name').oninput=e=>{
      cart.customer_name=e.target.value;
      const q=e.target.value.trim();
      if(q.length>=2 && !cart.customer_phone){
        const c=DB.customers.find(x=>x.name.includes(q));
        if(c){ cart.customer_id=c.id; cart.customer_phone=c.phone||'';
          const ph=$('#ctx-phone'); if(ph) ph.value=cart.customer_phone;
          toast('عميل معروف: '+c.name+' · '+customerOrders(c).length+' طلب قبل كده');
          renderPOSContextHint(); }
      }
    };
    const zoneSel=$('#ctx-zone');
    if(zoneSel) zoneSel.onchange=e=>{ cart.zone_id=e.target.value; renderCart(); };
  }
}

function loadOrderIntoCart(o){
  cart={lines:orderLines(o.id).map(l=>({item_id:l.item_id,item_name:l.item_name,variant_name:l.variant_name||'',
    qty:num(l.qty),unit_price:num(l.unit_price),station:l.station,notes:l.notes||'',
    mods:lineMods(l.id).map(m=>({name:m.name,price:num(m.price)}))})),
    type:o.order_type,table_id:o.table_id||'',customer_id:o.customer_id||'',customer_name:o.customer_name||'',
    customer_phone:o.customer_phone||'',zone_id:o.zone_id||'',discount:num(o.discount),discount_reason:o.discount_reason||'',coupon:o.coupon_code||'',notes:o.notes||'',
    editing_order_id:o.id,channel:o.channel,channel_id:(channelLinkOf(o.id)||{}).channel_id||'',aggregator_ref:(channelLinkOf(o.id)||{}).aggregator_ref||''};
}
function renderCartTablePick(){
  const box=$('#cart-table-pick'); if(!box) return;
  if(cart.type!=='dine_in'){ box.innerHTML=''; box.style.display='none'; return; }
  box.style.display='';
  const tables=DB.dining_tables.filter(t=>t.branch_id===branch().id)
    .slice().sort((a,b)=>(num(a.sort_order)-num(b.sort_order))||String(a.label).localeCompare(String(b.label),'ar',{numeric:true}));
  box.innerHTML='<label class="ctp-label">🪑 الطاولة</label><select id="ctx-table" class="ctp-select"><option value="">— اختار الطاولة —</option>'+
    tables.map(t=>{
      const o=DB.orders.find(x=>x.table_id===t.id && !['completed','cancelled'].includes(x.status));
      return '<option value="'+t.id+'"'+(cart.table_id===t.id?' selected':'')+'>طاولة '+esc(t.label)+' · '+esc(L.table[t.status]||t.status)+(o?' · طلب #'+esc(orderLabel(o))+' · '+money(o.total):'')+'</option>';
    }).join('')+'</select>';
  $('#ctx-table').onchange=e=>{
    const tid=e.target.value;
    if(!tid){ cart.table_id=''; cart.editing_order_id=null; cart.lines=[]; renderCart(); return; }
    const o=DB.orders.find(x=>x.table_id===tid && !['completed','cancelled'].includes(x.status));
    if(o){ loadOrderIntoCart(o); toast('فاتورة '+tableLabel(tid)+' — طلب '+orderLabel(o)); }
    else{
      const keepType=cart.type;
      resetCart(); cart.type=keepType; cart.table_id=tid;
      dbUpdate('dining_tables',tid,{status:'occupied'});
    }
    renderCartTablePick(); renderCart();
  };
}
function renderPOSItems(){
  const box=$('#pos-items'); if(!box) return;
  if(posCat==='offers'){
    const combos=(DB.combos||[]).filter(c=>c.is_active!==false && c.tenant_id===tenant().id && (!c.branch_id||c.branch_id===branch().id))
      .filter(c=>!posSearch||c.name.includes(posSearch.trim()));
    const offers=activeOffers();
    box.innerHTML =
      (offers.length?offers.map(o=>'<div class="item-card" style="cursor:default"><span class="nm">🎁 '+esc(o.name)+'</span>' +
        '<span class="small muted">'+esc(o.description||'')+'</span>' +
        '<span class="badge green">بيتطبق تلقائيًا في السلة</span></div>').join(''):'') +
      (combos.length?combos.map(c=>'<button class="item-card" data-combo="'+c.id+'">' +
        '<span class="nm">🍱 '+esc(c.name)+'</span>' +
        '<span class="small muted">'+esc(c.description||comboContents(c))+'</span>' +
        '<span class="small muted">'+esc(comboContents(c))+'</span>' +
        '<span class="pr money">'+money(c.price)+'</span></button>').join('')
        :'<div class="empty">مافيش كومبو شغال دلوقتي — ضيفه من التسويق والولاء</div>');
    $$('#pos-items [data-combo]').forEach(b=>b.onclick=()=>{
      const c=byId('combos',b.dataset.combo); if(!c) return;
      cart.lines.push({item_id:null,combo_id:c.id,item_name:c.name,variant_name:'كومبو',qty:1,
        unit_price:num(c.price),station:c.station||'grill',notes:'',
        mods:(DB.combo_items||[]).filter(x=>x.combo_id===c.id).map(x=>({name:num(x.qty)+' × '+itemName(x.item_id)+(x.variant_name?' ('+x.variant_name+')':''),price:0}))});
      renderCart(); toast('اتضاف '+c.name+' 🍱');
    });
    return;
  }
  const qIds=quickItemIds();
  let items=DB.menu_items.filter(i=>posCat==='all'||(posCat==='quick'?qIds.includes(i.id):i.category_id===posCat))
    .filter(i=>!posSearch || i.name.includes(posSearch.trim()))
    .sort((a,b)=>{
      const qa=qIds.indexOf(a.id), qb=qIds.indexOf(b.id);
      if(posCat==='all' && !posSearch && (qa>=0||qb>=0)){
        if(qa>=0&&qb>=0) return qa-qb;
        return qa>=0?-1:1;
      }
      if(posCat==='quick') return qa-qb;
      return num(a.sort_order)-num(b.sort_order);
    });
  box.innerHTML = items.length ? items.map(i=>
    '<button class="item-card'+(!branchAvailable(i)?' out':'')+'" data-item="'+i.id+'">' +
    '<span class="nm">'+(qIds.includes(i.id)?'⭐ ':'')+esc(i.name)+'</span>' +
    '<span class="small muted">'+esc((i.description||'').slice(0,52))+'</span>' +
    (!branchAvailable(i)?'<span class="badge red">خلص النهاردة</span>':'') +
    '<span class="pr money">'+money(branchPrice(i))+'</span></button>').join('')
    : '<div class="empty">مافيش أصناف مطابقة</div>';
  $$('#pos-items [data-item]').forEach(b=>b.onclick=()=>openItemModal(byId('menu_items',b.dataset.item)));
}
function openItemModal(item, existingIdx){
  if(!item) return;
  const variants=DB.item_variants.filter(v=>v.item_id===item.id);
  const groups=DB.item_modifier_groups.filter(g=>g.item_id===item.id)
    .map(g=>byId('modifier_groups',g.group_id)).filter(Boolean);
  const existing = existingIdx!=null ? cart.lines[existingIdx] : null;
  let selVariant = existing ? (variants.find(v=>v.name===existing.variant_name)||variants[0]||null) : (variants[0]||null);
  let selMods = existing ? existing.mods.map(m=>m.name) : [];
  let qty = existing ? existing.qty : 1;
  let note = existing ? (existing.notes||'') : '';
  const priceOf=()=>{
    let p = selVariant?num(selVariant.price):branchPrice(item);
    groups.forEach(g=>DB.modifiers.filter(m=>m.group_id===g.id && selMods.includes(m.name)).forEach(m=>p+=num(m.price)));
    return r2(p);
  };
  openModal(item.name,
    (item.description?'<p class="muted mb">'+esc(item.description)+'</p>':'') +
    (variants.length?'<label>الحجم</label><div class="opt-grid mb" id="im-variants">'+
      variants.map(v=>'<button class="opt'+(selVariant&&selVariant.id===v.id?' on':'')+'" data-v="'+v.id+'">'+esc(v.name)+'<br><span class="money">'+money(v.price)+'</span></button>').join('')+'</div>':'') +
    groups.map(g=>{
      const mods=DB.modifiers.filter(m=>m.group_id===g.id);
      return '<label>'+esc(g.name)+(g.is_required?' (لازم تختار)':'')+(num(g.max_select)>1?' — لحد '+g.max_select:'')+'</label>' +
        '<div class="opt-grid mb" data-group="'+g.id+'">'+
        mods.map(m=>'<button class="opt'+(selMods.includes(m.name)?' on':'')+'" data-mod="'+esc(m.name)+'" data-gid="'+g.id+'">'+esc(m.name)+(num(m.price)?'<br><span class="money">+ '+money(m.price)+'</span>':'')+'</button>').join('')+'</div>';
    }).join('') +
    '<label>ملاحظة للمطبخ</label><input id="im-note" placeholder="مثال: بدون بصل / حار زيادة" value="'+esc(note)+'">' +
    '<div class="spread mt"><span class="bold">الكمية</span><span class="qty"><button id="im-minus">−</button><span id="im-qty">'+qty+'</span><button id="im-plus">+</button></span></div>' +
    '<button class="btn btn-primary btn-block mt" id="im-add" style="min-height:58px;font-size:16px"></button>',
    {focus:false});
  const refresh=()=>{ $('#im-qty').textContent=qty; $('#im-add').textContent=(existing?'حفظ التعديل':'إضافة للسلة')+' · '+money(priceOf()*qty); };
  $$('#im-variants .opt').forEach(b=>b.onclick=()=>{
    selVariant=variants.find(v=>v.id===b.dataset.v);
    $$('#im-variants .opt').forEach(x=>x.classList.toggle('on',x===b)); refresh();
  });
  $$('#modal-body [data-mod]').forEach(b=>b.onclick=()=>{
    const g=groups.find(x=>x.id===b.dataset.gid);
    const name=b.dataset.mod;
    if(selMods.includes(name)){ selMods=selMods.filter(x=>x!==name); b.classList.remove('on'); }
    else{
      const inGroup=DB.modifiers.filter(m=>m.group_id===g.id && selMods.includes(m.name));
      if(num(g.max_select)===1){
        inGroup.forEach(m=>{ selMods=selMods.filter(x=>x!==m.name); });
        $$('#modal-body [data-gid="'+g.id+'"]').forEach(x=>x.classList.remove('on'));
      } else if(inGroup.length>=num(g.max_select)){ toast('أقصى اختيار في '+g.name+' هو '+g.max_select,true); return; }
      selMods.push(name); b.classList.add('on');
    }
    refresh();
  });
  $('#im-minus').onclick=()=>{ qty=Math.max(1,qty-1); refresh(); };
  $('#im-plus').onclick=()=>{ qty++; refresh(); };
  $('#im-add').onclick=()=>{
    for(const g of groups){
      const chosen=DB.modifiers.filter(m=>m.group_id===g.id && selMods.includes(m.name)).length;
      if(chosen<num(g.min_select)){ toast('لازم تختار من: '+g.name,true); return; }
    }
    const mods=[];
    groups.forEach(g=>DB.modifiers.filter(m=>m.group_id===g.id && selMods.includes(m.name))
      .forEach(m=>mods.push({name:m.name,price:num(m.price)})));
    const line={item_id:item.id,item_name:item.name,variant_name:selVariant?selVariant.name:'',
      qty:qty,unit_price:priceOf(),station:item.station||'grill',notes:$('#im-note').value.trim(),mods:mods};
    if(existing) cart.lines[existingIdx]=line; else cart.lines.push(line);
    closeModal(); renderCart();
  };
  refresh();
}
function renderCart(){
  const linesBox=$('#cart-lines'), foot=$('#cart-foot');
  if(!linesBox) return;
  linesBox.innerHTML = cart.lines.length ? cart.lines.map((l,i)=>
    '<div class="cart-line"><div class="spread"><span class="bold">'+esc(l.item_name)+(l.variant_name?' <span class="badge gray">'+esc(l.variant_name)+'</span>':'')+'</span>' +
    '<span class="money bold">'+money(l.qty*l.unit_price)+'</span></div>' +
    (l.mods&&l.mods.length?'<div class="small muted">'+l.mods.map(m=>esc(m.name)).join(' · ')+'</div>':'') +
    (l.notes?'<div class="small" style="color:var(--orange-dark)">📝 '+esc(l.notes)+'</div>':'') +
    '<div class="spread" style="margin-top:7px"><span class="qty"><button data-dec="'+i+'">−</button><span>'+l.qty+'</span><button data-inc="'+i+'">+</button></span>' +
    '<span class="row"><button class="btn btn-sm btn-ghost" data-edit="'+i+'">تعديل</button>' +
    '<button class="btn btn-sm btn-ghost" data-del="'+i+'" style="color:var(--red)">حذف</button></span></div></div>').join('')
    : '<div class="empty">السلة فاضية<br><span class="small">دوس على صنف من المنيو عشان تضيفه</span></div>';
  $$('#cart-lines [data-inc]').forEach(b=>b.onclick=()=>{ cart.lines[+b.dataset.inc].qty++; renderCart(); });
  $$('#cart-lines [data-dec]').forEach(b=>b.onclick=()=>{ const l=cart.lines[+b.dataset.dec]; l.qty--; if(l.qty<1) cart.lines.splice(+b.dataset.dec,1); renderCart(); });
  $$('#cart-lines [data-del]').forEach(b=>b.onclick=()=>{ cart.lines.splice(+b.dataset.del,1); renderCart(); });
  $$('#cart-lines [data-edit]').forEach(b=>b.onclick=()=>{
    const l=cart.lines[+b.dataset.edit];
    if(l.combo_id || !l.item_id){ toast('الكومبو بيتعدل بالحذف والإضافة من جديد'); return; }
    openItemModal(byId('menu_items',l.item_id), +b.dataset.edit);
  });
  const t=cartTotals(), st=settings();
  foot.innerHTML =
    '<div class="tot-row"><span>المجموع الفرعي</span><span class="money">'+money(t.subtotal)+'</span></div>' +
    (t.discount?'<div class="tot-row" style="color:var(--green)"><span>خصم'+(cart.discount_reason?' — '+esc(cart.discount_reason):'')+(t.offer_label?' (منه عرض: '+esc(t.offer_label)+')':'')+'</span><span class="money">− '+money(t.discount)+'</span></div>':'') +
    (cart.type==='dine_in'?'<div class="tot-row"><span>خدمة '+num(st.service_rate)+'%</span><span class="money">'+money(t.service_charge)+'</span></div>':'') +
    '<div class="tot-row"><span>ضريبة '+num(st.tax_rate)+'%</span><span class="money">'+money(t.tax)+'</span></div>' +
    (cart.type==='delivery'?'<div class="tot-row"><span>رسوم توصيل</span><span class="money">'+money(t.delivery_fee)+'</span></div>':'') +
    '<div class="tot-row grand"><span>الإجمالي</span><span class="money">'+money(t.total)+'</span></div>' +
    (cart.notes?'<div class="small" style="color:var(--orange-dark);margin-top:8px">📝 '+esc(cart.notes)+'</div>':'') +
    '<div class="grid mt" style="grid-template-columns:1fr 1fr;gap:10px">' +
      '<button class="btn btn-orange" id="send-kitchen" style="min-height:58px">👨‍🍳 إرسال للمطبخ</button>' +
      '<button class="btn btn-primary" id="pay-now" style="min-height:58px">💵 دفع</button>' +
    '</div>' +
    channelButtonsHTML() +
    '<div class="cart-actions">' +
      '<button class="btn" id="cart-discount">🏷️ خصم'+(t.discount?' ('+money(t.discount)+')':'')+'</button>' +
      '<button class="btn" id="cart-note">📝 ملاحظة على الطلب</button>' +
      '<button class="btn" id="cart-hold">⏸️ تعليق الطلب</button>' +
      '<button class="btn" id="cart-print">🖨️ طباعة الفاتورة</button>' +
      '<button class="btn" id="cart-cancel" style="color:var(--red)">🗑️ إلغاء / تفريغ</button>' +
    '</div>';
  $('#cart-discount').onclick=()=>{
    openModal('خصم على الطلب',
      '<label>خصم يدوي (ج.م)</label><div class="row mb"><input id="disc-in" type="number" min="0" step="0.01" value="'+cart.discount+'" style="flex:1">' +
      '<button class="btn" id="disc-go">تطبيق الخصم</button></div>' +
      '<label>سبب الخصم</label><select id="disc-reason" class="mb">' +
      DISCOUNT_REASONS.map(r=>'<option value="'+esc(r)+'"'+(cart.discount_reason===r?' selected':'')+'>'+esc(r)+'</option>').join('') +
      '</select>' +
      '<label>أو كود خصم</label><div class="row mb"><input id="coupon-in" placeholder="WELCOME10" value="'+esc(cart.coupon)+'" style="flex:1" dir="ltr">' +
      '<button class="btn" id="coupon-go">تطبيق الكود</button></div>' +
      (cart.discount?'<button class="btn btn-block" id="disc-clear" style="color:var(--red)">شيل الخصم الحالي ('+money(cart.discount)+')</button>':''));
    $('#disc-go').onclick=()=>{ cart.discount=Math.max(0,num($('#disc-in').value)); cart.discount_reason=$('#disc-reason').value; cart.coupon=''; closeModal(); renderCart(); };
    $('#coupon-go').onclick=()=>{
      const code=$('#coupon-in').value.trim().toUpperCase();
      const c=DB.coupons.find(x=>x.code===code && x.is_active!==false);
      if(!c){ toast('الكود مش صحيح أو مش شغال',true); return; }
      if(!couponAllowedOn(c,cartChannelKey())){
        toast('الكوبون ده مش شغال على قناة «'+(L.channel[cartChannelKey()]||cartChannelKey())+'» — شغال على: '+couponChannelLabel(c),true); return; }
      const now=Date.now();
      if(c.starts_at && new Date(c.starts_at).getTime()>now){ toast('الكوبون لسه ما بدأش',true); return; }
      if(c.ends_at && new Date(c.ends_at).getTime()<now){ toast('الكوبون ده انتهى',true); return; }
      const used=(DB.coupon_redemptions||[]).filter(r=>r.coupon_id===c.id).length;
      if(num(c.max_uses)>0 && Math.max(used,num(c.used_count))>=num(c.max_uses)){ toast('الكوبون وصل لحد الاستخدام الأقصى',true); return; }
      if(t.subtotal<num(c.min_order)){ toast('الكوبون ده لطلبات من '+money(c.min_order),true); return; }
      cart.coupon=code; cart.discount_reason='كوبون '+code;
      cart.discount = c.discount_type==='percent' ? r2(t.subtotal*num(c.value)/100)
        : c.discount_type==='free_delivery' ? t.delivery_fee : num(c.value);
      closeModal(); toast('اتطبق خصم '+money(cart.discount)); renderCart();
    };
    const dc=$('#disc-clear');
    if(dc) dc.onclick=()=>{ cart.discount=0; cart.discount_reason=''; cart.coupon=''; closeModal(); renderCart(); };
  };
  wireChannelButtons();
  $('#cart-hold').onclick=holdCart;
  $('#cart-note').onclick=()=>{
    openModal('ملاحظة على الطلب',
      '<label>الملاحظة</label><textarea id="cart-note-in" placeholder="مثال: العميل مستعجل / بدون بصل في الطلب كله">'+esc(cart.notes)+'</textarea>' +
      '<button class="btn btn-primary btn-block mt" id="cart-note-save">حفظ الملاحظة</button>');
    $('#cart-note-save').onclick=()=>{ cart.notes=$('#cart-note-in').value.trim(); closeModal(); renderCart(); };
  };
  $('#cart-print').onclick=()=>{
    if(cart.editing_order_id){ printReceipt(byId('orders',cart.editing_order_id)); return; }
    if(!cart.lines.length){ toast('السلة فاضية — ضيف أصناف الأول',true); return; }
    printCartReceipt();
  };
  $('#cart-cancel').onclick=()=>{
    if(!cart.lines.length && !cart.notes && !cart.discount){ toast('السلة فاضية أصلًا'); return; }
    confirmBox('تلغي الطلب الحالي وتفرغ السلة؟', ()=>{ resetCart(); render(); }, 'أيوه، إلغاء وتفريغ');
  };
  $('#send-kitchen').onclick=async()=>{ const o=await submitCart('preparing'); if(o){ toast('طلب '+orderLabel(o)+' راح المطبخ 👨‍🍳'); resetCart(); render(); } };
  $('#pay-now').onclick=async()=>{
    const o=await submitCart(cart.type==='dine_in'?'preparing':'accepted');
    if(o){ cart.editing_order_id=o.id; openPayment(o.id, ()=>{ resetCart(); render(); }); }
  };
}
async function submitCart(status){
  if(!cart.lines.length){ toast('السلة فاضية — ضيف أصناف الأول',true); return null; }
  if(cart.type==='dine_in' && !cart.table_id){ toast('اختار الطاولة الأول',true); return null; }
  if(cart.type==='delivery'){
    if(!cart.zone_id){ toast('اختار منطقة التوصيل',true); return null; }
    const zone=byId('delivery_zones',cart.zone_id), t0=cartTotals();
    if(t0.subtotal<num(zone.min_order)){ toast('الحد الأدنى للتوصيل في '+zone.name+' هو '+money(zone.min_order),true); return null; }
    if(!cart.customer_phone){ toast('اكتب موبايل العميل',true); return null; }
    if(isBlacklisted(cart.customer_phone) && session.role!=='admin'){ toast('⛔ العميل ده محظور — المدير بس يقدر يكمل الطلب',true); return null; }
  }
  /* تسجيل العميل تلقائيًا وربط الطلب بملفه (دليفري/استلام/تيك أواي) */
  if(cart.customer_phone){
    const c=ensureCustomer(cart.customer_name, cart.customer_phone);
    if(c){ cart.customer_id=c.id; if(!cart.customer_name) cart.customer_name=c.name; }
  }
  const t=cartTotals();
  let order;
  const editingOld = cart.editing_order_id ? byId('orders',cart.editing_order_id) : null;
  const oldStatus = editingOld ? editingOld.status : null;
  const oldUsage = (editingOld && editingOld.stock_state==='deducted')
    ? usageForLines(orderLines(editingOld.id)) : {};
  if(cart.editing_order_id){
    order=byId('orders',cart.editing_order_id);
    orderLines(order.id).forEach(l=>{ lineMods(l.id).forEach(m=>dbDelete('order_item_modifiers',m.id)); dbDelete('order_items',l.id); });
    dbUpdate('orders',order.id,{order_type:cart.type,table_id:cart.table_id||null,zone_id:cart.zone_id||null,
      customer_id:cart.customer_id||null,channel:cart.channel||'pos',coupon_code:cart.coupon||null,
      customer_name:cart.customer_name,customer_phone:cart.customer_phone,subtotal:t.subtotal,discount:t.discount,
      discount_reason:cart.discount_reason||'',service_charge:t.service_charge,tax:t.tax,delivery_fee:t.delivery_fee,total:t.total,status:status,notes:cart.notes||''});
  } else {
    order={id:uid(),tenant_id:tenant().id,branch_id:branch().id,order_number:null,type_number:null,invoice_number:null,
      channel:cart.channel||'pos',order_type:cart.type,status:status,table_id:cart.table_id||null,
      customer_id:cart.customer_id||null,customer_name:cart.customer_name||'',customer_phone:cart.customer_phone||'',
      driver_id:null,zone_id:cart.zone_id||null,coupon_code:cart.coupon||null,
      cashier_id:session.role==='waiter'?null:session.user_id,waiter_id:session.role==='waiter'?session.user_id:null,
      subtotal:t.subtotal,discount:t.discount,discount_reason:cart.discount_reason||'',service_charge:t.service_charge,
      tax:t.tax,delivery_fee:t.delivery_fee,total:t.total,paid:0,notes:cart.notes||'',created_at:nowISO()};
    order.type_number=await claimDocNumber(cart.type);
    order.invoice_number=await claimDocNumber('sales_invoice');
    DB.orders.push(order); persist();
    if(MODE==='live'){
      try{ await insertOrderOnServer(order); }
      catch(e){
        order.order_number=nextOrderNumber();
        enqueueSync({table:'orders',method:'POST',path:'orders',body:serverRow('orders',order)});
        setConn('offline');
        toast('تعذر الحفظ على السيرفر — البيانات محفوظة محليًا', true);
      }
    } else order.order_number=nextOrderNumber();
    cacheDB();
  }
  cart.lines.forEach(l=>{
    const li=dbInsert('order_items',{id:uid(),order_id:order.id,item_id:l.item_id,item_name:l.item_name,
      variant_name:l.variant_name||'',qty:l.qty,unit_price:l.unit_price,line_total:r2(l.qty*l.unit_price),
      station:l.station||'grill',status:'pending',notes:l.notes||''});
    (l.mods||[]).forEach(m=>dbInsert('order_item_modifiers',{id:uid(),order_item_id:li.id,name:m.name,price:m.price,qty:1}));
  });
  /* خصم المخزون بالفرق بس: تعديل الطلب ما يخصمش المكونات مرتين،
     ولو الكمية قلّت الفرق بيرجع للمخزون */
  applyStockDelta(order, oldUsage, usageForLines(cart.lines),
    cart.editing_order_id ? 'تعديل طلب '+orderLabel(order) : 'بيع طلب '+orderLabel(order));
  order.stock_state='deducted'; order.stock_restored={}; cacheDB();
  if(cart.type==='dine_in' && cart.table_id) dbUpdate('dining_tables',cart.table_id,{status:'occupied'});
  /* قناة خارجية + عمولة */
  const oldLink=channelLinkOf(order.id);
  if(cart.channel_id){
    const ch=byId('order_channels',cart.channel_id);
    const link={channel_id:cart.channel_id,aggregator_ref:cart.aggregator_ref||'',
      commission_rate:ch?num(ch.commission_rate):0,commission_amount:r2(t.total*(ch?num(ch.commission_rate):0)/100)};
    if(oldLink) dbUpdate('order_channel_links',oldLink.id,link);
    else dbInsert('order_channel_links',Object.assign({id:uid(),order_id:order.id,created_at:nowISO()},link));
  } else if(oldLink) dbDelete('order_channel_links',oldLink.id);
  const isNewOrder=!cart.editing_order_id;
  if(isNewOrder && cart.coupon){
    const c=DB.coupons.find(x=>x.code===cart.coupon);
    if(c){
      dbInsert('coupon_redemptions',{id:uid(),tenant_id:tenant().id,coupon_id:c.id,order_id:order.id,
        customer_phone:cart.customer_phone||'',discount_amount:t.discount,created_at:nowISO()});
      if(EXT_SQL) dbUpdate('coupons',c.id,{used_count:num(c.used_count)+1});
      else c.used_count=num(c.used_count)+1;
    }
  }
  if(isNewOrder && cart.customer_id){
    const c=byId('customers',cart.customer_id);
    const pts=Math.floor(t.total/loyaltyDivisor());
    if(c && pts>0){
      dbUpdate('customers',c.id,{loyalty_points:num(c.loyalty_points)+pts});
      dbInsert('loyalty_ledger',{id:uid(),tenant_id:tenant().id,customer_id:c.id,order_id:order.id,
        points:pts,type:'earn',note:'نقاط طلب '+orderLabel(order),user_id:session.user_id,created_at:nowISO()});
    }
  }
  audit('order','طلب '+orderLabel(order)+' — '+money(t.total));
  recordStatusHistory(order, oldStatus, status,
    cart.editing_order_id ? 'تعديل طلب من الكاشير' : 'طلب جديد من الكاشير');
  recordDiscountsApplied(order, t);
  if(!cart.editing_order_id && order.channel!=='pos')
    notify('online_order','طلب جديد '+orderLabel(order), channelLabelOf(order)+' — '+money(order.total), order.id);
  return order;
}
function deductStock(line){
  const deductRecipe=(recipeId,mult,label,depth)=>{
    if(depth>4) return;
    DB.recipe_lines.filter(rl=>rl.recipe_id===recipeId).forEach(rl=>{
      const waste=1+num(rl.waste_percent)/100;
      if(rl.sub_recipe_id){ deductRecipe(rl.sub_recipe_id,mult*num(rl.qty)*waste,label,depth+1); return; }
      const ing=byId('ingredients',rl.ingredient_id); if(!ing) return;
      const used=Math.round(num(rl.qty)*mult*waste*1000)/1000;
      dbUpdate('ingredients',ing.id,{stock_qty:r2(num(ing.stock_qty)-used)});
      dbInsert('stock_movements',{id:uid(),branch_id:branch().id,ingredient_id:ing.id,type:'consumption',qty:-used,
        reason:'بيع: '+label,created_at:nowISO()});
      /* خصم من أقدم دفعة صلاحية الأول (FEFO) */
      let left=used;
      (DB.ingredient_batches||[]).filter(b=>b.ingredient_id===ing.id && num(b.qty_remaining)>0)
        .sort((a,b)=>String(a.expiry_date||'9999').localeCompare(String(b.expiry_date||'9999')))
        .forEach(b=>{ if(left<=0) return; const take=Math.min(left,num(b.qty_remaining)); left=r2(left-take);
          dbUpdate('ingredient_batches',b.id,{qty_remaining:r2(num(b.qty_remaining)-take)}); });
    });
  };
  if(line.combo_id){
    (DB.combo_items||[]).filter(x=>x.combo_id===line.combo_id).forEach(x=>{
      const r=DB.recipes.find(rr=>rr.item_id===x.item_id);
      if(r) deductRecipe(r.id,num(x.qty)*line.qty,line.item_name+' × '+line.qty,0);
    });
    return;
  }
  const recipe=DB.recipes.find(r=>r.item_id===line.item_id);
  if(recipe) deductRecipe(recipe.id,line.qty,line.item_name+' × '+line.qty,0);
}

/* ---------- الدفع والطباعة ---------- */
function openPayment(orderId, onDone){
  const order=byId('orders',orderId); if(!order) return;
  const remaining=()=>r2(num(order.total)-num(order.paid));
  let splits=[], method=(customerPayMethods(true)[0]||{}).code||'cash', received='', tip='';
  const draw=()=>{
    const rem=remaining(), splitSum=r2(splits.reduce((s,p)=>s+p.amount,0));
    const left=r2(rem-splitSum);
    const change = method==='cash' && received!=='' ? r2(num(received)-Math.max(left,0)) : 0;
    openModal('دفع طلب '+orderLabel(order),
      '<div class="spread mb"><span class="bold">'+esc(L.type[order.order_type])+(order.table_id?' · '+esc(tableLabel(order.table_id)):'')+(order.customer_name?' · '+esc(order.customer_name):'')+'</span>'+statusBadge(order.status)+'</div>' +
      '<div class="tot-row"><span>الإجمالي</span><span class="money">'+money(order.total)+'</span></div>' +
      '<div class="tot-row"><span>المدفوع قبل كده</span><span class="money">'+money(order.paid)+'</span></div>' +
      '<div class="tot-row grand"><span>المتبقي</span><span class="money">'+money(rem)+'</span></div>' +
      (splits.length?'<div class="mt">'+splits.map((p,i)=>'<div class="spread" style="padding:7px 0;border-bottom:1px dashed var(--line)"><span>'+esc(payLabel(p.method))+(p.gift_code?' ('+esc(p.gift_code)+')':'')+(p.points?' ('+p.points+' نقطة)':'')+'</span><span class="row"><b class="money">'+money(p.amount)+'</b><button class="btn btn-sm btn-ghost" data-rmsplit="'+i+'" style="color:var(--red)">✕</button></span></div>').join('')+'</div>':'') +
      '<label class="mt">طريقة الدفع</label><div class="pay-methods mb">' +
        customerPayMethods(true).map(m=>'<button class="opt'+(method===m.code?' on':'')+'" data-method="'+m.code+'" style="text-align:center">'+payMethodIcon(m.code)+' '+esc(m.name)+'</button>').join('') +
      '</div>' +
      (method==='instapay'?'<p class="small muted mb">انستاباي: <b dir="ltr">'+esc(settings().instapay||'—')+'</b> — اتأكد من التحويل قبل التأكيد</p>':'') +
      (method==='wallet'?'<p class="small muted mb">رقم المحفظة: <b dir="ltr">'+esc(settings().wallet_number||'—')+'</b></p>':'') +
      (method==='credit'&&!order.customer_id?'<p class="small mb" style="color:var(--red)">الآجل محتاج عميل مسجل على الطلب</p>':'') +
      (method==='card_terminal'?'<p class="small muted mb">ماكينة كارت خارجية — تسجيل بس، اتأكد إن العملية اتقبلت على الماكينة</p>':'') +
      (method==='bank_transfer'?'<p class="small muted mb">تحويل بنكي — تسجيل بس، اتأكد من وصول التحويل</p>':'') +
      (method==='aggregator'?'<p class="small muted mb">المبلغ متجمع عند التطبيق (طلبات/المنيوز) وهيتسوى معاهم بعدين</p>':'') +
      '<div class="card" style="background:#FFFBEB;margin-top:12px"><b>🎁 بطاقة هدية / ⭐ نقاط ولاء</b>' +
      '<div class="row mt"><input id="pay-gift" placeholder="كود بطاقة الهدية" dir="ltr" style="flex:1;min-width:150px">' +
      '<button class="btn" id="pay-gift-go">استخدام البطاقة</button></div>' +
      (order.customer_id && byId('customers',order.customer_id)
        ? '<div class="row mt"><span class="small bold">نقاط العميل: '+num(byId('customers',order.customer_id).loyalty_points)+' نقطة = '+money(num(byId('customers',order.customer_id).loyalty_points)*loyaltyPointValue())+'</span>' +
          '<button class="btn btn-sm btn-orange" id="pay-loyalty-go">استبدال النقاط</button></div>'
        : '<p class="small muted mt">استبدال النقاط محتاج عميل مسجل على الطلب</p>') +
      '</div>' +
      '<div class="form-grid"><div><label>المبلغ</label><input id="pay-amount" type="number" min="0" step="0.01" value="'+Math.max(left,0)+'"></div>' +
      '<div><label>المستلم من العميل (كاش)</label><input id="pay-recv" type="number" min="0" step="0.01" value="'+esc(received)+'" placeholder="0"></div>' +
      '<div><label>بقشيش (اختياري)</label><input id="pay-tip" type="number" min="0" step="0.01" value="'+esc(tip)+'" placeholder="0"></div></div>' +
      '<div class="quick-cash mt">'+[50,100,200,500].map(v=>'<button class="chip" data-quick="'+v+'">'+v+'</button>').join('')+
      '<button class="chip" data-quick="exact">المبلغ بالظبط</button></div>' +
      (received!==''?'<div class="tot-row grand"><span>الباقي للعميل</span><span class="money" style="color:'+(change<0?'var(--red)':'var(--green)')+'">'+money(change)+'</span></div>':'') +
      '<div class="grid mt" style="grid-template-columns:1fr 1fr;gap:10px">' +
        '<button class="btn" id="pay-add">+ إضافة دفعة (تقسيم)</button>' +
        '<button class="btn btn-green" id="pay-confirm" style="min-height:58px">✅ تأكيد الدفع</button>' +
      '</div>' +
      '<button class="btn btn-block mt" id="pay-split">🧾 تقسيم الفاتورة (أجزاء / أصناف / بالتساوي)</button>' +
      '<button class="btn btn-block mt" id="pay-print">🖨️ طباعة فاتورة</button>',
      {focus:false});
    const tipEl=$('#pay-tip'); if(tipEl) tipEl.oninput=e=>{ tip=e.target.value; };
    $$('#modal-body [data-method]').forEach(b=>b.onclick=()=>{ method=b.dataset.method; received=''; draw(); });
    $$('#modal-body [data-rmsplit]').forEach(b=>b.onclick=()=>{ splits.splice(+b.dataset.rmsplit,1); draw(); });
    $$('#modal-body [data-quick]').forEach(b=>b.onclick=()=>{
      received = b.dataset.quick==='exact' ? String(Math.max(left,0)) : b.dataset.quick; draw();
    });
    $('#pay-recv').oninput=e=>{ received=e.target.value; const c=$('#modal-body .tot-row.grand:last-of-type'); };
    $('#pay-recv').onchange=()=>draw();
    $('#pay-add').onclick=()=>{
      const amt=r2(num($('#pay-amount').value));
      if(amt<=0){ toast('اكتب مبلغ صح',true); return; }
      splits.push({method:method,amount:amt}); received=''; draw();
    };
    $('#pay-gift-go').onclick=()=>{
      const code=$('#pay-gift').value.trim().toUpperCase();
      const g=(DB.gift_cards||[]).find(x=>x.code===code);
      if(!g){ toast('بطاقة الهدية مش موجودة',true); return; }
      if(g.status!=='active' || num(g.balance)<=0){ toast('البطاقة دي مش شغالة أو رصيدها خلص',true); return; }
      if(splits.some(x=>x.gift_code===code)){ toast('البطاقة دي اتضافت خلاص',true); return; }
      const amt=r2(Math.min(num(g.balance), Math.max(left,0)));
      if(amt<=0){ toast('مافيش مبلغ متبقي للدفع',true); return; }
      splits.push({method:'gift_card',amount:amt,gift_code:code,gift_id:g.id}); draw();
    };
    const loyBtn=$('#pay-loyalty-go');
    if(loyBtn) loyBtn.onclick=()=>{
      const c=byId('customers',order.customer_id);
      const maxPts=Math.min(num(c.loyalty_points), Math.floor(Math.max(left,0)/Math.max(loyaltyPointValue(),0.01)));
      if(maxPts<=0){ toast('النقاط مش كفاية أو مافيش متبقي',true); return; }
      if(splits.some(x=>x.method==='loyalty')){ toast('النقاط اتضافت خلاص',true); return; }
      splits.push({method:'loyalty',amount:r2(maxPts*loyaltyPointValue()),points:maxPts}); draw();
    };
    $('#pay-print').onclick=()=>printReceipt(order);
    $('#pay-split').onclick=()=>splitBillFlow(order);
    $('#pay-confirm').onclick=()=>{
      const amt=r2(num($('#pay-amount').value));
      const all=splits.slice();
      if(amt>0) all.push({method:method,amount:amt});
      if(!all.length){ toast('مافيش مبلغ للدفع',true); return; }
      const sum=r2(all.reduce((s,p)=>s+p.amount,0));
      if(sum>rem+0.01){ toast('المبلغ أكبر من المتبقي ('+money(rem)+')',true); return; }
      const tipAmt=Math.max(0,r2(num(tip)));
      if(all.some(p=>p.method==='credit')){
        if(!order.customer_id){ toast('الآجل محتاج عميل مسجل',true); return; }
        const c=byId('customers',order.customer_id);
        const creditAmt=all.filter(p=>p.method==='credit').reduce((s,p)=>s+p.amount,0);
        if(c && num(c.credit_limit)>0 && num(c.credit_balance)+creditAmt>num(c.credit_limit)){
          toast('هيعدي حد الآجل بتاع '+c.name,true); return;
        }
        if(c){
          const nb=r2(num(c.credit_balance)+creditAmt);
          dbUpdate('customers',c.id,{credit_balance:nb});
          dbInsert('customer_credit_ledger',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,
            customer_id:c.id,order_id:order.id,type:'charge',amount:creditAmt,balance_after:nb,
            method:'credit',note:'آجل طلب '+orderLabel(order),user_id:session.user_id,created_at:nowISO()});
        }
      }
      const shift=openShift();
      all.forEach(p=>{
        if(p.method==='gift_card' && p.gift_id){
          const g=byId('gift_cards',p.gift_id);
          if(g){
            const nb=r2(num(g.balance)-p.amount);
            dbUpdate('gift_cards',g.id,{balance:nb,status:nb<=0?'used':'active'});
            dbInsert('gift_card_ledger',{id:uid(),gift_card_id:g.id,order_id:order.id,type:'redeem',
              amount:-p.amount,balance_after:nb,note:'دفع طلب '+orderLabel(order),user_id:session.user_id,created_at:nowISO()});
          }
        }
        if(p.method==='loyalty' && order.customer_id){
          const c=byId('customers',order.customer_id);
          if(c){
            dbUpdate('customers',c.id,{loyalty_points:Math.max(0,num(c.loyalty_points)-num(p.points))});
            dbInsert('loyalty_ledger',{id:uid(),tenant_id:tenant().id,customer_id:c.id,order_id:order.id,
              points:-num(p.points),type:'redeem',note:'استبدال في طلب '+orderLabel(order),user_id:session.user_id,created_at:nowISO()});
          }
        }
        /* قبل تنفيذ SQL phase2: هدية/ولاء تتسجل آجل بمرجع واضح؛
           وطرق phase4 الجديدة بتتحول في serverRow لحد تنفيذ SQL phase4 */
        const method=(p.method==='gift_card'||p.method==='loyalty') && !EXT_SQL ? 'credit' : p.method;
        const reference=p.method==='gift_card'?'gift:'+(p.gift_code||''):p.method==='loyalty'?'loyalty:'+(p.points||''):'';
        dbInsert('payments',{id:uid(),order_id:order.id,shift_id:shift?shift.id:null,
          method:method,amount:p.amount,tip_amount:(p===all[0]?tipAmt:0),
          reference:reference||null,user_id:session.user_id,created_at:nowISO()});
      });
      const newPaid=r2(num(order.paid)+sum);
      const patch={paid:newPaid};
      const fromStatus=order.status;
      if(newPaid>=num(order.total)-0.01 && !['cancelled'].includes(order.status)){
        patch.status = order.order_type==='delivery' && order.status==='out_for_delivery' ? 'delivered' : 'completed';
        if(order.table_id) dbUpdate('dining_tables',order.table_id,{status:'dirty'});
      }
      if(tipAmt>0) patch.tip_amount=r2(num(order.tip_amount)+tipAmt);
      dbUpdate('orders',order.id,patch);
      if(patch.status && patch.status!==fromStatus)
        recordStatusHistory(order, fromStatus, patch.status, 'اكتمل الدفع');
      audit('payment','دفع '+money(sum)+' لطلب '+orderLabel(order)+(tipAmt>0?' + بقشيش '+money(tipAmt):''));
      closeModal();
      toast('اتسجل دفع '+money(sum)+' لطلب '+orderLabel(order)+' ✅');
      printReceipt(byId('orders',order.id));
      if(onDone) onDone(); else render();
    };
  };
  draw();
}
/* طباعة حراري: بنقيس طول المحتوى فعليًا ونحط @page بعرض الطابعة وارتفاع صريح بالمليمتر على قده بالظبط.
   ممنوع size:80mm auto لأنه بيطلع A4 في متصفحات كتير (قاعدة محمد الثابتة). */
function printThermal(html, jobType, orderId){
  const silent=(DB.integration_settings||[]).find(x=>x.provider==='silent_print' && x.is_enabled);
  if(DB.print_jobs){
    dbInsert('print_jobs',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,order_id:orderId||null,
      job_type:jobType||'receipt',printer_name:silent&&silent.settings?(silent.settings.printer_name||'طابعة الكاشير'):'طابعة الكاشير',
      status:silent?'queued':'printed',payload:{html_length:html.length},attempts:silent?0:1,
      created_at:nowISO(),printed_at:silent?null:nowISO(),error:''});
  }
  if(silent){ toast('اتبعتت الطباعة لطابور الطباعة الصامتة 🖨️'); return; }
  const st=settings(), width=num(st.printer_width)||80;
  const area=$('#print-area');
  area.innerHTML=html;
  area.classList.add('measuring');
  const px=area.scrollHeight;
  area.classList.remove('measuring');
  const heightMm=Math.max(40, Math.ceil(px*25.4/96)+4);
  let style=$('#print-page-style');
  if(!style){ style=document.createElement('style'); style.id='print-page-style'; document.head.appendChild(style); }
  style.textContent='@page{ size:'+width+'mm '+heightMm+'mm; margin:0; } @media print{ html,body{width:'+width+'mm} }';
  setTimeout(()=>window.print(), 60);
}
function receiptHead(){
  return (receiptShow('name')?'<h2>'+esc(tenant().name||'المطعم')+'</h2>':'') +
    '<div class="c">'+(receiptShow('name')?esc(branch().name||'')+'<br>':'') +
    (receiptShow('address')&&branch().address?esc(branch().address)+'<br>':'') +
    (receiptShow('phone')&&branch().phone?'<span dir="ltr">'+esc(branch().phone)+'</span>':'')+'</div>';
}
const receiptThanks=()=>receiptShow('thanks')
  ? '<hr><div class="c">'+esc(appSetting('receipt_thanks','شكرًا لزيارتكم ❤️'))+'<br>'+esc(VERSION)+'</div>'
  : '<hr><div class="c">'+esc(VERSION)+'</div>';
function printCartReceipt(){
  const st=settings(), width=num(st.printer_width)||80, t=cartTotals();
  printThermal('<div class="receipt" style="width:'+(width-4)+'mm">' + receiptHead() +
    '<hr><div class="r"><span>فاتورة مبدئية</span><span>'+esc(L.type[cart.type])+'</span></div>' +
    '<div class="r"><span>'+dateOf(nowISO())+' '+timeOf(nowISO())+'</span>'+(cart.table_id?'<span>'+esc(tableLabel(cart.table_id))+'</span>':'<span></span>')+'</div>' +
    (receiptShow('customer')&&cart.customer_name?'<div class="r"><span>'+esc(cart.customer_name)+'</span><span dir="ltr">'+esc(cart.customer_phone||'')+'</span></div>':'') +
    '<hr>' +
    cart.lines.map(l=>'<div class="r"><span>'+num(l.qty)+' × '+esc(l.item_name)+(l.variant_name?' ('+esc(l.variant_name)+')':'')+'</span><span>'+money(l.qty*l.unit_price)+'</span></div>' +
      (l.mods||[]).map(m=>'<div class="r" style="padding-inline-start:14px;font-size:12px"><span>+ '+esc(m.name)+'</span></div>').join('') +
      (l.notes?'<div style="padding-inline-start:14px;font-size:12px">📝 '+esc(l.notes)+'</div>':'')).join('') +
    '<hr>' +
    '<div class="r"><span>المجموع الفرعي</span><span>'+money(t.subtotal)+'</span></div>' +
    (receiptShow('discount')&&t.discount?'<div class="r"><span>خصم</span><span>− '+money(t.discount)+'</span></div>':'') +
    (receiptShow('service')&&cart.type==='dine_in'?'<div class="r"><span>خدمة '+num(st.service_rate)+'%</span><span>'+money(t.service_charge)+'</span></div>':'') +
    (receiptShow('tax')?'<div class="r"><span>ضريبة '+num(st.tax_rate)+'%'+(appSetting('tax_inclusive','0')==='1'?' (شاملة)':'')+'</span><span>'+money(t.tax)+'</span></div>':'') +
    (cart.type==='delivery'?'<div class="r"><span>رسوم توصيل</span><span>'+money(t.delivery_fee)+'</span></div>':'') +
    '<div class="r big"><span>الإجمالي</span><span>'+money(t.total)+'</span></div>' +
    (receiptShow('notes')&&cart.notes?'<hr><div>📝 '+esc(cart.notes)+'</div>':'') +
    receiptThanks()+'</div>');
}
function printKitchenBon(order){
  const st=settings(), width=num(st.printer_width)||80;
  const lines=orderLines(order.id);
  printThermal('<div class="receipt" style="width:'+(width-4)+'mm">' +
    '<h2>بون مطبخ</h2>' +
    '<div class="c">'+esc(tenant().name||'المطعم')+' · '+esc(branch().name||'')+'</div>' +
    '<hr><div class="r big"><span>طلب '+esc(orderLabel(order))+'</span><span>'+esc(L.type[order.order_type])+'</span></div>' +
    '<div class="r"><span>'+dateOf(order.created_at)+' '+timeOf(order.created_at)+'</span>'+(order.table_id?'<span>'+esc(tableLabel(order.table_id))+'</span>':'<span>'+esc(L.channel[order.channel]||'')+'</span>')+'</div>' +
    '<hr>' +
    lines.map(l=>'<div class="r big"><span>'+num(l.qty)+' × '+esc(l.item_name)+(l.variant_name?' ('+esc(l.variant_name)+')':'')+'</span></div>' +
      lineMods(l.id).map(m=>'<div style="padding-inline-start:14px">+ '+esc(m.name)+'</div>').join('') +
      (l.notes?'<div style="padding-inline-start:14px;font-weight:900">📝 '+esc(l.notes)+'</div>':'')).join('') +
    (order.notes?'<hr><div style="font-weight:900">📝 '+esc(order.notes)+'</div>':'') +
    '<hr><div class="c">'+esc(VERSION)+'</div></div>');
}
function printReceipt(order){
  const st=settings(), width=num(st.printer_width)||80;
  const lines=orderLines(order.id);
  const pays=DB.payments.filter(p=>p.order_id===order.id);
  printThermal(
  '<div class="receipt" style="width:'+(width-4)+'mm">' + receiptHead() +
    '<hr><div class="r"><span>طلب '+esc(orderLabel(order))+'</span><span>'+esc(L.type[order.order_type])+'</span></div>' +
    '<div class="r"><span>فاتورة مبيعات '+esc(invoiceLabel(order))+'</span><span>'+esc(channelLabelOf(order))+'</span></div>' +
    '<div class="r"><span>ماكينة رقم '+esc(appSetting('machine_no','1'))+'</span><span>'+esc(session?session.full_name:'')+'</span></div>' +
    '<div class="r"><span>'+dateOf(order.created_at)+' '+timeOf(order.created_at)+'</span><span>'+esc(L.channel[order.channel]||'')+'</span></div>' +
    (order.table_id?'<div class="r"><span>'+esc(tableLabel(order.table_id))+'</span></div>':'') +
    (receiptShow('customer')&&order.customer_name?'<div class="r"><span>'+esc(order.customer_name)+'</span><span dir="ltr">'+esc(order.customer_phone||'')+'</span></div>':'') +
    '<hr>' +
    lines.map(l=>'<div class="r"><span>'+num(l.qty)+' × '+esc(l.item_name)+(l.variant_name?' ('+esc(l.variant_name)+')':'')+'</span><span>'+money(l.line_total)+'</span></div>' +
      lineMods(l.id).map(m=>'<div class="r" style="padding-inline-start:14px;font-size:12px"><span>+ '+esc(m.name)+'</span></div>').join('') +
      (l.notes?'<div style="padding-inline-start:14px;font-size:12px">📝 '+esc(l.notes)+'</div>':'')).join('') +
    '<hr>' +
    '<div class="r"><span>المجموع الفرعي</span><span>'+money(order.subtotal)+'</span></div>' +
    (receiptShow('discount')&&num(order.discount)?'<div class="r"><span>خصم</span><span>− '+money(order.discount)+'</span></div>':'') +
    (receiptShow('service')&&num(order.service_charge)?'<div class="r"><span>خدمة '+num(st.service_rate)+'%</span><span>'+money(order.service_charge)+'</span></div>':'') +
    (receiptShow('tax')?'<div class="r"><span>ضريبة '+num(st.tax_rate)+'%'+(appSetting('tax_inclusive','0')==='1'?' (شاملة)':'')+'</span><span>'+money(order.tax)+'</span></div>':'') +
    (num(order.delivery_fee)?'<div class="r"><span>رسوم توصيل</span><span>'+money(order.delivery_fee)+'</span></div>':'') +
    '<div class="r big"><span>الإجمالي</span><span>'+money(order.total)+'</span></div>' +
    pays.map(p=>'<div class="r"><span>دفع '+esc(payLabelOf(p))+'</span><span>'+money(p.amount)+'</span></div>').join('') +
    (pays.reduce((s,p)=>s+num(p.tip_amount),0)>0?'<div class="r"><span>بقشيش</span><span>'+money(pays.reduce((s,p)=>s+num(p.tip_amount),0))+'</span></div>':'') +
    (num(order.paid)<num(order.total)?'<div class="r big"><span>المتبقي</span><span>'+money(num(order.total)-num(order.paid))+'</span></div>':'') +
    (receiptShow('notes')&&order.notes?'<hr><div>📝 '+esc(order.notes)+'</div>':'') +
    receiptThanks() +
  '</div>');
}
function advanceOrder(order){
  const flow={new:'accepted',accepted:'preparing',preparing:'ready',
    ready:order.order_type==='delivery'?'out_for_delivery':'completed',
    out_for_delivery:'delivered',delivered:'completed'};
  const next=flow[order.status];
  if(!next) return;
  const from=order.status;
  if(from==='new') ensureStockDeducted(order);
  const patch={status:next};
  dbUpdate('orders',order.id,patch);
  recordStatusHistory(order, from, next, '');
  if(next==='ready') notify('order_ready','طلب '+orderLabel(order)+' جاهز 🔔', L.type[order.order_type]||'', order.id);
  if(next==='completed' && order.table_id) dbUpdate('dining_tables',order.table_id,{status:'dirty'});
  if(next==='out_for_delivery'){
    const d=DB.deliveries.find(x=>x.order_id===order.id);
    if(d) dbUpdate('deliveries',d.id,{status:'picked_up',cash_to_collect:r2(num(order.total)-num(order.paid))});
  }
  if(next==='delivered'){
    const d=DB.deliveries.find(x=>x.order_id===order.id);
    if(d) dbUpdate('deliveries',d.id,{status:'delivered'});
  }
  toast('طلب '+orderLabel(order)+' بقى: '+L.status[next]);
  render();
}

/* ربط تحويل إنستا باي/المحفظة بالطلب بالرقم المرجعي (طلب محمد) */
const PAY_STATUS_L={awaiting_reference:'في انتظار الرقم المرجعي',pending_confirmation:'في انتظار تأكيد الدفع',confirmed:'الدفع اتأكد ✅',rejected:'الدفع اترفض — راجع التحويل'};
function orderPayInfo(o){
  if(!o) return null;
  if(o.pay_method||o.pay_status) return {method:o.pay_method||'',status:o.pay_status||'',reference:o.pay_reference||'',proof:o.pay_proof_url||'',reject:o.pay_reject_reason||''};
  const m=String(o.notes||'').match(/الدفع: (انستاباي|محفظة)/);
  if(!m) return null;
  const ref=(String(o.notes).match(/رقم مرجعي: ([^|]+)/)||[])[1];
  return {method:m[1]==='انستاباي'?'instapay':'wallet',status:ref?'pending_confirmation':'awaiting_reference',reference:(ref||'').trim(),proof:'',reject:''};
}
function payInfoHTML(o){
  const pi=orderPayInfo(o); if(!pi||!pi.method) return '';
  return '<div class="small" style="margin-top:6px;padding:9px 11px;border-radius:11px;background:'+(pi.status==='confirmed'?'#F0FDF4':pi.status==='rejected'?'#FEF2F2':'#FFFBEB')+'">' +
    '<b>'+(pi.method==='instapay'?'📱 انستاباي':'👛 محفظة')+' — '+esc(PAY_STATUS_L[pi.status]||pi.status)+'</b>' +
    (pi.reference?'<br>الرقم المرجعي: <b dir="ltr">'+esc(pi.reference)+'</b>':'') +
    (pi.proof?'<br><a href="'+esc(pi.proof)+'" target="_blank" rel="noopener">🖼️ صورة التحويل</a>':'') +
    (pi.reject?'<br>سبب الرفض: '+esc(pi.reject):'') + '</div>';
}
function confirmTransferPayment(o){
  const pi=orderPayInfo(o); if(!pi) return;
  confirmBox('تأكدت إن تحويل '+(pi.method==='instapay'?'انستاباي':'المحفظة')+' وصل؟ الرقم المرجعي: '+(pi.reference||'—')+' والمبلغ '+money(o.total),()=>{
    const remain=r2(num(o.total)-num(o.paid));
    if(remain>0){
      const shift=openShift();
      dbInsert('payments',{id:uid(),order_id:o.id,shift_id:shift?shift.id:null,method:pi.method,
        amount:remain,reference:pi.reference||null,user_id:session.user_id,created_at:nowISO()});
      dbUpdate('orders',o.id,{paid:r2(num(o.paid)+remain),pay_status:'confirmed'});
    } else dbUpdate('orders',o.id,{pay_status:'confirmed'});
    audit('payment','تأكيد تحويل طلب '+orderLabel(o)+' — مرجع '+(pi.reference||''));
    if(o.status==='new'){ ensureStockDeducted(o); setOrderStatus(o,'preparing','الدفع اتأكد — بدأ التحضير'); }
    toast('اتأكد الدفع والطلب بدأ يتجهز ✅'); render();
  },'أيوه، التحويل وصل');
}
function rejectTransferPayment(o){
  formModal('رفض تأكيد الدفع — طلب '+orderLabel(o),[
    {k:'reason',label:'سبب الرفض (هيظهر للعميل)',type:'select',options:[
      {v:'التحويل ما وصلش',l:'التحويل ما وصلش'},{v:'الرقم المرجعي غلط',l:'الرقم المرجعي غلط'},
      {v:'المبلغ ناقص',l:'المبلغ ناقص'},{v:'أخرى',l:'أخرى'}]},
    {k:'note',label:'تفاصيل إضافية',full:true}
  ],v=>{
    dbUpdate('orders',o.id,{pay_status:'rejected',pay_reject_reason:v.reason+(v.note?' — '+v.note:'')});
    audit('payment','رفض تحويل طلب '+orderLabel(o)+' — '+v.reason);
    toast('اترفض تأكيد الدفع — العميل هيشوف يراجع التحويل'); render();
  },'رفض الدفع');
}

function orderCardHTML(o, actionsHTML){
  const lines=orderLines(o.id);
  return '<div class="card order-card">' +
    '<div class="spread"><span class="bold" style="font-size:17px">#'+esc(orderLabel(o))+'</span>'+statusBadge(o.status)+'</div>' +
    '<div class="row" style="margin-top:7px">'+typeBadge(o)+
      '<span class="badge gray">⏱ '+minsAgo(o.created_at)+' دقيقة</span>' +
      (o.table_id?'<span class="badge orange">'+esc(tableLabel(o.table_id))+'</span>':'')+'</div>' +
    (o.customer_name||o.customer_phone?'<div class="small muted" style="margin-top:7px">👤 '+esc(o.customer_name||'عميل')+(o.customer_phone?' · <span dir="ltr">'+esc(o.customer_phone)+'</span>':'')+'</div>':'') +
    (o.order_type==='delivery'?(()=>{ const z=byId('delivery_zones',o.zone_id); const drv=o.driver_id?byId('drivers',o.driver_id):null;
      const pays=DB.payments.filter(p=>p.order_id===o.id);
      const phone=String(o.customer_phone||'').replace(/\D/g,'');
      return (z?'<div class="small muted" style="margin-top:4px">📍 '+esc(z.name)+' · رسوم '+money(o.delivery_fee)+'</div>':'') +
      (o.address_text?'<div class="small" style="margin-top:4px">🏠 '+esc(o.address_text)+'</div>':'') +
      (pays.length?'<div class="small muted" style="margin-top:4px">💳 '+pays.map(p=>esc(payLabelOf(p))+' '+money(p.amount)).join(' · ')+'</div>'
        :'<div class="small muted" style="margin-top:4px">💳 الدفع عند الاستلام — يحصل كاش '+money(num(o.total)-num(o.paid))+'</div>') +
      (drv?'<div class="small muted" style="margin-top:4px">🛵 الطيار: '+esc(drv.name)+'</div>':'') +
      (phone?'<div class="row" style="margin-top:7px"><a class="btn btn-sm" style="text-decoration:none" href="tel:+2'+esc(phone)+'">📞 اتصال</a>' +
        '<a class="btn btn-sm btn-green" style="text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/2'+esc(phone)+'">واتساب</a></div>':'');
    })():'') +
    payInfoHTML(o) +
    (o.notes?'<div class="small" style="color:var(--orange-dark);margin-top:5px">📝 '+esc(o.notes)+'</div>':'') +
    '<div class="lines">'+lines.map(l=>'<div class="spread"><span>'+num(l.qty)+' × '+esc(l.item_name)+(l.variant_name?' ('+esc(l.variant_name)+')':'')+'</span><span class="money">'+money(l.line_total)+'</span></div>').join('')+'</div>' +
    '<div class="spread mt"><span class="muted bold">الإجمالي</span><span class="bold money" style="color:var(--red);font-size:18px">'+money(o.total)+'</span></div>' +
    (num(o.paid)>0?'<div class="spread"><span class="muted">المدفوع</span><span class="money">'+money(o.paid)+'</span></div>':'') +
    (num(o.paid)<num(o.total)?'<div class="spread"><span class="muted">المتبقي</span><span class="money bold">'+money(num(o.total)-num(o.paid))+'</span></div>':'') +
    (refundedTotal(o.id)?'<div class="spread"><span class="muted">مسترجع</span><span class="money bold" style="color:var(--red)">− '+money(refundedTotal(o.id))+'</span></div>':'') +
    '<div class="row mt">'+actionsHTML+'</div></div>';
}
const CANCEL_REASONS=['العميل لغى','غلطة إدخال','الصنف خلص','تأخير في التحضير','مشكلة توصيل','أخرى'];
function cancelOrderFlow(o){
  if(!o) return;
  formModal('إلغاء طلب '+orderLabel(o),[
    {k:'reason',label:'سبب الإلغاء',type:'select',options:CANCEL_REASONS.map(r=>({v:r,l:r}))},
    {k:'note',label:'تفاصيل إضافية',full:true}
  ],v=>{
    const doCancel=approvedBy=>{
      const from=o.status;
      restoreOrderStock(o, 1, 'ترجيع مكونات إلغاء طلب '+orderLabel(o));
      dbUpdate('orders',o.id,{status:'cancelled',notes:((o.notes||'')+' | إلغاء: '+v.reason+(v.note?' — '+v.note:'')).trim()});
      recordStatusHistory(o, from, 'cancelled', 'إلغاء: '+v.reason+(v.note?' — '+v.note:''));
      if(o.table_id) dbUpdate('dining_tables',o.table_id,{status:'free'});
      audit('cancel','إلغاء طلب '+orderLabel(o)+' — '+v.reason+(v.note?' — '+v.note:'')+(approvedBy&&approvedBy!==session.user_id?' (اعتماد مدير)':''));
      toast('اتلغى طلب '+orderLabel(o)); render();
    };
    if(num(o.paid)>0) requireManager('إلغاء طلب مدفوع جزئيًا أو كليًا', doCancel);
    else doCancel(session.user_id);
  },'تأكيد الإلغاء');
}
function refundOrderFlow(o){
  if(!o) return;
  const refundable=r2(num(o.paid)-refundedTotal(o.id));
  if(refundable<=0){ toast('مافيش مبلغ قابل للاسترجاع في الطلب ده',true); return; }
  formModal('↩️ استرجاع من طلب '+orderLabel(o),[
    {k:'amount',label:'مبلغ الاسترجاع (أقصى '+money(refundable)+')',type:'number',step:'0.01',value:refundable,required:true},
    {k:'method',label:'طريقة الاسترجاع',type:'select',options:[{v:'cash',l:'كاش'},{v:'instapay',l:'انستاباي'},{v:'wallet',l:'محفظة'}]},
    {k:'reason',label:'سبب الاسترجاع',type:'select',options:CANCEL_REASONS.concat(['صنف وصل غلط','جودة مش عاجبة العميل']).map(r=>({v:r,l:r}))},
    {k:'note',label:'تفاصيل',full:true}
  ],v=>{
    if(v.amount<=0 || v.amount>refundable+0.01){ toast('المبلغ لازم يكون لحد '+money(refundable),true); return false; }
    requireManager('استرجاع '+money(v.amount), async approvedBy=>{
      const shift=openShift();
      const refundNumber=await claimDocNumber('refund');
      dbInsert('refunds',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,refund_number:refundNumber,order_id:o.id,amount:v.amount,
        method:v.method,reason:v.reason+(v.note?' — '+v.note:''),user_id:session.user_id,approved_by:approvedBy,
        shift_id:shift?shift.id:null,created_at:nowISO()});
      if(v.method==='cash' && shift) dbInsert('cash_movements',{id:uid(),shift_id:shift.id,type:'out',
        amount:v.amount,reason:'استرجاع طلب '+orderLabel(o),user_id:session.user_id,created_at:nowISO()});
      /* ترجيع المكونات بنسبة الاسترجاع من إجمالي الطلب (استرجاع كامل = ترجيع كامل) */
      restoreOrderStock(o, num(o.total)>0 ? Math.min(1, refundedTotal(o.id)/num(o.total)) : 1,
        'ترجيع مكونات استرجاع طلب '+orderLabel(o));
      audit('refund','استرجاع '+money(v.amount)+' من طلب '+orderLabel(o)+' — '+v.reason);
      toast('اتسجل استرجاع '+docLabel('refund',refundNumber)+' بقيمة '+money(v.amount)+' ↩️'); render();
    });
  },'تنفيذ الاسترجاع');
}
function wireOrderActions(el){
  $$('[data-advance]',el).forEach(b=>b.onclick=()=>advanceOrder(byId('orders',b.dataset.advance)));
  $$('[data-pay]',el).forEach(b=>b.onclick=()=>openPayment(b.dataset.pay));
  $$('[data-print]',el).forEach(b=>b.onclick=()=>printReceipt(byId('orders',b.dataset.print)));
  $$('[data-bon]',el).forEach(b=>b.onclick=()=>printKitchenBon(byId('orders',b.dataset.bon)));
  $$('[data-cancel]',el).forEach(b=>b.onclick=()=>cancelOrderFlow(byId('orders',b.dataset.cancel)));
  $$('[data-pay-confirm]',el).forEach(b=>b.onclick=()=>confirmTransferPayment(byId('orders',b.dataset.payConfirm)));
  $$('[data-pay-reject]',el).forEach(b=>b.onclick=()=>rejectTransferPayment(byId('orders',b.dataset.payReject)));
  $$('[data-refund]',el).forEach(b=>b.onclick=()=>refundOrderFlow(byId('orders',b.dataset.refund)));
  $$('[data-split]',el).forEach(b=>b.onclick=()=>splitBillFlow(byId('orders',b.dataset.split)));
  $$('[data-repeat]',el).forEach(b=>b.onclick=()=>{
    const o=byId('orders',b.dataset.repeat); if(!o) return;
    cart={lines:orderLines(o.id).map(l=>({item_id:l.item_id,item_name:l.item_name,variant_name:l.variant_name||'',
      qty:num(l.qty),unit_price:num(l.unit_price),station:l.station,notes:l.notes||'',
      mods:lineMods(l.id).map(m=>({name:m.name,price:num(m.price)}))})),
      type:o.order_type==='dine_in'?'takeaway':o.order_type,table_id:'',customer_id:o.customer_id||'',
      customer_name:o.customer_name||'',customer_phone:o.customer_phone||'',zone_id:o.zone_id||'',
      discount:0,discount_reason:'',coupon:'',notes:'',editing_order_id:null,channel:'pos',channel_id:'',aggregator_ref:''};
    route='pos'; render(); toast('اتكرر طلب '+orderLabel(o)+' في السلة — راجع وابعت');
  });
  $$('[data-edit-order]',el).forEach(b=>b.onclick=()=>{
    const o=byId('orders',b.dataset.editOrder);
    cart={lines:orderLines(o.id).map(l=>({item_id:l.item_id,item_name:l.item_name,variant_name:l.variant_name||'',
      qty:num(l.qty),unit_price:num(l.unit_price),station:l.station,notes:l.notes||'',
      mods:lineMods(l.id).map(m=>({name:m.name,price:num(m.price)}))})),
      type:o.order_type,table_id:o.table_id||'',customer_id:o.customer_id||'',customer_name:o.customer_name||'',
      customer_phone:o.customer_phone||'',zone_id:o.zone_id||'',discount:num(o.discount),discount_reason:o.discount_reason||'',coupon:'',notes:o.notes||'',
      editing_order_id:o.id,channel:o.channel,channel_id:(channelLinkOf(o.id)||{}).channel_id||'',aggregator_ref:(channelLinkOf(o.id)||{}).aggregator_ref||''};
    route='pos'; render();
  });
}

/* ---------- تقسيم الفاتورة ونقل ودمج الطاولات ---------- */
function recalcOrder(order){
  const lines=orderLines(order.id).map(l=>({qty:num(l.qty),unit_price:num(l.unit_price)}));
  const t=calcTotals(lines,order.order_type,num(order.discount),num(order.delivery_fee));
  dbUpdate('orders',order.id,{subtotal:t.subtotal,discount:t.discount,service_charge:t.service_charge,
    tax:t.tax,delivery_fee:t.delivery_fee,total:t.total});
  return byId('orders',order.id);
}
const splitsOf=oid=>(DB.bill_splits||[]).filter(x=>x.order_id===oid && x.status!=='cancelled');
function splitBillFlow(order){
  if(!order) return;
  const remaining=r2(num(order.total)-num(order.paid));
  const lines=orderLines(order.id);
  const draw=()=>{
    const splits=splitsOf(order.id);
    openModal('🧾 تقسيم فاتورة طلب '+orderLabel(order),
      '<div class="tot-row"><span>الإجمالي</span><span class="money">'+money(order.total)+'</span></div>' +
      '<div class="tot-row"><span>المدفوع</span><span class="money">'+money(order.paid)+'</span></div>' +
      '<div class="tot-row grand"><span>المتبقي</span><span class="money">'+money(remaining)+'</span></div>' +
      (splits.length?'<h4 class="mt mb">الأجزاء</h4>'+splits.map(sp=>
        '<div class="spread" style="padding:9px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(sp.label)+'</b> ' +
        '<span class="badge '+(sp.status==='paid'?'green':'amber')+'">'+(sp.status==='paid'?'اتدفع':'مفتوح')+'</span>' +
        '<br><span class="small muted">'+({equal:'تقسيم بالتساوي',items:'حسب الأصناف',amount:'مبلغ محدد'}[sp.split_type]||'')+'</span></span>' +
        '<span class="row"><b class="money">'+money(sp.amount)+'</b>' +
        (sp.status!=='paid'?'<button class="btn btn-sm btn-green" data-split-pay="'+sp.id+'">💵 دفع الجزء</button>' +
        '<button class="btn btn-sm btn-ghost" data-split-del="'+sp.id+'" style="color:var(--red)">حذف</button>':'')+'</span></div>').join(''):'') +
      '<h4 class="mt mb">تقسيم جديد</h4>' +
      '<div class="form-grid"><div><label>تقسيم بالتساوي على كام فرد؟</label><input id="sp-n" type="number" min="2" max="20" value="2"></div>' +
      '<div style="align-self:end"><button class="btn btn-block" id="sp-equal">تقسيم بالتساوي</button></div>' +
      '<div><label>اسم الجزء (مبلغ محدد)</label><input id="sp-label" placeholder="مثال: نصيب أحمد"></div>' +
      '<div><label>المبلغ (ج.م)</label><input id="sp-amount" type="number" min="0" step="0.01"></div></div>' +
      '<button class="btn btn-block mt" id="sp-amount-go">إضافة جزء بمبلغ محدد</button>' +
      '<h4 class="mt mb">أو اختار أصناف لجزء واحد</h4>' +
      lines.map(l=>'<label class="set-row" style="cursor:pointer"><span>'+num(l.qty)+' × '+esc(l.item_name)+
        (l.variant_name?' ('+esc(l.variant_name)+')':'')+'</span><span class="row"><b class="money">'+money(l.line_total)+'</b>' +
        '<input type="checkbox" data-split-line="'+l.id+'" style="width:26px;height:26px"></span></label>').join('') +
      '<div class="form-grid mt"><div><label>اسم صاحب الجزء</label><input id="sp-items-label" placeholder="مثال: فاتورة سارة"></div>' +
      '<div style="align-self:end"><button class="btn btn-orange btn-block" id="sp-items-go">عمل جزء بالأصناف المختارة</button></div></div>',
      {wide:true,focus:false});
    const addSplit=(label,amount,type,items)=>{
      if(amount<=0){ toast('المبلغ لازم يكون أكبر من صفر',true); return; }
      dbInsert('bill_splits',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,order_id:order.id,
        label:label||'جزء',amount:r2(amount),paid_amount:0,status:'open',split_type:type,items:items||[],
        created_by:session.user_id,created_at:nowISO(),paid_at:null});
      audit('split','تقسيم فاتورة طلب '+orderLabel(order)+': '+label+' '+money(amount));
      draw();
    };
    $('#sp-equal').onclick=()=>{
      const n=Math.max(2,Math.min(20,num($('#sp-n').value)||2));
      const base=r2(remaining/n);
      for(let i=1;i<=n;i++) addSplit('فرد '+i+' من '+n, i===n?r2(remaining-base*(n-1)):base,'equal',[]);
      toast('اتقسمت الفاتورة على '+n+' أفراد 🧾');
    };
    $('#sp-amount-go').onclick=()=>addSplit($('#sp-label').value.trim()||'جزء',num($('#sp-amount').value),'amount',[]);
    $('#sp-items-go').onclick=()=>{
      const chosen=$$('#modal-body [data-split-line]').filter(x=>x.checked).map(x=>x.dataset.splitLine);
      if(!chosen.length){ toast('اختار صنف واحد على الأقل',true); return; }
      const linesSum=lines.filter(l=>chosen.includes(l.id)).reduce((x,l)=>x+num(l.line_total),0);
      const ratio=num(order.subtotal)>0?num(order.total)/num(order.subtotal):1;
      addSplit($('#sp-items-label').value.trim()||'جزء بالأصناف',r2(linesSum*ratio),'items',chosen);
    };
    $$('#modal-body [data-split-del]').forEach(b=>b.onclick=()=>{ dbDelete('bill_splits',b.dataset.splitDel); draw(); });
    $$('#modal-body [data-split-pay]').forEach(b=>b.onclick=()=>{
      const sp=byId('bill_splits',b.dataset.splitPay);
      formModal('دفع: '+sp.label,[
        {k:'method',label:'طريقة الدفع',type:'select',options:customerPayMethods(true).filter(m=>m.code!=='credit'&&!m.is_credit).map(m=>({v:m.code,l:m.name}))},
        {k:'amount',label:'المبلغ (ج.م)',type:'number',step:'0.01',value:r2(num(sp.amount)-num(sp.paid_amount)),required:true}
      ],v=>{
        if(v.amount<=0){ toast('اكتب مبلغ صح',true); return false; }
        const shift=openShift();
        dbInsert('payments',{id:uid(),order_id:order.id,shift_id:shift?shift.id:null,method:v.method,
          amount:v.amount,tip_amount:0,reference:'split:'+sp.id,user_id:session.user_id,created_at:nowISO()});
        const paidPart=r2(num(sp.paid_amount)+v.amount);
        dbUpdate('bill_splits',sp.id,{paid_amount:paidPart,
          status:paidPart>=num(sp.amount)-0.01?'paid':'open',paid_at:paidPart>=num(sp.amount)-0.01?nowISO():null});
        const newPaid=r2(num(order.paid)+v.amount);
        const patch={paid:newPaid};
        const fromStatus=order.status;
        if(newPaid>=num(order.total)-0.01 && order.status!=='cancelled'){
          patch.status='completed';
          if(order.table_id) dbUpdate('dining_tables',order.table_id,{status:'dirty'});
        }
        dbUpdate('orders',order.id,patch);
        if(patch.status && patch.status!==fromStatus)
          recordStatusHistory(order, fromStatus, patch.status, 'اكتمل دفع أجزاء الفاتورة');
        audit('payment','دفع جزء فاتورة '+sp.label+' '+money(v.amount)+' لطلب '+orderLabel(order));
        toast('اتدفع '+money(v.amount)+' من جزء '+sp.label+' ✅');
        closeModal(); render();
      },'تأكيد دفع الجزء');
      return false;
    });
  };
  draw();
}
function transferTableFlow(order){
  if(!order || !order.table_id) return;
  const free=DB.dining_tables.filter(t=>t.branch_id===branch().id && t.id!==order.table_id &&
    !DB.orders.some(o=>o.table_id===t.id && !['completed','cancelled'].includes(o.status)));
  formModal('🔀 نقل طلب '+orderLabel(order)+' من '+tableLabel(order.table_id),[
    {k:'to_table_id',label:'الطاولة الجديدة',type:'select',options:optsOf(free,t=>'طاولة '+t.label+' · '+(L.table[t.status]||t.status))},
    {k:'note',label:'سبب النقل (اختياري)',full:true}
  ],v=>{
    if(!v.to_table_id){ toast('مافيش طاولة فاضية تنقل ليها',true); return false; }
    const from=order.table_id;
    dbUpdate('orders',order.id,{table_id:v.to_table_id});
    dbUpdate('dining_tables',from,{status:'free'});
    dbUpdate('dining_tables',v.to_table_id,{status:'occupied'});
    dbInsert('table_transfers',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,order_id:order.id,
      from_table_id:from,to_table_id:v.to_table_id,transfer_type:'move',merged_order_id:null,
      note:v.note||'',user_id:session.user_id,created_at:nowISO()});
    audit('transfer','نقل طلب '+orderLabel(order)+' من '+tableLabel(from)+' إلى '+tableLabel(v.to_table_id));
    toast('اتنقل الطلب إلى '+tableLabel(v.to_table_id)+' 🔀'); render();
  },'نقل الطلب');
}
function mergeTableFlow(order){
  if(!order || !order.table_id) return;
  const others=DB.orders.filter(o=>o.id!==order.id && o.table_id && o.order_type==='dine_in' &&
    !['completed','cancelled'].includes(o.status));
  if(!others.length){ toast('مافيش طاولة تانية عليها طلب مفتوح للدمج',true); return; }
  formModal('🔗 دمج طاولة تانية في طلب '+orderLabel(order),[
    {k:'other_id',label:'الطلب اللي هيتدمج هنا (طاولته هتفضى)',type:'select',
     options:optsOf(others,o=>tableLabel(o.table_id)+' · طلب '+orderLabel(o)+' · '+money(o.total))},
    {k:'note',label:'ملاحظة (اختياري)',full:true}
  ],v=>{
    const other=byId('orders',v.other_id); if(!other) return false;
    orderLines(other.id).forEach(l=>dbUpdate('order_items',l.id,{order_id:order.id}));
    dbUpdate('orders',order.id,{discount:r2(num(order.discount)+num(other.discount)),
      paid:r2(num(order.paid)+num(other.paid))});
    const otherTable=other.table_id;
    dbUpdate('orders',other.id,{status:'cancelled',table_id:null,
      notes:((other.notes||'')+' | اتدمج في طلب '+orderLabel(order)).trim()});
    recordStatusHistory(other, other.status, 'cancelled', 'اتدمج في طلب '+orderLabel(order));
    if(otherTable) dbUpdate('dining_tables',otherTable,{status:'free'});
    recalcOrder(byId('orders',order.id));
    dbInsert('table_transfers',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,order_id:order.id,
      from_table_id:otherTable,to_table_id:order.table_id,transfer_type:'merge',merged_order_id:other.id,
      note:v.note||'',user_id:session.user_id,created_at:nowISO()});
    audit('merge','دمج طلب '+orderLabel(other)+' في طلب '+orderLabel(order));
    toast('اتدمجت الطاولتين في طلب '+orderLabel(order)+' 🔗'); render();
  },'دمج الطاولتين');
}

/* ---------- الطاولات ---------- */
/* لينك وQR مخصصين لكل ترابيزة (طلب محمد): العميل يسكانه يطلب بنفسه
   ورقم الترابيزة ثابت في اللينك، والطلب يوصل للكاشير والمطبخ مربوط بيها */
function tableOrderLink(t){
  return location.origin+location.pathname.replace(/[^/]*$/,'')+'order/?table='+encodeURIComponent(t.label)+
    '&tid='+encodeURIComponent(t.id)+(t.branch_id?'&branch='+encodeURIComponent(t.branch_id):'');
}
function showTableQR(t){
  const link=tableOrderLink(t);
  openModal('📱 QR '+tableLabel(t.id),
    '<div style="text-align:center"><img alt="QR الطاولة" width="240" height="240" ' +
    'src="https://api.qrserver.com/v1/create-qr-code/?size=480x480&data='+encodeURIComponent(link)+'">' +
    '<p class="small muted mt">العميل يمسح الكود ويشوف المنيو ويطلب من '+esc(tableLabel(t.id))+' على طول — رقم الترابيزة ثابت في اللينك والدفع في المحل</p>' +
    '<p dir="ltr" class="small" style="word-break:break-all">'+esc(link)+'</p>' +
    '<div class="row mt"><button class="btn" id="qr-copy" style="flex:1">📋 نسخ اللينك</button>' +
    '<a class="btn" style="flex:1;text-decoration:none;text-align:center" target="_blank" rel="noopener" href="https://api.qrserver.com/v1/create-qr-code/?size=800x800&data='+encodeURIComponent(link)+'">⬇️ تحميل الباركود</a></div>' +
    '<button class="btn btn-primary btn-block mt" id="qr-print">🖨️ طباعة QR للطاولة</button></div>',{focus:false});
  $('#qr-copy').onclick=async()=>{
    try{ await navigator.clipboard.writeText(link); toast('اتنسخ لينك '+tableLabel(t.id)+' 📋'); }
    catch(e){ toast('انسخ اللينك يدويًا من الشاشة',true); }
  };
  $('#qr-print').onclick=()=>{
    const st=settings(), width=num(st.printer_width)||80;
    printThermal('<div class="receipt" style="width:'+(width-4)+'mm;text-align:center">' +
      '<h2>'+esc(tenant().name||'المطعم')+'</h2><div class="big">'+esc(tableLabel(t.id))+'</div>' +
      '<div>امسح واطلب من موبايلك 📱</div>' +
      '<img width="200" height="200" src="https://api.qrserver.com/v1/create-qr-code/?size=400x400&data='+encodeURIComponent(link)+'">' +
      '<div class="small" dir="ltr">'+esc(link)+'</div></div>');
  };
}
function vTables(el){
  const areas=DB.dining_areas.filter(a=>a.branch_id===branch().id);
  const openOrderFor=tid=>DB.orders.find(o=>o.table_id===tid && !['completed','cancelled'].includes(o.status));
  el.innerHTML =
  '<div class="row mb">' +
    Object.entries(L.table).map(([k,v])=>'<span class="badge '+(k==='free'?'green':k==='occupied'?'red':k==='bill_requested'?'blue':k==='reserved'?'amber':'gray')+'">'+v+': '+DB.dining_tables.filter(t=>t.status===k).length+'</span>').join('') +
    '<span style="flex:1"></span><button class="btn btn-sm" id="add-table">+ طاولة</button><button class="btn btn-sm" id="add-area">+ منطقة</button>' +
  '</div>' +
  areas.map(a=>{
    const tables=DB.dining_tables.filter(t=>t.area_id===a.id).slice().sort((x,y)=>{
      const rank=t=>(['occupied','bill_requested'].includes(t.status)||openOrderFor(t.id))?0:1;
      return (rank(x)-rank(y)) || String(x.label).localeCompare(String(y.label),'ar',{numeric:true});
    });
    return '<h3 class="mb mt">'+esc(a.name)+'</h3><div class="grid tables-grid">' +
      tables.map(t=>{
        const o=openOrderFor(t.id);
        const occ=['occupied','bill_requested'].includes(t.status)||!!o;
        return '<button class="table-card '+esc(t.status)+(occ?' occupied-green':'')+'" data-table="'+t.id+'">' +
          '<span class="spread"><span class="lbl">طاولة '+esc(t.label)+'</span><span class="badge '+(t.status==='free'?'green':t.status==='occupied'?'red':t.status==='bill_requested'?'blue':t.status==='reserved'?'amber':'gray')+'">'+esc(L.table[t.status]||t.status)+'</span></span>' +
          '<span class="small muted">👥 تسع '+num(t.capacity)+' أفراد</span>' +
          (o?'<span class="small bold">طلب #'+esc(orderLabel(o))+' · '+money(o.total)+'<br>⏱ من '+minsAgo(o.created_at)+' دقيقة</span>':'<span class="small muted">مافيش طلب مفتوح</span>') +
        '</button>';
      }).join('') + '</div>';
  }).join('');
  $$('[data-table]',el).forEach(b=>b.onclick=()=>{
    const t=byId('dining_tables',b.dataset.table), o=openOrderFor(t.id);
    openModal(tableLabel(t.id)+' — '+(L.table[t.status]||t.status),
      (o?'<p class="mb">طلب مفتوح <b>#'+esc(orderLabel(o))+'</b> بإجمالي <b class="money">'+money(o.total)+'</b> ('+esc(L.status[o.status])+')</p>':'<p class="muted mb">مافيش طلب مفتوح على الطاولة دي</p>') +
      '<div class="grid" style="gap:10px">' +
      (o?'<button class="btn btn-orange" id="tb-edit">✏️ فتح الطلب وتعديله</button><button class="btn btn-green" id="tb-pay">💵 دفع الحساب</button>' +
         '<button class="btn" id="tb-split">🧾 تقسيم الفاتورة</button>' +
         '<div class="row"><button class="btn" id="tb-transfer" style="flex:1">🔀 نقل لطاولة تانية</button>' +
         '<button class="btn" id="tb-merge" style="flex:1">🔗 دمج مع طاولة</button></div>'
         :'<button class="btn btn-primary" id="tb-open">🧾 فتح طلب جديد على الطاولة</button>') +
      '<button class="btn" id="tb-qr">📱 QR الطاولة (طلب من الموبايل)</button>' +
      '<label class="mt">تغيير حالة الطاولة</label><div class="opt-grid">' +
        Object.entries(L.table).map(([k,v])=>'<button class="opt'+(t.status===k?' on':'')+'" data-tstatus="'+k+'" style="text-align:center">'+v+'</button>').join('') +
      '</div></div>', {focus:false});
    const openBtn=$('#tb-open');
    if(openBtn) openBtn.onclick=()=>{
      resetCart(); cart.type='dine_in'; cart.table_id=t.id;
      dbUpdate('dining_tables',t.id,{status:'occupied'});
      closeModal(); route='pos'; render();
    };
    const editBtn=$('#tb-edit');
    if(editBtn) editBtn.onclick=()=>{ closeModal(); const tmp=document.createElement('div'); tmp.innerHTML='<button data-edit-order="'+o.id+'"></button>'; wireOrderActions(tmp); tmp.firstChild.click(); };
    const payBtn=$('#tb-pay');
    if(payBtn) payBtn.onclick=()=>{ closeModal(); openPayment(o.id); };
    const splitBtn=$('#tb-split');
    if(splitBtn) splitBtn.onclick=()=>splitBillFlow(o);
    const trBtn=$('#tb-transfer');
    if(trBtn) trBtn.onclick=()=>transferTableFlow(o);
    const mgBtn=$('#tb-merge');
    if(mgBtn) mgBtn.onclick=()=>mergeTableFlow(o);
    $('#tb-qr').onclick=()=>showTableQR(t);
    $$('#modal-body [data-tstatus]').forEach(x=>x.onclick=()=>{
      dbUpdate('dining_tables',t.id,{status:x.dataset.tstatus});
      closeModal(); toast(tableLabel(t.id)+' بقت: '+L.table[x.dataset.tstatus]); render();
    });
  });
  $('#add-table').onclick=()=>formModal('طاولة جديدة',[
    {k:'label',label:'رقم/اسم الطاولة',required:true},
    {k:'area_id',label:'المنطقة',type:'select',options:optsOf(areas,a=>a.name)},
    {k:'capacity',label:'تسع كام فرد؟',type:'number',value:4}
  ],v=>{ const t={id:uid(),branch_id:branch().id,area_id:v.area_id,label:v.label,capacity:v.capacity,status:'free'};
    dbInsert('dining_tables',t); render(); setTimeout(()=>showTableQR(t),0); /* بعد قفل فورم الإضافة */ });
  $('#add-area').onclick=()=>formModal('منطقة جديدة',[{k:'name',label:'اسم المنطقة',required:true,placeholder:'مثال: التراس الخارجي'}],
    v=>{ dbInsert('dining_areas',{id:uid(),branch_id:branch().id,name:v.name}); render(); });
}


/* ---------- خريطة الصالة التفاعلية ---------- */
let floorEdit=false, floorArea='';
const POS_LOCAL_KEY='restaurant_table_pos_v1';
let tablePosServerOk=null;
function localTablePos(){
  try{ return JSON.parse(localStorage.getItem(POS_LOCAL_KEY)||'{}'); }catch(e){ return {}; }
}
function savedTablePos(t){
  const lp=localTablePos()[t.id];
  if(lp && isFinite(lp.x) && isFinite(lp.y)) return {x:num(lp.x), y:num(lp.y)};
  if(t.pos_x!=null && t.pos_y!=null && isFinite(num(t.pos_x)) && isFinite(num(t.pos_y)) && (num(t.pos_x)||num(t.pos_y)))
    return {x:num(t.pos_x), y:num(t.pos_y)};
  return null;
}
/* أماكن افتراضية شبكية للترابيزات اللي ما لهاش إحداثيات محفوظة:
   كل ترابيزة في خانة لوحدها، وبنتفادى الخانات القريبة من أماكن محفوظة على السيرفر/محليًا. */
function floorPositions(tables){
  const pos={}, taken=[];
  tables.forEach(t=>{ const p=savedTablePos(t); if(p){ pos[t.id]=p; taken.push(p); } });
  const cols=4, cellX=100/cols;
  const free=tables.filter(t=>!pos[t.id]);
  const rowsNeeded=Math.max(1, Math.ceil((free.length+taken.length)/cols));
  const cellY=Math.min(30, 92/rowsNeeded);
  let cell=0;
  free.forEach(t=>{
    let p=null;
    while(!p){
      const col=cell%cols, row=Math.floor(cell/cols); cell++;
      const cand={x:1+col*cellX, y:3+row*cellY};
      if(!taken.some(q=>Math.abs(q.x-cand.x)<cellX*0.8 && Math.abs(q.y-cand.y)<cellY*0.8)) p=cand;
    }
    pos[t.id]=p; taken.push(p);
  });
  return {pos:pos, rows:Math.max(rowsNeeded, Math.ceil(cell/cols))};
}
function saveTablePos(t,x,y){
  x=Math.max(0,Math.min(88,x)); y=Math.max(0,Math.min(84,y));
  t.pos_x=x; t.pos_y=y;
  const lp=localTablePos(); lp[t.id]={x:x,y:y};
  try{ localStorage.setItem(POS_LOCAL_KEY, JSON.stringify(lp)); }catch(e){}
  cacheDB();
  if(MODE==='live' && tablePosServerOk!==false){
    sbFetch('dining_tables?id=eq.'+encodeURIComponent(t.id),
      {method:'PATCH',headers:sbHeaders({'Prefer':'return=minimal'}),body:JSON.stringify({pos_x:x,pos_y:y})})
      .then(()=>{ tablePosServerOk=true; })
      .catch(()=>{ tablePosServerOk=false; /* الأعمدة لسه مش موجودة — الإحداثيات محفوظة محليًا لحد تنفيذ الـ migration */ });
  }
}
function vFloor(el){
  const areas=DB.dining_areas.filter(a=>a.branch_id===branch().id);
  if(!floorArea || !areas.some(a=>a.id===floorArea)) floorArea=areas.length?areas[0].id:'';
  const openOrderFor=tid=>DB.orders.find(o=>o.table_id===tid && !['completed','cancelled'].includes(o.status));
  const tables=DB.dining_tables.filter(t=>t.branch_id===branch().id && (!floorArea || t.area_id===floorArea))
    .slice().sort((a,b)=>(num(a.sort_order)-num(b.sort_order))||String(a.label).localeCompare(String(b.label),'ar',{numeric:true}));
  const floorPos=floorPositions(tables);
  el.innerHTML=
  '<div class="row mb">' +
    areas.map(a=>'<button class="chip'+(floorArea===a.id?' on':'')+'" data-area="'+a.id+'">'+esc(a.name)+'</button>').join('') +
    '<span style="flex:1"></span>' +
    Object.entries(L.table).map(([k,v])=>'<span class="badge '+(k==='free'?'green':k==='occupied'?'red':k==='bill_requested'?'blue':k==='reserved'?'amber':'gray')+'">'+v+'</span>').join('') +
  '</div>' +
  '<div class="row mb">' +
    '<button class="btn btn-sm '+(floorEdit?'btn-primary':'')+'" id="floor-edit">'+(floorEdit?'✅ خلصت التعديل':'✏️ تعديل أماكن الترابيزات')+'</button>' +
    (floorEdit?'<button class="btn btn-sm" id="floor-add">+ ترابيزة جديدة</button><span class="small muted">اسحب الترابيزة لمكانها الحقيقي في الصالة، ودوس عليها عشان تحذفها أو تعدلها</span>'
              :'<span class="small muted">دوس على الترابيزة من مكانها في الرسم عشان تفتح طلبها أو تبدأ طلب جديد</span>') +
  '</div>' +
  '<div class="floor-canvas'+(floorEdit?' editing':'')+'" id="floor-canvas" style="height:min(80vh,'+Math.max(440,floorPos.rows*150)+'px);min-height:'+Math.max(440,floorPos.rows*150)+'px">' +
    '<div class="floor-door">🚪 المدخل</div><div class="floor-kitchen">👨‍🍳 المطبخ</div>' +
    tables.map(t=>{
      const p=floorPos.pos[t.id], o=openOrderFor(t.id);
      return '<button class="floor-table '+esc(t.status)+'" data-ftable="'+t.id+'" style="inset-inline-start:'+p.x+'%;top:'+p.y+'%">' +
        '<span class="ft-lbl">'+esc(t.label)+'</span>' +
        '<span class="ft-cap">👥 '+num(t.capacity)+'</span>' +
        '<span class="ft-st">'+esc(L.table[t.status]||t.status)+'</span>' +
        (o?'<span class="ft-ord">#'+esc(orderLabel(o))+' · '+money(o.total)+'</span>':'') +
      '</button>';
    }).join('') +
    (tables.length?'':'<div class="empty" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">مافيش ترابيزات في المنطقة دي — دوس تعديل وضيف ترابيزة</div>') +
  '</div>';
  $$('[data-area]',el).forEach(b=>b.onclick=()=>{ floorArea=b.dataset.area; render(); });
  $('#floor-edit').onclick=()=>{ floorEdit=!floorEdit; render(); };
  const addBtn=$('#floor-add');
  if(addBtn) addBtn.onclick=()=>formModal('ترابيزة جديدة',[
    {k:'label',label:'رقم/اسم الترابيزة',required:true},
    {k:'capacity',label:'تسع كام فرد؟',type:'number',value:4}
  ],v=>{
    const t={id:uid(),branch_id:branch().id,area_id:floorArea||null,label:v.label,capacity:v.capacity,status:'free',sort_order:DB.dining_tables.length};
    dbInsert('dining_tables',t);
    toast('اتضافت ترابيزة '+v.label+' — اسحبها لمكانها'); render(); setTimeout(()=>showTableQR(t),0);
  });
  const canvas=$('#floor-canvas');
  $$('[data-ftable]',el).forEach(btn=>{
    const t=byId('dining_tables',btn.dataset.ftable);
    let drag=null, moved=false;
    btn.addEventListener('pointerdown',e=>{
      if(!floorEdit) return;
      const r=canvas.getBoundingClientRect(), br=btn.getBoundingClientRect();
      drag={dx:e.clientX-br.left, dy:e.clientY-br.top, w:r.width, h:r.height, left:r.left, top:r.top};
      moved=false; btn.setPointerCapture(e.pointerId); btn.classList.add('dragging');
    });
    btn.addEventListener('pointermove',e=>{
      if(!drag) return;
      const rtl=document.documentElement.dir==='rtl';
      let xPct=((e.clientX-drag.left-drag.dx)/drag.w)*100;
      if(rtl) xPct=100-xPct-(btn.offsetWidth/drag.w)*100;
      const yPct=((e.clientY-drag.top-drag.dy)/drag.h)*100;
      if(Math.abs(xPct-num(t.pos_x))>0.4||Math.abs(yPct-num(t.pos_y))>0.4) moved=true;
      const maxX=Math.max(0,100-(btn.offsetWidth/drag.w)*100), maxY=Math.max(0,100-(btn.offsetHeight/drag.h)*100);
      drag.x=Math.max(0,Math.min(maxX,xPct)); drag.y=Math.max(0,Math.min(maxY,yPct));
      btn.style.insetInlineStart=drag.x+'%';
      btn.style.top=drag.y+'%';
    });
    btn.addEventListener('pointerup',()=>{
      if(drag && moved){ saveTablePos(t,drag.x,drag.y); toast('اتحفظ مكان ترابيزة '+t.label); }
      drag=null; btn.classList.remove('dragging');
      btn.dataset.justDragged=moved?'1':'';
      setTimeout(()=>{ btn.dataset.justDragged=''; },50);
    });
    btn.onclick=()=>{
      if(btn.dataset.justDragged) return;
      const o=openOrderFor(t.id);
      if(floorEdit){
        openModal('ترابيزة '+esc(t.label),
          '<p class="muted mb">الحالة: '+esc(L.table[t.status]||t.status)+' · تسع '+num(t.capacity)+' أفراد'+(o?' · عليها طلب مفتوح #'+esc(orderLabel(o)):'')+'</p>' +
          '<div class="grid" style="gap:10px">' +
          '<button class="btn" id="ft-rename">✏️ تعديل الرقم والسعة</button>' +
          '<button class="btn" id="ft-qr">📱 QR الترابيزة (لينك الطلب)</button>' +
          '<button class="btn btn-ghost" id="ft-del" style="color:var(--red)">🗑️ حذف الترابيزة</button></div>',{focus:false});
        $('#ft-qr').onclick=()=>showTableQR(t);
        $('#ft-rename').onclick=()=>{ closeModal(); formModal('تعديل ترابيزة',[
          {k:'label',label:'رقم/اسم الترابيزة',required:true,value:t.label},
          {k:'capacity',label:'تسع كام فرد؟',type:'number',value:t.capacity}
        ],v=>{ dbUpdate('dining_tables',t.id,{label:v.label,capacity:v.capacity}); render(); }); };
        $('#ft-del').onclick=()=>{
          if(o){ toast('مش هينفع تحذف ترابيزة عليها طلب مفتوح '+orderLabel(o),true); return; }
          closeModal();
          confirmBox('تحذف ترابيزة '+t.label+' من خريطة الصالة؟',()=>{
            const lp=localTablePos(); delete lp[t.id];
            try{ localStorage.setItem(POS_LOCAL_KEY,JSON.stringify(lp)); }catch(e){}
            dbDelete('dining_tables',t.id); toast('اتحذفت ترابيزة '+t.label); render();
          },'أيوه، احذفها');
        };
        return;
      }
      if(o){ loadOrderIntoCart(o); route='pos'; render(); toast('فاتورة '+tableLabel(t.id)+' — طلب '+orderLabel(o)); }
      else{
        resetCart(); cart.type='dine_in'; cart.table_id=t.id;
        dbUpdate('dining_tables',t.id,{status:'occupied'});
        route='pos'; render();
      }
    };
  });
}

/* ---------- الطلبات ---------- */
let orderFilter='open', orderSearch='';
function vOrders(el){
  const filters=[['open','المفتوحة'],['new','جديد'],['preparing','بيتحضر'],['ready','جاهز'],['out_for_delivery','خرج للتوصيل'],['completed','مكتمل'],['cancelled','ملغي'],['all','الكل']];
  el.innerHTML =
  '<div class="toolbar"><div class="grow"><input id="ord-search" placeholder="🔍 دور برقم الطلب أو اسم أو موبايل العميل…" value="'+esc(orderSearch)+'"></div>' +
  '<button class="btn btn-primary" id="ord-new">+ طلب جديد</button></div>' +
  '<div class="tabs">'+filters.map(f=>'<button class="chip'+(orderFilter===f[0]?' on':'')+'" data-f="'+f[0]+'">'+f[1]+'</button>').join('')+'</div>' +
  '<div class="grid orders-grid" id="ord-grid"></div>';
  const draw=()=>{
    let orders=DB.orders.slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    if(orderFilter==='open') orders=orders.filter(o=>!['completed','cancelled','delivered'].includes(o.status));
    else if(orderFilter!=='all') orders=orders.filter(o=>o.status===orderFilter);
    if(orderSearch) orders=orders.filter(o=>String(o.order_number).includes(orderSearch)||orderLabel(o).includes(orderSearch)||invoiceLabel(o).includes(orderSearch)||(o.customer_name||'').includes(orderSearch)||(o.customer_phone||'').includes(orderSearch));
    $('#ord-grid').innerHTML = orders.length ? orders.map(o=>{
      const nextLabel={new:'✅ قبول',accepted:'👨‍🍳 بدء التحضير',preparing:'🔔 جاهز',ready:o.order_type==='delivery'?'🛵 خرج للتوصيل':'✅ إكمال',out_for_delivery:'📦 تم التوصيل',delivered:'✅ إكمال'}[o.status];
      return orderCardHTML(o,
        (nextLabel?'<button class="btn btn-sm btn-orange" data-advance="'+o.id+'">'+nextLabel+'</button>':'') +
        (num(o.paid)<num(o.total)&&o.status!=='cancelled'?'<button class="btn btn-sm btn-green" data-pay="'+o.id+'">💵 دفع</button>':'') +
        (!['completed','cancelled'].includes(o.status)?'<button class="btn btn-sm" data-edit-order="'+o.id+'">✏️ تعديل</button>':'') +
        '<button class="btn btn-sm" data-print="'+o.id+'">🖨️ فاتورة</button>' +
        '<button class="btn btn-sm" data-repeat="'+o.id+'">🔁 تكرار</button>' +
        (num(o.paid)<num(o.total)&&o.status!=='cancelled'?'<button class="btn btn-sm" data-split="'+o.id+'">🧾 تقسيم فاتورة</button>':'') +
        (num(o.paid)-refundedTotal(o.id)>0.01?'<button class="btn btn-sm" data-refund="'+o.id+'" style="color:var(--red)">↩️ استرجاع</button>':'') +
        (!['completed','cancelled'].includes(o.status)?'<button class="btn btn-sm btn-ghost" data-cancel="'+o.id+'" style="color:var(--red)">إلغاء</button>':''));
    }).join('') : '<div class="card empty" style="grid-column:1/-1">مافيش طلبات هنا</div>';
    wireOrderActions($('#ord-grid'));
  };
  $$('[data-f]',el).forEach(b=>b.onclick=()=>{ orderFilter=b.dataset.f; $$('[data-f]',el).forEach(x=>x.classList.toggle('on',x===b)); draw(); });
  $('#ord-search').oninput=e=>{ orderSearch=e.target.value.trim(); draw(); };
  $('#ord-new').onclick=()=>{ resetCart(); route='pos'; render(); };
  draw();
}

/* ---------- طلبات أونلاين ---------- */
function vOnline(el){
  const st=settings();
  const orders=DB.orders.filter(o=>o.channel!=='pos').sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  el.innerHTML =
  '<div class="card mb spread"><div><h3>🌐 الطلبات الأونلاين '+(st.online_enabled===false?'<span class="badge red">موقوف</span>':onlinePaused()?'<span class="badge amber">إيقاف مؤقت لحد '+timeOf(appSetting('online_paused_until',''))+'</span>':busyMode()?'<span class="badge amber">وضع مشغول 🔥 +'+num(appSetting('busy_extra_minutes','20'))+' دقيقة</span>':'<span class="badge green">شغال</span>')+'</h3>' +
  '<p class="small muted">صفحة طلب العميل: <b dir="ltr">order/</b> — الطلبات الجديدة بتيجي هنا للقبول أو الرفض</p></div>' +
  '<span class="row"><a class="btn btn-orange" href="order/" target="_blank" rel="noopener" style="text-decoration:none">فتح صفحة العميل ↗</a>' +
  (onlinePaused()?'<button class="btn btn-green" id="on-resume">▶️ استئناف الاستقبال</button>'
    :'<button class="btn" id="on-pause">⏸️ إيقاف مؤقت 30 دقيقة</button>') +
  '<button class="btn '+(busyMode()?'btn-green':'')+'" id="on-busy">'+(busyMode()?'إلغاء وضع مشغول':'🔥 وضع مشغول')+'</button></span></div>' +
  (orders.length?'<div class="grid orders-grid">'+orders.map(o=>{
    const nextLabel={accepted:'👨‍🍳 بدء التحضير',preparing:'🔔 جاهز',ready:o.order_type==='delivery'?'🛵 خرج للتوصيل':'✅ إكمال',out_for_delivery:'📦 تم التوصيل'}[o.status];
    return orderCardHTML(o,
      ((orderPayInfo(o)&&orderPayInfo(o).status==='pending_confirmation')
        ?'<button class="btn btn-sm btn-green" data-pay-confirm="'+o.id+'">✅ تأكيد الدفع وبدء التحضير</button><button class="btn btn-sm btn-ghost" data-pay-reject="'+o.id+'" style="color:var(--red)">رفض الدفع</button>'
        :(o.status==='new'?'<button class="btn btn-sm btn-green" data-advance="'+o.id+'">✅ قبول الطلب</button><button class="btn btn-sm btn-ghost" data-cancel="'+o.id+'" style="color:var(--red)">رفض</button>':'')) +
      (nextLabel?'<button class="btn btn-sm btn-orange" data-advance="'+o.id+'">'+nextLabel+'</button>':'') +
      (num(o.paid)<num(o.total)&&o.status!=='cancelled'?'<button class="btn btn-sm" data-pay="'+o.id+'">💵 دفع</button>':'') +
      '<button class="btn btn-sm" data-print="'+o.id+'">🖨️</button>' +
      (o.customer_phone?'<a class="btn btn-sm" style="text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/2'+esc(o.customer_phone.replace(/\D/g,''))+'?text='+encodeURIComponent('أهلًا '+o.customer_name+'، طلبك '+orderLabel(o)+' حالته دلوقتي: '+(L.status[o.status]||o.status))+'">واتساب العميل</a>':''));
  }).join('')+'</div>':'<div class="card empty">لسه مافيش طلبات أونلاين</div>');
  wireOrderActions(el);
  const pauseBtn=$('#on-pause'), resumeBtn=$('#on-resume'), busyBtn=$('#on-busy');
  if(pauseBtn) pauseBtn.onclick=()=>{ setAppSetting('online_paused_until',new Date(Date.now()+30*60000).toISOString());
    audit('settings','إيقاف مؤقت للطلبات الأونلاين 30 دقيقة'); toast('اتوقف استقبال الأونلاين 30 دقيقة ⏸️'); render(); };
  if(resumeBtn) resumeBtn.onclick=()=>{ setAppSetting('online_paused_until','');
    audit('settings','استئناف الطلبات الأونلاين'); toast('رجع استقبال الأونلاين ▶️'); render(); };
  if(busyBtn) busyBtn.onclick=()=>{ setAppSetting('busy_mode',busyMode()?'0':'1');
    audit('settings',busyMode()?'تفعيل وضع مشغول':'إلغاء وضع مشغول'); render(); };
}

/* ---------- المطبخ KDS ---------- */
let kdsStation='all', kdsTimer=null;
function vKDS(el){
  const stations=[...new Set(DB.menu_items.map(i=>i.station).filter(Boolean))];
  const stationName=c=>(DB.kitchen_stations.find(s=>s.code===c)||{}).name||c;
  el.innerHTML =
  '<div class="tabs"><button class="chip'+(kdsStation==='all'?' on':'')+'" data-st="all">كل المحطات</button>' +
  stations.map(s=>'<button class="chip'+(kdsStation===s?' on':'')+'" data-st="'+esc(s)+'">'+esc(stationName(s))+'</button>').join('')+'</div>' +
  '<div class="card mb" id="kds-allday"></div>' +
  '<div class="grid kds-grid" id="kds-grid"></div>';
  const draw=()=>{
    const grid=$('#kds-grid'); if(!grid){ clearInterval(kdsTimer); return; }
    const allday={};
    DB.orders.filter(o=>['accepted','preparing','new'].includes(o.status)).forEach(o=>
      orderLines(o.id).filter(l=>l.status!=='ready'&&(kdsStation==='all'||l.station===kdsStation))
        .forEach(l=>{ const k=l.item_name+(l.variant_name?' ('+l.variant_name+')':''); allday[k]=(allday[k]||0)+num(l.qty); }));
    const ad=$('#kds-allday');
    if(ad) ad.innerHTML='<b>📊 عدّادات المطبخ (المطلوب تحضيره دلوقتي):</b> ' +
      (Object.keys(allday).length?Object.entries(allday).sort((a,b)=>b[1]-a[1])
        .map(([k,v])=>'<span class="badge amber" style="margin:3px">'+esc(k)+' × '+v+'</span>').join('')
        :'<span class="muted">مافيش حاجة مستنية 🎉</span>');
    const orders=DB.orders.filter(o=>['accepted','preparing','new'].includes(o.status))
      .sort((a,b)=>new Date(a.created_at)-new Date(b.created_at))
      .filter(o=>kdsStation==='all'||orderLines(o.id).some(l=>l.station===kdsStation));
    grid.innerHTML = orders.length ? orders.map(o=>{
      const mins=minsAgo(o.created_at);
      const cls=mins>=20?'late':mins>=12?'warn':'';
      const lines=orderLines(o.id).filter(l=>kdsStation==='all'||l.station===kdsStation);
      const allDone=lines.every(l=>l.status==='ready');
      return '<div class="kds-ticket '+cls+'">' +
        '<div class="kds-head"><span class="bold" style="font-size:18px">#'+esc(orderLabel(o))+' · '+esc(L.type[o.order_type])+(o.table_id?' · '+esc(tableLabel(o.table_id)):'')+'</span>' +
        '<span class="elapsed" data-since="'+esc(o.created_at)+'">'+mins+':00</span></div>' +
        '<div class="row" style="padding:10px 16px 0">'+statusBadge(o.status)+'<span class="badge gray">'+esc(L.channel[o.channel]||'')+'</span>' +
        (o.customer_name?'<span class="badge gray">'+esc(o.customer_name)+'</span>':'')+'</div>' +
        lines.map(l=>'<div class="kds-line'+(l.status==='ready'?' done':'')+'"><span class="q">'+num(l.qty)+'×</span>' +
          '<div style="flex:1"><div class="nm bold" style="font-size:16.5px">'+esc(l.item_name)+(l.variant_name?' ('+esc(l.variant_name)+')':'')+'</div>' +
          (lineMods(l.id).length?'<div class="small" style="color:var(--orange-dark);font-weight:700">'+lineMods(l.id).map(m=>esc(m.name)).join(' · ')+'</div>':'') +
          (l.notes?'<div class="small bold" style="color:var(--red)">📝 '+esc(l.notes)+'</div>':'') +
          '<div class="small muted">'+esc(stationName(l.station))+'</div></div>' +
          (l.status==='ready'?'<span class="badge green">جاهز ✓</span>':'<button class="btn btn-sm btn-green" data-ready-line="'+l.id+'">جاهز ✓</button>') +
        '</div>').join('') +
        '<div style="padding:14px 16px"><button class="btn btn-block mb" data-bon="'+o.id+'">🖨️ طباعة بون المطبخ</button>' +
        '<button class="btn '+(allDone?'btn-green':'btn-orange')+' btn-block" data-ready-order="'+o.id+'" style="min-height:56px">' +
        (o.status==='new'?'✅ قبول وبدء التحضير':allDone?'🔔 الطلب كله جاهز':'✅ تعليم الكل جاهز')+'</button></div></div>';
    }).join('') : '<div class="card empty" style="grid-column:1/-1">🎉 المطبخ فاضي — مافيش تذاكر مستنية</div>';
    $$('[data-bon]',grid).forEach(b=>b.onclick=()=>printKitchenBon(byId('orders',b.dataset.bon)));
    $$('[data-ready-line]',grid).forEach(b=>b.onclick=()=>{
      dbUpdate('order_items',b.dataset.readyLine,{status:'ready'});
      const line=byId('order_items',b.dataset.readyLine), o=byId('orders',line.order_id);
      if(o && orderLines(o.id).every(l=>l.status==='ready')) setOrderStatus(o,'ready','كل الأصناف جاهزة من المطبخ');
      else if(o && o.status!=='preparing'){ ensureStockDeducted(o); setOrderStatus(o,'preparing','بدأ التحضير في المطبخ'); }
      draw();
    });
    $$('[data-ready-order]',grid).forEach(b=>b.onclick=()=>{
      const o=byId('orders',b.dataset.readyOrder);
      if(o.status==='new'){ ensureStockDeducted(o); setOrderStatus(o,'preparing','قبول وبدء تحضير من المطبخ'); toast('طلب '+orderLabel(o)+' بدأ يتحضر'); draw(); return; }
      orderLines(o.id).forEach(l=>{ if(l.status!=='ready') dbUpdate('order_items',l.id,{status:'ready'}); });
      setOrderStatus(o,'ready','الطلب كله جاهز من المطبخ');
      toast('طلب '+orderLabel(o)+' جاهز 🔔'); render();
    });
  };
  $$('[data-st]',el).forEach(b=>b.onclick=()=>{ kdsStation=b.dataset.st; $$('[data-st]',el).forEach(x=>x.classList.toggle('on',x===b)); draw(); });
  draw();
  clearInterval(kdsTimer);
  kdsTimer=setInterval(()=>{
    if(route!=='kds'){ clearInterval(kdsTimer); return; }
    $$('#kds-grid [data-since]').forEach(n=>{
      const s=Math.floor((Date.now()-new Date(n.dataset.since).getTime())/1000);
      n.textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
    });
  },1000);
}

/* ---------- المنيو ---------- */
let menuCat='all', menuSearch='';
function vMenu(el){
  const cats=DB.categories.slice().sort((a,b)=>num(a.sort_order)-num(b.sort_order));
  el.innerHTML =
  '<div class="toolbar"><div class="grow"><input id="menu-search" placeholder="🔍 دور على صنف…" value="'+esc(menuSearch)+'"></div>' +
  '<button class="btn" id="cat-add">+ تصنيف</button><button class="btn btn-primary" id="item-add">+ صنف جديد</button></div>' +
  '<div class="tabs"><button class="chip'+(menuCat==='all'?' on':'')+'" data-mc="all">الكل</button>' +
  cats.map(c=>'<button class="chip'+(menuCat===c.id?' on':'')+'" data-mc="'+c.id+'">'+esc(c.name)+'</button>').join('')+'</div>' +
  '<div id="cat-admin" class="mb"></div><div class="tbl-wrap"><table class="data"><thead><tr>' +
  '<th>الصنف</th><th>التصنيف</th><th>السعر</th><th>المحطة</th><th>متاح؟</th><th>إجراءات</th></tr></thead>' +
  '<tbody id="menu-body"></tbody></table></div>';
  const drawCats=()=>{
    $('#cat-admin').innerHTML='<div class="row">'+cats.map(c=>
      '<span class="badge gray" style="padding:8px 13px">'+esc(c.name)+
      ' <button data-cat-edit="'+c.id+'" title="تعديل">✏️</button><button data-cat-del="'+c.id+'" title="حذف">🗑️</button></span>').join('')+'</div>';
    $$('[data-cat-edit]',el).forEach(b=>b.onclick=()=>{
      const c=byId('categories',b.dataset.catEdit);
      formModal('تعديل تصنيف',[{k:'name',label:'اسم التصنيف',value:c.name,required:true},
        {k:'sort_order',label:'ترتيب العرض',type:'number',value:c.sort_order},
        {k:'is_active',label:'شغال ويظهر في الكاشير',type:'switch',value:c.is_active!==false}],
        v=>{ dbUpdate('categories',c.id,v); render(); });
    });
    $$('[data-cat-del]',el).forEach(b=>b.onclick=()=>{
      const c=byId('categories',b.dataset.catDel);
      if(DB.menu_items.some(i=>i.category_id===c.id)){ toast('التصنيف فيه أصناف — انقلها أو احذفها الأول',true); return; }
      confirmBox('تحذف تصنيف «'+c.name+'»؟',()=>{ dbDelete('categories',c.id); render(); });
    });
  };
  const draw=()=>{
    let items=DB.menu_items.filter(i=>menuCat==='all'||i.category_id===menuCat)
      .filter(i=>!menuSearch||i.name.includes(menuSearch))
      .sort((a,b)=>num(a.sort_order)-num(b.sort_order));
    $('#menu-body').innerHTML=items.length?items.map(i=>{
      const vars=DB.item_variants.filter(v=>v.item_id===i.id);
      return '<tr><td><b>'+esc(i.name)+'</b>'+(vars.length?'<div class="small muted">'+vars.map(v=>esc(v.name)+' '+money(v.price)).join(' · ')+'</div>':'')+
        (i.description?'<div class="small muted">'+esc(i.description)+'</div>':'')+'</td>' +
      '<td>'+esc((byId('categories',i.category_id)||{}).name||'—')+'</td>' +
      '<td class="money bold">'+money(i.price)+'</td><td>'+esc((DB.kitchen_stations.find(s=>s.code===i.station)||{}).name||i.station||'—')+'</td>' +
      '<td><span class="switch"><input type="checkbox" data-avail="'+i.id+'"'+(i.is_available!==false?' checked':'')+'><span class="tr"></span></span>' +
      '<div class="small muted">'+(i.is_available!==false?'متاح':'خلص')+'</div></td>' +
      '<td><div class="row"><span class="badge '+(i.show_online===false?'gray':'green')+'">'+(i.show_online===false?'🚫 مش أون لاين':'🌐 أون لاين')+'</span>' +
      '<button class="btn btn-sm btn-orange" data-item-edit="'+i.id+'">تعديل والأحجام والإضافات</button>' +
      '<button class="btn btn-sm btn-ghost" data-item-del="'+i.id+'" style="color:var(--red)">حذف</button></div></td></tr>';
    }).join(''):'<tr><td colspan="6" class="empty">مافيش أصناف</td></tr>';
    $$('[data-avail]',el).forEach(sw=>sw.onchange=()=>{
      dbUpdate('menu_items',sw.dataset.avail,{is_available:sw.checked});
      toast(sw.checked?'الصنف بقى متاح ✅':'الصنف اتعلم «خلص»'); draw();
    });
    $$('[data-item-edit]',el).forEach(b=>b.onclick=()=>openItemEditor(byId('menu_items',b.dataset.itemEdit)));
    $$('[data-item-del]',el).forEach(b=>b.onclick=()=>{
      const i=byId('menu_items',b.dataset.itemDel);
      confirmBox('تحذف صنف «'+i.name+'» نهائي؟',()=>{
        DB.item_variants.filter(v=>v.item_id===i.id).forEach(v=>dbDelete('item_variants',v.id));
        DB.item_modifier_groups.filter(g=>g.item_id===i.id).forEach(g=>{
          DB.item_modifier_groups=DB.item_modifier_groups.filter(x=>x!==g); persist();
        });
        dbDelete('menu_items',i.id); render();
      });
    });
  };
  $$('[data-mc]',el).forEach(b=>b.onclick=()=>{ menuCat=b.dataset.mc; $$('[data-mc]',el).forEach(x=>x.classList.toggle('on',x===b)); draw(); });
  $('#menu-search').oninput=e=>{ menuSearch=e.target.value.trim(); draw(); };
  $('#cat-add').onclick=()=>formModal('تصنيف جديد',[{k:'name',label:'اسم التصنيف',required:true},
    {k:'sort_order',label:'ترتيب العرض',type:'number',value:cats.length+1}],
    v=>{ dbInsert('categories',{id:uid(),tenant_id:tenant().id,name:v.name,sort_order:v.sort_order,is_active:true}); render(); });
  $('#item-add').onclick=()=>itemForm(null);
  drawCats(); draw();
}
function itemForm(item){
  const cats=DB.categories.slice().sort((a,b)=>num(a.sort_order)-num(b.sort_order));
  const stations=DB.kitchen_stations.length?DB.kitchen_stations.map(s=>({v:s.code,l:s.name}))
    :[{v:'grill',l:'المشويات'},{v:'oven',l:'الفرن'},{v:'fryer',l:'القلي'},{v:'cold',l:'البارد'},{v:'drinks',l:'المشروبات'}];
  formModal(item?'تعديل صنف':'صنف جديد',[
    {k:'name',label:'اسم الصنف',value:item?item.name:'',required:true},
    {k:'price',label:'السعر الأساسي (ج.م)',type:'number',step:'0.01',min:0,value:item?item.price:'',required:true},
    {k:'category_id',label:'التصنيف',type:'select',value:item?item.category_id:(cats[0]&&cats[0].id),options:optsOf(cats,c=>c.name)},
    {k:'station',label:'محطة المطبخ',type:'select',value:item?item.station:'grill',options:stations},
    {k:'description',label:'وصف قصير',type:'textarea',value:item?item.description:'',full:true},
    {k:'image_url',label:'رابط صورة (اختياري)',value:item?item.image_url:'',ltr:true,full:true},
    {k:'is_available',label:'متاح للطلب',type:'switch',value:item?item.is_available!==false:true},
    {k:'show_online',label:'🌐 يظهر في الأون لاين (صفحة طلب العميل)',type:'switch',value:item?item.show_online!==false:true}
  ],v=>{
    if(item){ dbUpdate('menu_items',item.id,v); toast('اتحفظ الصنف ✅'); }
    else{
      const created=dbInsert('menu_items',Object.assign({id:uid(),tenant_id:tenant().id,sort_order:DB.menu_items.length+1},v));
      toast('اتضاف الصنف ✅ — افتحه عشان تزود أحجام وإضافات');
      setTimeout(()=>openItemEditor(created),50);
      return;
    }
    render();
  });
}
function openItemEditor(item){
  if(!item) return;
  const draw=()=>{
    const variants=DB.item_variants.filter(v=>v.item_id===item.id);
    const linked=DB.item_modifier_groups.filter(g=>g.item_id===item.id).map(g=>g.group_id);
    const recipe=DB.recipes.find(r=>r.item_id===item.id);
    const lines=recipe?DB.recipe_lines.filter(rl=>rl.recipe_id===recipe.id):[];
    const cost=lines.reduce((s,rl)=>{ const g=byId('ingredients',rl.ingredient_id); return s+(g?num(rl.qty)*num(g.cost_per_unit):0); },0);
    openModal('تعديل: '+item.name,
      '<div class="spread mb"><span class="bold money" style="font-size:19px;color:var(--red)">'+money(item.price)+'</span>' +
      '<button class="btn btn-sm" id="ie-basic">✏️ البيانات الأساسية والسعر</button></div>' +
      '<h3 class="mb">📏 الأحجام</h3>' +
      (variants.length?variants.map(v=>'<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span class="bold">'+esc(v.name)+'</span><span class="row"><b class="money">'+money(v.price)+'</b><button class="btn btn-sm btn-ghost" data-var-del="'+v.id+'" style="color:var(--red)">حذف</button></span></div>').join(''):'<p class="muted small mb">مافيش أحجام — الصنف بيتباع بسعره الأساسي</p>') +
      '<button class="btn btn-sm mt mb" id="ie-var-add">+ إضافة حجم</button>' +
      '<h3 class="mb mt">➕ مجموعات الإضافات</h3>' +
      DB.modifier_groups.map(g=>{
        const mods=DB.modifiers.filter(m=>m.group_id===g.id);
        return '<div class="set-row"><div><b>'+esc(g.name)+'</b>'+(g.is_required?' <span class="badge orange">لازم اختيار</span>':'')+
          '<div class="small muted">'+mods.map(m=>esc(m.name)+(num(m.price)?' +'+money(m.price):'')).join(' · ')+'</div></div>' +
          '<span class="switch"><input type="checkbox" data-link-group="'+g.id+'"'+(linked.includes(g.id)?' checked':'')+'><span class="tr"></span></span></div>';
      }).join('') +
      '<button class="btn btn-sm mt mb" id="ie-group-add">+ مجموعة إضافات جديدة</button>' +
      '<h3 class="mb mt">🥘 وصفة المكونات (بتتخصم من المخزون مع كل بيع)</h3>' +
      (lines.length?lines.map(rl=>{ const g=byId('ingredients',rl.ingredient_id);
        const sub=rl.sub_recipe_id?DB.recipes.find(r=>r.id===rl.sub_recipe_id):null;
        const nm=sub?'وصفة فرعية: '+itemName(sub.item_id):(g?g.name:'—');
        return '<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span>'+esc(nm)+' — '+num(rl.qty)+' '+esc(g?g.unit:'')+(num(rl.waste_percent)?' <span class="badge amber">هالك '+num(rl.waste_percent)+'%</span>':'')+'</span><span class="row"><span class="money muted">'+money(g?num(rl.qty)*num(g.cost_per_unit):0)+'</span><button class="btn btn-sm btn-ghost" data-rl-del="'+rl.id+'" style="color:var(--red)">حذف</button></span></div>'; }).join(''):'<p class="muted small mb">مافيش وصفة لسه</p>') +
      (lines.length?'<p class="small bold mt">تكلفة المكونات: <span class="money">'+money(cost)+'</span> · هامش تقريبي: <span class="money" style="color:var(--green)">'+money(num(item.price)-cost)+'</span></p>':'') +
      '<button class="btn btn-sm mt" id="ie-rl-add">+ إضافة مكون للوصفة</button>' +
      '<h3 class="mb mt">🏬 سعر الصنف في كل فرع</h3>' +
      DB.branches.filter(b=>b.tenant_id===tenant().id).map(b=>{
        const r=(DB.branch_item_prices||[]).find(x=>x.branch_id===b.id&&x.item_id===item.id);
        return '<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(b.name)+'</b>' +
        '<br><span class="small muted">'+(r?'سعر خاص للفرع':'بيستخدم السعر الأساسي '+money(item.price))+'</span></span>' +
        '<span class="row"><input data-bp-price="'+b.id+'" type="number" step="0.01" min="0" value="'+(r?num(r.price):'')+'" placeholder="'+num(item.price)+'" style="width:110px;min-height:48px">' +
        '<label class="small bold">متاح</label><span class="switch"><input type="checkbox" data-bp-on="'+b.id+'"'+(!r||r.is_available!==false?' checked':'')+'><span class="tr"></span></span></span></div>';
      }).join('') +
      '<button class="btn btn-sm mt" id="ie-bp-save">حفظ أسعار الفروع</button>',
      {wide:true,focus:false});
    $('#ie-basic').onclick=()=>itemForm(byId('menu_items',item.id));
    $('#ie-var-add').onclick=()=>formModal('حجم جديد',[
      {k:'name',label:'اسم الحجم',required:true,placeholder:'مثال: كبير / عائلي'},
      {k:'price',label:'السعر (ج.م)',type:'number',step:'0.01',min:0,required:true}
    ],v=>{ dbInsert('item_variants',{id:uid(),item_id:item.id,name:v.name,price:v.price}); draw(); return false; });
    $$('#modal-body [data-var-del]').forEach(b=>b.onclick=()=>{ dbDelete('item_variants',b.dataset.varDel); draw(); });
    $$('#modal-body [data-link-group]').forEach(sw=>sw.onchange=()=>{
      if(sw.checked){
        const row={item_id:item.id,group_id:sw.dataset.linkGroup};
        DB.item_modifier_groups.push(row); persist();
        enqueueSync({table:'item_modifier_groups',method:'POST',path:'item_modifier_groups',body:row});
      } else {
        DB.item_modifier_groups=DB.item_modifier_groups.filter(g=>!(g.item_id===item.id&&g.group_id===sw.dataset.linkGroup)); persist();
        enqueueSync({table:'item_modifier_groups',method:'DELETE',path:'item_modifier_groups?item_id=eq.'+item.id+'&group_id=eq.'+sw.dataset.linkGroup,body:null});
      }
      toast('اتحدثت إضافات الصنف ✅');
    });
    $('#ie-group-add').onclick=()=>modifierGroupForm(()=>draw());
    $('#ie-rl-add').onclick=()=>{
      if(!DB.ingredients.length){ toast('ضيف مكونات في المخزون الأول',true); return; }
      const subRecipes=DB.recipes.filter(r=>r.item_id!==item.id);
      formModal('مكون في الوصفة',[
        {k:'kind',label:'نوع السطر',type:'select',options:[{v:'ingredient',l:'مكون مخزون'},{v:'sub',l:'وصفة فرعية (صنف تاني)'}]},
        {k:'ingredient_id',label:'المكون',type:'select',options:optsOf(DB.ingredients,g=>g.name+' ('+g.unit+')')},
        {k:'sub_recipe_id',label:'الوصفة الفرعية',type:'select',options:optsOf(subRecipes,r=>itemName(r.item_id),'— بدون —')},
        {k:'qty',label:'الكمية لكل طلب',type:'number',step:'0.001',min:0,required:true},
        {k:'waste_percent',label:'نسبة هالك تحضير % (بتتزود على الخصم)',type:'number',step:'0.1',min:0,value:0}
      ],v=>{
        let r=DB.recipes.find(x=>x.item_id===item.id);
        if(!r) r=dbInsert('recipes',{id:uid(),item_id:item.id});
        if(v.kind==='sub'&&!v.sub_recipe_id){ toast('اختار الوصفة الفرعية',true); return false; }
        dbInsert('recipe_lines',{id:uid(),recipe_id:r.id,
          ingredient_id:v.kind==='sub'?null:v.ingredient_id,
          sub_recipe_id:v.kind==='sub'?v.sub_recipe_id:null,
          qty:v.qty,waste_percent:v.waste_percent||0});
        draw(); return false;
      });
    };
    const bpSave=$('#ie-bp-save');
    if(bpSave) bpSave.onclick=()=>{
      $$('#modal-body [data-bp-price]').forEach(inp=>{
        const bid=inp.dataset.bpPrice;
        const on=($('#modal-body [data-bp-on="'+bid+'"]')||{}).checked!==false;
        const existing=(DB.branch_item_prices||[]).find(x=>x.branch_id===bid&&x.item_id===item.id);
        if(inp.value===''&&on){ if(existing) dbDelete('branch_item_prices',existing.id); return; }
        const row={price:inp.value===''?num(item.price):num(inp.value),is_available:on};
        if(existing) dbUpdate('branch_item_prices',existing.id,row);
        else dbInsert('branch_item_prices',Object.assign({id:uid(),branch_id:bid,item_id:item.id},row));
      });
      toast('اتحفظت أسعار الفروع 🏬'); draw();
    };
    $$('#modal-body [data-rl-del]').forEach(b=>b.onclick=()=>{ dbDelete('recipe_lines',b.dataset.rlDel); draw(); });
  };
  draw();
}
function modifierGroupForm(onDone){
  formModal('مجموعة إضافات جديدة',[
    {k:'name',label:'اسم المجموعة',required:true,placeholder:'مثال: إضافات / الصوص / درجة التسوية'},
    {k:'min_select',label:'أقل عدد اختيار',type:'number',value:0},
    {k:'max_select',label:'أقصى عدد اختيار',type:'number',value:1},
    {k:'is_required',label:'لازم العميل يختار منها',type:'switch',value:false},
    {k:'mods',label:'الاختيارات — كل سطر: الاسم = السعر',type:'textarea',full:true,placeholder:'جبنة إضافية = 25\nصوص حار = 10\nبدون بصل = 0'}
  ],v=>{
    const g=dbInsert('modifier_groups',{id:uid(),tenant_id:tenant().id,name:v.name,
      min_select:v.min_select,max_select:Math.max(1,v.max_select),is_required:v.is_required});
    String(v.mods||'').split('\n').map(s=>s.trim()).filter(Boolean).forEach(line=>{
      const parts=line.split('=');
      dbInsert('modifiers',{id:uid(),group_id:g.id,name:(parts[0]||'').trim(),price:num(parts[1])});
    });
    toast('اتعملت المجموعة ✅ — فعّلها على الصنف من المفتاح');
    if(onDone) onDone();
    return false;
  });
}

/* ---------- المخزون ---------- */
function vInventory(el){
  const totalValue=DB.ingredients.reduce((s,g)=>s+num(g.stock_qty)*num(g.cost_per_unit),0);
  el.innerHTML =
  '<div class="toolbar"><div class="grow"><h3>قيمة المخزون الحالية: <span class="money" style="color:var(--red)">'+money(totalValue)+'</span></h3></div>' +
  '<span class="row"><button class="btn btn-orange" id="stock-count">📋 جرد مخزون</button>' +
  '<button class="btn btn-primary" id="ing-add">+ مكون جديد</button></span></div>' +
  '<div class="tbl-wrap"><table class="data"><thead><tr><th>المكون</th><th>الكمية</th><th>حد التنبيه</th><th>تكلفة الوحدة</th><th>القيمة</th><th>إجراءات</th></tr></thead><tbody>' +
  DB.ingredients.map(g=>{
    const low=num(g.stock_qty)<=num(g.low_threshold);
    return '<tr class="'+(low?'low':'')+'"><td><b>'+esc(g.name)+'</b>'+(low?' <span class="badge red">منخفض ⚠️</span>':'')+'</td>' +
    '<td class="bold">'+num(g.stock_qty)+' '+esc(g.unit)+'</td><td>'+num(g.low_threshold)+' '+esc(g.unit)+'</td>' +
    '<td class="money">'+money(g.cost_per_unit)+'</td><td class="money bold">'+money(num(g.stock_qty)*num(g.cost_per_unit))+'</td>' +
    '<td><div class="row"><button class="btn btn-sm" data-ing-move="'+g.id+'">هالك / تسوية</button>' +
    '<button class="btn btn-sm" data-ing-edit="'+g.id+'">تعديل</button>' +
    '<button class="btn btn-sm btn-ghost" data-ing-del="'+g.id+'" style="color:var(--red)">حذف</button></div></td></tr>';
  }).join('') + '</tbody></table></div>' +
  ((DB.stock_counts||[]).length?'<h3 class="mt mb">آخر عمليات الجرد</h3><div class="card mb">' +
    (DB.stock_counts||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,5).map(sc=>{
      const rows=(DB.stock_count_items||[]).filter(i=>i.count_id===sc.id);
      const varVal=rows.reduce((s,i)=>s+num(i.variance)*num(i.unit_cost),0);
      return '<div class="spread" style="padding:9px 0;border-bottom:1px dashed var(--line)"><span><b>جرد '+dateOf(sc.created_at)+' '+timeOf(sc.created_at)+'</b> ' +
        '<span class="small muted">'+esc(sc.note||'')+' · '+rows.length+' مكون</span></span>' +
        '<b class="money" style="color:'+(varVal<0?'var(--red)':'var(--green)')+'">فرق '+money(varVal)+'</b></div>';
    }).join('') + '</div>':'') +
  '<h3 class="mt mb">آخر حركات المخزون</h3><div class="card">' +
  (DB.stock_movements.slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,15).map(m=>{
    const g=byId('ingredients',m.ingredient_id);
    return '<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(g?g.name:'—')+'</b> · '+esc(L.move[m.type]||m.type)+' <span class="muted small">'+esc(m.reason||'')+'</span></span>' +
    '<span class="row"><b style="color:'+(num(m.qty)<0?'var(--red)':'var(--green)')+'">'+(num(m.qty)>0?'+':'')+num(m.qty)+' '+esc(g?g.unit:'')+'</b><span class="small muted">'+dateOf(m.created_at)+' '+timeOf(m.created_at)+'</span></span></div>';
  }).join('') || '<div class="empty">مافيش حركات لسه</div>') + '</div>';

  const batches=(DB.ingredient_batches||[]).slice()
    .sort((a,b)=>String(a.expiry_date||'9999').localeCompare(String(b.expiry_date||'9999')));
  el.innerHTML += '<div class="card mt"><div class="spread mb"><h3>📦 دفعات المخزون وتواريخ الصلاحية</h3>' +
    '<button class="btn btn-sm btn-primary" id="batch-add">+ دفعة جديدة</button></div>' +
    (batches.length?batches.map(bt=>{
      const g=byId('ingredients',bt.ingredient_id);
      const days=bt.expiry_date?Math.ceil((new Date(bt.expiry_date)-new Date(todayStr()))/86400000):null;
      const cls=days==null?'gray':days<0?'red':days<=2?'red':days<=7?'amber':'green';
      const lbl=days==null?'بدون تاريخ':days<0?'منتهية من '+Math.abs(days)+' يوم':days===0?'تنتهي النهاردة':'باقي '+days+' يوم';
      return '<div class="spread" style="padding:9px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(g?g.name:'—')+'</b> ' +
      '<span class="small muted">'+esc(bt.batch_code||'')+' · '+num(bt.qty_remaining)+' '+esc(g?g.unit:'')+' · تكلفة '+money(bt.unit_cost)+'</span></span>' +
      '<span class="row"><span class="badge '+cls+'">'+lbl+'</span>' +
      '<button class="btn btn-sm btn-ghost" data-batch-del="'+bt.id+'" style="color:var(--red)">حذف</button></span></div>';
    }).join(''):'<p class="muted">مافيش دفعات مسجلة — سجل كل استلام كدفعة عشان تتابع الصلاحية</p>') +
    '<p class="small muted mt">البيع بيخصم من أقدم دفعة صلاحية الأول (FEFO) تلقائيًا.</p></div>';
  $('#batch-add').onclick=()=>formModal('دفعة مخزون جديدة',[
    {k:'ingredient_id',label:'المكون',type:'select',options:optsOf(DB.ingredients,g=>g.name+' ('+g.unit+')')},
    {k:'batch_code',label:'كود الدفعة',placeholder:'مثال: MEAT-2602'},
    {k:'qty_remaining',label:'الكمية المستلمة',type:'number',step:'0.001',min:0,required:true},
    {k:'unit_cost',label:'تكلفة الوحدة (ج.م)',type:'number',step:'0.01',min:0},
    {k:'expiry_date',label:'تاريخ انتهاء الصلاحية',type:'date'},
    {k:'supplier_id',label:'المورد',type:'select',options:optsOf(DB.suppliers,x=>x.name,'— بدون مورد —')}
  ],v=>{
    dbInsert('ingredient_batches',Object.assign({id:uid(),tenant_id:tenant().id,branch_id:branch().id,
      received_at:nowISO()},v,{supplier_id:v.supplier_id||null,expiry_date:v.expiry_date||null}));
    const g=byId('ingredients',v.ingredient_id);
    if(g) dbUpdate('ingredients',g.id,{stock_qty:r2(num(g.stock_qty)+num(v.qty_remaining))});
    dbInsert('stock_movements',{id:uid(),branch_id:branch().id,ingredient_id:v.ingredient_id,type:'purchase',
      qty:num(v.qty_remaining),reason:'استلام دفعة '+(v.batch_code||''),created_at:nowISO()});
    toast('اتسجلت الدفعة واتزود المخزون 📦'); render();
  });
  $$('[data-batch-del]',el).forEach(b=>b.onclick=()=>{
    const bt=byId('ingredient_batches',b.dataset.batchDel);
    confirmBox('تحذف الدفعة دي من السجل؟ كمية المخزون الكلية مش هتتغير.',()=>{ dbDelete('ingredient_batches',bt.id); render(); });
  });

  const ingForm=g=>formModal(g?'تعديل مكون':'مكون جديد',[
    {k:'name',label:'اسم المكون',value:g?g.name:'',required:true},
    {k:'unit',label:'الوحدة',value:g?g.unit:'كجم',required:true,placeholder:'كجم / لتر / قطعة'},
    {k:'stock_qty',label:'الكمية الحالية',type:'number',step:'0.001',value:g?g.stock_qty:0},
    {k:'low_threshold',label:'حد التنبيه (أقل من كده ينبهك)',type:'number',step:'0.001',value:g?g.low_threshold:5},
    {k:'cost_per_unit',label:'تكلفة الوحدة (ج.م)',type:'number',step:'0.01',value:g?g.cost_per_unit:0}
  ],v=>{
    if(g) dbUpdate('ingredients',g.id,v);
    else dbInsert('ingredients',Object.assign({id:uid(),tenant_id:tenant().id},v));
    render();
  });
  $('#stock-count').onclick=()=>{
    const ings=DB.ingredients.filter(g=>g.is_active!==false);
    openModal('📋 جرد مخزون — اكتب الكمية الفعلية',
      '<p class="small muted mb">الكمية اللي في السيستم مكتوبة، عدّل الفعلي بس. الفروق هتتسجل حركات مخزون وتتعدل الكميات.</p>' +
      ings.map(g=>'<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)">' +
        '<span><b>'+esc(g.name)+'</b> <span class="small muted">في السيستم: '+num(g.stock_qty)+' '+esc(g.unit)+'</span></span>' +
        '<input data-count="'+g.id+'" type="number" step="0.001" min="0" value="'+num(g.stock_qty)+'" style="width:130px;min-height:48px"></div>').join('') +
      '<label class="mt">ملاحظة الجرد</label><input id="count-note" placeholder="مثال: جرد آخر اليوم">' +
      '<button class="btn btn-primary btn-block mt" id="count-save" style="min-height:56px">اعتماد الجرد وتعديل الكميات</button>',
      {focus:false,wide:true});
    $('#count-save').onclick=()=>{
      const sc=dbInsert('stock_counts',{id:uid(),branch_id:branch().id,status:'completed',
        note:$('#count-note').value.trim(),user_id:session.user_id,completed_at:nowISO(),created_at:nowISO()});
      let changed=0, varVal=0;
      ings.forEach(g=>{
        const counted=num(($('#modal-body [data-count="'+g.id+'"]')||{}).value);
        const variance=r2(counted-num(g.stock_qty));
        dbInsert('stock_count_items',{id:uid(),count_id:sc.id,ingredient_id:g.id,system_qty:num(g.stock_qty),
          counted_qty:counted,variance:variance,unit_cost:num(g.cost_per_unit),created_at:nowISO()});
        if(variance!==0){
          changed++; varVal+=variance*num(g.cost_per_unit);
          dbUpdate('ingredients',g.id,{stock_qty:counted});
          dbInsert('stock_movements',{id:uid(),branch_id:branch().id,ingredient_id:g.id,type:'adjustment',
            qty:variance,reason:'جرد مخزون'+(sc.note?' — '+sc.note:''),created_at:nowISO()});
        }
      });
      audit('stock_count','جرد مخزون: '+changed+' مكون فيه فرق بقيمة '+money(varVal));
      closeModal(); toast('اتعتمد الجرد 📋 فروق في '+changed+' مكون'); render();
    };
  };
  $('#ing-add').onclick=()=>ingForm(null);
  $$('[data-ing-edit]',el).forEach(b=>b.onclick=()=>ingForm(byId('ingredients',b.dataset.ingEdit)));
  $$('[data-ing-del]',el).forEach(b=>b.onclick=()=>{
    const g=byId('ingredients',b.dataset.ingDel);
    confirmBox('تحذف مكون «'+g.name+'» من المخزون؟',()=>{ dbDelete('ingredients',g.id); render(); });
  });
  $$('[data-ing-move]',el).forEach(b=>b.onclick=()=>{
    const g=byId('ingredients',b.dataset.ingMove);
    formModal('حركة مخزون: '+g.name,[
      {k:'type',label:'نوع الحركة',type:'select',options:[{v:'waste',l:'هالك (بيقلل الكمية)'},{v:'adjustment',l:'تسوية / جرد (زود أو قلل)'},{v:'purchase',l:'شراء / استلام (بيزود)'}]},
      {k:'qty',label:'الكمية ('+esc(g.unit)+') — في التسوية اكتب بالسالب لو نقص',type:'number',step:'0.001',required:true},
      {k:'reason',label:'السبب',placeholder:'مثال: باظ / وقع / جرد آخر اليوم'}
    ],v=>{
      let delta=Math.abs(v.qty);
      if(v.type==='waste') delta=-delta;
      if(v.type==='adjustment') delta=v.qty;
      dbUpdate('ingredients',g.id,{stock_qty:r2(num(g.stock_qty)+delta)});
      dbInsert('stock_movements',{id:uid(),branch_id:branch().id,ingredient_id:g.id,type:v.type,qty:delta,
        reason:v.reason||'',created_at:nowISO()});
      toast('اتسجلت الحركة ✅'); render();
    });
  });
}

/* ---------- الموردين والمشتريات (على طريقة السوبر ماركت، بشكل المطاعم) ---------- */
let supSearch='', purchRange='30';
let poNewDraft={supplier_id:'',lines:[],notes:'',search:''};
let directDraft={supplier_id:'',lines:[],notes:'',search:'',pay_type:'credit',method_id:''};
function vSuppliers(el){
  const poFormHTML=(pf,draft,title,saveHTML)=>
    '<div class="spread mb"><h3>'+title+'</h3></div>' +
    '<label>المورد</label><select id="'+pf+'-sup" class="mb">' +
      DB.suppliers.filter(s=>s.is_active!==false).map(s=>'<option value="'+s.id+'"'+(s.id===draft.supplier_id?' selected':'')+'>'+esc(s.name)+' — المستحق '+money(supplierBalance(s))+'</option>').join('')+'</select>' +
    '<div class="form-grid"><div><label>بحث عن مكون</label><input id="'+pf+'-search" placeholder="🔍 اسم المكون…" value="'+esc(draft.search||'')+'"></div>' +
    '<div><label>المكون</label><select id="'+pf+'-ing"></select></div>' +
    '<div><label>الكمية</label><input id="'+pf+'-qty" type="number" step="0.001" min="0" value="10"></div>' +
    '<div><label>تكلفة الوحدة (ج.م)</label><input id="'+pf+'-cost" type="number" step="0.01" min="0" value="0"></div>' +
    '<div><label>تاريخ الصلاحية (اختياري)</label><input id="'+pf+'-exp" type="date"></div>' +
    '<div style="align-self:end"><button class="btn btn-block" id="'+pf+'-add">+ ضيف سطر</button></div></div>' +
    '<div class="mt" id="'+pf+'-lines"></div>' +
    '<label class="mt">ملاحظات</label><input id="'+pf+'-notes" value="'+esc(draft.notes||'')+'" placeholder="ملاحظات على الأمر">' +
    saveHTML;
  const wirePoForm=(pf,draft)=>{
    const ingSel=$('#'+pf+'-ing'); if(!ingSel) return;
    const fillIng=()=>{
      const ings=DB.ingredients.filter(g=>!draft.search||g.name.includes(draft.search));
      ingSel.innerHTML=ings.map(g=>'<option value="'+g.id+'">'+esc(g.name)+' ('+esc(g.unit)+') — مخزون '+num(g.stock_qty)+'</option>').join('');
      const g=byId('ingredients',ingSel.value); if(g) $('#'+pf+'-cost').value=g.cost_per_unit;
    };
    const drawLines=()=>{
      $('#'+pf+'-lines').innerHTML=(draft.lines.length?draft.lines.map((l,i)=>
        '<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span>'+esc(ingName(l.ingredient_id))+' × '+num(l.qty)+
        (l.expiry_date?' <span class="small muted">صلاحية '+esc(l.expiry_date)+'</span>':'')+'</span>' +
        '<span class="row"><b class="money">'+money(num(l.qty)*num(l.unit_cost))+'</b>' +
        '<button class="btn btn-sm btn-ghost" data-'+pf+'-rm="'+i+'" style="color:var(--red)">✕</button></span></div>').join('')
        :'<p class="muted small">لسه مافيش سطور — دور على مكون وضيفه بكمية وتكلفة</p>') +
        '<div class="tot-row grand"><span>الإجمالي</span><span class="money">'+money(draft.lines.reduce((s,l)=>s+num(l.qty)*num(l.unit_cost),0))+'</span></div>';
      $$('[data-'+pf+'-rm]',el).forEach(b=>b.onclick=()=>{ draft.lines.splice(+b.dataset[pf+'Rm'],1); drawLines(); });
    };
    fillIng(); drawLines();
    ingSel.onchange=()=>{ const g=byId('ingredients',ingSel.value); if(g) $('#'+pf+'-cost').value=g.cost_per_unit; };
    $('#'+pf+'-search').oninput=e=>{ draft.search=e.target.value.trim(); fillIng(); };
    $('#'+pf+'-sup').onchange=e=>{ draft.supplier_id=e.target.value; };
    $('#'+pf+'-notes').oninput=e=>{ draft.notes=e.target.value; };
    $('#'+pf+'-add').onclick=()=>{
      const qty=num($('#'+pf+'-qty').value);
      if(!ingSel.value||qty<=0){ toast('اختار مكون واكتب كمية صح',true); return; }
      draft.supplier_id=$('#'+pf+'-sup').value; draft.notes=$('#'+pf+'-notes').value;
      draft.lines.push({ingredient_id:ingSel.value,qty:qty,unit_cost:num($('#'+pf+'-cost').value),
        expiry_date:$('#'+pf+'-exp').value||''});
      drawLines();
    };
  };
  const saveDraft=(draft,status)=>{
    if(!draft.supplier_id) draft.supplier_id=(DB.suppliers.find(s=>s.is_active!==false)||{}).id||'';
    if(!draft.supplier_id){ toast('ضيف مورد الأول',true); return null; }
    if(!draft.lines.length){ toast('ضيف سطر واحد على الأقل',true); return null; }
    const total=r2(draft.lines.reduce((s,l)=>s+num(l.qty)*num(l.unit_cost),0));
    const po=dbInsert('purchase_orders',{id:uid(),branch_id:branch().id,supplier_id:draft.supplier_id,
      po_number:nextPoNumber(),status:status,total:total,notes:draft.notes||'',created_at:nowISO()});
    draft.lines.forEach(l=>dbInsert('purchase_order_items',{id:uid(),po_id:po.id,ingredient_id:l.ingredient_id,
      qty:num(l.qty),unit_cost:num(l.unit_cost),expiry_date:l.expiry_date||null}));
    audit('purchase_order','أمر شراء '+poLabel(po)+' بقيمة '+money(total)+' ('+(status==='draft'?'مسودة':'مُرسل')+')');
    return po;
  };
  /* تقرير مشتريات بالفترة */
  const rangeMs={'today':null,'7':7*86400000,'30':30*86400000,'all':null}[purchRange];
  const rangeFrom=purchRange==='today'?new Date(todayStr()+'T00:00:00').getTime()
    :rangeMs?Date.now()-rangeMs:0;
  const inRange=iso=>new Date(iso).getTime()>=rangeFrom;
  const repPos=DB.purchase_orders.filter(p=>p.status==='received'&&inRange(p.received_at||p.created_at));
  const repInvs=(DB.supplier_invoices||[]).filter(i=>inRange(i.created_at));
  const repPays=(DB.supplier_payments||[]).filter(p=>inRange(p.created_at));
  const owed=DB.suppliers.map(s=>({s:s,bal:supplierBalance(s)})).sort((a,b)=>b.bal-a.bal);

  el.innerHTML =
  /* تاب الموردين */
  '<div class="card mb" data-subtab="suppliers"><div class="spread mb"><h3>🚚 الموردين</h3>' +
  '<button class="btn btn-primary" id="sup-add">+ مورد جديد</button></div>' +
  '<input id="sup-search" class="mb" placeholder="🔍 دور على مورد بالاسم أو التليفون…" value="'+esc(supSearch)+'">' +
  '<div class="grid" id="sup-grid" style="grid-template-columns:repeat(auto-fill,minmax(min(290px,100%),1fr));align-items:start"></div></div>' +
  /* تاب أمر شراء جديد */
  '<div class="card mb" data-subtab="newpo">' +
    poFormHTML('pn',poNewDraft,'🧾 أمر شراء جديد',
      '<div class="row mt"><button class="btn" id="pn-draft" style="flex:1;min-height:56px">💾 حفظ مسودة</button>' +
      '<button class="btn btn-primary" id="pn-send" style="flex:1;min-height:56px">📤 حفظ وإرسال للمورد</button></div>') +
  '</div>' +
  /* تاب أوامر الشراء */
  '<div class="card mb" data-subtab="pos"><h3 class="mb">🧾 أوامر الشراء</h3>' +
  '<div class="tbl-wrap"><table class="data"><thead><tr><th>رقم</th><th>المورد</th><th>الأصناف</th><th>الإجمالي</th><th>الحالة</th><th>الدفع</th><th>التاريخ</th><th>إجراءات</th></tr></thead><tbody>' +
  (DB.purchase_orders.length?DB.purchase_orders.slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).map(po=>{
    const lines=poLinesOf(po.id);
    return '<tr><td class="bold">'+esc(poLabel(po))+'</td><td>'+esc((byId('suppliers',po.supplier_id)||{}).name||'—')+'</td>' +
    '<td class="small">'+lines.map(x=>esc(ingName(x.ingredient_id))+' × '+num(x.qty)).join('، ')+'</td>' +
    '<td class="money bold">'+money(po.total)+'</td>' +
    '<td><span class="badge '+(po.status==='received'?'green':po.status==='cancelled'?'red':po.status==='draft'?'gray':'amber')+'">'+esc(L.po[po.status]||po.status)+'</span></td>' +
    '<td class="small">'+(po.status==='received'?(po.payment_type==='cash'?'نقدي':'آجل'):'—')+'</td>' +
    '<td class="small">'+dateOf(po.created_at)+'</td>' +
    '<td><div class="row">' +
    (['draft','pending','partial'].includes(po.status)?'<button class="btn btn-sm btn-green" data-po-recv="'+po.id+'">📥 استلام</button>':'') +
    (po.status!=='cancelled'?'<button class="btn btn-sm" data-po-edit="'+po.id+'">✏️ تعديل</button>':'') +
    (['draft','pending'].includes(po.status)?'<button class="btn btn-sm" data-po-reject="'+po.id+'">رفض</button>':'') +
    '<button class="btn btn-sm btn-ghost" data-po-del="'+po.id+'" style="color:var(--red)">حذف</button>' +
    '</div></td></tr>';
  }).join(''):'<tr><td colspan="8" class="empty">مافيش أوامر شراء لسه — اعمل أول أمر من تاب «أمر شراء جديد»</td></tr>') +
  '</tbody></table></div>' +
  '<p class="small muted mt">التعديل والرفض والحذف برقم سر المدير إجباري. تعديل أو حذف أمر مستلم بيعكس الاستلام (مخزون ورصيد وفاتورة ودفعة).</p></div>' +
  /* تاب استلام مباشر */
  '<div class="card mb" data-subtab="direct">' +
    poFormHTML('dr',directDraft,'📥 استلام مباشر (من غير أمر شراء سابق)',
      '<div class="form-grid mt"><div><label>الدفع</label><select id="dr-paytype">' +
        '<option value="credit"'+(directDraft.pay_type==='credit'?' selected':'')+'>آجل — يتضاف على رصيد المورد</option>' +
        '<option value="cash"'+(directDraft.pay_type==='cash'?' selected':'')+'>نقدي — دفعة كاملة مع الاستلام</option></select></div>' +
      '<div><label>طريقة الدفع (لو نقدي)</label><select id="dr-method">' +
        supplierPayMethods(true).map(m=>'<option value="'+esc(m.id||m.code)+'"'+(directDraft.method_id===(m.id||m.code)?' selected':'')+'>'+esc(m.name)+'</option>').join('')+'</select></div></div>' +
      '<button class="btn btn-primary btn-block mt" id="dr-go" style="min-height:58px">📥 استلام دلوقتي وتزويد المخزون</button>') +
  '</div>' +
  /* تاب الأرصدة والتقارير */
  '<div class="card mb" data-subtab="balances"><h3 class="mb">💳 أرصدة الموردين المستحقة</h3>' +
  '<div class="tot-row grand"><span>إجمالي المستحق للموردين</span><span class="money">'+money(owed.reduce((s,x)=>s+Math.max(0,x.bal),0))+'</span></div>' +
  '<div class="tbl-wrap mt"><table class="data"><thead><tr><th>المورد</th><th>افتتاحي</th><th>فواتير</th><th>مدفوعات</th><th>المستحق</th><th></th></tr></thead><tbody>' +
  owed.map(({s,bal})=>'<tr><td><b>'+esc(s.name)+'</b></td><td class="money">'+money(s.opening_balance||0)+'</td>' +
    '<td class="money">'+money(supplierInvoicesOf(s.id).reduce((x,i)=>x+num(i.total),0))+'</td>' +
    '<td class="money">'+money(supplierPaymentsOf(s.id).reduce((x,p)=>x+num(p.amount),0))+'</td>' +
    '<td class="money bold" style="color:'+(bal>0?'var(--red)':'var(--green)')+'">'+money(bal)+'</td>' +
    '<td><button class="btn btn-sm" data-sup-stmt="'+s.id+'">📒 كشف حساب</button></td></tr>').join('') +
  '</tbody></table></div>' +
  '<h3 class="mt mb">📊 تقرير المشتريات بالفترة</h3>' +
  '<div class="tabs">'+[['today','نهارده'],['7','آخر 7 أيام'],['30','آخر 30 يوم'],['all','الكل']]
    .map(r=>'<button class="chip'+(purchRange===r[0]?' on':'')+'" data-purch-range="'+r[0]+'">'+r[1]+'</button>').join('')+'</div>' +
  '<div class="grid kpis" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))">' +
  '<div class="card kpi"><div class="l">استلامات</div><div class="v">'+repPos.length+'</div><div class="small muted">'+money(repPos.reduce((s,p)=>s+num(p.total),0))+'</div></div>' +
  '<div class="card kpi"><div class="l">فواتير موردين</div><div class="v">'+repInvs.length+'</div><div class="small muted">'+money(repInvs.reduce((s,i)=>s+num(i.total),0))+'</div></div>' +
  '<div class="card kpi"><div class="l">مدفوعات للموردين</div><div class="v">'+repPays.length+'</div><div class="small muted">'+money(repPays.reduce((s,p)=>s+num(p.amount),0))+'</div></div>' +
  '<div class="card kpi"><div class="l">مشتريات نقدي / آجل</div><div class="v money">'+money(repPos.filter(p=>p.payment_type==='cash').reduce((s,p)=>s+num(p.total),0))+' / '+money(repPos.filter(p=>p.payment_type!=='cash').reduce((s,p)=>s+num(p.total),0))+'</div></div>' +
  '</div></div>';

  const drawSuppliers=()=>{
    const list=DB.suppliers.filter(s=>!supSearch||s.name.includes(supSearch)||(s.phone||'').includes(supSearch));
    $('#sup-grid').innerHTML=list.length?list.map(s=>{
      const bal=supplierBalance(s);
      return '<div class="card"><div class="spread"><b>'+esc(s.name)+'</b>' +
      '<span class="badge '+(bal>0?'amber':'green')+'">'+(bal>0?'ليه '+money(bal):'خالص')+'</span></div>' +
      (s.is_active===false?'<span class="badge red">موقوف</span>':'') +
      '<div class="small muted" style="margin:7px 0;line-height:1.9">📞 <span dir="ltr">'+esc(s.phone||'—')+'</span>' +
      (s.address?'<br>📍 '+esc(s.address):'')+(s.notes?'<br>📝 '+esc(s.notes):'') +
      '<br>افتتاحي '+money(s.opening_balance||0)+' · فواتير '+money(supplierInvoicesOf(s.id).reduce((x,i)=>x+num(i.total),0))+
      ' · مدفوع '+money(supplierPaymentsOf(s.id).reduce((x,p)=>x+num(p.amount),0))+'</div>' +
      '<div class="row"><button class="btn btn-sm btn-orange" data-sup-stmt="'+s.id+'">📒 كشف حساب</button>' +
      '<button class="btn btn-sm" data-sup-inv="'+s.id+'">🧾 فاتورة يدوية</button>' +
      (bal>0?'<button class="btn btn-sm btn-green" data-sup-pay="'+s.id+'">💵 سداد</button>':'') +
      '<button class="btn btn-sm" data-sup-edit="'+s.id+'">تعديل</button>' +
      '<button class="btn btn-sm btn-ghost" data-sup-del="'+s.id+'" style="color:var(--red)">حذف</button></div></div>';
    }).join(''):'<div class="empty">مافيش مورد مطابق للبحث</div>';
    $$('#sup-grid [data-sup-stmt]').forEach(b=>b.onclick=()=>supplierStatement(byId('suppliers',b.dataset.supStmt)));
    $$('#sup-grid [data-sup-inv]').forEach(b=>b.onclick=()=>manualSupplierInvoiceForm(byId('suppliers',b.dataset.supInv)));
    $$('#sup-grid [data-sup-pay]').forEach(b=>b.onclick=()=>supplierPaymentForm(byId('suppliers',b.dataset.supPay)));
    $$('#sup-grid [data-sup-edit]').forEach(b=>b.onclick=()=>{
      const s=byId('suppliers',b.dataset.supEdit);
      forceManagerPin('تعديل مورد '+s.name,()=>supForm(s));
    });
    $$('#sup-grid [data-sup-del]').forEach(b=>b.onclick=()=>{
      const s=byId('suppliers',b.dataset.supDel);
      const hasTx=supplierInvoicesOf(s.id).length||supplierPaymentsOf(s.id).length||
        DB.purchase_orders.some(p=>p.supplier_id===s.id);
      forceManagerPin('حذف مورد '+s.name,()=>{
        if(hasTx){
          confirmBox('المورد «'+s.name+'» ليه حركات مسجلة، فمش هيتمسح عشان كشف الحساب ما يضيعش. نوقفه بدل الحذف؟',()=>{
            dbUpdate('suppliers',s.id,{is_active:false}); toast('اتوقف المورد ⏸️'); render();
          },'أيوه، إيقاف');
        } else confirmBox('تحذف مورد «'+s.name+'» نهائيًا؟',()=>{ dbDelete('suppliers',s.id); render(); });
      });
    });
  };
  const supForm=s=>formModal(s?'تعديل مورد':'مورد جديد',[
    {k:'name',label:'اسم المورد',value:s?s.name:'',required:true},
    {k:'phone',label:'الموبايل',value:s?s.phone:'',ltr:true},
    {k:'address',label:'العنوان',value:s?s.address:'',full:true},
    {k:'opening_balance',label:'رصيد افتتاحي مستحق له (ج.م)',type:'number',step:'0.01',value:s?num(s.opening_balance):0},
    {k:'notes',label:'ملاحظات',type:'textarea',value:s?s.notes:'',full:true},
    {k:'is_active',label:'المورد شغال',type:'switch',value:s?s.is_active!==false:true}
  ],v=>{
    if(s){ dbUpdate('suppliers',s.id,v); refreshSupplierBalance(byId('suppliers',s.id)); }
    else dbInsert('suppliers',Object.assign({id:uid(),tenant_id:tenant().id,balance:num(v.opening_balance)},v));
    audit('supplier',(s?'تعديل':'إضافة')+' مورد '+v.name);
    render();
  });
  drawSuppliers();
  $('#sup-search').oninput=e=>{ supSearch=e.target.value.trim(); drawSuppliers(); };
  $('#sup-add').onclick=()=>supForm(null);
  wirePoForm('pn',poNewDraft); wirePoForm('dr',directDraft);
  $('#pn-draft').onclick=()=>{ const po=saveDraft(poNewDraft,'draft'); if(po){ poNewDraft={supplier_id:po.supplier_id,lines:[],notes:'',search:''}; toast('اتحفظت المسودة '+poLabel(po)+' 💾'); render(); } };
  $('#pn-send').onclick=()=>{ const po=saveDraft(poNewDraft,'pending'); if(po){ poNewDraft={supplier_id:po.supplier_id,lines:[],notes:'',search:''}; toast('اتعمل أمر الشراء '+poLabel(po)+' ✅'); render(); } };
  $('#dr-go').onclick=async ()=>{
    directDraft.pay_type=$('#dr-paytype').value; directDraft.method_id=$('#dr-method').value;
    const po=saveDraft(directDraft,'pending'); if(!po) return;
    const m=supplierPayMethods(false).find(x=>x.id===directDraft.method_id||x.code===directDraft.method_id);
    await receivePurchaseOrder(byId('purchase_orders',po.id),
      directDraft.lines.map(l=>({ingredient_id:l.ingredient_id,qty:num(l.qty),unit_cost:num(l.unit_cost),expiry_date:l.expiry_date||''})),
      directDraft.pay_type,m?m.id:null);
    directDraft={supplier_id:po.supplier_id,lines:[],notes:'',search:'',pay_type:'credit',method_id:''};
    toast('تم الاستلام المباشر والمخزون اتزود 📥'); render();
  };
  $$('[data-po-recv]',el).forEach(b=>b.onclick=()=>receiveModal(byId('purchase_orders',b.dataset.poRecv)));
  $$('[data-po-edit]',el).forEach(b=>b.onclick=()=>{
    const po=byId('purchase_orders',b.dataset.poEdit);
    forceManagerPin('تعديل أمر شراء '+poLabel(po),()=>poEditorModal(byId('purchase_orders',po.id)));
  });
  $$('[data-po-reject]',el).forEach(b=>b.onclick=()=>{
    const po=byId('purchase_orders',b.dataset.poReject);
    forceManagerPin('رفض أمر شراء '+poLabel(po),()=>{
      confirmBox('ترفض أمر الشراء '+poLabel(po)+'؟ هيبقى ملغي ومش هيتستلم.',()=>{
        dbUpdate('purchase_orders',po.id,{status:'cancelled'});
        audit('purchase_reject','رفض أمر شراء '+poLabel(po)); toast('اترفض أمر الشراء'); render();
      },'أيوه، رفض');
    });
  });
  $$('[data-po-del]',el).forEach(b=>b.onclick=()=>{
    const po=byId('purchase_orders',b.dataset.poDel);
    forceManagerPin('حذف أمر شراء '+poLabel(po),()=>{
      confirmBox('تحذف أمر الشراء '+poLabel(po)+' نهائيًا؟'+(po.status==='received'?' الاستلام هيتعكس الأول (مخزون ورصيد وفاتورة ودفعة).':''),()=>{
        if(po.status==='received') reversePurchaseReceipt(byId('purchase_orders',po.id));
        poLinesOf(po.id).slice().forEach(x=>dbDelete('purchase_order_items',x.id));
        dbDelete('purchase_orders',po.id);
        audit('purchase_delete','حذف أمر شراء '+poLabel(po)); toast('اتحذف أمر الشراء'); render();
      },'أيوه، حذف نهائي');
    });
  });
  $$('[data-sup-stmt]',el).forEach(b=>{ if(!b.closest('#sup-grid')) b.onclick=()=>supplierStatement(byId('suppliers',b.dataset.supStmt)); });
  $$('[data-purch-range]',el).forEach(b=>b.onclick=()=>{ purchRange=b.dataset.purchRange; render(); });
}


/* ---------- العملاء ---------- */
let custSearch='';

/* ---------- تسجيل العملاء: ملف العميل بطلباته وشكاواه (طلب محمد) ---------- */
const normPhone = v => String(v||'').replace(/\D/g,'').replace(/^0020/,'').replace(/^20(?=1\d{9}$)/,'');
function findCustomerByPhone(phone){
  const n = normPhone(phone); if(!n) return null;
  return DB.customers.find(c=>normPhone(c.phone)===n || normPhone(c.phone2)===n) || null;
}
function ensureCustomer(name, phone){
  const ph = String(phone||'').trim(); if(!ph) return null;
  let c = findCustomerByPhone(ph);
  if(!c){
    c = {id:uid(),tenant_id:tenant().id,name:String(name||'').trim()||'عميل '+ph,phone:ph,
      phone2:'',loyalty_points:0,credit_balance:0,credit_limit:0,notes:'',created_at:nowISO()};
    dbInsert('customers', c);
  } else if(name && String(name).trim() && c.name!==String(name).trim() && /^عميل /.test(c.name||'')){
    dbUpdate('customers', c.id, {name:String(name).trim()});
  }
  return c;
}
const customerOrders = c => DB.orders
  .filter(o=>o.customer_id===c.id || (c.phone && normPhone(o.customer_phone)===normPhone(c.phone)))
  .slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
const customerComplaints = c => (DB.customer_complaints||[])
  .filter(x=>x.customer_id===c.id)
  .slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
function orderPayLabel(o){
  const pays = DB.payments.filter(x=>x.order_id===o.id);
  if(pays.length) return pays.map(x=>payLabelOf(x)+' '+money(x.amount)).join(' + ');
  if(o.pay_method) return payLabel(o.pay_method) + (o.pay_status==='pending_confirmation'?' (مستني تأكيد)':o.pay_status==='confirmed'?' (اتأكد)':'');
  return num(o.paid)>0 ? 'مدفوع '+money(o.paid) : 'لسه ما دفعش';
}
function openCustomerProfile(custId, tab){
  const c = byId('customers', custId); if(!c) return;
  tab = tab || 'data';
  const orders = customerOrders(c), complaints = customerComplaints(c);
  const addrs = DB.customer_addresses.filter(a=>a.customer_id===c.id);
  const spent = orders.filter(o=>o.status!=='cancelled').reduce((s,o)=>s+num(o.total),0);
  const tabBtn = (k,l)=>'<button role="tab" data-cust-tab="'+k+'" class="'+(tab===k?'on':'')+'">'+l+'</button>';
  const dataHTML =
    '<div class="tot-row"><span>الاسم</span><b>'+esc(c.name)+'</b></div>' +
    '<div class="tot-row"><span>الموبايل</span><b dir="ltr">'+esc(c.phone||'')+'</b></div>' +
    (c.phone2?'<div class="tot-row"><span>موبايل 2</span><b dir="ltr">'+esc(c.phone2)+'</b></div>':'') +
    '<div class="tot-row"><span>طلبات سابقة</span><b>'+orders.length+' طلب · صرف '+money(spent)+'</b></div>' +
    '<div class="tot-row"><span>نقاط الولاء</span><b>⭐ '+num(c.loyalty_points)+'</b></div>' +
    (c.notes?'<div class="small mt">📝 '+esc(c.notes)+'</div>':'') +
    '<h4 class="mt mb">🏠 العناوين</h4>' +
    (addrs.length?addrs.map(a=>{ const z=byId('delivery_zones',a.zone_id);
      return '<div style="padding:6px 0;border-top:1px dashed var(--line)">🏠 <b>'+esc(a.label)+'</b> — '+esc(a.address)+(z?' ('+esc(z.name)+')':'')+(a.landmark?' · '+esc(a.landmark):'')+'</div>'; }).join('')
      :'<div class="small muted">لسه مافيش عناوين متسجلة</div>') +
    '<div class="row mt"><button class="btn btn-primary" id="cust-profile-edit" style="flex:1">✏️ تعديل بيانات العميل</button>' +
    '<button class="btn" id="cust-profile-addr" style="flex:1">+ عنوان جديد</button></div>';
  const ordersHTML = orders.length ? orders.map(o=>{
    const lines = orderLines(o.id);
    return '<div style="padding:10px 0;border-bottom:1px dashed var(--line)">' +
      '<div class="spread"><b>طلب '+esc(orderLabel(o))+'</b><span class="badge '+(L.statusCls[o.status]||'gray')+'">'+esc(L.status[o.status]||o.status)+'</span></div>' +
      '<div class="small muted">'+esc(fmtDT(o.created_at))+' · '+esc(L.type[o.order_type]||o.order_type)+' · قناة: '+esc(channelLabelOf(o))+'</div>' +
      '<div class="small">'+lines.map(l=>esc(l.item_name)+(l.variant_name?' ('+esc(l.variant_name)+')':'')+' ×'+num(l.qty)).join(' · ')+'</div>' +
      '<div class="spread"><span class="small">💳 '+esc(orderPayLabel(o))+'</span><b class="money">'+money(o.total)+'</b></div>' +
      '</div>';
  }).join('') : '<div class="empty">لسه مافيش طلبات متسجلة للعميل ده</div>';
  const compHTML =
    '<button class="btn btn-primary btn-block mb" id="comp-add">+ تسجيل شكوى جديدة</button>' +
    (complaints.length ? complaints.map(x=>
      '<div style="padding:10px 0;border-bottom:1px dashed var(--line)">' +
      '<div class="spread"><b>'+esc(x.subject||'شكوى')+'</b><span class="badge '+(x.status==='resolved'?'green':'red')+'">'+(x.status==='resolved'?'اتحلت':'مفتوحة')+'</span></div>' +
      '<div class="small muted">'+esc(fmtDT(x.created_at))+(x.order_id?' · طلب '+esc(orderLabel(byId('orders',x.order_id)||{})):'')+'</div>' +
      (x.details?'<div class="small">'+esc(x.details)+'</div>':'') +
      (x.resolution?'<div class="small">✅ الحل: '+esc(x.resolution)+'</div>':'') +
      (x.status!=='resolved'?'<button class="btn btn-sm btn-green mt" data-comp-resolve="'+x.id+'">تسجيل الحل وقفل الشكوى</button>':'') +
      '</div>').join('') : '<div class="empty">مافيش شكاوى متسجلة للعميل ده</div>');
  openModal('👥 ملف العميل — '+c.name,
    '<div class="subtabs" role="tablist">' + tabBtn('data','📋 بياناته') + tabBtn('orders','🧾 طلباته ('+orders.length+')') + tabBtn('complaints','😠 شكاواه ('+complaints.length+')') + '</div>' +
    '<div id="cust-profile-body">' + (tab==='orders'?ordersHTML:tab==='complaints'?compHTML:dataHTML) + '</div>');
  $$('#modal-body [data-cust-tab]').forEach(b=>b.onclick=()=>openCustomerProfile(custId, b.dataset.custTab));
  const peBtn=$('#cust-profile-edit');
  if(peBtn) peBtn.onclick=()=>openCustomerForm(c, ()=>openCustomerProfile(custId,'data'));
  const paBtn=$('#cust-profile-addr');
  if(paBtn) paBtn.onclick=()=>openCustomerForm(c, ()=>openCustomerProfile(custId,'data'), true);
  const addBtn = $('#comp-add');
  if(addBtn) addBtn.onclick=()=>{
    formModal('😠 شكوى جديدة — '+c.name,[
      {k:'subject',label:'موضوع الشكوى',required:true,full:true,placeholder:'مثال: تأخير التوصيل / صنف ناقص'},
      {k:'details',label:'التفاصيل',type:'textarea',full:true},
      {k:'order_id',label:'مرتبطة بطلب؟',type:'select',options:[{v:'',l:'— مش مرتبطة بطلب —'}].concat(orders.slice(0,10).map(o=>({v:o.id,l:'طلب '+orderLabel(o)+' · '+fmtDT(o.created_at)})))}
    ],v=>{
      dbInsert('customer_complaints',{id:uid(),tenant_id:tenant().id,customer_id:c.id,
        order_id:v.order_id||null,subject:v.subject,details:v.details||'',status:'open',
        resolution:'',created_at:nowISO(),resolved_at:null});
      audit('customer','شكوى جديدة من '+c.name+': '+v.subject);
      toast('اتسجلت الشكوى على ملف العميل ✅');
      openCustomerProfile(custId,'complaints');
    });
  };
  $$('#modal-body [data-comp-resolve]').forEach(b=>b.onclick=()=>{
    formModal('✅ حل الشكوى',[{k:'resolution',label:'اتحلت إزاي؟',type:'textarea',required:true,full:true,
      placeholder:'مثال: اعتذار + خصم على الطلب الجاي'}],v=>{
      dbUpdate('customer_complaints', b.dataset.compResolve,
        {status:'resolved',resolution:v.resolution,resolved_at:nowISO()});
      toast('اتقفلت الشكوى ✅');
      openCustomerProfile(custId,'complaints');
    });
  });
}

/* فورم عميل (طلب محمد): من غير آجل ولا نقاط ولاء — الاسم/الموبايل/موبايل 2/
   العناوين مع + لعنوان تاني/ملاحظات، وقابل للتعديل من ملف العميل */
function openCustomerForm(c, afterSave, focusNewAddress){
  const addrs = c ? DB.customer_addresses.filter(a=>a.customer_id===c.id).map(a=>Object.assign({},a)) : [];
  if(!addrs.length || focusNewAddress) addrs.push({id:'',label:addrs.length?'عنوان تاني':'البيت',zone_id:'',address:'',landmark:''});
  const addrRow=(a,i)=>
    '<div class="card" data-addr-row="'+i+'" style="padding:10px;margin-bottom:10px">' +
    '<div class="spread"><b>🏠 عنوان '+(i+1)+'</b>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-addr-del="'+i+'" style="color:var(--red)">🗑️ شيل العنوان</button></div>' +
    '<div class="form-grid">' +
    '<div><label>اسم العنوان</label><input data-af="label" value="'+esc(a.label||'')+'" placeholder="البيت / الشغل"></div>' +
    '<div><label>منطقة التوصيل</label><select data-af="zone_id"><option value="">— بدون منطقة —</option>' +
      DB.delivery_zones.map(z=>'<option value="'+z.id+'"'+(String(z.id)===String(a.zone_id||'')?' selected':'')+'>'+esc(z.name)+'</option>').join('')+'</select></div>' +
    '<div class="full"><label>العنوان بالتفصيل</label><input data-af="address" value="'+esc(a.address||'')+'" placeholder="الشارع، العمارة، الدور، الشقة"></div>' +
    '<div class="full"><label>علامة مميزة</label><input data-af="landmark" value="'+esc(a.landmark||'')+'" placeholder="مثال: جنب صيدلية العزبي"></div>' +
    '</div></div>';
  const draw=()=>{
    openModal(c?'✏️ تعديل عميل — '+c.name:'👥 عميل جديد',
      '<div class="form-grid">' +
      '<div><label>الاسم *</label><input id="cf-name" value="'+esc(c?c.name:'')+'"></div>' +
      '<div><label>الموبايل *</label><input id="cf-phone" dir="ltr" style="text-align:right" inputmode="tel" value="'+esc(c?c.phone:'')+'"></div>' +
      '<div><label>موبايل 2</label><input id="cf-phone2" dir="ltr" style="text-align:right" inputmode="tel" value="'+esc(c?(c.phone2||''):'')+'" placeholder="رقم تاني (اختياري)"></div>' +
      '<div><label>ملاحظات</label><input id="cf-notes" value="'+esc(c?(c.notes||''):'')+'"></div>' +
      '</div>' +
      (c?'<p class="small muted mt">⭐ نقاط الولاء: '+num(c.loyalty_points)+' نقطة — بتتكسب من الطلبات ومش بتتعدل يدويًا</p>':'') +
      '<h4 class="mt mb">🏠 العناوين</h4><div id="cf-addrs">'+addrs.map(addrRow).join('')+'</div>' +
      '<button type="button" class="btn btn-block" id="cf-addr-add">➕ ضيف عنوان تاني</button>' +
      '<div class="row mt"><button class="btn btn-primary" id="cf-save" style="flex:1">حفظ</button>' +
      '<button class="btn" data-close style="flex:1">إلغاء</button></div>');
    const collect=()=>{
      $$('#cf-addrs [data-addr-row]').forEach(row=>{
        const i=+row.dataset.addrRow; if(!addrs[i]) return;
        row.querySelectorAll('[data-af]').forEach(el=>{ addrs[i][el.dataset.af]=el.value.trim(); });
      });
    };
    $$('#cf-addrs [data-addr-del]').forEach(b=>b.onclick=()=>{ collect(); addrs.splice(+b.dataset.addrDel,1); draw(); });
    $('#cf-addr-add').onclick=()=>{ collect();
      addrs.push({id:'',label:'عنوان تاني',zone_id:'',address:'',landmark:''}); draw();
      const rows=$$('#cf-addrs [data-addr-row]'); const last=rows[rows.length-1];
      if(last){ const inp=last.querySelector('[data-af="address"]'); if(inp) inp.focus(); } };
    $('#cf-save').onclick=()=>{
      collect();
      const name=$('#cf-name').value.trim(), phone=$('#cf-phone').value.trim();
      if(!name){ toast('لازم تملأ: الاسم',true); return; }
      if(!phone){ toast('لازم تملأ: الموبايل',true); return; }
      const dup=DB.customers.find(x=>x.id!==(c&&c.id) &&
        (normPhone(x.phone)===normPhone(phone)||normPhone(x.phone2)===normPhone(phone)));
      if(dup){ toast('رقم الموبايل ده متسجل لعميل تاني: '+dup.name,true); return; }
      const fields={name:name,phone:phone,phone2:$('#cf-phone2').value.trim(),notes:$('#cf-notes').value.trim()};
      let cust=c;
      if(c) dbUpdate('customers',c.id,fields);
      else { cust=Object.assign({id:uid(),tenant_id:tenant().id,loyalty_points:0,
        credit_balance:0,credit_limit:0,created_at:nowISO()},fields); dbInsert('customers',cust); }
      const keptIds=new Set();
      addrs.filter(a=>String(a.address||'').trim()).forEach(a=>{
        const row={customer_id:cust.id,label:a.label||'البيت',zone_id:a.zone_id||null,
          address:a.address.trim(),landmark:a.landmark||''};
        if(a.id){ keptIds.add(a.id); dbUpdate('customer_addresses',a.id,row); }
        else dbInsert('customer_addresses',Object.assign({id:uid()},row));
      });
      if(c) DB.customer_addresses.filter(a=>a.customer_id===c.id && !keptIds.has(a.id) &&
        !addrs.some(x=>x.id===a.id && String(x.address||'').trim()))
        .forEach(a=>dbDelete('customer_addresses',a.id));
      toast(c?'اتعدلت بيانات '+name+' ✅':'اتسجل العميل '+name+' ✅');
      closeModal();
      if(afterSave) afterSave(); else render();
    };
  };
  draw();
}
function vCustomers(el){
  el.innerHTML =
  '<div class="toolbar"><div class="grow"><input id="cust-search" placeholder="🔍 دور بالموبايل أو الاسم…" value="'+esc(custSearch)+'"></div>' +
  '<button class="btn btn-primary" id="cust-add">+ عميل جديد</button></div>' +
  '<div class="grid" id="cust-grid" style="grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));align-items:start"></div>';
  const draw=()=>{
    let list=DB.customers.filter(c=>!custSearch||c.name.includes(custSearch)||(c.phone||'').includes(custSearch)||(c.phone2||'').includes(custSearch));
    $('#cust-grid').innerHTML=list.length?list.map(c=>{
      const addrs=DB.customer_addresses.filter(a=>a.customer_id===c.id);
      const orders=DB.orders.filter(o=>o.customer_id===c.id||o.customer_phone===c.phone);
      return '<div class="card"><div class="spread"><b style="font-size:16.5px">'+esc(c.name)+'</b><span class="badge orange">⭐ '+num(c.loyalty_points)+' نقطة</span></div>' +
      '<div class="small muted" style="margin:6px 0">📞 <span dir="ltr">'+esc(c.phone)+'</span>'+(c.phone2?' · 📞 <span dir="ltr">'+esc(c.phone2)+'</span>':'')+' · '+orders.length+' طلب · صرف '+money(orders.reduce((s,o)=>s+num(o.total),0))+'</div>' +
      (c.notes?'<div class="small mt">📝 '+esc(c.notes)+'</div>':'') +
      ((DB.customer_favorites||[]).filter(f=>f.customer_id===c.id).length
        ?'<div class="small mt">❤️ المفضلة: '+(DB.customer_favorites||[]).filter(f=>f.customer_id===c.id).map(f=>esc(itemName(f.item_id))).join(' · ')+'</div>':'') +
      ((DB.customer_reviews||[]).filter(r=>r.customer_id===c.id).length
        ?'<div class="small mt">⭐ آخر تقييم: '+num((DB.customer_reviews||[]).filter(r=>r.customer_id===c.id).slice(-1)[0].rating)+' / 5</div>':'') +
      (addrs.length?'<div class="small mt">'+addrs.map(a=>{ const z=byId('delivery_zones',a.zone_id);
        return '<div style="padding:6px 0;border-top:1px dashed var(--line)">🏠 <b>'+esc(a.label)+'</b> — '+esc(a.address)+(z?' ('+esc(z.name)+')':'')+(a.landmark?' · '+esc(a.landmark):'')+'</div>'; }).join('')+'</div>':'') +
      (customerComplaints(c).filter(x=>x.status!=='resolved').length?'<div class="mt"><span class="badge red">😠 '+customerComplaints(c).filter(x=>x.status!=='resolved').length+' شكوى مفتوحة</span></div>':'') +
      (isBlacklisted(c.phone)?'<div class="mt"><span class="badge red">⛔ محظور</span></div>':'') +
      '<div class="row mt"><button class="btn btn-sm btn-primary" data-cust-profile="'+c.id+'">👥 ملف العميل</button>' +
      '<button class="btn btn-sm" data-cust-edit="'+c.id+'">تعديل</button>' +
      (orders.length?'<button class="btn btn-sm" data-repeat="'+orders.slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at))[0].id+'">🔁 تكرار آخر طلب</button>':'') +
      '<button class="btn btn-sm btn-ghost" data-cust-block="'+c.id+'" style="color:var(--red)">'+(isBlacklisted(c.phone)?'رفع الحظر':'⛔ حظر')+'</button>' +
      '<button class="btn btn-sm" data-cust-addr="'+c.id+'">+ عنوان</button>' +
      (num(c.credit_balance)>0?'<button class="btn btn-sm btn-green" data-cust-pay="'+c.id+'">سداد آجل</button>':'') +
      '<button class="btn btn-sm btn-ghost" data-cust-del="'+c.id+'" style="color:var(--red)">حذف</button></div></div>';
    }).join(''):'<div class="card empty" style="grid-column:1/-1">مافيش عملاء مطابقين</div>';
    wireOrderActions(el);
    $$('[data-cust-block]',el).forEach(b=>b.onclick=()=>{
      const c=byId('customers',b.dataset.custBlock);
      const nowBlocked=isBlacklisted(c.phone);
      confirmBox(nowBlocked?'ترفع الحظر عن '+c.name+'؟':'تحظر '+c.name+' ('+c.phone+')؟ طلبات الدليفري بتاعته هتتوقف لغير المدير.',()=>{
        setAppSetting('blacklist:'+String(c.phone).trim(),nowBlocked?'0':'1');
        audit('customer',(nowBlocked?'رفع حظر ':'حظر ')+c.name); render();
      });
    });
    $$('[data-cust-profile]',el).forEach(b=>b.onclick=()=>openCustomerProfile(b.dataset.custProfile));
    $$('[data-cust-edit]',el).forEach(b=>b.onclick=()=>openCustomerForm(byId('customers',b.dataset.custEdit)));
    $$('[data-cust-del]',el).forEach(b=>b.onclick=()=>{
      const c=byId('customers',b.dataset.custDel);
      confirmBox('تحذف العميل «'+c.name+'»؟',()=>{ dbDelete('customers',c.id); render(); });
    });
    $$('[data-cust-addr]',el).forEach(b=>b.onclick=()=>
      openCustomerForm(byId('customers',b.dataset.custAddr), null, true));
    $$('[data-cust-pay]',el).forEach(b=>b.onclick=()=>{
      const c=byId('customers',b.dataset.custPay);
      formModal('سداد آجل — '+c.name,[{k:'amount',label:'المبلغ (ج.م)',type:'number',step:'0.01',value:c.credit_balance,required:true},
        {k:'method',label:'طريقة السداد',type:'select',options:customerPayMethods(true).filter(m=>m.code!=='credit'&&!m.is_credit).map(m=>({v:m.code,l:m.name}))}],
        v=>{ const nb=Math.max(0,r2(num(c.credit_balance)-v.amount));
          dbUpdate('customers',c.id,{credit_balance:nb});
          dbInsert('customer_credit_ledger',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,
            customer_id:c.id,order_id:null,type:'payment',amount:-v.amount,balance_after:nb,
            method:v.method,note:'سداد آجل',user_id:session.user_id,created_at:nowISO()});
          audit('payment','سداد آجل '+money(v.amount)+' من '+c.name);
          toast('اتسجل السداد ✅'); render(); });
    });
  };
  $('#cust-add').onclick=()=>openCustomerForm(null);
  $('#cust-search').oninput=e=>{ custSearch=e.target.value.trim(); draw(); };
  draw();
}

/* ---------- الدليفري ---------- */
/* ---------- الدليفري (على طريقة السوبر ماركت، بشكل المطاعم) ---------- */
let delRange='today', delFilter='working', delSearch='';
function vDelivery(el){
  if(session.role==='driver'){ vDriverMobile(el); return; }
  const all=DB.orders.filter(o=>o.order_type==='delivery')
    .slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  const rangeFrom=delRange==='today'?new Date(todayStr()+'T00:00:00').getTime()
    :Date.now()-(delRange==='7'?7:30)*86400000;
  const period=all.filter(o=>new Date(o.created_at).getTime()>=rangeFrom);
  const delivered=period.filter(o=>['delivered','completed'].includes(o.status));
  const cancelled=period.filter(o=>o.status==='cancelled');
  const onlineSales=period.filter(o=>o.channel!=='pos'&&o.status!=='cancelled')
    .reduce((s,o)=>s+num(o.total),0);
  const fees=period.filter(o=>o.status!=='cancelled').reduce((s,o)=>s+num(o.delivery_fee),0);
  const avg=period.length?period.filter(o=>o.status!=='cancelled')
    .reduce((s,o)=>s+num(o.total),0)/Math.max(1,period.filter(o=>o.status!=='cancelled').length):0;
  const byDriver={};
  delivered.forEach(o=>{ if(o.driver_id) byDriver[o.driver_id]=(byDriver[o.driver_id]||0)+1; });
  const topDrivers=Object.entries(byDriver).sort((a,b)=>b[1]-a[1]).slice(0,3);
  el.innerHTML =
  '<div class="card mb" data-subtab="orders"><div class="spread mb"><h3>🛵 تقرير الدليفري</h3>' +
  '<div class="tabs" style="margin:0">'+[['today','نهارده'],['7','آخر 7 أيام'],['30','آخر 30 يوم']]
    .map(r=>'<button class="chip'+(delRange===r[0]?' on':'')+'" data-del-range="'+r[0]+'">'+r[1]+'</button>').join('')+'</div></div>' +
  '<div class="grid kpis" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">' +
  '<div class="card kpi"><div class="l">أوردرات دليفري</div><div class="v">'+period.length+'</div></div>' +
  '<div class="card kpi"><div class="l">اتسلم</div><div class="v">'+delivered.length+'</div></div>' +
  '<div class="card kpi"><div class="l">ملغي</div><div class="v">'+cancelled.length+'</div></div>' +
  '<div class="card kpi"><div class="l">مبيعات أونلاين</div><div class="v money">'+money(onlineSales)+'</div></div>' +
  '<div class="card kpi"><div class="l">رسوم توصيل</div><div class="v money">'+money(fees)+'</div></div>' +
  '<div class="card kpi"><div class="l">متوسط الأوردر</div><div class="v money">'+money(avg)+'</div></div>' +
  '<div class="card kpi"><div class="l">أعلى طيارين</div><div class="small bold" style="line-height:1.9">' +
    (topDrivers.length?topDrivers.map(([id,n])=>esc((byId('drivers',id)||{}).name||'طيار')+' ('+n+')').join('<br>'):'لسه مافيش تسليمات')+'</div></div>' +
  '</div>' +
  '<div class="toolbar mt"><div class="grow"><input id="del-search" placeholder="🔍 دور برقم الطلب أو اسم أو موبايل العميل…" value="'+esc(delSearch)+'"></div></div>' +
  '<div class="tabs">'+[['working','الشغال'],['new','جديد'],['delivered','اتسلم'],['all','الكل']]
    .map(f=>'<button class="chip'+(delFilter===f[0]?' on':'')+'" data-del-filter="'+f[0]+'">'+f[1]+'</button>').join('')+'</div>' +
  '<div class="grid orders-grid" id="del-grid"></div>' +
  '<p class="small muted mt">الشاشة بتتحدث تلقائيًا وصوت التنبيه بيرن مع كل طلب أونلاين جديد لحد القبول.</p></div>' +
  '<div class="card mb" data-subtab="drivers"><div class="spread mb"><h3>🧑‍✈️ الطيارين</h3>' +
  '<button class="btn btn-sm btn-primary" id="drv-add">+ طيار</button></div>' +
  '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));align-items:start">' +
  DB.drivers.map(d=>{
    const mine=DB.deliveries.filter(x=>x.driver_id===d.id&&x.status!=='delivered');
    const cashDue=mine.reduce((s,x)=>s+num(x.cash_to_collect)-num(x.cash_collected),0);
    return '<div class="card"><div class="spread"><b>'+esc(d.name)+'</b><span class="badge '+(d.is_active!==false?'green':'gray')+'">'+(d.is_active!==false?'شغال':'إجازة')+'</span></div>' +
    '<div class="small muted" style="margin:6px 0">📞 <span dir="ltr">'+esc(d.phone||'')+'</span> · '+esc(d.vehicle||'')+' · معاه '+mine.length+' طلب</div>' +
    '<div class="spread"><span class="muted bold">كاش المفروض يسلمه</span><b class="money" style="color:var(--red)">'+money(cashDue)+'</b></div>' +
    '<div class="row mt"><button class="btn btn-sm" data-drv-edit="'+d.id+'">تعديل</button>' +
    (cashDue>0?'<button class="btn btn-sm btn-green" data-drv-settle="'+d.id+'">تسوية كاش</button>':'')+'</div></div>';
  }).join('') + '</div></div>' +
  '<div class="card mb" data-subtab="zones"><div class="spread mb"><h3>📍 مناطق التوصيل</h3>' +
  '<button class="btn btn-sm btn-primary" id="zone-add">+ منطقة</button></div>' +
  '<div class="tbl-wrap"><table class="data" style="min-width:0"><thead><tr><th>المنطقة</th><th>الرسوم</th><th>حد أدنى</th><th>الوقت</th><th>شغالة؟</th><th></th></tr></thead><tbody>' +
  DB.delivery_zones.map(z=>'<tr><td><b>'+esc(z.name)+'</b></td><td class="money">'+money(z.fee)+'</td><td class="money">'+money(z.min_order)+'</td>' +
    '<td>'+num(z.eta_minutes)+' دقيقة</td>' +
    '<td><span class="switch"><input type="checkbox" data-zone-on="'+z.id+'"'+(z.is_active!==false?' checked':'')+'><span class="tr"></span></span></td>' +
    '<td><button class="btn btn-sm" data-zone-edit="'+z.id+'">تعديل</button></td></tr>').join('') +
  '</tbody></table></div></div>';
  const drawOrders=()=>{
    let orders=all.slice();
    if(delFilter==='working') orders=orders.filter(o=>!['completed','cancelled','delivered'].includes(o.status));
    else if(delFilter==='new') orders=orders.filter(o=>o.status==='new');
    else if(delFilter==='delivered') orders=orders.filter(o=>['delivered','completed'].includes(o.status));
    if(delSearch) orders=orders.filter(o=>String(o.order_number).includes(delSearch)||
      (o.customer_name||'').includes(delSearch)||(o.customer_phone||'').includes(delSearch));
    orders.sort((a,b)=>delFilter==='working'
      ? new Date(a.created_at)-new Date(b.created_at)
      : new Date(b.created_at)-new Date(a.created_at));
    $('#del-grid').innerHTML=orders.length?orders.map(o=>{
      const d=DB.deliveries.find(x=>x.order_id===o.id);
      const driver=o.driver_id?byId('drivers',o.driver_id):null;
      const nextLabel={new:'✅ قبول',accepted:'👨‍🍳 بدء التحضير',preparing:'🔔 جاهز',
        ready:'🛵 خرج للتوصيل',out_for_delivery:'📦 تم التوصيل',delivered:'✅ إكمال'}[o.status];
      return orderCardHTML(o,
        (nextLabel?'<button class="btn btn-sm btn-orange" data-advance="'+o.id+'">'+nextLabel+'</button>':'') +
        (o.status==='new'?'<button class="btn btn-sm btn-ghost" data-cancel="'+o.id+'" style="color:var(--red)">✕ رفض بسبب</button>':'') +
        (!['completed','cancelled','delivered'].includes(o.status)
          ?'<select data-assign="'+o.id+'" style="flex:1;min-width:150px;min-height:48px"><option value="">— عيّن طيار —</option>'+
            DB.drivers.filter(x=>x.is_active!==false).map(x=>'<option value="'+x.id+'"'+(o.driver_id===x.id?' selected':'')+'>'+esc(x.name)+'</option>').join('')+'</select>':'') +
        (num(o.paid)<num(o.total)&&o.status!=='cancelled'?'<button class="btn btn-sm btn-green" data-pay="'+o.id+'">💵 دفع</button>':'') +
        '<button class="btn btn-sm" data-bon="'+o.id+'">🖨️ بون مطبخ</button>' +
        '<button class="btn btn-sm" data-print="'+o.id+'">🖨️ فاتورة</button>' +
        (driver?'<span class="badge blue">الطيار: '+esc(driver.name)+'</span>':'') +
        (d&&num(d.cash_to_collect)-num(d.cash_collected)>0?'<span class="badge amber">يحصل كاش: '+money(num(d.cash_to_collect)-num(d.cash_collected))+'</span>':''));
    }).join(''):'<div class="card empty" style="grid-column:1/-1">مافيش طلبات دليفري هنا</div>';
    wireOrderActions($('#del-grid'));
    $$('#del-grid [data-assign]').forEach(sel=>sel.onchange=()=>{
      const o=byId('orders',sel.dataset.assign), driverId=sel.value||null;
      dbUpdate('orders',o.id,{driver_id:driverId});
      let d=DB.deliveries.find(x=>x.order_id===o.id);
      if(driverId){
        if(d) dbUpdate('deliveries',d.id,{driver_id:driverId,status:'assigned',cash_to_collect:r2(num(o.total)-num(o.paid))});
        else dbInsert('deliveries',{id:uid(),order_id:o.id,driver_id:driverId,status:'assigned',
          cash_to_collect:r2(num(o.total)-num(o.paid)),cash_collected:0});
        toast('اتعين الطيار لطلب '+orderLabel(o)+' 🛵');
      }
      render();
    });
  };
  drawOrders();
  $$('[data-del-range]',el).forEach(b=>b.onclick=()=>{ delRange=b.dataset.delRange; render(); });
  $$('[data-del-filter]',el).forEach(b=>b.onclick=()=>{ delFilter=b.dataset.delFilter;
    $$('[data-del-filter]',el).forEach(x=>x.classList.toggle('on',x===b)); drawOrders(); });
  $('#del-search').oninput=e=>{ delSearch=e.target.value.trim(); drawOrders(); };
  const drvForm=d=>formModal(d?'تعديل طيار':'طيار جديد',[
    {k:'name',label:'الاسم',value:d?d.name:'',required:true},
    {k:'phone',label:'الموبايل',value:d?d.phone:'',ltr:true},
    {k:'vehicle',label:'وسيلة النقل',value:d?d.vehicle:'موتوسيكل'},
    {k:'is_active',label:'شغال دلوقتي',type:'switch',value:d?d.is_active!==false:true}
  ],v=>{
    if(d) dbUpdate('drivers',d.id,v);
    else dbInsert('drivers',Object.assign({id:uid(),branch_id:branch().id},v));
    render();
  });
  $('#drv-add').onclick=()=>drvForm(null);
  $$('[data-drv-edit]',el).forEach(b=>b.onclick=()=>drvForm(byId('drivers',b.dataset.drvEdit)));
  $$('[data-drv-settle]',el).forEach(b=>b.onclick=()=>{
    const d=byId('drivers',b.dataset.drvSettle);
    const mine=DB.deliveries.filter(x=>x.driver_id===d.id&&x.status!=='delivered');
    const due=r2(mine.reduce((s,x)=>s+num(x.cash_to_collect)-num(x.cash_collected),0));
    formModal('تسوية كاش — '+d.name,[
      {k:'amount',label:'المبلغ اللي سلّمه فعليًا (المفروض '+money(due)+')',type:'number',step:'0.01',value:due,required:true}
    ],v=>{
      let left=v.amount;
      mine.forEach(x=>{
        const owed=num(x.cash_to_collect)-num(x.cash_collected);
        const take=Math.min(owed,left); left=r2(left-take);
        dbUpdate('deliveries',x.id,{cash_collected:r2(num(x.cash_collected)+take)});
      });
      const shift=openShift();
      if(shift) dbInsert('cash_movements',{id:uid(),shift_id:shift.id,type:'in',amount:v.amount,
        reason:'تسوية كاش الطيار '+d.name,created_at:nowISO()});
      dbInsert('driver_settlements',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,
        driver_id:d.id,shift_id:shift?shift.id:null,amount_expected:due,amount_settled:v.amount,
        difference:r2(v.amount-due),note:v.amount<due?'باقي عليه '+money(due-v.amount):'تسوية كاملة',
        created_by:session.user_id,created_at:nowISO()});
      audit('settlement','تسوية طيار '+d.name+': سلّم '+money(v.amount)+' من '+money(due));
      toast('اتسجلت التسوية ✅'+(v.amount<due?' — لسه عليه '+money(due-v.amount):'')); render();
    });
  });
  const zoneForm=z=>formModal(z?'تعديل منطقة توصيل':'منطقة توصيل جديدة',[
    {k:'name',label:'اسم المنطقة',value:z?z.name:'',required:true},
    {k:'fee',label:'رسوم التوصيل (ج.م)',type:'number',step:'0.01',value:z?z.fee:25},
    {k:'min_order',label:'الحد الأدنى للطلب (ج.م)',type:'number',step:'0.01',value:z?z.min_order:100},
    {k:'eta_minutes',label:'وقت التوصيل التقريبي (دقيقة)',type:'number',value:z?z.eta_minutes:45},
    {k:'is_active',label:'شغالة',type:'switch',value:z?z.is_active!==false:true}
  ],v=>{
    if(z) dbUpdate('delivery_zones',z.id,v);
    else dbInsert('delivery_zones',Object.assign({id:uid(),branch_id:branch().id},v));
    render();
  });
  $('#zone-add').onclick=()=>zoneForm(null);
  $$('[data-zone-edit]',el).forEach(b=>b.onclick=()=>zoneForm(byId('delivery_zones',b.dataset.zoneEdit)));
  $$('[data-zone-on]',el).forEach(sw=>sw.onchange=()=>{ dbUpdate('delivery_zones',sw.dataset.zoneOn,{is_active:sw.checked}); render(); });
}


/* شاشة الطيار على الموبايل: طلباتي، اتصال، واتساب، تحصيل، تسليم */
function vDriverMobile(el){
  const savedId=localStorage.getItem('restaurant_driver_id')||'';
  const me=byId('drivers',savedId);
  const myOrders=me?DB.orders.filter(o=>o.order_type==='delivery'&&o.driver_id===me.id&&
    !['completed','cancelled','delivered'].includes(o.status))
    .sort((a,b)=>new Date(a.created_at)-new Date(b.created_at)):[];
  el.innerHTML =
  '<div class="card mb"><h3 class="mb">🛵 أنا الطيار</h3>' +
  '<select id="drv-me" style="min-height:56px"><option value="">— اختار اسمك —</option>' +
  DB.drivers.filter(d=>d.is_active!==false).map(d=>'<option value="'+d.id+'"'+(me&&me.id===d.id?' selected':'')+'>'+esc(d.name)+'</option>').join('') +
  '</select></div>' +
  (me?(myOrders.length?myOrders.map(o=>{
    const d=DB.deliveries.find(x=>x.order_id===o.id);
    const zone=byId('delivery_zones',o.zone_id);
    const collect=r2(num(o.total)-num(o.paid));
    const phone=String(o.customer_phone||'').replace(/\D/g,'');
    return '<div class="card mb"><div class="spread"><b style="font-size:19px">طلب #'+esc(orderLabel(o))+'</b>'+statusBadge(o.status)+'</div>' +
      '<div style="margin:10px 0;line-height:2"><b>👤 '+esc(o.customer_name||'عميل')+'</b>' +
      (zone?'<br>📍 '+esc(zone.name):'') +
      (o.notes?'<br><span class="small">'+esc(o.notes)+'</span>':'') +
      '<br>'+orderLines(o.id).map(l=>num(l.qty)+' × '+esc(l.item_name)).join(' · ') + '</div>' +
      '<div class="spread mb"><span class="bold">تحصيل كاش</span><b class="money" style="font-size:20px;color:var(--red)">'+money(collect)+'</b></div>' +
      '<div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">' +
      (phone?'<a class="btn" style="text-decoration:none;min-height:56px" href="tel:+2'+esc(phone)+'">📞 اتصال</a>' +
        '<a class="btn btn-green" style="text-decoration:none;min-height:56px" target="_blank" rel="noopener" href="https://wa.me/2'+esc(phone)+'?text='+encodeURIComponent('أهلًا '+o.customer_name+'، أنا طيار مطعم '+(tenant().name||'')+' وجايلك بطلب '+orderLabel(o))+'">واتساب</a>':'') +
      (o.status!=='out_for_delivery'?'<button class="btn btn-orange" data-drv-out="'+o.id+'" style="min-height:56px;grid-column:1/-1">🛵 استلمت وخرجت للتوصيل</button>'
        :'<button class="btn btn-green" data-drv-done="'+o.id+'" style="min-height:60px;grid-column:1/-1">📦 تم التوصيل'+(collect>0?' وتحصيل '+money(collect):'')+'</button>') +
      '</div></div>';
  }).join(''):'<div class="card empty">مافيش طلبات متعينة ليك دلوقتي 🎉</div>')
  :'<div class="card empty">اختار اسمك عشان تشوف طلباتك</div>');
  $('#drv-me').onchange=e=>{ localStorage.setItem('restaurant_driver_id',e.target.value); render(); };
  $$('[data-drv-out]',el).forEach(b=>b.onclick=()=>advanceOrder(byId('orders',b.dataset.drvOut)));
  $$('[data-drv-done]',el).forEach(b=>b.onclick=()=>{
    const o=byId('orders',b.dataset.drvDone);
    const collect=r2(num(o.total)-num(o.paid));
    const finish=()=>{
      const d=DB.deliveries.find(x=>x.order_id===o.id);
      if(d) dbUpdate('deliveries',d.id,{status:'delivered',delivered_at:nowISO(),
        cash_to_collect:collect,cash_collected:collect});
      dbUpdate('orders',o.id,{status:'delivered'});
      audit('delivery','الطيار سلّم طلب '+orderLabel(o)+(collect>0?' وحصّل '+money(collect):''));
      toast('اتسلم طلب '+orderLabel(o)+' 📦'); render();
    };
    if(collect>0){
      /* تسجيل التحصيل كدفعة كاش عشان الحسابات تقفل */
      const shift=openShift();
      dbInsert('payments',{id:uid(),order_id:o.id,shift_id:shift?shift.id:null,method:'cash',
        amount:collect,user_id:session.user_id,created_at:nowISO()});
      dbUpdate('orders',o.id,{paid:r2(num(o.paid)+collect)});
    }
    finish();
  });
}

/* ---------- الحجوزات وقائمة الانتظار ---------- */
function vReservations(el){
  const res=DB.reservations.slice().sort((a,b)=>new Date(a.reserved_at)-new Date(b.reserved_at));
  const wait=DB.waitlist_entries.filter(w=>w.status==='waiting').sort((a,b)=>new Date(a.created_at)-new Date(b.created_at));
  el.innerHTML =
  '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));align-items:start">' +
  '<div><div class="spread mb"><h3>📅 الحجوزات</h3><button class="btn btn-sm btn-primary" id="res-add">+ حجز جديد</button></div>' +
  (res.length?res.map(r=>'<div class="card mb"><div class="spread"><b>'+esc(r.customer_name)+'</b>' +
    '<span class="badge '+(r.status==='confirmed'?'green':r.status==='pending'?'amber':r.status==='seated'?'blue':'gray')+'">'+esc(L.res[r.status]||r.status)+'</span></div>' +
    '<div class="small muted" style="margin:7px 0">📞 <span dir="ltr">'+esc(r.phone||'')+'</span> · 👥 '+num(r.party_size)+' أفراد'+(r.table_id?' · '+esc(tableLabel(r.table_id)):'')+'<br>🕐 '+dateOf(r.reserved_at)+' '+timeOf(r.reserved_at)+'</div>' +
    (r.notes?'<div class="small">📝 '+esc(r.notes)+'</div>':'') +
    '<div class="row mt">' +
    (r.status==='pending'?'<button class="btn btn-sm btn-green" data-res-st="'+r.id+':confirmed">تأكيد</button>':'') +
    (r.status==='confirmed'?'<button class="btn btn-sm btn-orange" data-res-st="'+r.id+':seated">وصلوا وقعدوا</button>':'') +
    (!['seated','cancelled','no_show'].includes(r.status)?'<button class="btn btn-sm" data-res-st="'+r.id+':no_show">ما جوش</button><button class="btn btn-sm btn-ghost" data-res-st="'+r.id+':cancelled" style="color:var(--red)">إلغاء</button>':'') +
    (r.phone?'<a class="btn btn-sm" style="text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/2'+esc(r.phone.replace(/\D/g,''))+'?text='+encodeURIComponent('أهلًا '+r.customer_name+'، بنأكد حجزك عندنا '+dateOf(r.reserved_at)+' الساعة '+timeOf(r.reserved_at)+' لعدد '+r.party_size+' أفراد. مستنينك!')+'">واتساب تأكيد</a>':'') +
    '</div></div>').join(''):'<div class="card empty">مافيش حجوزات</div>') + '</div>' +
  '<div><div class="spread mb"><h3>⏳ قائمة الانتظار ('+wait.length+')</h3><button class="btn btn-sm btn-orange" id="wait-add">+ إضافة منتظر</button></div>' +
  (wait.length?wait.map((w,i)=>'<div class="card mb"><div class="spread"><b>'+(i+1)+'. '+esc(w.customer_name)+'</b><span class="badge amber">منتظر من '+minsAgo(w.created_at)+' دقيقة</span></div>' +
    '<div class="small muted" style="margin:7px 0">📞 <span dir="ltr">'+esc(w.phone||'')+'</span> · 👥 '+num(w.party_size)+' أفراد</div>' +
    '<div class="row"><button class="btn btn-sm btn-green" data-wait-st="'+w.id+':seated">قعدوا على طاولة</button>' +
    '<button class="btn btn-sm btn-ghost" data-wait-st="'+w.id+':left" style="color:var(--red)">مشيوا</button></div></div>').join('')
    :'<div class="card empty">مافيش حد منتظر دلوقتي 🎉</div>') + '</div></div>';
  $('#res-add').onclick=()=>formModal('حجز جديد',[
    {k:'customer_name',label:'اسم العميل',required:true},
    {k:'phone',label:'الموبايل',ltr:true},
    {k:'party_size',label:'عدد الأفراد',type:'number',value:2},
    {k:'table_id',label:'الطاولة',type:'select',options:optsOf(DB.dining_tables,t=>tableLabel(t.id),'— تتحدد بعدين —')},
    {k:'reserved_at',label:'المعاد',type:'datetime-local',value:new Date(Date.now()+3600000).toISOString().slice(0,16),full:true},
    {k:'notes',label:'ملاحظات',type:'textarea',full:true}
  ],v=>{
    dbInsert('reservations',{id:uid(),branch_id:branch().id,customer_name:v.customer_name,phone:v.phone,
      party_size:v.party_size,table_id:v.table_id||null,reserved_at:new Date(v.reserved_at).toISOString(),
      status:'pending',notes:v.notes});
    if(v.table_id) dbUpdate('dining_tables',v.table_id,{status:'reserved'});
    render();
  });
  $('#wait-add').onclick=()=>formModal('إضافة لقائمة الانتظار',[
    {k:'customer_name',label:'اسم العميل',required:true},
    {k:'phone',label:'الموبايل',ltr:true},
    {k:'party_size',label:'عدد الأفراد',type:'number',value:2}
  ],v=>{ dbInsert('waitlist_entries',Object.assign({id:uid(),branch_id:branch().id,status:'waiting',created_at:nowISO()},v)); render(); });
  $$('[data-res-st]',el).forEach(b=>b.onclick=()=>{
    const [id,st]=b.dataset.resSt.split(':');
    const r=byId('reservations',id);
    dbUpdate('reservations',id,{status:st});
    if(r && r.table_id){
      if(st==='seated') dbUpdate('dining_tables',r.table_id,{status:'occupied'});
      if(['cancelled','no_show'].includes(st)) dbUpdate('dining_tables',r.table_id,{status:'free'});
    }
    render();
  });
  $$('[data-wait-st]',el).forEach(b=>b.onclick=()=>{
    const [id,st]=b.dataset.waitSt.split(':');
    dbUpdate('waitlist_entries',id,{status:st}); render();
  });
}

/* ---------- الورديات والخزنة ---------- */
function shiftFigures(shift){
  const pays=DB.payments.filter(p=>p.shift_id===shift.id);
  const byMethod={}; pays.forEach(p=>{ const m=effectivePayMethod(p); byMethod[m]=(byMethod[m]||0)+num(p.amount); });
  const cashCodes=cashPayCodes();
  const cashSales=pays.filter(p=>cashCodes.has(effectivePayMethod(p))).reduce((s,p)=>s+num(p.amount),0);
  const cashTips=pays.filter(p=>cashCodes.has(effectivePayMethod(p))).reduce((s,p)=>s+num(p.tip_amount),0);
  const tips=pays.reduce((s,p)=>s+num(p.tip_amount),0);
  const moves=DB.cash_movements.filter(m=>m.shift_id===shift.id);
  const cashIn=moves.filter(m=>m.type==='in').reduce((s,m)=>s+num(m.amount),0);
  const cashOut=moves.filter(m=>m.type==='out').reduce((s,m)=>s+num(m.amount),0);
  const expected=r2(num(shift.opening_float)+cashSales+cashTips+cashIn-cashOut);
  return {pays:pays,byMethod:byMethod,moves:moves,cashIn:cashIn,cashOut:cashOut,expected:expected,tips:tips,cashTips:cashTips,
    totalSales:r2(pays.reduce((s,p)=>s+num(p.amount),0))};
}
function vShifts(el){
  const shift=openShift();
  const expenses=DB.expenses.filter(e=>isToday(e.created_at)).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  let html='';
  if(!shift){
    html+='<div class="card mb" style="text-align:center;padding:34px"><div style="font-size:44px">💰</div>' +
    '<h3 class="mt mb">مافيش وردية مفتوحة</h3><p class="muted mb">افتح وردية بالعهدة اللي في الدرج عشان تبدأ الشغل</p>' +
    '<button class="btn btn-primary" id="shift-open" style="min-height:58px">فتح وردية جديدة</button></div>';
  } else {
    const f=shiftFigures(shift);
    const opener=byId('app_users',shift.user_id);
    html+='<div class="grid kpis mb">' +
      '<div class="card kpi"><div class="l">العهدة الافتتاحية</div><div class="v money">'+money(shift.opening_float)+'</div><div class="small muted">فتحها '+(opener?esc(opener.full_name):'')+' '+timeOf(shift.opened_at)+'</div></div>' +
      '<div class="card kpi"><div class="l">مبيعات الوردية (محصلة)</div><div class="v money">'+money(f.totalSales)+'</div><div class="small muted">'+f.pays.length+' عملية دفع</div></div>' +
      '<div class="card kpi"><div class="l">كاش متوقع في الدرج</div><div class="v money" style="color:var(--red)">'+money(f.expected)+'</div><div class="small muted">عهدة + كاش + إيداعات − مصروفات</div></div>' +
      '<div class="card kpi"><div class="l">مصروفات الوردية</div><div class="v money">'+money(f.cashOut)+'</div><div class="small muted">إيداعات: '+money(f.cashIn)+'</div></div>' +
    '</div>' +
    '<div class="card mb"><h3 class="mb">الدفعات حسب الطريقة</h3>' +
      (Object.keys(f.byMethod).length?Object.entries(f.byMethod).map(([m,v])=>'<div class="tot-row"><span>'+esc(payLabel(m))+'</span><span class="money bold">'+money(v)+'</span></div>').join(''):'<p class="muted">لسه مافيش دفعات في الوردية دي</p>') +
    '</div>' +
    '<div class="row mb"><button class="btn" id="cash-move">💸 حركة خزنة (إيداع / مصروف)</button>' +
    '<button class="btn" id="shift-x">🧾 تقرير X (نص الوردية)</button>' +
    '<button class="btn btn-primary" id="shift-close">🔒 إغلاق الوردية والجرد (Z)</button></div>' +
    '<div class="card mb"><h3 class="mb">حركات الخزنة في الوردية</h3>' +
      (f.moves.length?f.moves.slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).map(m=>
        '<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span>'+(m.type==='in'?'⬇️ إيداع':'⬆️ مصروف')+' · '+esc(m.reason||'')+'</span>' +
        '<span class="row"><b class="money" style="color:'+(m.type==='in'?'var(--green)':'var(--red)')+'">'+(m.type==='in'?'+':'−')+money(m.amount)+'</b><span class="small muted">'+timeOf(m.created_at)+'</span></span></div>').join('')
        :'<p class="muted">مافيش حركات لسه</p>') + '</div>';
  }
  html+='<div class="spread mb mt"><h3>مصروفات النهاردة</h3><button class="btn btn-sm" id="exp-add">+ مصروف</button></div>' +
    '<div class="card mb">'+(expenses.length?expenses.map(e=>'<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(e.category)+'</b> <span class="muted small">'+esc(e.note||'')+'</span></span><span class="row"><b class="money">'+money(e.amount)+'</b><span class="small muted">'+timeOf(e.created_at)+'</span></span></div>').join(''):'<p class="muted">مافيش مصروفات النهاردة</p>')+'</div>' +
    '<h3 class="mb mt">ورديات سابقة</h3><div class="tbl-wrap"><table class="data"><thead><tr><th>الوردية</th><th>اتفتحت</th><th>اتقفلت</th><th>العهدة</th><th>المتوقع</th><th>المعدود</th><th>الفرق</th><th>الحالة</th></tr></thead><tbody>' +
    DB.shifts.slice().sort((a,b)=>new Date(b.opened_at)-new Date(a.opened_at)).map(s=>{
      const diff=s.status==='closed'?r2(num(s.counted_cash)-num(s.expected_cash)):null;
      return '<tr><td class="bold">'+esc(docLabel('shift',s.shift_number))+'</td><td class="small">'+dateOf(s.opened_at)+' '+timeOf(s.opened_at)+'</td><td class="small">'+(s.closed_at?dateOf(s.closed_at)+' '+timeOf(s.closed_at):'—')+'</td>' +
      '<td class="money">'+money(s.opening_float)+'</td><td class="money">'+money(s.expected_cash||shiftFigures(s).expected)+'</td>' +
      '<td class="money">'+(s.status==='closed'?money(s.counted_cash):'—')+'</td>' +
      '<td>'+(diff==null?'—':'<b class="money" style="color:'+(diff===0?'var(--green)':diff>0?'var(--blue)':'var(--red)')+'">'+(diff>0?'+':'')+money(diff)+'</b>')+'</td>' +
      '<td><span class="badge '+(s.status==='open'?'green':'gray')+'">'+(s.status==='open'?'مفتوحة':'مقفولة')+'</span></td></tr>';
    }).join('') + '</tbody></table></div>';
  el.innerHTML=html;
  const openBtn=$('#shift-open');
  if(openBtn) openBtn.onclick=()=>formModal('فتح وردية',[
    {k:'opening_float',label:'العهدة اللي في الدرج (ج.م)',type:'number',step:'0.01',value:500,required:true}
  ],async v=>{
    const shiftNumber=await claimDocNumber('shift');
    dbInsert('shifts',{id:uid(),branch_id:branch().id,shift_number:shiftNumber,user_id:session.user_id,opening_float:v.opening_float,
      expected_cash:0,counted_cash:0,status:'open',opened_at:nowISO(),closed_at:null});
    audit('shift_open','فتح '+docLabel('shift',shiftNumber)+' بعهدة '+money(v.opening_float));
    toast('اتفتحت '+docLabel('shift',shiftNumber)+' ✅'); render();
  });
  const moveBtn=$('#cash-move');
  if(moveBtn) moveBtn.onclick=()=>formModal('حركة خزنة',[
    {k:'type',label:'النوع',type:'select',options:[{v:'out',l:'مصروف من الدرج'},{v:'in',l:'إيداع في الدرج'}]},
    {k:'amount',label:'المبلغ (ج.م)',type:'number',step:'0.01',required:true},
    {k:'reason',label:'السبب',required:true,placeholder:'مثال: غاز / فكة / تسوية طيار'}
  ],v=>{
    dbInsert('cash_movements',{id:uid(),shift_id:shift.id,type:v.type,amount:v.amount,reason:v.reason,created_at:nowISO()});
    if(v.type==='out') dbInsert('expenses',{id:uid(),branch_id:branch().id,category:'مصروف وردية',amount:v.amount,note:v.reason,created_at:nowISO()});
    render();
  });
  const xBtn=$('#shift-x');
  if(xBtn) xBtn.onclick=()=>printShiftReport(shift,'X');
  const closeBtn=$('#shift-close');
  if(closeBtn) closeBtn.onclick=()=>{
    const f=shiftFigures(shift);
    formModal('إغلاق الوردية — جرد الدرج',[
      {k:'counted_cash',label:'الكاش اللي عديته فعليًا في الدرج (ج.م)',type:'number',step:'0.01',required:true}
    ],v=>{
      const diff=r2(v.counted_cash-f.expected);
      dbUpdate('shifts',shift.id,{status:'closed',expected_cash:f.expected,counted_cash:v.counted_cash,closed_at:nowISO()});
      audit('shift_close','إغلاق وردية — متوقع '+money(f.expected)+' معدود '+money(v.counted_cash)+' فرق '+money(diff));
      toast(diff===0?'الوردية قفلت والدرج مظبوط ✅':'الوردية قفلت — الفرق '+money(diff), diff!==0);
      printShiftReport(byId('shifts',shift.id),'Z');
      render();
    },'إغلاق الوردية');
  };
  $('#exp-add').onclick=()=>formModal('مصروف جديد',[
    {k:'category',label:'النوع',required:true,placeholder:'غاز / صيانة / مستلزمات / نقل'},
    {k:'amount',label:'المبلغ (ج.م)',type:'number',step:'0.01',required:true},
    {k:'note',label:'ملاحظة',full:true}
  ],v=>{
    dbInsert('expenses',{id:uid(),branch_id:branch().id,category:v.category,amount:v.amount,note:v.note,created_at:nowISO()});
    if(shift) dbInsert('cash_movements',{id:uid(),shift_id:shift.id,type:'out',amount:v.amount,reason:v.category+(v.note?' — '+v.note:''),created_at:nowISO()});
    render();
  });
}
function printShiftReport(shift, kind){
  const f=shiftFigures(shift), st=settings(), width=num(st.printer_width)||80;
  const opener=byId('app_users',shift.user_id);
  printThermal('<div class="receipt" style="width:'+(width-4)+'mm">' +
    '<h2>'+esc(tenant().name||'')+'</h2><div class="c">تقرير '+kind+' — '+(kind==='Z'?'إغلاق وردية':'نص الوردية')+'<br>'+esc(docLabel('shift',shift.shift_number))+'<br>' +
    dateOf(nowISO())+' '+timeOf(nowISO())+'<br>الكاشير: '+esc(opener?opener.full_name:'')+'</div><hr>' +
    '<div class="r"><span>العهدة الافتتاحية</span><span>'+money(shift.opening_float)+'</span></div>' +
    Object.entries(f.byMethod).map(([m,v])=>'<div class="r"><span>دفعات '+esc(payLabel(m))+'</span><span>'+money(v)+'</span></div>').join('') +
    '<div class="r"><span>إيداعات</span><span>'+money(f.cashIn)+'</span></div>' +
    '<div class="r"><span>مصروفات</span><span>− '+money(f.cashOut)+'</span></div>' +
    '<div class="r big"><span>كاش متوقع</span><span>'+money(f.expected)+'</span></div>' +
    (kind==='Z'?'<div class="r"><span>كاش معدود</span><span>'+money(shift.counted_cash)+'</span></div>' +
      '<div class="r big"><span>الفرق</span><span>'+money(num(shift.counted_cash)-f.expected)+'</span></div>':'') +
    '<hr><div class="c">'+esc(VERSION)+'</div></div>');
}

/* ---------- التقارير ---------- */
let reportRange='today', reportFrom='', reportTo='';
function vReports(el){
  const dayMs=86400000;
  const inRange=iso=>{
    if(!iso) return false;
    const t=new Date(iso).getTime(), now=new Date();
    if(reportRange==='all') return true;
    if(reportRange==='today') return isToday(iso);
    if(reportRange==='7') return t>=now.getTime()-7*dayMs;
    if(reportRange==='30') return t>=now.getTime()-30*dayMs;
    if(reportRange==='custom'){
      const from=reportFrom?new Date(reportFrom+'T00:00:00').getTime():0;
      const to=reportTo?new Date(reportTo+'T23:59:59').getTime():Infinity;
      return t>=from&&t<=to;
    }
    return true;
  };
  const orders=DB.orders.filter(o=>inRange(o.created_at)&&o.status!=='cancelled');
  const cancelled=DB.orders.filter(o=>inRange(o.created_at)&&o.status==='cancelled');
  const pays=DB.payments.filter(p=>inRange(p.created_at));
  const refunds=(DB.refunds||[]).filter(r=>inRange(r.created_at));
  const gross=orders.reduce((s,o)=>s+num(o.subtotal),0);
  const discounts=orders.reduce((s,o)=>s+num(o.discount),0);
  const service=orders.reduce((s,o)=>s+num(o.service_charge),0);
  const tax=orders.reduce((s,o)=>s+num(o.tax),0);
  const deliveryFees=orders.reduce((s,o)=>s+num(o.delivery_fee),0);
  const total=orders.reduce((s,o)=>s+num(o.total),0);
  const collected=pays.reduce((s,p)=>s+num(p.amount),0);
  const refunded=refunds.reduce((s,r)=>s+num(r.amount),0);
  const commission=orders.reduce((s,o)=>s+commissionOf(o),0);
  const expensesList=DB.expenses.filter(e=>inRange(e.created_at)).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  const expenses=expensesList.reduce((s,e)=>s+num(e.amount),0);
  const groupSum=(rows,key,val)=>{ const m={}; rows.forEach(r=>{ const k=key(r); m[k]=(m[k]||0)+val(r); }); return Object.entries(m).sort((a,b)=>b[1]-a[1]); };
  const byType=groupSum(orders,o=>L.type[o.order_type]||o.order_type,o=>num(o.total));
  const byPay=groupSum(pays,p=>payLabelOf(p),p=>num(p.amount));
  /* قنوات مع عمولة وصافي */
  const chanAgg={};
  orders.forEach(o=>{ const k=channelLabelOf(o);
    if(!chanAgg[k]) chanAgg[k]={n:0,total:0,comm:0};
    chanAgg[k].n++; chanAgg[k].total+=num(o.total); chanAgg[k].comm+=commissionOf(o); });
  const chanRows=Object.entries(chanAgg).sort((a,b)=>b[1].total-a[1].total);
  /* بالساعة */
  const hours=Array.from({length:24},()=>({n:0,total:0}));
  orders.forEach(o=>{ const h=new Date(o.created_at).getHours(); hours[h].n++; hours[h].total+=num(o.total); });
  const maxHour=Math.max(1,...hours.map(h=>h.total));
  /* أصناف */
  const itemAgg={};
  DB.order_items.forEach(l=>{ const o=byId('orders',l.order_id);
    if(o&&inRange(o.created_at)&&o.status!=='cancelled'){
      if(!itemAgg[l.item_name]) itemAgg[l.item_name]={qty:0,rev:0};
      itemAgg[l.item_name].qty+=num(l.qty); itemAgg[l.item_name].rev+=num(l.line_total);
    }});
  const items=Object.entries(itemAgg).sort((a,b)=>b[1].rev-a[1].rev);
  /* موظفين: مبيعات الكاشير من الطلبات، والمحصل من الدفعات */
  const staffAgg={};
  const staffRow=id=>{ const k=id||'—'; if(!staffAgg[k]) staffAgg[k]={orders:0,sales:0,collected:0}; return staffAgg[k]; };
  orders.forEach(o=>{ const r=staffRow(o.cashier_id||o.waiter_id); r.orders++; r.sales+=num(o.total); });
  pays.forEach(p=>{ staffRow(p.user_id).collected+=num(p.amount); });
  const staffRows=Object.entries(staffAgg).sort((a,b)=>b[1].sales-a[1].sales);
  const discounted=orders.filter(o=>num(o.discount)>0).sort((a,b)=>num(b.discount)-num(a.discount)).slice(0,10);
  const table=(title,rows,fmt)=>'<div class="card"><h3 class="mb">'+title+'</h3>'+
    (rows.length?rows.map(r=>'<div class="tot-row"><span>'+esc(r[0])+'</span><span class="money bold">'+fmt(r[1])+'</span></div>').join(''):'<p class="muted">مافيش بيانات</p>')+'</div>';
  const rangeBtn=(k,l)=>'<button class="chip'+(reportRange===k?' on':'')+'" data-rr="'+k+'">'+l+'</button>';
  el.innerHTML =
  '<div class="tabs">'+rangeBtn('today','النهاردة')+rangeBtn('7','آخر 7 أيام')+rangeBtn('30','آخر 30 يوم')+
    rangeBtn('all','كل الفترة')+rangeBtn('custom','فترة مخصصة')+'</div>' +
  (reportRange==='custom'?'<div class="row mb"><label>من <input type="date" id="rr-from" value="'+esc(reportFrom)+'"></label>' +
    '<label>إلى <input type="date" id="rr-to" value="'+esc(reportTo)+'"></label>' +
    '<button class="btn btn-primary" id="rr-go">عرض</button></div>':'') +
  '<div class="row mb"><button class="btn" id="csv-orders">⬇️ الطلبات CSV</button>' +
    '<button class="btn" id="csv-items">⬇️ الأصناف CSV</button>' +
    '<button class="btn" id="csv-pays">⬇️ الدفعات CSV</button>' +
    '<button class="btn" id="csv-customers">⬇️ العملاء CSV</button></div>' +
  '<div class="grid kpis mb">' +
    '<div class="card kpi"><div class="l">إجمالي المبيعات</div><div class="v money">'+money(total)+'</div><div class="small muted">'+orders.length+' طلب · ملغي '+cancelled.length+'</div></div>' +
    '<div class="card kpi"><div class="l">المحصل فعليًا</div><div class="v money">'+money(collected)+'</div><div class="small muted">استرجاع: '+money(refunded)+' · صافي محصل '+money(collected-refunded)+'</div></div>' +
    '<div class="card kpi"><div class="l">متوسط الفاتورة</div><div class="v money">'+money(orders.length?total/orders.length:0)+'</div><div class="small muted">عمولات قنوات: '+money(commission)+'</div></div>' +
    '<div class="card kpi"><div class="l">صافي تقريبي</div><div class="v money">'+money(collected-refunded-expenses-commission)+'</div><div class="small muted">محصل − استرجاع − مصروفات '+money(expenses)+' − عمولات</div></div>' +
  '</div>' +
  '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));align-items:start">' +
    '<div class="card"><h3 class="mb">تفصيل المبيعات والضريبة والخدمة</h3>' +
      '<div class="tot-row"><span>قبل الخصم</span><span class="money">'+money(gross)+'</span></div>' +
      '<div class="tot-row"><span>خصومات</span><span class="money">− '+money(discounts)+'</span></div>' +
      '<div class="tot-row"><span>خدمة</span><span class="money">'+money(service)+'</span></div>' +
      '<div class="tot-row"><span>ضريبة</span><span class="money">'+money(tax)+'</span></div>' +
      '<div class="tot-row"><span>رسوم توصيل</span><span class="money">'+money(deliveryFees)+'</span></div>' +
      '<div class="tot-row grand"><span>الإجمالي</span><span class="money">'+money(total)+'</span></div>' +
      '<p class="small muted mt">ملخص الضريبة والخدمة للمحاسب — من غير فاتورة إلكترونية.</p></div>' +
    '<div class="card"><h3 class="mb">حسب القناة (صافي بعد العمولة)</h3>' +
      (chanRows.length?chanRows.map(([k,v])=>'<div class="tot-row"><span>'+esc(k)+' <span class="small muted">('+v.n+' طلب)</span></span>' +
        '<span class="money bold">'+money(v.total)+(v.comm?'<br><span class="small" style="color:var(--red)">عمولة − '+money(v.comm)+' · صافي '+money(v.total-v.comm)+'</span>':'')+'</span></div>').join('')
        :'<p class="muted">مافيش بيانات</p>') + '</div>' +
    table('حسب نوع الطلب',byType,money) +
    table('حسب طريقة الدفع',byPay,money) +
    '<div class="card"><h3 class="mb">المبيعات بالساعة</h3>' +
      hours.map((h,i)=>h.total?'<div class="bar-row"><span dir="ltr">'+String(i).padStart(2,'0')+':00</span>' +
        '<div class="bar-track"><div class="bar-fill" style="width:'+Math.round(h.total/maxHour*100)+'%"></div></div>' +
        '<span class="money">'+money(h.total)+' <span class="small muted">('+h.n+')</span></span></div>':'').join('') +
      (orders.length?'':'<p class="muted">مافيش مبيعات في الفترة دي</p>') + '</div>' +
    '<div class="card"><h3 class="mb">حسب الموظف</h3>' +
      (staffRows.length?staffRows.map(([id,v])=>{ const u=byId('app_users',id);
        return '<div class="tot-row"><span>'+esc(u?u.full_name:'غير مسجل')+' <span class="small muted">('+v.orders+' طلب)</span></span>' +
        '<span class="money bold">'+money(v.sales)+'<br><span class="small muted">محصل '+money(v.collected)+'</span></span></div>'; }).join('')
        :'<p class="muted">مافيش بيانات</p>') + '</div>' +
  '</div>' +
  '<div class="grid mt" style="grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));align-items:start">' +
    '<div class="card"><h3 class="mb">🏷️ أكبر الخصومات</h3>' +
      (discounted.length?discounted.map(o=>'<div class="tot-row"><span>#'+esc(orderLabel(o))+(o.coupon_code?' · <b dir="ltr">'+esc(o.coupon_code)+'</b>':'')+'</span>' +
        '<span class="money bold" style="color:var(--green)">− '+money(o.discount)+'</span></div>').join(''):'<p class="muted">مافيش خصومات</p>') + '</div>' +
    '<div class="card"><h3 class="mb">🚫 الإلغاءات ('+cancelled.length+')</h3>' +
      (cancelled.length?cancelled.slice(0,10).map(o=>'<div class="tot-row"><span>#'+esc(orderLabel(o))+' · '+money(o.total)+
        '<br><span class="small muted">'+esc((o.notes||'').split('| إلغاء:')[1]||'بدون سبب مسجل')+'</span></span>' +
        '<span class="small muted">'+dateOf(o.created_at)+' '+timeOf(o.created_at)+'</span></div>').join(''):'<p class="muted">مافيش إلغاءات 🎉</p>') + '</div>' +
    '<div class="card"><h3 class="mb">↩️ الاسترجاعات ('+refunds.length+')</h3>' +
      (refunds.length?refunds.slice(0,10).map(r=>{ const o=byId('orders',r.order_id);
        return '<div class="tot-row"><span>طلب #'+esc(o?o.order_number:'—')+'<br><span class="small muted">'+esc(r.reason||'')+'</span></span>' +
        '<span class="money bold" style="color:var(--red)">− '+money(r.amount)+'</span></div>'; }).join(''):'<p class="muted">مافيش استرجاعات</p>') + '</div>' +
  '</div>' +
  '<div class="card mt"><div class="spread mb"><h3>💸 المصروفات ('+money(expenses)+')</h3>' +
    '<button class="btn btn-sm btn-primary" id="exp-add">+ مصروف</button></div>' +
    (expensesList.length?expensesList.slice(0,20).map(e=>'<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)">' +
      '<span><b>'+esc(e.category||'مصروف')+'</b> <span class="small muted">'+esc(e.note||'')+' · '+dateOf(e.created_at)+'</span></span>' +
      '<span class="row"><b class="money">'+money(e.amount)+'</b>' +
      '<button class="btn btn-sm btn-ghost" data-exp-del="'+e.id+'" style="color:var(--red)">حذف</button></span></div>').join('')
      :'<p class="muted">مافيش مصروفات في الفترة دي</p>') + '</div>' +
  '<h3 class="mt mb">مبيعات الأصناف</h3><div class="tbl-wrap"><table class="data"><thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th></tr></thead><tbody>' +
  (items.length?items.map(([name,v])=>'<tr><td><b>'+esc(name)+'</b></td><td>'+v.qty+'</td><td class="money bold">'+money(v.rev)+'</td></tr>').join('')
    :'<tr><td colspan="3" class="empty">مافيش مبيعات في الفترة دي</td></tr>') +
  '</tbody></table></div>';
  $$('[data-rr]',el).forEach(b=>b.onclick=()=>{ reportRange=b.dataset.rr; render(); });
  const rrGo=$('#rr-go');
  if(rrGo) rrGo.onclick=()=>{ reportFrom=$('#rr-from').value; reportTo=$('#rr-to').value; render(); };
  $('#csv-orders').onclick=()=>downloadCSV('orders.csv',
    [['رقم الطلب','التاريخ','القناة','النوع','الحالة','العميل','الموبايل','قبل الخصم','خصم','خدمة','ضريبة','توصيل','الإجمالي','المدفوع','عمولة']].concat(
      orders.concat(cancelled).sort((a,b)=>new Date(a.created_at)-new Date(b.created_at)).map(o=>
        [o.order_number,o.created_at,channelLabelOf(o),L.type[o.order_type]||o.order_type,L.status[o.status]||o.status,
         o.customer_name||'',o.customer_phone||'',o.subtotal,o.discount,o.service_charge,o.tax,o.delivery_fee,o.total,o.paid,commissionOf(o)])));
  $('#csv-items').onclick=()=>downloadCSV('items-sales.csv',
    [['الصنف','الكمية','الإيراد']].concat(items.map(([n,v])=>[n,v.qty,v.rev])));
  $('#csv-pays').onclick=()=>downloadCSV('payments.csv',
    [['التاريخ','رقم الطلب','طريقة الدفع','المبلغ','المرجع']].concat(pays.map(p=>{
      const o=byId('orders',p.order_id);
      return [p.created_at,o?o.order_number:'',payLabelOf(p),p.amount,p.reference||''];
    })));
  $('#csv-customers').onclick=()=>downloadCSV('customers.csv',
    [['الاسم','الموبايل','نقاط الولاء','رصيد الآجل','حد الآجل','ملاحظات']].concat(
      DB.customers.map(c=>[c.name,c.phone||'',num(c.loyalty_points),num(c.credit_balance),num(c.credit_limit),c.notes||''])));
  $('#exp-add').onclick=()=>formModal('💸 مصروف جديد',[
    {k:'category',label:'التصنيف',required:true,placeholder:'غاز / مستلزمات / صيانة / تسويق'},
    {k:'amount',label:'المبلغ (ج.م)',type:'number',step:'0.01',required:true},
    {k:'note',label:'ملاحظة',full:true}
  ],v=>{
    if(v.amount<=0){ toast('اكتب مبلغ صح',true); return false; }
    const shift=openShift();
    dbInsert('expenses',{id:uid(),branch_id:branch().id,category:v.category,amount:v.amount,note:v.note,
      shift_id:shift?shift.id:null,user_id:session.user_id,created_at:nowISO()});
    audit('expense','مصروف '+v.category+' '+money(v.amount)); render();
  });
  $$('[data-exp-del]',el).forEach(b=>b.onclick=()=>{
    const e=byId('expenses',b.dataset.expDel);
    confirmBox('تحذف مصروف «'+(e.category||'')+'» '+money(e.amount)+'؟',()=>{
      dbDelete('expenses',e.id); audit('expense','حذف مصروف '+(e.category||'')+' '+money(e.amount)); render();
    });
  });
}

/* ---------- المستخدمين ---------- */
function vUsers(el){
  el.innerHTML =
  '<div class="spread mb"><h3>فريق العمل</h3><button class="btn btn-primary" id="user-add">+ مستخدم جديد</button></div>' +
  '<div class="tbl-wrap"><table class="data"><thead><tr><th>الاسم</th><th>اسم المستخدم</th><th>الدور</th><th>PIN</th><th>شغال؟</th><th>إجراءات</th></tr></thead><tbody>' +
  DB.app_users.map(u=>'<tr><td><b>'+esc(u.full_name)+'</b></td><td dir="ltr" style="text-align:right">'+esc(u.username)+'</td>' +
    '<td><span class="badge '+(u.role==='admin'?'red':u.role==='cashier'?'orange':'gray')+'">'+esc(L.role[u.role]||u.role)+'</span></td>' +
    '<td dir="ltr" style="text-align:right">'+esc(u.pin||'—')+'</td>' +
    '<td><span class="switch"><input type="checkbox" data-user-on="'+u.id+'"'+(u.is_active!==false?' checked':'')+(u.id===session.user_id?' disabled':'')+'><span class="tr"></span></span></td>' +
    '<td><div class="row"><button class="btn btn-sm" data-user-edit="'+u.id+'">تعديل</button>' +
    (u.id!==session.user_id?'<button class="btn btn-sm btn-ghost" data-user-del="'+u.id+'" style="color:var(--red)">حذف</button>':'')+'</div></td></tr>').join('') +
  '</tbody></table></div>' +
  '<div class="card mt"><h3 class="mb">الصلاحيات حسب الدور</h3>' +
  '<div class="tot-row"><span>👑 مدير</span><span>كل حاجة: منيو، مخزون، تقارير، مستخدمين، إعدادات</span></div>' +
  '<div class="tot-row"><span>🧾 كاشير</span><span>كاشير، طاولات، طلبات، أونلاين، عملاء، دليفري، ورديات</span></div>' +
  '<div class="tot-row"><span>🍽️ ويتر</span><span>طاولات، كاشير (طلبات صالة)، حجوزات</span></div>' +
  '<div class="tot-row"><span>👨‍🍳 مطبخ</span><span>شاشة المطبخ KDS والمخزون</span></div>' +
  '<div class="tot-row"><span>🛵 طيار</span><span>الدليفري وتسوية الكاش</span></div></div>';
  const userForm=u=>formModal(u?'تعديل مستخدم':'مستخدم جديد',[
    {k:'full_name',label:'الاسم الكامل',value:u?u.full_name:'',required:true},
    {k:'username',label:'اسم المستخدم (للدخول)',value:u?u.username:'',required:true,ltr:true},
    {k:'password_demo',label:'كلمة السر',value:u?u.password_demo:'1234',required:true},
    {k:'pin',label:'PIN سريع (4 أرقام)',value:u?u.pin:'1234',ltr:true},
    {k:'role',label:'الدور',type:'select',value:u?u.role:'cashier',
      options:Object.entries(L.role).map(([k,v])=>({v:k,l:v}))},
    {k:'is_active',label:'شغال ويقدر يدخل',type:'switch',value:u?u.is_active!==false:true}
  ],v=>{
    const dup=DB.app_users.find(x=>x.username===v.username&&(!u||x.id!==u.id));
    if(dup){ toast('اسم المستخدم ده مستخدم قبل كده',true); return false; }
    if(u) dbUpdate('app_users',u.id,v);
    else dbInsert('app_users',Object.assign({id:uid(),tenant_id:tenant().id,branch_id:branch().id},v));
    render();
  });
  $('#user-add').onclick=()=>userForm(null);
  $$('[data-user-edit]',el).forEach(b=>b.onclick=()=>userForm(byId('app_users',b.dataset.userEdit)));
  $$('[data-user-del]',el).forEach(b=>b.onclick=()=>{
    const u=byId('app_users',b.dataset.userDel);
    confirmBox('تحذف المستخدم «'+u.full_name+'»؟',()=>{ dbDelete('app_users',u.id); render(); });
  });
  $$('[data-user-on]',el).forEach(sw=>sw.onchange=()=>{ dbUpdate('app_users',sw.dataset.userOn,{is_active:sw.checked}); render(); });
}

/* ---------- الإعدادات: 8 تابات على طريقة السوبر ماركت، بشكل المطاعم ---------- */
function vSettings(el){
  const st=settings(), t=tenant(), br=branch();
  const myBranches=DB.branches.filter(b=>b.tenant_id===t.id);
  const integrations=DB.integration_settings||[];
  const integOf=prov=>integrations.find(x=>x.provider===prov && x.branch_id===br.id) ||
    integrations.find(x=>x.provider===prov);
  const integSave=(prov,patch)=>{
    const it=integOf(prov);
    if(it) dbUpdate('integration_settings',it.id,Object.assign({updated_at:nowISO()},patch));
    else dbInsert('integration_settings',Object.assign({id:uid(),tenant_id:t.id,branch_id:br.id,
      provider:prov,is_enabled:false,settings:{},status:'not_connected',created_at:nowISO(),updated_at:nowISO()},patch));
  };
  const saveSettings=patch=>{
    if(st.id) dbUpdate('settings',st.id,patch);
    else dbInsert('settings',Object.assign({id:uid(),tenant_id:t.id,branch_id:br.id},st,patch));
  };
  const eyeRow=(key,label,def)=>'<div class="set-row"><span class="bold">👁️ '+label+'</span>' +
    '<span class="switch"><input type="checkbox" data-receipt-eye="'+key+'"'+(receiptShow(key,def)?' checked':'')+'><span class="tr"></span></span></div>';
  const printJobs=(DB.print_jobs||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,10);
  const silent=integOf('silent_print');
  const custMethods=customerPayMethods(false), supMethods=supplierPayMethods(false);
  const link=onlineOrderLink();
  const quickIds=quickItemIds();
  const missingByPhase=(label,tables)=>'<div class="tot-row"><span>'+label+'</span><span>' +
    (MODE==='live'&&tables.some(x=>SERVER_MISSING.has(x))
      ?'<span class="badge amber">لسه ما اتنفذش SQL — شغالة محلي ('+tables.filter(x=>SERVER_MISSING.has(x)).length+' جدول)</span>'
      :'<span class="badge green">موجودة على السيرفر / وضع تجريبي</span>')+'</span></div>';
  el.innerHTML =
  /* 1) المحل والفاتورة */
  '<div class="card mb" data-subtab="shop"><h3 class="mb">🏪 المحل والفاتورة</h3>' +
    '<div class="form-grid">' +
    '<div><label>اسم المطعم</label><input id="set-tname" value="'+esc(t.name||'')+'"></div>' +
    '<div><label>اسم الفرع الحالي</label><input id="set-bname" value="'+esc(br.name||'')+'"></div>' +
    '<div class="full"><label>عنوان الفرع</label><input id="set-baddr" value="'+esc(br.address||'')+'"></div>' +
    '<div><label>تليفون الفرع</label><input id="set-bphone" value="'+esc(br.phone||'')+'" dir="ltr"></div>' +
    '<div><label>واتساب الفرع</label><input id="set-bwa" value="'+esc(br.whatsapp||'')+'" dir="ltr"></div>' +
    '<div><label>نسبة الضريبة %</label><input id="set-tax" type="number" step="0.1" min="0" value="'+num(st.tax_rate)+'"></div>' +
    '<div><label>نوع الضريبة</label><select id="set-tax-type">' +
      '<option value="exclusive"'+(appSetting('tax_inclusive','0')!=='1'?' selected':'')+'>تتضاف على الإجمالي</option>' +
      '<option value="inclusive"'+(appSetting('tax_inclusive','0')==='1'?' selected':'')+'>شاملة في الأسعار</option></select></div>' +
    '<div><label>نسبة الخدمة % (صالة بس)</label><input id="set-service" type="number" step="0.1" min="0" value="'+num(st.service_rate)+'"></div>' +
    '<div><label>عرض ورق الطابعة</label><select id="set-printer">' +
      '<option value="80"'+(num(st.printer_width)===80?' selected':'')+'>80 مم (الأشهر)</option>' +
      '<option value="58"'+(num(st.printer_width)===58?' selected':'')+'>58 مم</option></select></div>' +
    '<div><label>🎨 لون هوية صفحة الطلب أون لاين</label><input id="set-brand-color" type="color" value="'+esc(appSetting('brand_color','#991B1B'))+'" style="min-height:54px;padding:6px"></div>' +
    '<div><label>رابط لوجو المطعم (لصفحة الطلب)</label><input id="set-logo-url" value="'+esc(appSetting('logo_url',''))+'" dir="ltr" placeholder="https://..."></div>' +
    '<div class="full"><label>رسالة الشكر في آخر الفاتورة</label><input id="set-thanks" value="'+esc(appSetting('receipt_thanks','شكرًا لزيارتكم ❤️'))+'"></div>' +
    '</div>' +
    '<h4 class="mt mb">👁️ إظهار عناصر الفاتورة</h4>' +
    eyeRow('name','اسم المطعم والفرع') + eyeRow('address','العنوان') + eyeRow('phone','التليفون') +
    eyeRow('customer','اسم العميل وموبايله') + eyeRow('discount','سطر الخصم') +
    eyeRow('service','سطر الخدمة') + eyeRow('tax','سطر الضريبة') + eyeRow('notes','ملاحظات الطلب') +
    eyeRow('thanks','رسالة الشكر') +
    '<button class="btn btn-primary btn-block mt" id="set-save-shop">حفظ بيانات المحل والفاتورة</button>' +
    '<h4 class="mt mb">🖨️ الطباعة وطابور الطباعة</h4>' +
    '<div class="set-row"><div><b>طباعة صامتة</b><div class="small muted">الفاتورة وبون المطبخ يروحوا طابور طباعة لبرنامج الطابعة على جهاز الكاشير من غير نافذة طباعة</div></div>' +
    '<span class="switch"><input type="checkbox" id="set-silent"'+(silent&&silent.is_enabled?' checked':'')+'><span class="tr"></span></span></div>' +
    '<div class="form-grid"><div><label>اسم طابعة الكاشير</label><input id="set-printer-name" value="'+esc(silent&&silent.settings?silent.settings.printer_name||'طابعة الكاشير':'طابعة الكاشير')+'"></div>' +
    '<div><label>اسم طابعة المطبخ</label><input id="set-kitchen-printer" value="'+esc(silent&&silent.settings?silent.settings.kitchen_printer||'طابعة المطبخ':'طابعة المطبخ')+'"></div></div>' +
    '<div class="row mt"><button class="btn" id="set-save-print" style="flex:1">حفظ إعدادات الطباعة</button>' +
    '<button class="btn btn-orange" id="set-test-print" style="flex:1">🖨️ طباعة تجريبية</button></div>' +
    (printJobs.length?'<h4 class="mt mb">آخر مهام الطباعة</h4>'+printJobs.map(j=>'<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span><b>'+
      ({receipt:'فاتورة',kitchen:'بون مطبخ',label:'ملصق'}[j.job_type]||j.job_type)+'</b> ' +
      '<span class="small muted">'+esc(j.printer_name||'')+' · '+timeOf(j.created_at)+'</span></span>' +
      '<span class="badge '+(j.status==='printed'?'green':j.status==='failed'?'red':'amber')+'">'+
      ({printed:'اتطبعت',queued:'في الانتظار',failed:'فشلت'}[j.status]||j.status)+'</span></div>').join('')
      :'<p class="muted small mt">مافيش مهام طباعة لسه — كل طباعة هتتسجل هنا.</p>') +
  '</div>' +
  /* 2) طرق الدفع */
  '<div class="card mb" data-subtab="pay"><h3 class="mb">💳 طرق الدفع</h3>' +
    '<h4 class="mb">طرق دفع العملاء</h4>' +
    custMethods.map(m=>'<div class="spread" style="padding:9px 0;border-bottom:1px dashed var(--line)"><span><b>'+payMethodIcon(m.code)+' '+esc(m.name)+'</b> ' +
      (m.is_cash?'<span class="badge green">كاش في الدرج</span>':'')+(m.is_credit?'<span class="badge amber">آجل</span>':'')+
      (m.is_active===false?'<span class="badge red">موقوفة</span>':'')+
      '<br><span class="small muted">الترتيب '+num(m.sort_order)+'</span></span>' +
      '<span class="row"><span class="switch"><input type="checkbox" data-cpm-on="'+m.id+'"'+(m.is_active!==false?' checked':'')+(m.id?'':' disabled')+'><span class="tr"></span></span>' +
      (m.id?'<button class="btn btn-sm" data-cpm-edit="'+m.id+'">تعديل</button>' +
      '<button class="btn btn-sm btn-ghost" data-cpm-del="'+m.id+'" style="color:var(--red)">حذف</button>':'')+'</span></div>').join('') +
    '<button class="btn btn-block mt" id="cpm-add">+ طريقة دفع عميل جديدة</button>' +
    '<p class="small muted mt">الطريقة المستخدمة في دفعات قبل كده حذفها بيوقفها بس، عشان التقارير القديمة ما تبوظش. «كاش في الدرج» هي اللي بتتحسب في كاش الوردية المتوقع. ماكينة الكارت الخارجية تسجيل بس، مش بوابة دفع.</p>' +
    '<h4 class="mt mb">طرق دفع الموردين</h4>' +
    supMethods.map(m=>'<div class="spread" style="padding:9px 0;border-bottom:1px dashed var(--line)"><span><b>'+payMethodIcon(m.code)+' '+esc(m.name)+'</b> ' +
      (m.is_active===false?'<span class="badge red">موقوفة</span>':'')+
      '<br><span class="small muted">الترتيب '+num(m.sort_order)+'</span></span>' +
      '<span class="row"><span class="switch"><input type="checkbox" data-spm-on="'+m.id+'"'+(m.is_active!==false?' checked':'')+(m.id?'':' disabled')+'><span class="tr"></span></span>' +
      (m.id?'<button class="btn btn-sm" data-spm-edit="'+m.id+'">تعديل</button>' +
      '<button class="btn btn-sm btn-ghost" data-spm-del="'+m.id+'" style="color:var(--red)">حذف</button>':'')+'</span></div>').join('') +
    '<button class="btn btn-block mt" id="spm-add">+ طريقة دفع مورد جديدة</button>' +
    '<h4 class="mt mb">بيانات استقبال الدفع</h4>' +
    '<div class="set-row"><div><b>📱 الدفع بانستاباي في صفحة العميل</b><div class="small muted">العميل يحوّل ويكتب الرقم المرجعي وانت تأكد</div></div>' +
    '<span class="switch"><input type="checkbox" id="set-instapay-on"'+(st.instapay_enabled!==false?' checked':'')+'><span class="tr"></span></span></div>' +
    '<div class="set-row"><div><b>👛 الدفع بالمحفظة في صفحة العميل</b><div class="small muted">العميل يحوّل على رقم المحفظة ويكتب الرقم المرجعي</div></div>' +
    '<span class="switch"><input type="checkbox" id="set-wallet-on"'+(st.wallet_enabled!==false?' checked':'')+'><span class="tr"></span></span></div>' +
    '<div class="form-grid"><div><label>عنوان انستاباي</label><input id="set-instapay" value="'+esc(st.instapay||'')+'" dir="ltr" placeholder="name@instapay"></div>' +
    '<div><label>رقم المحفظة (فودافون كاش وغيرها)</label><input id="set-wallet" value="'+esc(st.wallet_number||'')+'" dir="ltr"></div></div>' +
    '<button class="btn btn-primary btn-block mt" id="set-save-payinfo">حفظ بيانات الدفع</button>' +
    '<h4 class="mt mb">🏷️ أكواد الخصم</h4>' +
    (DB.coupons.length?DB.coupons.map(c=>'<div class="spread" style="padding:9px 0;border-bottom:1px dashed var(--line)"><span><b dir="ltr">'+esc(c.code)+'</b> <span class="muted small">'+(c.discount_type==='percent'?'خصم '+num(c.value)+'%':c.discount_type==='free_delivery'?'توصيل مجاني':'خصم '+money(c.value))+' · من '+money(c.min_order)+' · '+couponChannelLabel(c)+'</span></span>' +
      '<span class="row"><span class="switch"><input type="checkbox" data-coupon-on="'+c.id+'"'+(c.is_active!==false?' checked':'')+'><span class="tr"></span></span>' +
      '<button class="btn btn-sm btn-ghost" data-coupon-del="'+c.id+'" style="color:var(--red)">حذف</button></span></div>').join(''):'<p class="muted mb">مافيش أكواد خصم</p>') +
    '<button class="btn btn-block mt" id="coupon-add">+ كود خصم جديد</button>' +
  '</div>' +
  /* 3) المزامنة والنسخ الاحتياطي */
  '<div class="card mb" data-subtab="sync"><h3 class="mb">🔄 المزامنة والنسخ الاحتياطي</h3>' +
    '<div class="set-row"><span class="bold">🔔 صوت تنبيه الطلب الأونلاين الجديد</span>' +
    '<span class="switch"><input type="checkbox" id="set-sound"'+(soundMuted()?'':' checked')+'><span class="tr"></span></span></div>' +
    '<div class="tot-row"><span>حالة الربط</span><b>'+esc(CONN_TITLE[connState])+'</b></div>' +
    '<div class="tot-row"><span>عمليات مستنية مزامنة</span><span class="money bold">'+outbox.length+'</span></div>' +
    (deadOps.length?'<div class="tot-row"><span>عمليات ما وصلتش (مركونة)</span><span class="money bold">'+deadOps.length+'</span></div>':'') +
    '<div class="tot-row"><span>إجمالي جداول السيستم</span><span class="bold">'+TABLES.length+' جدول</span></div>' +
    missingByPhase('جداول phase3 على السيرفر',PHASE3_TABLES) +
    missingByPhase('جداول phase4 على السيرفر',PHASE4_TABLES) +
    missingByPhase('جداول phase5 على السيرفر (موردين وطرق دفع)',PHASE5_TABLES) +
    '<div class="tot-row"><span>إصدار السيستم</span><span class="bold">'+esc(VERSION)+'</span></div>' +
    '<button class="btn btn-block mt" id="set-sync-now">🔄 مزامنة دلوقتي وتحديث من السيرفر</button>' +
    '<h4 class="mt mb">💾 نسخة احتياطية</h4>' +
    '<div class="row"><button class="btn" id="set-backup" style="flex:1">⬇️ تنزيل نسخة JSON</button>' +
    '<button class="btn" id="set-export-csv" style="flex:1">⬇️ تصدير الطلبات CSV</button></div>' +
    '<label class="mt">استعادة نسخة JSON (هتستبدل البيانات المحلية على الجهاز ده)</label>' +
    '<input type="file" id="set-restore" accept="application/json,.json">' +
    '<p class="small muted mt">البيانات بتترسم فورًا من الكاش المحلي وبعدين تتحدث من السيرفر في الخلفية. أي عملية تفشل بتتحفظ في قائمة انتظار دائمة (outbox) وتتبعت تلقائيًا لما النت يرجع. الاستعادة محلية على الجهاز ومش بتمسح حاجة من السيرفر.</p>' +
    (MODE==='demo'?'<button class="btn btn-block mt" id="reset-demo">🔄 تصفير البيانات التجريبية والبدء من جديد</button>':'') +
  '</div>' +
  /* 4) الديليفري والاون لاين */
  '<div class="card mb" data-subtab="online"><h3 class="mb">🛵 الديليفري والاون لاين</h3>' +
    '<div class="set-row"><div><b>استقبال طلبات أونلاين</b><div class="small muted">صفحة العميل order/ بتستقبل طلبات جديدة</div></div>' +
    '<span class="switch"><input type="checkbox" id="set-online"'+(st.online_enabled!==false?' checked':'')+'><span class="tr"></span></span></div>' +
    '<div class="field mt"><label>رقم واتساب المطعم</label><input id="set-wa" value="'+esc(st.whatsapp||'')+'" dir="ltr"></div>' +
    '<label>لينك متجر الطلب الأونلاين</label>' +
    '<div class="row mb"><input id="set-order-link" value="'+esc(link)+'" dir="ltr" readonly style="flex:1;min-width:200px">' +
    '<button class="btn" id="set-copy-link">📋 نسخ اللينك</button>' +
    '<a class="btn btn-orange" href="order/" target="_blank" rel="noopener" style="text-decoration:none">فتح صفحة العميل ↗</a></div>' +
    '<div style="text-align:center"><img alt="QR متجر الطلب الأونلاين" width="200" height="200" ' +
    'src="https://api.qrserver.com/v1/create-qr-code/?size=400x400&data='+encodeURIComponent(link)+'">' +
    '<div class="small muted">QR المتجر — اطبعه وحطه على الترابيزات أو في المحل</div></div>' +
    '<div class="set-row mt"><div><b>🔥 وضع مشغول</b><div class="small muted">بيزود وقت التحضير المعلن للعميل أونلاين</div></div>' +
    '<span class="switch"><input type="checkbox" id="set-busy"'+(busyMode()?' checked':'')+'><span class="tr"></span></span></div>' +
    '<div class="form-grid"><div><label>وقت التحضير الأساسي (دقيقة)</label><input id="set-prep" type="number" min="0" value="'+num(appSetting('prep_minutes','25'))+'"></div>' +
    '<div><label>دقائق إضافية وقت الزحمة</label><input id="set-busy-extra" type="number" min="0" value="'+num(appSetting('busy_extra_minutes','20'))+'"></div></div>' +
    (onlinePaused()?'<p class="small mt" style="color:var(--red);font-weight:800">⏸️ الأونلاين موقوف مؤقتًا لحد '+timeOf(appSetting('online_paused_until',''))+'</p>' +
      '<button class="btn btn-green btn-block mt" id="set-resume">▶️ استئناف الاستقبال دلوقتي</button>'
      :'<div class="row mt"><button class="btn" id="set-pause30" style="flex:1">⏸️ إيقاف 30 دقيقة</button>' +
      '<button class="btn" id="set-pause60" style="flex:1">⏸️ إيقاف ساعة</button></div>') +
    '<button class="btn btn-primary btn-block mt" id="set-save-online">حفظ إعدادات الديليفري والأونلاين</button>' +
    '<h4 class="mt mb">📍 مناطق التوصيل ('+DB.delivery_zones.filter(z=>z.is_active!==false).length+' شغالة)</h4>' +
    DB.delivery_zones.map(z=>'<div class="spread" style="padding:7px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(z.name)+'</b>'+(z.is_active===false?' <span class="badge red">موقوفة</span>':'')+'</span><span class="small muted">رسوم '+money(z.fee)+' · حد أدنى '+money(z.min_order)+' · '+num(z.eta_minutes)+' دقيقة</span></div>').join('') +
    '<button class="btn btn-block mt" id="set-go-zones">إدارة مناطق التوصيل من شاشة الدليفري</button>' +
    '<h4 class="mt mb">🧑‍✈️ الطيارين ('+DB.drivers.filter(d=>d.is_active!==false).length+' شغالين)</h4>' +
    DB.drivers.map(d=>'<div class="spread" style="padding:7px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(d.name)+'</b> <span class="badge '+(d.is_active!==false?'green':'gray')+'">'+(d.is_active!==false?'شغال':'إجازة')+'</span></span><span class="small muted" dir="ltr">'+esc(d.phone||'')+'</span></div>').join('') +
    '<button class="btn btn-block mt" id="set-go-drivers">إدارة الطيارين والتسويات من شاشة الدليفري</button>' +
    '<h4 class="mt mb">💳 طرق دفع الدليفري</h4>' +
    '<p class="small muted">العميل بيدفع بـ: '+customerPayMethods(true).map(m=>esc(m.name)).join(' · ')+
    ' — تعديلها من تاب «طرق الدفع».</p>' +
    '<h4 class="mt mb">🔌 تكاملات الطلبات</h4>' +
    [['talabat','طلبات Talabat','استقبال طلبات طلبات تلقائيًا بدل إدخالها يدوي'],
     ['elmenus','المنيوز elmenus','استقبال طلبات المنيوز تلقائيًا'],
     ['whatsapp_business','WhatsApp Business','إرسال حملات وتأكيدات طلبات تلقائيًا']].map(([prov,name,desc])=>{
      const it=integOf(prov);
      return '<div class="set-row"><div><b>'+name+'</b><div class="small muted">'+desc+'</div>' +
      '<span class="badge '+(it&&it.is_enabled?'green':'gray')+'">'+(it&&it.is_enabled?'مفعّل':'مش مفعّل')+'</span> ' +
      '<span class="small muted">'+esc(it?it.status||'':'لسه ما اتجهزش')+'</span></div>' +
      '<span class="row"><button class="btn btn-sm" data-integ-edit="'+prov+'">إعدادات</button>' +
      '<span class="switch"><input type="checkbox" data-integ-on="'+prov+'"'+(it&&it.is_enabled?' checked':'')+'><span class="tr"></span></span></span></div>';
    }).join('') +
    '<p class="small muted mt">طلبات والمنيوز وواتساب Business محتاجين حساب شريك ومفاتيح API من عندهم — المفاتيح السرية ما بتتحطش هنا، بتتحط على السيرفر. هنا بس بنجهز الربط ونفعّله لما الحساب يجهز.</p>' +
  '</div>' +
  /* 5) ارقام سرية */
  '<div class="card mb" data-subtab="pins"><h3 class="mb">🔐 ارقام سرية</h3>' +
    '<div class="spread mb"><h4>تعيين PIN للمستخدمين</h4><button class="btn btn-sm btn-primary" id="pin-user-add">+ مستخدم جديد</button></div>' +
    DB.app_users.map(u=>'<div class="spread" style="padding:9px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(u.full_name)+'</b> ' +
      '<span class="badge '+(u.role==='admin'?'red':u.role==='cashier'?'orange':'gray')+'">'+esc(L.role[u.role]||u.role)+'</span>'+
      (u.is_active===false?' <span class="badge gray">موقوف</span>':'')+
      '<br><span class="small muted" dir="ltr">'+esc(u.username)+'</span></span>' +
      '<span class="row"><span class="badge gray" dir="ltr">PIN: '+esc(u.pin||'—')+'</span>' +
      '<button class="btn btn-sm" data-pin-set="'+u.id+'">تعيين PIN</button></span></div>').join('') +
    '<p class="small muted mt">PIN المدير بيستخدم في اعتماد العمليات الحساسة، وفي تعديل الموردين وأوامر الشراء إجباري حتى على المدير نفسه.</p>' +
    '<h4 class="mt mb">🔐 الدخول الحقيقي وعزل المطاعم (Supabase Auth)</h4>' +
    '<div class="tot-row"><span>حالة الدخول الحالي</span><b>'+(authToken()?'دخول حقيقي Supabase Auth ('+esc(authSession.email||'')+')':'دخول تجريبي (مستخدمين السيستم)')+'</b></div>' +
    '<div class="tot-row"><span>حسابات مربوطة بمطاعم</span><b>'+(DB.tenant_members||[]).length+'</b></div>' +
    ((DB.tenant_members||[]).length?(DB.tenant_members||[]).map(m=>'<div class="spread" style="padding:7px 0;border-bottom:1px dashed var(--line)"><span dir="ltr">'+esc(m.email||'')+'</span><span class="badge gray">'+esc(L.role[m.role]||m.role||'')+'</span></div>').join(''):'') +
    '<p class="small muted mt" style="line-height:1.9">قبل أول عميل حقيقي: اعمل حساب Auth لكل مطعم من لوحة Supabase (Authentication → Users)، واربطه بصف في tenant_members، جرّب الدخول بالإيميل، وبعدين نفّذ ملف auth-lockdown.sql عشان كل مطعم يشوف بياناته بس. لحد الخطوة دي السيستم شغال بالدخول التجريبي.</p>' +
    '<div class="form-grid mt"><div><label>إيميل حساب Auth</label><input id="auth-email" dir="ltr" placeholder="owner@restaurant.com"></div>' +
    '<div><label>كلمة السر</label><input id="auth-pass" type="password" dir="ltr"></div></div>' +
    '<button class="btn btn-primary btn-block mt" id="auth-login">تجربة الدخول الحقيقي</button>' +
    (authToken()?'<button class="btn btn-block mt" id="auth-logout">خروج من الدخول الحقيقي</button>':'') +
  '</div>' +
  /* 6) الترقيم — عداد منفصل لكل نوع */
  '<div class="card mb" data-subtab="numbering"><h3 class="mb">🔢 الترقيم</h3>' +
    '<p class="small muted mb">كل نوع له عدّاده المستقل على السيرفر: طلبات الصالة والتيك أواي والاستلام والدليفري وفواتير المبيعات والمشتريات والمرتجعات والورديات. البادئة والبداية لكل نوع، والرقم بيظهر في الشاشات والفاتورة المطبوعة.</p>' +
    '<div class="form-grid">' +
    '<div><label>رقم الماكينة / الكاشير</label><input id="num-machine" value="'+esc(appSetting('machine_no','1'))+'" dir="ltr"></div>' +
    '<div><label>بداية ترقيم أوامر الشراء</label><input id="num-po-start" type="number" min="1" value="'+num(appSetting('po_start','1'))+'"></div>' +
    '<div><label>بادئة أمر الشراء</label><input id="num-po-prefix" value="'+esc(appSetting('po_prefix','PO-'))+'"></div>' +
    '</div>' +
    NUMBERING.map(n=>
      '<div class="spread" style="padding:10px 0;border-bottom:1px dashed var(--line);flex-wrap:wrap;gap:8px">' +
      '<span class="bold" style="min-width:170px">'+esc(n[1])+'</span>' +
      '<span class="row" style="flex-wrap:wrap;gap:7px">' +
      '<label class="small muted">بادئة <input id="num-'+n[0]+'-prefix" value="'+esc(numPrefix(n[0]))+'" style="width:110px;min-height:46px;display:inline-block"></label>' +
      '<label class="small muted">بداية <input id="num-'+n[0]+'-start" type="number" min="1" value="'+numStart(n[0])+'" style="width:90px;min-height:46px;display:inline-block"></label>' +
      '<span class="badge gray">الجاي: <b dir="ltr">'+esc(docLabel(n[0],peekNextNumber(n[0])))+'</b></span>' +
      '</span></div>').join('') +
    '<div class="tot-row mt"><span>أمر الشراء الجاي هيبقى</span><b dir="ltr">'+esc(poPrefix())+nextPoNumber()+'</b></div>' +
    '<button class="btn btn-primary btn-block mt" id="num-save">حفظ الترقيم</button>' +
    '<p class="small muted mt">بداية الترقيم بتأثر على الأرقام الجديدة بس ومش بتعيد ترقيم القديم، والعدّاد نفسه محفوظ على السيرفر عشان الكاشير والأونلاين ما يكرروش نفس الرقم.</p>' +
  '</div>' +
  /* 7) الفروع */
  '<div class="card mb" data-subtab="branches"><div class="spread mb"><h3>🏬 الفروع</h3>' +
  '<button class="btn btn-sm btn-primary" id="branch-add">+ فرع</button></div>' +
    myBranches.map(b=>'<div class="spread" style="padding:10px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(b.name)+'</b> ' +
      (br.id===b.id?'<span class="badge green">الفرع الحالي</span>':'') +
      (b.is_active===false?'<span class="badge red">موقوف</span>':'') +
      '<br><span class="small muted">'+esc(b.address||'')+' · '+DB.dining_tables.filter(x=>x.branch_id===b.id).length+' طاولة · ' +
      DB.orders.filter(x=>x.branch_id===b.id).length+' طلب</span></span>' +
      '<span class="row">'+(br.id!==b.id&&b.is_active!==false?'<button class="btn btn-sm btn-orange" data-branch-go="'+b.id+'">اشتغل عليه</button>':'') +
      '<button class="btn btn-sm" data-branch-edit="'+b.id+'">تعديل</button></span></div>').join('') +
    '<p class="small muted mt">كل فرع له طاولاته ومناطق توصيله ووردياته وأسعار أصنافه الخاصة (من تعديل الصنف في المنيو). بدّل الفرع من القائمة الجانبية.</p></div>' +
  /* 8) اختصارات الاصناف */
  '<div class="card mb" data-subtab="shortcuts"><h3 class="mb">⭐ اختصارات الاصناف</h3>' +
    '<p class="small muted mb">اختار الأصناف السريعة ورتبها — هتظهر أول الكاشير وفي تاب «⭐ السريعة» عشان الكاشير يوصلها بضغطة واحدة.</p>' +
    '<div id="quick-list"></div>' +
    '<button class="btn btn-primary btn-block mt" id="quick-save">حفظ الأصناف السريعة وترتيبها</button>' +
    '<h4 class="mt mb">⌨️ اختصارات الكيبورد</h4>' +
    [['F2','فتح الكاشير'],['F3','الطلبات المفتوحة'],['F4','الدليفري'],['F6','المطبخ KDS'],
     ['F8','طلبات أونلاين'],['/','البحث عن صنف في الكاشير'],['Esc','قفل أي نافذة مفتوحة']]
     .map(k=>'<div class="tot-row"><span>'+k[1]+'</span><b dir="ltr">'+k[0]+'</b></div>').join('') +
  '</div>';

  /* --- المحل والفاتورة --- */
  $('#set-save-shop').onclick=()=>{
    if($('#set-tname').value.trim() && $('#set-tname').value.trim()!==t.name)
      dbUpdate('tenants',t.id,{name:$('#set-tname').value.trim()});
    dbUpdate('branches',br.id,{name:$('#set-bname').value.trim()||br.name,
      address:$('#set-baddr').value.trim(),phone:$('#set-bphone').value.trim(),
      whatsapp:$('#set-bwa').value.trim()});
    saveSettings({tax_rate:num($('#set-tax').value),service_rate:num($('#set-service').value),
      printer_width:num($('#set-printer').value)});
    setAppSetting('tax_inclusive',$('#set-tax-type').value==='inclusive'?'1':'0');
    setAppSetting('receipt_thanks',$('#set-thanks').value.trim()||'شكرًا لزيارتكم ❤️');
    setAppSetting('brand_color',$('#set-brand-color').value||'#991B1B');
    setAppSetting('logo_url',$('#set-logo-url').value.trim());
    $$('[data-receipt-eye]',el).forEach(sw=>setAppSetting('receipt_'+sw.dataset.receiptEye,sw.checked?'1':'0'));
    audit('settings','تعديل بيانات المحل والفاتورة'); toast('اتحفظت بيانات المحل والفاتورة ✅'); render();
  };
  $('#set-save-print').onclick=()=>{
    const it=integOf('silent_print'), cur=(it&&it.settings)||{};
    integSave('silent_print',{is_enabled:$('#set-silent').checked,
      status:$('#set-silent').checked?'enabled':'disabled',
      settings:Object.assign({},cur,{printer_name:$('#set-printer-name').value.trim()||'طابعة الكاشير',
        kitchen_printer:$('#set-kitchen-printer').value.trim()||'طابعة المطبخ'})});
    audit('settings','تعديل إعدادات الطباعة'); toast('اتحفظت إعدادات الطباعة 🖨️'); render();
  };
  $('#set-test-print').onclick=()=>{
    printThermal('<div class="receipt" style="width:'+((num(st.printer_width)||80)-4)+'mm">'+receiptHead()+
      '<hr><div class="c">طباعة تجريبية 🖨️<br>'+dateOf(nowISO())+' '+timeOf(nowISO())+
      '<br>ماكينة رقم '+esc(appSetting('machine_no','1'))+'<br>'+esc(VERSION)+'</div></div>','receipt',null);
  };
  /* --- طرق الدفع --- */
  const cpmForm=m=>formModal(m?'تعديل طريقة دفع عميل':'طريقة دفع عميل جديدة',[
    {k:'name',label:'الاسم اللي يظهر للكاشير',value:m?m.name:'',required:true,placeholder:'مثال: كاش / انستاباي / ماكينة كارت'},
    {k:'code',label:'النوع',type:'select',value:m?m.code:'cash',
     options:PAY_METHODS.map(c=>({v:c,l:L.pay[c]}))},
    {k:'is_cash',label:'كاش في الدرج (بيتحسب في الوردية)',type:'switch',value:m?!!m.is_cash:false},
    {k:'is_credit',label:'آجل (على حساب العميل)',type:'switch',value:m?!!m.is_credit:false},
    {k:'sort_order',label:'الترتيب',type:'number',value:m?num(m.sort_order):custMethods.length+1},
    {k:'is_active',label:'شغالة',type:'switch',value:m?m.is_active!==false:true}
  ],v=>{
    if(m&&m.id) dbUpdate('customer_payment_methods',m.id,v);
    else dbInsert('customer_payment_methods',Object.assign({id:uid(),tenant_id:t.id,branch_id:br.id,created_at:nowISO()},v));
    audit('settings','طريقة دفع عميل: '+v.name); render();
  });
  $('#cpm-add').onclick=()=>cpmForm(null);
  $$('[data-cpm-edit]',el).forEach(b=>b.onclick=()=>cpmForm(byId('customer_payment_methods',b.dataset.cpmEdit)));
  $$('[data-cpm-on]',el).forEach(sw=>sw.onchange=()=>{ dbUpdate('customer_payment_methods',sw.dataset.cpmOn,{is_active:sw.checked}); render(); });
  $$('[data-cpm-del]',el).forEach(b=>b.onclick=()=>{
    const m=byId('customer_payment_methods',b.dataset.cpmDel); if(!m) return;
    const used=DB.payments.some(p=>effectivePayMethod(p)===m.code);
    if(used) confirmBox('طريقة «'+m.name+'» مستخدمة في دفعات قبل كده، فحذفها هيوقفها بس عشان التقارير ما تبوظش. نوقفها؟',()=>{
      dbUpdate('customer_payment_methods',m.id,{is_active:false}); toast('اتوقفت طريقة الدفع ⏸️'); render();
    },'أيوه، إيقاف');
    else confirmBox('تحذف طريقة دفع «'+m.name+'»؟',()=>{ dbDelete('customer_payment_methods',m.id); render(); });
  });
  const spmForm=m=>formModal(m?'تعديل طريقة دفع مورد':'طريقة دفع مورد جديدة',[
    {k:'name',label:'الاسم',value:m?m.name:'',required:true,placeholder:'مثال: نقدي / تحويل بنكي / شيك'},
    {k:'code',label:'الكود (إنجليزي)',value:m?m.code:'',ltr:true,placeholder:'cash / bank_transfer / cheque'},
    {k:'sort_order',label:'الترتيب',type:'number',value:m?num(m.sort_order):supMethods.length+1},
    {k:'is_active',label:'شغالة',type:'switch',value:m?m.is_active!==false:true}
  ],v=>{
    v.code=(v.code||v.name).trim().toLowerCase().replace(/\s+/g,'_');
    if(m&&m.id) dbUpdate('supplier_payment_methods',m.id,v);
    else dbInsert('supplier_payment_methods',Object.assign({id:uid(),tenant_id:t.id,branch_id:br.id,created_at:nowISO()},v));
    audit('settings','طريقة دفع مورد: '+v.name); render();
  });
  $('#spm-add').onclick=()=>spmForm(null);
  $$('[data-spm-edit]',el).forEach(b=>b.onclick=()=>spmForm(byId('supplier_payment_methods',b.dataset.spmEdit)));
  $$('[data-spm-on]',el).forEach(sw=>sw.onchange=()=>{ dbUpdate('supplier_payment_methods',sw.dataset.spmOn,{is_active:sw.checked}); render(); });
  $$('[data-spm-del]',el).forEach(b=>b.onclick=()=>{
    const m=byId('supplier_payment_methods',b.dataset.spmDel); if(!m) return;
    const used=(DB.supplier_payments||[]).some(p=>p.method_id===m.id);
    if(used) confirmBox('طريقة «'+m.name+'» مستخدمة في مدفوعات موردين قبل كده، فحذفها هيوقفها بس. نوقفها؟',()=>{
      dbUpdate('supplier_payment_methods',m.id,{is_active:false}); toast('اتوقفت طريقة الدفع ⏸️'); render();
    },'أيوه، إيقاف');
    else confirmBox('تحذف طريقة دفع مورد «'+m.name+'»؟',()=>{ dbDelete('supplier_payment_methods',m.id); render(); });
  });
  $('#set-save-payinfo').onclick=()=>{
    saveSettings({instapay:$('#set-instapay').value.trim(),wallet_number:$('#set-wallet').value.trim(),instapay_enabled:$('#set-instapay-on').checked,wallet_enabled:$('#set-wallet-on').checked});
    audit('settings','تعديل بيانات استقبال الدفع'); toast('اتحفظت بيانات الدفع ✅'); render();
  };
  $('#coupon-add').onclick=()=>formModal('كود خصم جديد',[
    {k:'code',label:'الكود',required:true,ltr:true,placeholder:'RAMADAN20'},
    {k:'discount_type',label:'نوع الخصم',type:'select',options:[{v:'percent',l:'نسبة %'},{v:'fixed',l:'مبلغ ثابت (ج.م)'},{v:'free_delivery',l:'توصيل مجاني'}]},
    {k:'value',label:'قيمة الخصم',type:'number',step:'0.01',required:true},
    {k:'min_order',label:'الحد الأدنى للطلب (ج.م)',type:'number',step:'0.01',value:0},
    {k:'ch_online',label:'🌐 يشتغل أون لاين',type:'switch',value:true},
    {k:'ch_pos',label:'🧾 يشتغل في الكاشير',type:'switch',value:true},
    {k:'ch_phone',label:'📞 يشتغل تليفون المحل',type:'switch',value:true},
    {k:'ch_whatsapp',label:'💬 يشتغل واتساب',type:'switch',value:true},
    {k:'ch_talabat',label:'📡 يشتغل طلبات',type:'switch',value:true},
    {k:'ch_qr',label:'🪑 يشتغل QR طاولة',type:'switch',value:true},
    {k:'is_active',label:'شغال',type:'switch',value:true}
  ],v=>{
    v.channels=COUPON_CHANNELS.map(x=>x[0]).filter(k=>v['ch_'+k]).join(',');
    COUPON_CHANNELS.forEach(x=>delete v['ch_'+x[0]]);
    if(!v.channels){ toast('اختار قناة واحدة على الأقل يشتغل عليها الكوبون',true); return false; }
    dbInsert('coupons',Object.assign({id:uid(),tenant_id:t.id},v,{code:v.code.toUpperCase()})); render();
  });
  $$('[data-coupon-on]',el).forEach(sw=>sw.onchange=()=>{ dbUpdate('coupons',sw.dataset.couponOn,{is_active:sw.checked}); render(); });
  $$('[data-coupon-del]',el).forEach(b=>b.onclick=()=>{ dbDelete('coupons',b.dataset.couponDel); render(); });
  /* --- المزامنة والنسخ الاحتياطي --- */
  $('#set-sound').onchange=e=>setSoundMuted(!e.target.checked);
  $('#set-sync-now').onclick=async ev=>{
    const btn=ev.currentTarget; btn.disabled=true; btn.textContent='بنزامن…';
    const r=await processOutbox(); backgroundRefresh();
    btn.disabled=false; btn.textContent='🔄 مزامنة دلوقتي وتحديث من السيرفر';
    if(r.demo) toast('السيستم شغال محلي دلوقتي — مافيش اتصال بالسيرفر', true);
    else if(r.left) toast('اتزامن '+r.sent+' ولسه مستني '+r.left+' — دوس على السحابة تشوفهم', true);
    else toast('اتزامن كله ✅ ('+r.sent+' عملية)');
    render();
  };
  $('#set-backup').onclick=()=>downloadText('restaurant-backup-'+todayStr()+'.json',
    JSON.stringify({version:VERSION,exported_at:nowISO(),db:DB},null,2));
  $('#set-export-csv').onclick=()=>{
    const rows=[['رقم الطلب','التاريخ','النوع','القناة','الحالة','العميل','الموبايل','الإجمالي','المدفوع','رسوم التوصيل']];
    DB.orders.slice().sort((a,b)=>new Date(a.created_at)-new Date(b.created_at)).forEach(o=>
      rows.push([o.order_number,dateOf(o.created_at)+' '+timeOf(o.created_at),L.type[o.order_type]||o.order_type,
        channelLabelOf(o),L.status[o.status]||o.status,o.customer_name||'',o.customer_phone||'',
        num(o.total),num(o.paid),num(o.delivery_fee)]));
    downloadCSV('orders-'+todayStr()+'.csv',rows);
  };
  $('#set-restore').onchange=e=>{
    const f=e.target.files&&e.target.files[0]; if(!f) return;
    const reader=new FileReader();
    reader.onload=()=>{
      let parsed=null;
      try{ parsed=JSON.parse(String(reader.result||'')); }catch(err){}
      const db=parsed&&(parsed.db||parsed);
      if(!db||!Array.isArray(db.tenants)||!Array.isArray(db.orders)){
        toast('الملف ده مش نسخة احتياطية صحيحة من السيستم',true); return;
      }
      confirmBox('هتستبدل البيانات المحلية على الجهاز ده بالنسخة اللي اخترتها ('+(parsed.exported_at?dateOf(parsed.exported_at):'بدون تاريخ')+'). السيرفر مش هيتمسح، والتحديث الجاي من السيرفر ممكن يرجع بياناته. متأكد؟',()=>{
        DB=normalizeDB(db); TABLES.forEach(x=>{ if(!Array.isArray(DB[x])) DB[x]=[]; });
        cacheDB(); resetCart(); audit('restore','استعادة نسخة احتياطية محلية');
        toast('اتستعادت النسخة الاحتياطية 💾'); render();
      },'أيوه، استعادة');
    };
    reader.readAsText(f);
  };
  const resetBtn=$('#reset-demo');
  if(resetBtn) resetBtn.onclick=()=>confirmBox('هتمسح كل البيانات التجريبية المحلية وتبدأ من الصفر. متأكد؟',()=>{
    localStorage.removeItem(CACHE_KEY); DB=seedDB(); cacheDB(); resetCart(); render(); toast('رجعنا للبيانات التجريبية الأصلية');
  });
  /* --- الديليفري والاون لاين --- */
  $('#set-copy-link').onclick=()=>{
    const inp=$('#set-order-link'); inp.select();
    if(navigator.clipboard&&navigator.clipboard.writeText)
      navigator.clipboard.writeText(link).then(()=>toast('اتنسخ لينك المتجر 📋')).catch(()=>toast('انسخ اللينك يدويًا من الخانة',true));
    else { try{ document.execCommand('copy'); toast('اتنسخ لينك المتجر 📋'); }catch(err){ toast('انسخ اللينك يدويًا من الخانة',true); } }
  };
  $('#set-save-online').onclick=()=>{
    saveSettings({online_enabled:$('#set-online').checked,whatsapp:$('#set-wa').value.trim()});
    setAppSetting('busy_mode',$('#set-busy').checked?'1':'0');
    setAppSetting('prep_minutes',num($('#set-prep').value)||25);
    setAppSetting('busy_extra_minutes',num($('#set-busy-extra').value)||0);
    audit('settings','تعديل إعدادات الديليفري والأونلاين'); toast('اتحفظت إعدادات الديليفري والأونلاين 🌐'); render();
  };
  const pauseFor=mins=>()=>{ setAppSetting('online_paused_until',new Date(Date.now()+mins*60000).toISOString());
    audit('settings','إيقاف مؤقت للأونلاين '+mins+' دقيقة'); toast('اتوقف الأونلاين '+mins+' دقيقة ⏸️'); render(); };
  const p30=$('#set-pause30'), p60=$('#set-pause60'), res=$('#set-resume');
  if(p30) p30.onclick=pauseFor(30);
  if(p60) p60.onclick=pauseFor(60);
  if(res) res.onclick=()=>{ setAppSetting('online_paused_until',''); toast('رجع استقبال الأونلاين ▶️'); render(); };
  $('#set-go-zones').onclick=()=>{ subtabMemory.delivery='zones'; route='delivery'; render(); };
  $('#set-go-drivers').onclick=()=>{ subtabMemory.delivery='drivers'; route='delivery'; render(); };
  $$('[data-integ-on]',el).forEach(sw=>sw.onchange=()=>{
    integSave(sw.dataset.integOn,{is_enabled:sw.checked,status:sw.checked?'enabled':'disabled'});
    audit('integration','تكامل '+sw.dataset.integOn+(sw.checked?' اتفعّل':' اتوقف'));
    toast(sw.checked?'اتفعّل التكامل 🔌':'اتوقف التكامل'); render();
  });
  $$('[data-integ-edit]',el).forEach(b=>b.onclick=()=>{
    const prov=b.dataset.integEdit, it=integOf(prov), ist=(it&&it.settings)||{};
    const names={talabat:'طلبات Talabat',elmenus:'المنيوز elmenus',whatsapp_business:'WhatsApp Business'};
    formModal('إعدادات '+names[prov],[
      {k:'ref_id',label:prov==='whatsapp_business'?'رقم الواتساب المعروض':'رقم/كود المطعم عندهم',
       value:ist.restaurant_id||ist.display_number||'',ltr:true},
      {k:'auto_accept',label:'قبول الطلبات تلقائيًا',type:'switch',value:!!ist.auto_accept},
      {k:'is_enabled',label:'التكامل مفعّل',type:'switch',value:!!(it&&it.is_enabled)}
    ],v=>{
      integSave(prov,{settings:Object.assign({},ist,{restaurant_id:v.ref_id,display_number:v.ref_id,auto_accept:v.auto_accept}),
        is_enabled:v.is_enabled,status:v.is_enabled?'enabled':'configured'});
      audit('integration','إعدادات تكامل '+prov); toast('اتحفظت إعدادات '+names[prov]+' 🔌'); render();
    });
  });
  /* --- ارقام سرية --- */
  $$('[data-pin-set]',el).forEach(b=>b.onclick=()=>{
    const u=byId('app_users',b.dataset.pinSet);
    formModal('تعيين PIN — '+u.full_name,[
      {k:'pin',label:'PIN جديد (4 أرقام على الأقل)',value:u.pin||'',ltr:true,required:true}
    ],v=>{
      if(String(v.pin).trim().length<4){ toast('الـ PIN لازم 4 أرقام على الأقل',true); return false; }
      dbUpdate('app_users',u.id,{pin:String(v.pin).trim()});
      audit('settings','تعيين PIN للمستخدم '+u.full_name); toast('اتعين PIN جديد لـ '+u.full_name+' 🔐'); render();
    });
  });
  $('#pin-user-add').onclick=()=>formModal('مستخدم جديد',[
    {k:'full_name',label:'الاسم الكامل',required:true},
    {k:'username',label:'اسم المستخدم (للدخول)',required:true,ltr:true},
    {k:'password_demo',label:'كلمة السر',value:'1234',required:true},
    {k:'pin',label:'PIN سريع (4 أرقام)',value:'1234',ltr:true},
    {k:'role',label:'الدور',type:'select',value:'cashier',
     options:Object.entries(L.role).map(([k,v])=>({v:k,l:v}))},
    {k:'is_active',label:'شغال ويقدر يدخل',type:'switch',value:true}
  ],v=>{
    if(DB.app_users.some(x=>x.username===v.username)){ toast('اسم المستخدم ده مستخدم قبل كده',true); return false; }
    dbInsert('app_users',Object.assign({id:uid(),tenant_id:t.id,branch_id:br.id},v));
    audit('settings','إضافة مستخدم '+v.full_name); render();
  });
  $('#auth-login').onclick=async()=>{
    const email=$('#auth-email').value.trim(), pass=$('#auth-pass').value;
    if(!email||!pass){ toast('اكتب الإيميل وكلمة السر',true); return; }
    try{
      await supabaseAuthLogin(email,pass);
      toast('الدخول الحقيقي نجح 🔐 — البيانات هتيجي بصلاحيات حسابك');
      audit('auth','دخول حقيقي Supabase Auth: '+email);
      await loadData(); render();
    }catch(e){ toast('الدخول الحقيقي فشل — اتأكد إن حساب Auth معمول في Supabase',true); }
  };
  const authOut=$('#auth-logout');
  if(authOut) authOut.onclick=async()=>{ supabaseAuthLogout(); toast('خرجت من الدخول الحقيقي'); await loadData(); render(); };
  /* --- الترقيم --- */
  $('#num-save').onclick=()=>{
    setAppSetting('machine_no',$('#num-machine').value.trim()||'1');
    setAppSetting('po_start',Math.max(1,num($('#num-po-start').value)||1));
    setAppSetting('po_prefix',$('#num-po-prefix').value.trim());
    NUMBERING.forEach(n=>{
      const pre=($('#num-'+n[0]+'-prefix')||{}).value, st=($('#num-'+n[0]+'-start')||{}).value;
      if(pre!=null) setAppSetting('num_'+n[0]+'_prefix',String(pre).trim());
      if(st!=null) setAppSetting('num_'+n[0]+'_start',Math.max(1,num(st)||1));
      const c=counterRow(n[0]);
      if(c) dbUpdate('numbering_counters',c.id,{prefix:String(pre||'').trim(),start_number:Math.max(1,num(st)||1)});
    });
    audit('settings','تعديل الترقيم لكل الأنواع'); toast('اتحفظ الترقيم 🔢'); render();
  };
  /* --- الفروع --- */
  const branchForm=b=>formModal(b?'تعديل فرع':'فرع جديد',[
    {k:'name',label:'اسم الفرع',value:b?b.name:'',required:true,placeholder:'مثال: فرع مدينة نصر'},
    {k:'address',label:'العنوان',value:b?b.address:'',full:true},
    {k:'phone',label:'التليفون',value:b?b.phone:'',ltr:true},
    {k:'whatsapp',label:'واتساب الفرع',value:b?b.whatsapp:'',ltr:true},
    {k:'is_active',label:'الفرع شغال',type:'switch',value:b?b.is_active!==false:true}
  ],v=>{
    if(b) dbUpdate('branches',b.id,v);
    else{
      const nb=dbInsert('branches',Object.assign({id:uid(),tenant_id:t.id},v));
      dbInsert('dining_areas',{id:uid(),branch_id:nb.id,name:'الصالة الرئيسية'});
      toast('اتعمل الفرع 🏬 — بدّل ليه وضيف طاولاته ومناطق توصيله');
    }
    audit('branch',(b?'تعديل':'إضافة')+' فرع '+v.name); render();
  });
  $('#branch-add').onclick=()=>branchForm(null);
  $$('[data-branch-edit]',el).forEach(b=>b.onclick=()=>branchForm(byId('branches',b.dataset.branchEdit)));
  $$('[data-branch-go]',el).forEach(b=>b.onclick=()=>{ setBranch(b.dataset.branchGo); toast('بقيت شغال على فرع '+branch().name+' 🏬'); });
  /* --- اختصارات الاصناف --- */
  let quickSel=quickIds.filter(id=>byId('menu_items',id));
  const drawQuick=()=>{
    const rest=DB.menu_items.filter(i=>!quickSel.includes(i.id))
      .slice().sort((a,b)=>num(a.sort_order)-num(b.sort_order));
    $('#quick-list').innerHTML=
      (quickSel.length?'<h4 class="mb">⭐ السريعة بالترتيب ('+quickSel.length+')</h4>'+
        quickSel.map((id,i)=>{ const it=byId('menu_items',id); if(!it) return '';
          return '<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span><b>'+(i+1)+'.</b> '+esc(it.name)+' <span class="small muted">'+money(branchPrice(it))+'</span></span>' +
          '<span class="row"><button class="btn btn-sm" data-quick-up="'+i+'"'+(i===0?' disabled':'')+'>⬆️</button>' +
          '<button class="btn btn-sm" data-quick-down="'+i+'"'+(i===quickSel.length-1?' disabled':'')+'>⬇️</button>' +
          '<button class="btn btn-sm btn-ghost" data-quick-rm="'+i+'" style="color:var(--red)">شيل</button></span></div>'; }).join('')
        :'<p class="muted mb">لسه مافيش أصناف سريعة — ضيف من اللي تحت.</p>') +
      '<h4 class="mt mb">ضيف صنف سريع</h4>' +
      (rest.length?rest.map(i=>'<div class="spread" style="padding:7px 0;border-bottom:1px dashed var(--line)"><span>'+esc(i.name)+' <span class="small muted">'+money(branchPrice(i))+'</span></span>' +
        '<button class="btn btn-sm" data-quick-add="'+i.id+'">⭐ ضيف للسريعة</button></div>').join('')
        :'<p class="muted small">كل الأصناف بقت سريعة خلاص.</p>');
    $$('#quick-list [data-quick-add]').forEach(b=>b.onclick=()=>{ quickSel.push(b.dataset.quickAdd); drawQuick(); });
    $$('#quick-list [data-quick-rm]').forEach(b=>b.onclick=()=>{ quickSel.splice(+b.dataset.quickRm,1); drawQuick(); });
    $$('#quick-list [data-quick-up]').forEach(b=>b.onclick=()=>{ const i=+b.dataset.quickUp;
      [quickSel[i-1],quickSel[i]]=[quickSel[i],quickSel[i-1]]; drawQuick(); });
    $$('#quick-list [data-quick-down]').forEach(b=>b.onclick=()=>{ const i=+b.dataset.quickDown;
      [quickSel[i+1],quickSel[i]]=[quickSel[i],quickSel[i+1]]; drawQuick(); });
  };
  drawQuick();
  $('#quick-save').onclick=()=>{
    setAppSetting('quick_items',JSON.stringify(quickSel));
    audit('settings','تعديل الأصناف السريعة ('+quickSel.length+' صنف)');
    toast('اتحفظت الأصناف السريعة ⭐ هتظهر أول الكاشير'); render();
  };
}


/* ---------- التسويق والولاء: قنوات، كوبونات، بطاقات هدايا، نقاط ---------- */
function vMarketing(el){
  const isAdmin=session.role==='admin';
  const chans=(DB.order_channels||[]).slice().sort((a,b)=>num(a.sort_order)-num(b.sort_order));
  const gifts=(DB.gift_cards||[]).slice().sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0));
  const ledger=(DB.loyalty_ledger||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,15);
  const couponUsed=c=>Math.max((DB.coupon_redemptions||[]).filter(r=>r.coupon_id===c.id).length,num(c.used_count));
  el.innerHTML =
  '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));align-items:start">' +
  '<div class="card"><div class="spread mb"><h3>📡 قنوات الطلبات والعمولة</h3>' +
    (isAdmin?'<button class="btn btn-sm btn-primary" id="ch-add">+ قناة</button>':'')+'</div>' +
    (chans.length?chans.map(c=>{
      const links=(DB.order_channel_links||[]).filter(l=>l.channel_id===c.id);
      const comm=links.reduce((s,l)=>s+num(l.commission_amount),0);
      return '<div class="spread" style="padding:10px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(c.name)+'</b> ' +
        '<span class="badge '+(c.is_active!==false?'green':'gray')+'">'+(c.is_active!==false?'شغالة':'موقوفة')+'</span>' +
        '<br><span class="small muted">عمولة '+num(c.commission_rate)+'% · '+links.length+' طلب · عمولات '+money(comm)+'</span></span>' +
        (isAdmin?'<span class="row"><button class="btn btn-sm" data-ch-edit="'+c.id+'">تعديل</button>' +
        '<button class="btn btn-sm btn-ghost" data-ch-del="'+c.id+'" style="color:var(--red)">حذف</button></span>':'')+'</div>';
    }).join(''):'<p class="muted mb">مافيش قنوات خارجية لسه — ضيف طلبات والمنيوز عشان تتابع عمولتهم</p>') +
    (isAdmin&&!chans.length?'<button class="btn btn-block mt" id="ch-seed">إضافة القنوات الجاهزة (طلبات 20% · المنيوز 15% · واتساب 0%)</button>':'') +
    '<p class="small muted mt">طلب القناة بيتدخل يدوي من الكاشير: اختار القناة فوق، والعمولة بتتحسب وتظهر في التقارير صافي بعد العمولة.</p></div>' +

  '<div class="card"><div class="spread mb"><h3>🏷️ أكواد الخصم</h3>' +
    (isAdmin?'<button class="btn btn-sm btn-primary" id="cp-add">+ كود</button>':'')+'</div>' +
    (DB.coupons.length?DB.coupons.map(c=>'<div class="spread" style="padding:10px 0;border-bottom:1px dashed var(--line)"><span>' +
      '<b dir="ltr">'+esc(c.code)+'</b> <span class="badge '+(c.is_active!==false?'green':'gray')+'">'+(c.is_active!==false?'شغال':'موقوف')+'</span>' +
      '<br><span class="small muted">'+(c.discount_type==='percent'?'خصم '+num(c.value)+'%':c.discount_type==='free_delivery'?'توصيل مجاني':'خصم '+money(c.value)) +
      ' · من '+money(c.min_order)+' · '+couponChannelLabel(c)+' · اتستخدم '+couponUsed(c)+(num(c.max_uses)?' / '+num(c.max_uses):'')+
      (c.ends_at?' · لحد '+dateOf(c.ends_at):'')+'</span></span>' +
      (isAdmin?'<span class="row"><button class="btn btn-sm" data-cp-edit="'+c.id+'">تعديل</button>' +
      '<button class="btn btn-sm btn-ghost" data-cp-del="'+c.id+'" style="color:var(--red)">حذف</button></span>':'')+'</div>').join('')
      :'<p class="muted">مافيش أكواد خصم</p>') + '</div>' +

  '<div class="card"><div class="spread mb"><h3>🎁 بطاقات الهدايا</h3>' +
    '<button class="btn btn-sm btn-primary" id="gift-add">+ بيع بطاقة</button></div>' +
    (gifts.length?gifts.map(g=>'<div class="spread" style="padding:10px 0;border-bottom:1px dashed var(--line)"><span>' +
      '<b dir="ltr">'+esc(g.code)+'</b> <span class="badge '+(g.status==='active'?'green':g.status==='used'?'gray':'red')+'">'+
      ({active:'شغالة',used:'خلصت',disabled:'موقوفة'}[g.status]||g.status)+'</span>' +
      '<br><span class="small muted">'+esc(g.customer_name||'')+' · أصلها '+money(g.initial_balance)+'</span></span>' +
      '<span class="row"><b class="money">'+money(g.balance)+'</b>' +
      (isAdmin&&g.status==='active'?'<button class="btn btn-sm btn-ghost" data-gift-off="'+g.id+'" style="color:var(--red)">إيقاف</button>':'') +
      '</span></div>').join(''):'<p class="muted">مافيش بطاقات هدايا</p>') +
    '<p class="small muted mt">العميل يدفع بالبطاقة من شاشة الدفع بإدخال الكود، والرصيد بيقل تلقائيًا.</p></div>' +

  '<div class="card"><h3 class="mb">⭐ نقاط الولاء</h3>' +
    '<div class="tot-row"><span>الكسب</span><b>نقطة لكل '+loyaltyDivisor()+' ج.م من قيمة الطلب</b></div>' +
    '<div class="tot-row"><span>قيمة النقطة عند الاستبدال</span><b class="money">'+money(loyaltyPointValue())+'</b></div>' +
    (isAdmin?'<div class="form-grid mt"><div><label>جنيه لكل نقطة كسب</label><input id="loy-div" type="number" min="1" step="1" value="'+loyaltyDivisor()+'"></div>' +
      '<div><label>قيمة النقطة (ج.م)</label><input id="loy-val" type="number" min="0" step="0.01" value="'+loyaltyPointValue()+'"></div></div>' +
      '<button class="btn btn-primary btn-block mt" id="loy-save">حفظ إعدادات الولاء</button>' +
      '<button class="btn btn-block mt" id="loy-adjust">تعديل نقاط عميل يدويًا</button>':'') +
    '<h4 class="mt mb">آخر حركات النقاط</h4>' +
    (ledger.length?ledger.map(l=>{ const c=byId('customers',l.customer_id);
      return '<div class="spread" style="padding:7px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(c?c.name:'عميل')+'</b> ' +
      '<span class="small muted">'+esc(l.note||'')+'</span></span><b style="color:'+(num(l.points)<0?'var(--red)':'var(--green)')+'">' +
      (num(l.points)>0?'+':'')+num(l.points)+' نقطة</b></div>'; }).join(''):'<p class="muted">مافيش حركات نقاط لسه</p>') +
  '</div></div>';


  /* ---- دفعة .11: عروض، كومبو، تقييمات، حملات واتساب ---- */
  const offers=(DB.offers||[]).slice().sort((a,b)=>num(a.sort_order)-num(b.sort_order));
  const combos=(DB.combos||[]).slice().sort((a,b)=>num(a.sort_order)-num(b.sort_order));
  const reviews=(DB.customer_reviews||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  const campaigns=(DB.whatsapp_campaigns||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  const avgRating=reviews.length?r2(reviews.reduce((x,r)=>x+num(r.rating),0)/reviews.length):0;
  el.innerHTML +=
  '<div class="grid mt" style="grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));align-items:start">' +
  '<div class="card"><div class="spread mb"><h3>🎁 العروض</h3>' +
    (isAdmin?'<button class="btn btn-sm btn-primary" id="offer-add">+ عرض</button>':'')+'</div>' +
    (offers.length?offers.map(o=>'<div class="spread" style="padding:10px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(o.name)+'</b> ' +
      '<span class="badge '+(offerActiveNow(o)?'green':'gray')+'">'+(offerActiveNow(o)?'شغال دلوقتي':'مش شغال دلوقتي')+'</span>' +
      '<br><span class="small muted">'+esc(o.description||'')+(num(o.min_order)?' · من '+money(o.min_order):'')+
      (o.start_time?' · '+esc(String(o.start_time).slice(0,5))+'–'+esc(String(o.end_time||'').slice(0,5)):'')+'</span></span>' +
      (isAdmin?'<span class="row"><span class="switch"><input type="checkbox" data-offer-on="'+o.id+'"'+(o.is_active!==false?' checked':'')+'><span class="tr"></span></span>' +
      '<button class="btn btn-sm" data-offer-edit="'+o.id+'">تعديل</button>' +
      '<button class="btn btn-sm btn-ghost" data-offer-del="'+o.id+'" style="color:var(--red)">حذف</button></span>':'')+'</div>').join('')
      :'<p class="muted">مافيش عروض لسه</p>') +
    '<p class="small muted mt">العرض الشغال بيتطبق تلقائيًا في سلة الكاشير وصفحة العميل، وأحسن عرض بس هو اللي بيتحسب.</p></div>' +
  '<div class="card"><div class="spread mb"><h3>🍱 الكومبو</h3>' +
    (isAdmin?'<button class="btn btn-sm btn-primary" id="combo-add">+ كومبو</button>':'')+'</div>' +
    (combos.length?combos.map(c=>'<div class="spread" style="padding:10px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(c.name)+'</b> ' +
      '<span class="badge '+(c.is_active!==false?'green':'gray')+'">'+(c.is_active!==false?'شغال':'موقوف')+'</span>' +
      '<br><span class="small muted">'+esc(comboContents(c)||c.description||'')+'</span></span>' +
      '<span class="row"><b class="money">'+money(c.price)+'</b>' +
      (isAdmin?'<button class="btn btn-sm" data-combo-edit="'+c.id+'">تعديل</button>' +
      '<button class="btn btn-sm btn-ghost" data-combo-del="'+c.id+'" style="color:var(--red)">حذف</button>':'')+'</span></div>').join('')
      :'<p class="muted">مافيش كومبو لسه</p>') +
    '<p class="small muted mt">الكومبو بيظهر في الكاشير تحت «عروض وكومبو» وبيخصم مكونات أصنافه من المخزون.</p></div>' +
  '<div class="card"><div class="spread mb"><h3>⭐ تقييمات العملاء</h3><span class="badge orange">متوسط '+avgRating+' / 5 · '+reviews.length+' تقييم</span></div>' +
    (reviews.length?reviews.slice(0,10).map(r=>'<div style="padding:10px 0;border-bottom:1px dashed var(--line)">' +
      '<div class="spread"><b>'+esc(r.customer_name||'عميل')+'</b><span>'+'⭐'.repeat(Math.max(1,Math.min(5,num(r.rating))))+'</span></div>' +
      '<div class="small" style="margin:5px 0">'+esc(r.comment||'')+'</div>' +
      '<div class="row"><span class="badge '+(r.status==='approved'?'green':r.status==='hidden'?'red':'amber')+'">'+
        ({approved:'معتمد',pending:'بانتظار الاعتماد',hidden:'مخفي'}[r.status]||r.status)+'</span>' +
      '<span class="small muted">'+dateOf(r.created_at)+'</span>' +
      (isAdmin&&r.status!=='approved'?'<button class="btn btn-sm btn-green" data-rev-ok="'+r.id+'">اعتماد</button>':'') +
      (isAdmin&&r.status!=='hidden'?'<button class="btn btn-sm btn-ghost" data-rev-hide="'+r.id+'" style="color:var(--red)">إخفاء</button>':'') +
      (isAdmin?'<button class="btn btn-sm" data-rev-reply="'+r.id+'">رد</button>':'')+'</div>' +
      (r.reply?'<div class="small mt" style="color:var(--green)">💬 ردنا: '+esc(r.reply)+'</div>':'')+'</div>').join('')
      :'<p class="muted">مافيش تقييمات لسه — العميل بيقيّم بعد الطلب من صفحة الطلب</p>') + '</div>' +
  '<div class="card"><div class="spread mb"><h3>💬 حملات واتساب</h3>' +
    (isAdmin?'<button class="btn btn-sm btn-primary" id="camp-add">+ حملة</button>':'')+'</div>' +
    (campaigns.length?campaigns.map(c=>{
      const recips=(DB.campaign_recipients||[]).filter(x=>x.campaign_id===c.id);
      return '<div style="padding:10px 0;border-bottom:1px dashed var(--line)"><div class="spread"><b>'+esc(c.name)+'</b>' +
      '<span class="badge '+(c.status==='sent'?'green':c.status==='draft'?'gray':'amber')+'">'+
        ({draft:'مسودة',queued:'في الانتظار',sending:'بيتبعت',sent:'اتبعت',failed:'فشل'}[c.status]||c.status)+'</span></div>' +
      '<div class="small muted" style="margin:6px 0">'+esc(c.message||'')+'</div>' +
      '<div class="row"><span class="small muted">'+recips.length+' عميل · اتبعت '+num(c.sent_count)+'</span>' +
      (isAdmin?'<button class="btn btn-sm btn-green" data-camp-send="'+c.id+'">إرسال روابط واتساب</button>' +
      '<button class="btn btn-sm btn-ghost" data-camp-del="'+c.id+'" style="color:var(--red)">حذف</button>':'')+'</div></div>';
    }).join(''):'<p class="muted">مافيش حملات لسه</p>') +
    '<p class="small muted mt">الإرسال الجماعي التلقائي محتاج WhatsApp Business API (من الإعدادات → التكاملات). لحد ما يتربط، زر الإرسال بيجهز روابط واتساب لكل عميل وتدوس إرسال بنفسك.</p></div>' +
  '</div>';
  const offerForm=o=>formModal(o?'تعديل عرض':'عرض جديد',[
    {k:'name',label:'اسم العرض',value:o?o.name:'',required:true,placeholder:'مثال: خصم 20% على المشويات'},
    {k:'description',label:'وصف العرض للعميل',value:o?o.description:'',full:true},
    {k:'discount_type',label:'نوع العرض',type:'select',value:o?o.discount_type:'percent',
      options:[{v:'percent',l:'خصم نسبة %'},{v:'fixed',l:'خصم مبلغ ثابت'},{v:'free_delivery',l:'توصيل مجاني'},{v:'buy_x_get_y',l:'اشتري وخد صنف مجانًا'}]},
    {k:'value',label:'قيمة الخصم (% أو ج.م)',type:'number',step:'0.01',value:o?o.value:10},
    {k:'min_order',label:'الحد الأدنى للطلب (ج.م)',type:'number',step:'0.01',value:o?o.min_order:0},
    {k:'category_id',label:'التصنيف اللي عليه العرض (للنسبة/اشتري وخد)',type:'select',
      value:o?((DB.offer_items||[]).find(r=>r.offer_id===o.id&&!r.is_free)||{}).category_id:'',
      options:optsOf(DB.categories,c=>c.name,'— كل المنيو —')},
    {k:'free_item_id',label:'الصنف المجاني (لاشتري وخد بس)',type:'select',
      value:o?((DB.offer_items||[]).find(r=>r.offer_id===o.id&&r.is_free)||{}).item_id:'',
      options:optsOf(DB.menu_items,i=>i.name,'— بدون —')},
    {k:'start_time',label:'من الساعة (اختياري)',type:'time',value:o&&o.start_time?String(o.start_time).slice(0,5):''},
    {k:'end_time',label:'لحد الساعة (اختياري)',type:'time',value:o&&o.end_time?String(o.end_time).slice(0,5):''},
    {k:'is_active',label:'شغال',type:'switch',value:o?o.is_active!==false:true}
  ],v=>{
    const row={name:v.name,description:v.description,discount_type:v.discount_type,value:v.value,
      min_order:v.min_order,start_time:v.start_time||null,end_time:v.end_time||null,is_active:v.is_active};
    let offer=o;
    if(o) dbUpdate('offers',o.id,row);
    else offer=dbInsert('offers',Object.assign({id:uid(),tenant_id:tenant().id,branch_id:branch().id,
      sort_order:offers.length+1,created_at:nowISO()},row));
    (DB.offer_items||[]).filter(r=>r.offer_id===offer.id).forEach(r=>dbDelete('offer_items',r.id));
    if(v.category_id) dbInsert('offer_items',{id:uid(),offer_id:offer.id,item_id:null,category_id:v.category_id,qty_required:1,is_free:false});
    if(v.discount_type==='buy_x_get_y'&&v.free_item_id)
      dbInsert('offer_items',{id:uid(),offer_id:offer.id,item_id:v.free_item_id,category_id:null,qty_required:1,is_free:true});
    audit('offer',(o?'تعديل':'إضافة')+' عرض '+v.name); render();
  });
  const offerAdd=$('#offer-add'); if(offerAdd) offerAdd.onclick=()=>offerForm(null);
  $$('[data-offer-edit]',el).forEach(b=>b.onclick=()=>offerForm(byId('offers',b.dataset.offerEdit)));
  $$('[data-offer-on]',el).forEach(sw=>sw.onchange=()=>{ dbUpdate('offers',sw.dataset.offerOn,{is_active:sw.checked}); render(); });
  $$('[data-offer-del]',el).forEach(b=>b.onclick=()=>{
    const o=byId('offers',b.dataset.offerDel);
    confirmBox('تحذف عرض «'+o.name+'»؟',()=>{ dbDelete('offers',o.id); render(); });
  });
  const comboForm=c=>formModal(c?'تعديل كومبو':'كومبو جديد',[
    {k:'name',label:'اسم الكومبو',value:c?c.name:'',required:true,placeholder:'مثال: كومبو عائلي'},
    {k:'description',label:'وصف قصير',value:c?c.description:'',full:true},
    {k:'price',label:'سعر الكومبو (ج.م)',type:'number',step:'0.01',min:0,value:c?c.price:'',required:true},
    {k:'station',label:'محطة المطبخ',type:'select',value:c?c.station:'grill',
      options:(DB.kitchen_stations.length?DB.kitchen_stations.map(x=>({v:x.code,l:x.name})):[{v:'grill',l:'المشويات'}])},
    {k:'items_text',label:'الأصناف — كل سطر: اسم الصنف = الكمية',type:'textarea',full:true,
      value:c?(DB.combo_items||[]).filter(x=>x.combo_id===c.id).map(x=>itemName(x.item_id)+' = '+num(x.qty)).join('\n'):'',
      placeholder:'برجر سفرة كلاسيك = 1\nبطاطس محمرة = 1'},
    {k:'is_active',label:'شغال',type:'switch',value:c?c.is_active!==false:true}
  ],v=>{
    const parsed=String(v.items_text||'').split('\n').map(x=>x.trim()).filter(Boolean).map(line=>{
      const parts=line.split('=');
      const item=DB.menu_items.find(i=>i.name===(parts[0]||'').trim());
      return item?{item_id:item.id,qty:Math.max(1,num(parts[1])||1)}:null;
    }).filter(Boolean);
    if(!parsed.length){ toast('اكتب صنف واحد على الأقل باسمه بالظبط زي المنيو',true); return false; }
    const row={name:v.name,description:v.description,price:v.price,station:v.station,is_active:v.is_active};
    let combo=c;
    if(c) dbUpdate('combos',c.id,row);
    else combo=dbInsert('combos',Object.assign({id:uid(),tenant_id:tenant().id,branch_id:branch().id,
      sort_order:combos.length+1,created_at:nowISO()},row));
    (DB.combo_items||[]).filter(x=>x.combo_id===combo.id).forEach(x=>dbDelete('combo_items',x.id));
    parsed.forEach(x=>dbInsert('combo_items',{id:uid(),combo_id:combo.id,item_id:x.item_id,variant_name:'',qty:x.qty,price_delta:0}));
    audit('combo',(c?'تعديل':'إضافة')+' كومبو '+v.name); render();
  });
  const comboAdd=$('#combo-add'); if(comboAdd) comboAdd.onclick=()=>comboForm(null);
  $$('[data-combo-edit]',el).forEach(b=>b.onclick=()=>comboForm(byId('combos',b.dataset.comboEdit)));
  $$('[data-combo-del]',el).forEach(b=>b.onclick=()=>{
    const c=byId('combos',b.dataset.comboDel);
    confirmBox('تحذف كومبو «'+c.name+'»؟',()=>{ dbDelete('combos',c.id); render(); });
  });
  $$('[data-rev-ok]',el).forEach(b=>b.onclick=()=>{ dbUpdate('customer_reviews',b.dataset.revOk,{status:'approved'}); render(); });
  $$('[data-rev-hide]',el).forEach(b=>b.onclick=()=>{ dbUpdate('customer_reviews',b.dataset.revHide,{status:'hidden'}); render(); });
  $$('[data-rev-reply]',el).forEach(b=>b.onclick=()=>{
    const r=byId('customer_reviews',b.dataset.revReply);
    formModal('رد على تقييم '+r.customer_name,[{k:'reply',label:'الرد',type:'textarea',value:r.reply||'',full:true}],
      v=>{ dbUpdate('customer_reviews',r.id,{reply:v.reply}); render(); });
  });
  const campAdd=$('#camp-add');
  if(campAdd) campAdd.onclick=()=>formModal('حملة واتساب جديدة',[
    {k:'name',label:'اسم الحملة',required:true,placeholder:'مثال: عرض نهاية الأسبوع'},
    {k:'message',label:'نص الرسالة — {name} لاسم العميل و {link} لرابط الطلب',type:'textarea',full:true,required:true,
      value:'أهلًا {name} 👋 عندنا عرض جديد في '+(tenant().name||'المطعم')+'. اطلب من هنا: {link}'},
    {k:'audience',label:'الجمهور',type:'select',options:[{v:'all',l:'كل العملاء'},{v:'loyal',l:'عملاء النقاط العالية (100+)'},{v:'inactive',l:'عملاء ما طلبوش من فترة'}]}
  ],v=>{
    let list=DB.customers.filter(c=>c.phone);
    if(v.audience==='loyal') list=list.filter(c=>num(c.loyalty_points)>=100);
    if(v.audience==='inactive') list=list.filter(c=>!DB.orders.some(o=>o.customer_phone===c.phone && Date.now()-new Date(o.created_at).getTime()<14*86400000));
    const camp=dbInsert('whatsapp_campaigns',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,name:v.name,
      message:v.message,audience:v.audience,status:'draft',scheduled_at:null,sent_count:0,
      created_by:session.user_id,created_at:nowISO()});
    list.forEach(c=>dbInsert('campaign_recipients',{id:uid(),campaign_id:camp.id,customer_id:c.id,
      phone:c.phone,status:'queued',sent_at:null,error:''}));
    audit('campaign','حملة واتساب '+v.name+' لـ '+list.length+' عميل');
    toast('اتعملت الحملة لـ '+list.length+' عميل 💬'); render();
  });
  $$('[data-camp-del]',el).forEach(b=>b.onclick=()=>{
    const c=byId('whatsapp_campaigns',b.dataset.campDel);
    confirmBox('تحذف حملة «'+c.name+'»؟',()=>{ dbDelete('whatsapp_campaigns',c.id); render(); });
  });
  $$('[data-camp-send]',el).forEach(b=>b.onclick=()=>{
    const c=byId('whatsapp_campaigns',b.dataset.campSend);
    const recips=(DB.campaign_recipients||[]).filter(x=>x.campaign_id===c.id);
    const link=location.origin+location.pathname.replace(/[^/]*$/,'')+'order/';
    openModal('💬 إرسال حملة: '+c.name,
      '<p class="small muted mb">دوس على كل عميل عشان تفتح واتساب بالرسالة جاهزة، وبعدين علّمه «اتبعت». الإرسال التلقائي الجماعي محتاج WhatsApp Business API.</p>' +
      (recips.length?recips.map(r=>{
        const cust=byId('customers',r.customer_id);
        const msg=String(c.message||'').replace('{name}',cust?cust.name:'').replace('{link}',link);
        return '<div class="spread" style="padding:9px 0;border-bottom:1px dashed var(--line)"><span><b>'+esc(cust?cust.name:r.phone)+'</b> ' +
          '<span class="badge '+(r.status==='sent'?'green':'gray')+'">'+(r.status==='sent'?'اتبعت':'لسه')+'</span></span>' +
          '<span class="row"><a class="btn btn-sm btn-green" style="text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/2'+
          esc(String(r.phone||'').replace(/\D/g,''))+'?text='+encodeURIComponent(msg)+'">فتح واتساب</a>' +
          (r.status!=='sent'?'<button class="btn btn-sm" data-recip-sent="'+r.id+'">علّم اتبعت</button>':'')+'</span></div>';
      }).join(''):'<div class="empty">مافيش عملاء في الحملة دي</div>'),{wide:true,focus:false});
    $$('#modal-body [data-recip-sent]').forEach(x=>x.onclick=()=>{
      dbUpdate('campaign_recipients',x.dataset.recipSent,{status:'sent',sent_at:nowISO()});
      const sent=(DB.campaign_recipients||[]).filter(r=>r.campaign_id===c.id&&r.status==='sent').length;
      dbUpdate('whatsapp_campaigns',c.id,{sent_count:sent,status:sent>=recips.length?'sent':'sending'});
      x.outerHTML='<span class="badge green">اتبعت ✓</span>';
    });
  });

  const chForm=c=>formModal(c?'تعديل قناة':'قناة طلبات جديدة',[
    {k:'name',label:'اسم القناة',value:c?c.name:'',required:true,placeholder:'مثال: طلبات Talabat'},
    {k:'code',label:'كود القناة (إنجليزي)',value:c?c.code:'',required:true,ltr:true,placeholder:'talabat'},
    {k:'commission_rate',label:'نسبة العمولة %',type:'number',step:'0.1',value:c?c.commission_rate:15},
    {k:'is_active',label:'شغالة',type:'switch',value:c?c.is_active!==false:true}
  ],v=>{
    v.code=v.code.trim().toLowerCase();
    const dup=(DB.order_channels||[]).find(x=>x.code===v.code&&(!c||x.id!==c.id));
    if(dup){ toast('الكود ده مستخدم في قناة تانية',true); return false; }
    if(c) dbUpdate('order_channels',c.id,v);
    else dbInsert('order_channels',Object.assign({id:uid(),tenant_id:tenant().id,branch_id:branch().id,sort_order:chans.length+1,created_at:nowISO()},v));
    audit('channel',(c?'تعديل':'إضافة')+' قناة '+v.name); render();
  });
  const chAdd=$('#ch-add'); if(chAdd) chAdd.onclick=()=>chForm(null);
  $$('[data-ch-edit]',el).forEach(b=>b.onclick=()=>chForm(byId('order_channels',b.dataset.chEdit)));
  $$('[data-ch-del]',el).forEach(b=>b.onclick=()=>{
    const c=byId('order_channels',b.dataset.chDel);
    confirmBox('تحذف قناة «'+c.name+'»؟ طلباتها القديمة هتفضل موجودة.',()=>{ dbDelete('order_channels',c.id); render(); });
  });
  const chSeed=$('#ch-seed');
  if(chSeed) chSeed.onclick=()=>{
    [['talabat','طلبات Talabat',20],['elmenus','المنيوز elmenus',15],['whatsapp','واتساب مباشر',0]].forEach((x,i)=>
      dbInsert('order_channels',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,code:x[0],name:x[1],
        commission_rate:x[2],is_active:true,sort_order:i+1,created_at:nowISO()}));
    toast('اتضافت القنوات الجاهزة 📡'); render();
  };
  const cpForm=c=>formModal(c?'تعديل كود خصم':'كود خصم جديد',[
    {k:'code',label:'الكود',value:c?c.code:'',required:true,ltr:true,placeholder:'RAMADAN20'},
    {k:'discount_type',label:'نوع الخصم',type:'select',value:c?c.discount_type:'percent',
      options:[{v:'percent',l:'نسبة %'},{v:'fixed',l:'مبلغ ثابت (ج.م)'},{v:'free_delivery',l:'توصيل مجاني'}]},
    {k:'value',label:'قيمة الخصم',type:'number',step:'0.01',value:c?c.value:10},
    {k:'min_order',label:'الحد الأدنى للطلب (ج.م)',type:'number',step:'0.01',value:c?c.min_order:0},
    {k:'max_uses',label:'أقصى عدد استخدام (0 = بدون حد)',type:'number',value:c?num(c.max_uses):0},
    {k:'ends_at',label:'ينتهي في (اختياري)',type:'date',value:c&&c.ends_at?String(c.ends_at).slice(0,10):''},
    {k:'ch_online',label:'🌐 يشتغل أون لاين',type:'switch',value:c?couponAllowedOn(c,'online'):true},
    {k:'ch_pos',label:'🧾 يشتغل في الكاشير',type:'switch',value:c?couponAllowedOn(c,'pos'):true},
    {k:'ch_phone',label:'📞 يشتغل تليفون المحل',type:'switch',value:c?couponAllowedOn(c,'phone'):true},
    {k:'ch_whatsapp',label:'💬 يشتغل واتساب',type:'switch',value:c?couponAllowedOn(c,'whatsapp'):true},
    {k:'ch_talabat',label:'📡 يشتغل طلبات',type:'switch',value:c?couponAllowedOn(c,'talabat'):true},
    {k:'ch_qr',label:'🪑 يشتغل QR طاولة',type:'switch',value:c?couponAllowedOn(c,'qr'):true},
    {k:'is_active',label:'شغال',type:'switch',value:c?c.is_active!==false:true}
  ],v=>{
    v.channels=COUPON_CHANNELS.map(x=>x[0]).filter(k=>v['ch_'+k]).join(',');
    COUPON_CHANNELS.forEach(x=>delete v['ch_'+x[0]]);
    if(!v.channels){ toast('اختار قناة واحدة على الأقل يشتغل عليها الكوبون',true); return false; }
    v.code=v.code.trim().toUpperCase();
    v.ends_at=v.ends_at?new Date(v.ends_at+'T23:59:59').toISOString():null;
    if(!EXT_SQL && MODE==='live'){ delete v.max_uses; } /* العمود لسه مش على السيرفر */
    const dup=DB.coupons.find(x=>x.code===v.code&&(!c||x.id!==c.id));
    if(dup){ toast('الكود ده موجود قبل كده',true); return false; }
    if(c) dbUpdate('coupons',c.id,v);
    else dbInsert('coupons',Object.assign({id:uid(),tenant_id:tenant().id,created_at:nowISO()},v));
    audit('coupon',(c?'تعديل':'إضافة')+' كوبون '+v.code); render();
  });
  const cpAdd=$('#cp-add'); if(cpAdd) cpAdd.onclick=()=>cpForm(null);
  $$('[data-cp-edit]',el).forEach(b=>b.onclick=()=>cpForm(byId('coupons',b.dataset.cpEdit)));
  $$('[data-cp-del]',el).forEach(b=>b.onclick=()=>{
    const c=byId('coupons',b.dataset.cpDel);
    confirmBox('تحذف كود الخصم '+c.code+'؟',()=>{ dbDelete('coupons',c.id); render(); });
  });
  $('#gift-add').onclick=()=>formModal('🎁 بيع بطاقة هدية',[
    {k:'code',label:'كود البطاقة (سيبه فاضي وهنولّده)',ltr:true,placeholder:'GIFT-XXXX'},
    {k:'amount',label:'قيمة البطاقة (ج.م)',type:'number',step:'0.01',value:200,required:true},
    {k:'customer_name',label:'اسم المشتري (اختياري)'},
    {k:'customer_phone',label:'موبايل المشتري (اختياري)',ltr:true}
  ],v=>{
    if(v.amount<=0){ toast('اكتب قيمة صح',true); return false; }
    const code=(v.code||'GIFT-'+Math.random().toString(36).slice(2,8)).trim().toUpperCase();
    if((DB.gift_cards||[]).some(g=>g.code===code)){ toast('الكود ده مستخدم قبل كده',true); return false; }
    const g=dbInsert('gift_cards',{id:uid(),tenant_id:tenant().id,code:code,initial_balance:v.amount,balance:v.amount,
      status:'active',customer_name:v.customer_name||'',customer_phone:v.customer_phone||'',created_at:nowISO()});
    dbInsert('gift_card_ledger',{id:uid(),gift_card_id:g.id,order_id:null,type:'issue',amount:v.amount,
      balance_after:v.amount,note:'بيع بطاقة',user_id:session.user_id,created_at:nowISO()});
    const shift=openShift();
    if(shift) dbInsert('cash_movements',{id:uid(),shift_id:shift.id,type:'in',amount:v.amount,
      reason:'بيع بطاقة هدية '+code,user_id:session.user_id,created_at:nowISO()});
    audit('gift_card','بيع بطاقة هدية '+code+' بقيمة '+money(v.amount));
    toast('اتعملت البطاقة '+code+' بقيمة '+money(v.amount)+' 🎁'); render();
  },'إصدار البطاقة');
  $$('[data-gift-off]',el).forEach(b=>b.onclick=()=>{
    const g=byId('gift_cards',b.dataset.giftOff);
    confirmBox('توقف بطاقة '+g.code+'؟ رصيدها '+money(g.balance)+' مش هيتستخدم.',()=>{
      dbUpdate('gift_cards',g.id,{status:'disabled'}); audit('gift_card','إيقاف بطاقة '+g.code); render();
    });
  });
  const loySave=$('#loy-save');
  if(loySave) loySave.onclick=()=>{
    setAppSetting('loyalty_earn_divisor',Math.max(1,num($('#loy-div').value)||10));
    setAppSetting('loyalty_point_value',Math.max(0,num($('#loy-val').value)));
    audit('settings','تعديل إعدادات الولاء'); toast('اتحفظت إعدادات الولاء ⭐'); render();
  };
  const loyAdj=$('#loy-adjust');
  if(loyAdj) loyAdj.onclick=()=>formModal('تعديل نقاط عميل',[
    {k:'customer_id',label:'العميل',type:'select',options:optsOf(DB.customers,c=>c.name+' — '+num(c.loyalty_points)+' نقطة')},
    {k:'points',label:'النقاط (بالسالب للخصم)',type:'number',required:true},
    {k:'note',label:'السبب',full:true,placeholder:'مثال: تعويض عن تأخير'}
  ],v=>{
    const c=byId('customers',v.customer_id); if(!c) return false;
    dbUpdate('customers',c.id,{loyalty_points:Math.max(0,num(c.loyalty_points)+v.points)});
    dbInsert('loyalty_ledger',{id:uid(),tenant_id:tenant().id,customer_id:c.id,order_id:null,points:v.points,
      type:'adjust',note:v.note||'تعديل يدوي',user_id:session.user_id,created_at:nowISO()});
    audit('loyalty','تعديل نقاط '+c.name+' بمقدار '+v.points); render();
  });
}

/* ---------- سجل التدقيق ---------- */
let auditSearch='', auditAction='all';
function vAudit(el){
  const actions=[...new Set((DB.audit_logs||[]).map(a=>a.action).filter(Boolean))];
  const ACTION_L={login:'دخول',order:'طلب',payment:'دفع',cancel:'إلغاء',refund:'استرجاع',hold:'تعليق',
    settings:'إعدادات',coupon:'كوبون',channel:'قناة',gift_card:'بطاقة هدية',loyalty:'ولاء',stock_count:'جرد',expense:'مصروف'};
  el.innerHTML =
  '<div class="toolbar"><div class="grow"><input id="aud-search" placeholder="🔍 دور في تفاصيل السجل…" value="'+esc(auditSearch)+'"></div>' +
  '<select id="aud-action" style="min-height:48px"><option value="all">كل العمليات</option>' +
  actions.map(a=>'<option value="'+esc(a)+'"'+(auditAction===a?' selected':'')+'>'+esc(ACTION_L[a]||a)+'</option>').join('')+'</select>' +
  '<button class="btn" id="aud-csv">⬇️ تصدير CSV</button></div>' +
  '<div class="tbl-wrap"><table class="data"><thead><tr><th>الوقت</th><th>المستخدم</th><th>العملية</th><th>التفاصيل</th></tr></thead>' +
  '<tbody id="aud-body"></tbody></table></div>';
  const rows=()=>(DB.audit_logs||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at))
    .filter(a=>auditAction==='all'||a.action===auditAction)
    .filter(a=>!auditSearch||(a.details||'').includes(auditSearch));
  const draw=()=>{
    const list=rows().slice(0,200);
    $('#aud-body').innerHTML=list.length?list.map(a=>{
      const u=byId('app_users',a.user_id);
      return '<tr><td class="small">'+dateOf(a.created_at)+' '+timeOf(a.created_at)+'</td>' +
        '<td><b>'+esc(u?u.full_name:'—')+'</b></td>' +
        '<td><span class="badge gray">'+esc(ACTION_L[a.action]||a.action)+'</span></td>' +
        '<td>'+esc(a.details||'')+'</td></tr>';
    }).join(''):'<tr><td colspan="4" class="empty">مافيش سجلات مطابقة</td></tr>';
  };
  $('#aud-search').oninput=e=>{ auditSearch=e.target.value.trim(); draw(); };
  $('#aud-action').onchange=e=>{ auditAction=e.target.value; draw(); };
  $('#aud-csv').onclick=()=>downloadCSV('audit-log.csv',
    [['الوقت','المستخدم','العملية','التفاصيل']].concat(rows().map(a=>{
      const u=byId('app_users',a.user_id);
      return [a.created_at,u?u.full_name:'',ACTION_L[a.action]||a.action,a.details||''];
    })));
  draw();
}


/* =====================================================================
   دفعة v2026-12-31.2 — تابات داخلية، تحديث لحظي وصوت، ترجيع مخزون،
   جداول phase4 (سجل حالة/خصومات/آجل/تسويات/إشعارات)، تقارير تكلفة، SW
   ===================================================================== */

/* ---------- سجل حالة الطلب والإشعارات الداخلية ---------- */
function recordStatusHistory(order, fromStatus, toStatus, note){
  if(!order || !toStatus || fromStatus===toStatus) return;
  dbInsert('order_status_history',{id:uid(),tenant_id:tenant().id,branch_id:order.branch_id||branch().id,
    order_id:order.id,from_status:fromStatus||null,to_status:toStatus,note:note||'',
    user_id:session?session.user_id:null,created_at:nowISO()});
}
function setOrderStatus(order, toStatus, note){
  if(!order || order.status===toStatus) return;
  const from=order.status;
  dbUpdate('orders',order.id,{status:toStatus});
  recordStatusHistory(order, from, toStatus, note||'');
}
function notify(type, title, body, orderId){
  dbInsert('notifications',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,type:type,
    title:title,body:body||'',order_id:orderId||null,is_read:false,created_at:nowISO()});
  updateNotifBadge();
}
const unreadNotifs = () => (DB && DB.notifications ? DB.notifications.filter(n=>!n.is_read) : []);
function updateNotifBadge(){
  const cnt=document.getElementById('notif-cnt');
  if(cnt){ const n=unreadNotifs().length; cnt.style.display=n?'':'none'; cnt.textContent=n; }
}
function openNotifications(){
  const rows=(DB.notifications||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,50);
  openModal('🔔 الإشعارات الداخلية',
    (rows.length?rows.map(n=>'<div class="spread" style="padding:10px 0;border-bottom:1px dashed var(--line);'+(n.is_read?'opacity:.55':'')+'">' +
      '<span><b>'+esc(n.title)+'</b>'+(n.body?'<br><span class="small muted">'+esc(n.body)+'</span>':'') +
      '<br><span class="small muted">'+dateOf(n.created_at)+' '+timeOf(n.created_at)+'</span></span>' +
      '<span class="row">'+(n.order_id?'<button class="btn btn-sm" data-notif-order="'+n.order_id+'">فتح الطلب</button>':'') +
      (!n.is_read?'<button class="btn btn-sm btn-green" data-notif-read="'+n.id+'">تمت قراءته</button>':'<span class="badge gray">مقروء</span>') +
      '</span></div>').join('')
      :'<div class="empty">مافيش إشعارات لسه</div>') +
    (unreadNotifs().length?'<button class="btn btn-block mt" id="notif-read-all">تعليم الكل كمقروء</button>':''),
    {wide:true,focus:false});
  $$('#modal-body [data-notif-read]').forEach(b=>b.onclick=()=>{
    dbUpdate('notifications',b.dataset.notifRead,{is_read:true}); updateNotifBadge(); openNotifications(); });
  $$('#modal-body [data-notif-order]').forEach(b=>b.onclick=()=>{
    const o=byId('orders',b.dataset.notifOrder); closeModal();
    route=(o && o.channel!=='pos')?'online':'orders'; render(); });
  const all=$('#notif-read-all');
  if(all) all.onclick=()=>{ unreadNotifs().forEach(n=>dbUpdate('notifications',n.id,{is_read:true}));
    updateNotifBadge(); openNotifications(); };
}

/* ---------- صوت تنبيه طلب أونلاين جديد (بيرن لحد القبول) ---------- */
const SOUND_KEY='restaurant_sound_muted_v1';
const soundMuted=()=>{ try{ return localStorage.getItem(SOUND_KEY)==='1'; }catch(e){ return false; } };
function setSoundMuted(v){ try{ localStorage.setItem(SOUND_KEY, v?'1':'0'); }catch(e){} checkOnlineSound(); }
let audioCtx=null, ringTimer=null, knownNewOnline=null;
function beep(){
  try{
    if(!audioCtx) audioCtx=new (window.AudioContext||window.webkitAudioContext)();
    if(audioCtx.state==='suspended') audioCtx.resume();
    [880,660,880].forEach((f,i)=>{
      const o=audioCtx.createOscillator(), g=audioCtx.createGain();
      o.type='sine'; o.frequency.value=f;
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime+i*0.22);
      g.gain.exponentialRampToValueAtTime(0.25, audioCtx.currentTime+i*0.22+0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime+i*0.22+0.2);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(audioCtx.currentTime+i*0.22); o.stop(audioCtx.currentTime+i*0.22+0.22);
    });
  }catch(e){ /* المتصفح مانع الصوت لحد تفاعل المستخدم — الشارة البصرية شغالة */ }
}
document.addEventListener('pointerdown', ()=>{ if(audioCtx && audioCtx.state==='suspended') audioCtx.resume(); }, {passive:true});
function checkOnlineSound(){
  if(!DB || !session){ return; }
  const fresh=DB.orders.filter(o=>o.channel!=='pos' && o.status==='new');
  if(knownNewOnline===null){ knownNewOnline=new Set(fresh.map(o=>o.id)); }
  const ringing=fresh.filter(o=>!knownNewOnline.has(o.id));
  const shouldRing=ringing.length>0 && !soundMuted();
  if(shouldRing && !ringTimer){ beep(); ringTimer=setInterval(beep, 2600); }
  if(!shouldRing && ringTimer){ clearInterval(ringTimer); ringTimer=null; }
  const bell=document.getElementById('notif-bell');
  if(bell) bell.classList.toggle('ringing', ringing.length>0);
}

/* ---------- مخزون: خصم بالفرق وترجيع عند الإلغاء/الاسترجاع ---------- */
function usageForLines(lines){
  const usage={};
  const addRecipe=(recipeId,mult,depth)=>{
    if(depth>4) return;
    DB.recipe_lines.filter(rl=>rl.recipe_id===recipeId).forEach(rl=>{
      const waste=1+num(rl.waste_percent)/100;
      if(rl.sub_recipe_id){ addRecipe(rl.sub_recipe_id, mult*num(rl.qty)*waste, depth+1); return; }
      if(!rl.ingredient_id) return;
      usage[rl.ingredient_id]=r2((usage[rl.ingredient_id]||0)+num(rl.qty)*mult*waste);
    });
  };
  (lines||[]).forEach(l=>{
    let comboId=l.combo_id||null;
    if(!comboId && !l.item_id){
      const c=(DB.combos||[]).find(x=>x.name===l.item_name);
      if(c) comboId=c.id;
    }
    if(comboId){
      (DB.combo_items||[]).filter(x=>x.combo_id===comboId).forEach(x=>{
        const r=DB.recipes.find(rr=>rr.item_id===x.item_id);
        if(r) addRecipe(r.id, num(x.qty)*num(l.qty), 0);
      });
      return;
    }
    const recipe=DB.recipes.find(r=>r.item_id===l.item_id);
    if(recipe) addRecipe(recipe.id, num(l.qty), 0);
  });
  Object.keys(usage).forEach(k=>{ usage[k]=Math.round(usage[k]*1000)/1000; if(!usage[k]) delete usage[k]; });
  return usage;
}
function applyStockDelta(order, oldUsage, newUsage, reason){
  const ids=new Set([].concat(Object.keys(oldUsage||{}), Object.keys(newUsage||{})));
  ids.forEach(id=>{
    const delta=Math.round((num((newUsage||{})[id])-num((oldUsage||{})[id]))*1000)/1000;
    if(!delta) return;
    const ing=byId('ingredients',id); if(!ing) return;
    dbUpdate('ingredients',ing.id,{stock_qty:r2(num(ing.stock_qty)-delta)});
    dbInsert('stock_movements',{id:uid(),branch_id:branch().id,ingredient_id:ing.id,
      order_id:order?order.id:null,type:delta>0?'consumption':'adjustment',qty:-delta,
      reason:(delta>0?'بيع: ':'ترجيع: ')+reason,created_at:nowISO()});
    if(delta>0){
      let left=delta;
      (DB.ingredient_batches||[]).filter(b=>b.ingredient_id===ing.id && num(b.qty_remaining)>0)
        .sort((a,b)=>String(a.expiry_date||'9999').localeCompare(String(b.expiry_date||'9999')))
        .forEach(b=>{ if(left<=0) return; const take=Math.min(left,num(b.qty_remaining)); left=r2(left-take);
          dbUpdate('ingredient_batches',b.id,{qty_remaining:r2(num(b.qty_remaining)-take)}); });
    } else {
      const batches=(DB.ingredient_batches||[]).filter(b=>b.ingredient_id===ing.id)
        .sort((a,b)=>String(b.expiry_date||'').localeCompare(String(a.expiry_date||'')));
      if(batches.length) dbUpdate('ingredient_batches',batches[0].id,
        {qty_remaining:r2(num(batches[0].qty_remaining)-delta)});
    }
  });
}
function ensureStockDeducted(order){
  if(!order || order.stock_state==='deducted') return;
  applyStockDelta(order, {}, usageForLines(orderLines(order.id)), 'طلب '+orderLabel(order));
  order.stock_state='deducted'; order.stock_restored={}; cacheDB();
}
/* ترجيع نسبة من مكونات الطلب (1 = كامل) من غير تكرار: بنتتبع اللي اترجع قبل كده */
function restoreOrderStock(order, ratio, reason){
  if(!order || order.stock_state!=='deducted') return;
  const usage=usageForLines(orderLines(order.id));
  const restored=order.stock_restored||{};
  const target={}, current={};
  Object.keys(usage).forEach(id=>{
    target[id]=Math.round(usage[id]*Math.min(1,Math.max(0,ratio))*1000)/1000;
    current[id]=num(restored[id]);
  });
  /* applyStockDelta بيخصم (new-old): الترجيع = تقليل الاستخدام من الحالي للمستهدف */
  const before={}, after={};
  Object.keys(usage).forEach(id=>{ before[id]=usage[id]-current[id]; after[id]=usage[id]-target[id]; });
  applyStockDelta(order, before, after, reason);
  order.stock_restored=target;
  if(ratio>=1) order.stock_state='restored';
  cacheDB();
}
function deductStock(line){ applyStockDelta(null, {}, usageForLines([line]), line.item_name+' × '+line.qty); }

/* ---------- سجل الخصومات المطبقة بأسبابها ---------- */
function recordDiscountsApplied(order, t){
  (DB.discounts_applied||[]).filter(d=>d.order_id===order.id)
    .forEach(d=>dbDelete('discounts_applied',d.id));
  const rows=[];
  if(cart.coupon && num(cart.discount)>0)
    rows.push({source:'coupon',code:cart.coupon,reason:'كوبون '+cart.coupon,amount:num(cart.discount)});
  else if(num(cart.discount)>0)
    rows.push({source:'manual',code:'',reason:cart.discount_reason||'خصم يدوي',amount:num(cart.discount)});
  if(t && num(t.offer_amount)>0)
    rows.push({source:'offer',code:'',reason:t.offer_label||'عرض',amount:num(t.offer_amount)});
  rows.forEach(r=>dbInsert('discounts_applied',Object.assign({id:uid(),tenant_id:tenant().id,
    branch_id:branch().id,order_id:order.id,user_id:session?session.user_id:null,created_at:nowISO()},r)));
}

/* ---------- تحديث لحظي: polling كل 20 ثانية ---------- */
let polling=false;
async function pollLive(){
  if(polling || MODE!=='live' || !session || !hasKey() || document.hidden) return;
  if(outbox.length){ processOutbox(); return; } /* ما نكتبش فوق تعديلات لسه ما اتزامنتش */
  polling=true;
  try{
    const tables=['orders','order_items','order_item_modifiers','payments','dining_tables'];
    const optional=['notifications','order_status_history'];
    const results=await Promise.all(tables.concat(optional).map(async t=>{
      try{ return {t:t,rows:await sbFetch(t+'?select=*&limit=1000',{headers:sbHeaders(),timeoutMs:8000})||[]}; }
      catch(e){ return {t:t,err:e,optional:optional.includes(t)}; }
    }));
    if(results.some(r=>r.err && !r.optional)) throw new Error('poll failed');
    const beforeIds=new Set(DB.orders.filter(o=>o.channel!=='pos'&&o.status==='new').map(o=>o.id));
    const localFields=['stock_state','stock_restored','discount_reason','tip_amount'];
    results.forEach(r=>{
      if(r.err) return;
      if(r.t==='orders'){
        r.rows.forEach(o=>{
          const old=DB.orders.find(x=>x.id===o.id);
          if(old) localFields.forEach(k=>{ if(o[k]==null && old[k]!=null) o[k]=old[k]; });
        });
      }
      if(r.t==='payments') normalizeDB({payments:r.rows});
      DB[r.t]=r.rows;
    });
    setConn('online');
    const newOnline=DB.orders.filter(o=>o.channel!=='pos'&&o.status==='new'&&!beforeIds.has(o.id));
    newOnline.forEach(o=>{
      if(!(DB.notifications||[]).some(n=>n.order_id===o.id&&n.type==='online_order'&&!n.is_read))
        notify('online_order','طلب أونلاين جديد '+orderLabel(o),
          (o.customer_name||'')+' — '+money(o.total), o.id);
      toast('🌐 طلب أونلاين جديد '+orderLabel(o)+' — '+money(o.total));
    });
    cacheDB();
    const modalOpen=$('#modal-root') && $('#modal-root').innerHTML.trim();
    const ae=document.activeElement;
    const typing=ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName) && ae.closest && ae.closest('#content');
    if(!modalOpen && !typing && !(cart && cart.lines && cart.lines.length) &&
       ['online','kds','orders','dashboard','delivery'].includes(route)) render();
    else { updateNotifBadge(); checkOnlineSound(); }
  }catch(e){ setConn('offline'); }
  polling=false;
}
setInterval(pollLive, 20000);
setInterval(()=>{ tryApplyServerSwap(); if(MODE==='live' && outbox.length && !outboxRunning) processOutbox(); }, 15000);
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) pollLive(); });

/* ---------- Service Worker: تسجيل غير حاجب + إعادة تحميل واحدة محروسة ---------- */
function registerServiceWorker(){
  if(!('serviceWorker' in navigator)) return;
  const hadController=!!navigator.serviceWorker.controller;
  let reloading=false;
  const guardedReload=()=>{
    if(reloading || !hadController) return;
    const key='restaurant_sw_reloaded_'+VERSION;
    try{ if(sessionStorage.getItem(key)) return; }catch(e){}
    const tryNow=()=>{
      const modalOpen=$('#modal-root') && $('#modal-root').innerHTML.trim();
      if(modalOpen || (typeof cart!=='undefined' && cart && cart.lines && cart.lines.length)){
        setTimeout(tryNow, 5000); return; /* مؤجلة لحد ما السلة تفضى والمودال يقفل */
      }
      reloading=true;
      try{ sessionStorage.setItem(key,'1'); }catch(e){}
      location.reload();
    };
    tryNow();
  };
  navigator.serviceWorker.register('sw.js').then(reg=>{
    try{ reg.update(); }catch(e){}
    setInterval(()=>{ try{ reg.update(); }catch(e){} }, 30*60*1000);
    reg.addEventListener('updatefound', ()=>{
      const worker=reg.installing;
      if(!worker) return;
      worker.addEventListener('statechange', ()=>{
        if(worker.state==='installed' && navigator.serviceWorker.controller) guardedReload();
      });
    });
  }).catch(()=>{ /* أوفلاين أو متصفح قديم — السيستم بيشتغل عادي من غيره */ });
  navigator.serviceWorker.addEventListener('controllerchange', guardedReload);
}
if(document.readyState==='complete') setTimeout(registerServiceWorker, 0);
else window.addEventListener('load', ()=>setTimeout(registerServiceWorker, 0));

/* ---------- تكلفة الأكل من الوصفات ---------- */
function recipeCostOfItem(itemId, depth){
  depth=depth||0; if(depth>4) return 0;
  const recipe=DB.recipes.find(r=>r.item_id===itemId);
  if(!recipe) return 0;
  return DB.recipe_lines.filter(rl=>rl.recipe_id===recipe.id).reduce((s,rl)=>{
    const waste=1+num(rl.waste_percent)/100;
    if(rl.sub_recipe_id){
      const sub=DB.recipes.find(r=>r.id===rl.sub_recipe_id);
      return s+(sub?recipeCostOfItem(sub.item_id,depth+1)*num(rl.qty)*waste:0);
    }
    const g=byId('ingredients',rl.ingredient_id);
    return s+(g?num(rl.qty)*waste*num(g.cost_per_unit):0);
  },0);
}
function lineFoodCost(l){
  if(l.item_id) return recipeCostOfItem(l.item_id)*num(l.qty);
  const c=(DB.combos||[]).find(x=>x.name===l.item_name);
  if(!c) return 0;
  return (DB.combo_items||[]).filter(x=>x.combo_id===c.id)
    .reduce((s,x)=>s+recipeCostOfItem(x.item_id)*num(x.qty),0)*num(l.qty);
}


/* ---------- دفعة v2026-12-31.4: موردين ومشتريات وطرق دفع وإعدادات على طريقة السوبر ماركت ---------- */
/* رقم سر مدير إجباري حتى لو اللي داخل مدير (تعديل مورد / تعديل أو رفض أو حذف أمر شراء) */
function forceManagerPin(actionLabel, cb){
  openModal('🔐 رقم سر المدير', '<p class="mb" style="font-weight:700;line-height:1.9">العملية دي ('+esc(actionLabel)+') محتاجة رقم سر المدير إجباري، حتى لو أنت المدير.</p>' +
    '<label>رقم سر المدير (PIN)</label><input id="fmp-pin" type="password" inputmode="numeric" dir="ltr" placeholder="••••">' +
    '<button class="btn btn-primary btn-block mt" id="fmp-go" style="min-height:56px">تأكيد وتنفيذ</button>');
  $('#fmp-go').onclick=()=>{
    const pin=$('#fmp-pin').value.trim();
    const mgr=DB.app_users.find(u=>u.role==='admin' && u.is_active!==false && String(u.pin||'')===pin && pin!=='');
    if(!mgr){ toast('رقم سر المدير غلط', true); return; }
    closeModal(); cb(mgr.id);
  };
}
const phase5Ready = () => MODE!=='live' || !SERVER_MISSING.has('supplier_invoices');
/* طرق دفع العملاء من الإعدادات (customer_payment_methods) — الكود من القائمة المعروفة عشان قيد payments على السيرفر */
function customerPayMethods(activeOnly){
  let rows=(DB.customer_payment_methods||[]).filter(m=>m.tenant_id===tenant().id)
    .slice().sort((a,b)=>num(a.sort_order)-num(b.sort_order));
  if(activeOnly) rows=rows.filter(m=>m.is_active!==false);
  if(!rows.length) return PAY_METHODS.map((c,i)=>({id:'',code:c,name:L.pay[c],is_cash:c==='cash',is_credit:c==='credit',sort_order:i+1,is_active:true}));
  return rows;
}
function supplierPayMethods(activeOnly){
  let rows=(DB.supplier_payment_methods||[]).filter(m=>m.tenant_id===tenant().id)
    .slice().sort((a,b)=>num(a.sort_order)-num(b.sort_order));
  if(activeOnly) rows=rows.filter(m=>m.is_active!==false);
  if(!rows.length) return [{id:'',code:'cash',name:'نقدي',sort_order:1,is_active:true},
    {id:'',code:'bank_transfer',name:'تحويل بنكي',sort_order:2,is_active:true},
    {id:'',code:'cheque',name:'شيك',sort_order:3,is_active:true}];
  return rows;
}
const payMethodIcon = code => ({cash:'💵',instapay:'📱',wallet:'👛',credit:'📒',card_terminal:'💳',bank_transfer:'🏦',aggregator:'🧾',gift_card:'🎁',loyalty:'⭐',cheque:'🧾'}[code]||'💳');
const cashPayCodes = () => { const s=new Set(customerPayMethods(false).filter(m=>m.is_cash).map(m=>m.code)); if(!s.size) s.add('cash'); return s; };
/* ---------- الموردين: الرصيد = افتتاحي + فواتير − مدفوعات ---------- */
const supplierInvoicesOf = id => (DB.supplier_invoices||[]).filter(x=>x.supplier_id===id)
  .slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
const supplierPaymentsOf = id => (DB.supplier_payments||[]).filter(x=>x.supplier_id===id)
  .slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
function supplierBalance(s){
  if(!s) return 0;
  const inv=supplierInvoicesOf(s.id), pay=supplierPaymentsOf(s.id);
  if(!inv.length && !pay.length && s.opening_balance==null) return r2(num(s.balance));
  return r2(num(s.opening_balance) + inv.reduce((x,i)=>x+num(i.total),0) - pay.reduce((x,p)=>x+num(p.amount),0));
}
function refreshSupplierBalance(s){
  if(!s) return 0;
  const bal=supplierBalance(s);
  if(r2(num(s.balance))!==bal) dbUpdate('suppliers',s.id,{balance:bal});
  return bal;
}
const poLinesOf = poId => DB.purchase_order_items.filter(x=>x.po_id===poId);
const poPrefix = () => String(appSetting('po_prefix','PO-')||'');
const poLabel = po => poPrefix() + (po && po.po_number ? po.po_number : String((po&&po.id)||'').slice(-4));
function nextPoNumber(){
  const start=Math.max(1,num(appSetting('po_start','1'))||1);
  return DB.purchase_orders.reduce((m,p)=>Math.max(m,num(p.po_number)),start-1)+1;
}
const ingName = id => (byId('ingredients',id)||{}).name || '—';
/* استلام أمر شراء: مخزون + متوسط مرجح + دفعة بصلاحية + فاتورة مورد تلقائية (+ دفعة كاملة لو نقدي) */
async function receivePurchaseOrder(po, lines, payType, methodId){
  lines=(lines||[]).filter(l=>num(l.qty)>0);
  if(!po || !lines.length) return null;
  const total=r2(lines.reduce((s,l)=>s+num(l.qty)*num(l.unit_cost),0));
  poLinesOf(po.id).slice().forEach(x=>dbDelete('purchase_order_items',x.id));
  lines.forEach(l=>{
    dbInsert('purchase_order_items',{id:uid(),po_id:po.id,ingredient_id:l.ingredient_id,
      qty:num(l.qty),unit_cost:num(l.unit_cost),received_qty:num(l.qty),expiry_date:l.expiry_date||null});
    const g=byId('ingredients',l.ingredient_id); if(!g) return;
    const oldQty=num(g.stock_qty), oldCost=num(g.cost_per_unit);
    const newQty=r2(oldQty+num(l.qty));
    const avg=newQty>0?r2((oldQty*oldCost+num(l.qty)*num(l.unit_cost))/newQty):num(l.unit_cost);
    dbUpdate('ingredients',g.id,{stock_qty:newQty,cost_per_unit:avg});
    dbInsert('ingredient_batches',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,
      ingredient_id:g.id,supplier_id:po.supplier_id,batch_code:poLabel(po),
      qty_remaining:num(l.qty),unit_cost:num(l.unit_cost),expiry_date:l.expiry_date||null,received_at:nowISO()});
    dbInsert('stock_movements',{id:uid(),branch_id:branch().id,ingredient_id:g.id,type:'purchase',
      qty:num(l.qty),reason:'استلام أمر شراء '+poLabel(po),created_at:nowISO()});
  });
  const inv=dbInsert('supplier_invoices',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,doc_number:await claimDocNumber('purchase_invoice'),
    supplier_id:po.supplier_id,po_id:po.id,invoice_number:poLabel(po),source:'purchase_order',
    total:total,invoice_date:todayStr(),notes:'فاتورة تلقائية من استلام أمر شراء '+poLabel(po),
    created_by:session?session.user_id:null,created_at:nowISO()});
  if(payType==='cash' && total>0){
    const m=supplierPayMethods(false).find(x=>x.id===methodId) || supplierPayMethods(true)[0] || {};
    dbInsert('supplier_payments',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,
      supplier_id:po.supplier_id,po_id:po.id,invoice_id:inv.id,method_id:m.id||null,
      method_name:m.name||'نقدي',amount:total,payment_date:todayStr(),
      notes:'دفع نقدي كامل مع استلام '+poLabel(po),
      created_by:session?session.user_id:null,created_at:nowISO()});
  }
  dbUpdate('purchase_orders',po.id,{status:'received',total:total,received_at:nowISO(),
    payment_type:payType==='cash'?'cash':'credit',supplier_invoice_id:inv.id});
  refreshSupplierBalance(byId('suppliers',po.supplier_id));
  audit('purchase_receive','استلام أمر شراء '+poLabel(po)+' بقيمة '+money(total)+(payType==='cash'?' (نقدي)':' (آجل)'));
  return inv;
}
/* عكس استلام: مخزون ورصيد وفاتورة ودفعة يرجعوا زي ما كانوا */
function reversePurchaseReceipt(po){
  if(!po) return;
  const invs=(DB.supplier_invoices||[]).filter(x=>x.po_id===po.id);
  const invIds=invs.map(x=>x.id);
  poLinesOf(po.id).forEach(x=>{
    const g=byId('ingredients',x.ingredient_id); if(!g) return;
    dbUpdate('ingredients',g.id,{stock_qty:r2(num(g.stock_qty)-num(x.qty))});
    dbInsert('stock_movements',{id:uid(),branch_id:branch().id,ingredient_id:g.id,type:'adjustment',
      qty:-num(x.qty),reason:'عكس استلام أمر شراء '+poLabel(po),created_at:nowISO()});
  });
  (DB.ingredient_batches||[]).filter(b=>b.batch_code===poLabel(po) && b.supplier_id===po.supplier_id)
    .slice().forEach(b=>dbDelete('ingredient_batches',b.id));
  (DB.supplier_payments||[]).filter(p=>p.po_id===po.id || invIds.includes(p.invoice_id))
    .slice().forEach(p=>dbDelete('supplier_payments',p.id));
  invs.slice().forEach(x=>dbDelete('supplier_invoices',x.id));
  dbUpdate('purchase_orders',po.id,{status:'pending',received_at:null,payment_type:null,supplier_invoice_id:null});
  refreshSupplierBalance(byId('suppliers',po.supplier_id));
  audit('purchase_reverse','عكس استلام أمر شراء '+poLabel(po));
}
function manualSupplierInvoiceForm(s, onDone){
  formModal('🧾 فاتورة مورد يدوية — '+s.name,[
    {k:'invoice_number',label:'رقم الفاتورة عند المورد',required:true,placeholder:'مثال: 4521'},
    {k:'total',label:'إجمالي الفاتورة (ج.م)',type:'number',step:'0.01',required:true},
    {k:'invoice_date',label:'تاريخ الفاتورة',type:'date',value:todayStr()},
    {k:'notes',label:'ملاحظات',full:true}
  ],async v=>{
    if(v.total<=0){ toast('اكتب إجمالي صح',true); return false; }
    const docNumber=await claimDocNumber('purchase_invoice');
    dbInsert('supplier_invoices',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,doc_number:docNumber,
      supplier_id:s.id,po_id:null,invoice_number:v.invoice_number,source:'manual',total:v.total,
      invoice_date:v.invoice_date||todayStr(),notes:v.notes||'',
      created_by:session.user_id,created_at:(v.invoice_date||todayStr())+'T12:00:00'});
    refreshSupplierBalance(byId('suppliers',s.id));
    audit('supplier_invoice','فاتورة يدوية '+v.invoice_number+' من '+s.name+' بقيمة '+money(v.total));
    toast('اتسجلت فاتورة المشتريات '+docLabel('purchase_invoice',docNumber)+' وزاد المستحق 🧾');
    if(onDone) onDone(); else render();
  },'تسجيل الفاتورة');
}
function supplierPaymentForm(s, onDone){
  const bal=supplierBalance(s);
  formModal('💵 سداد لمورد — '+s.name,[
    {k:'amount',label:'المبلغ (ج.م) — المستحق دلوقتي '+money(bal),type:'number',step:'0.01',value:bal>0?bal:'',required:true},
    {k:'method_id',label:'طريقة الدفع',type:'select',
     options:supplierPayMethods(true).map(m=>({v:m.id||m.code,l:m.name}))},
    {k:'payment_date',label:'تاريخ السداد',type:'date',value:todayStr()},
    {k:'notes',label:'ملاحظات',full:true}
  ],v=>{
    if(v.amount<=0){ toast('اكتب مبلغ صح',true); return false; }
    const m=supplierPayMethods(false).find(x=>x.id===v.method_id||x.code===v.method_id) || {};
    dbInsert('supplier_payments',{id:uid(),tenant_id:tenant().id,branch_id:branch().id,
      supplier_id:s.id,po_id:null,invoice_id:null,method_id:m.id||null,method_name:m.name||'نقدي',
      amount:v.amount,payment_date:v.payment_date||todayStr(),notes:v.notes||'',
      created_by:session.user_id,created_at:(v.payment_date||todayStr())+'T12:00:00'});
    const nb=refreshSupplierBalance(byId('suppliers',s.id));
    audit('supplier_payment','سداد '+money(v.amount)+' لمورد '+s.name+' ('+(m.name||'نقدي')+')');
    toast('اتسجل السداد ✅ الباقي المستحق '+money(nb));
    if(onDone) onDone(); else render();
  },'تسجيل السداد');
}
/* كشف حساب المورد: أوامر شراء / استلامات / فواتير / مدفوعات */
function supplierStatement(s){
  if(!s) return;
  const pos=DB.purchase_orders.filter(p=>p.supplier_id===s.id)
    .slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  const receipts=pos.filter(p=>p.status==='received');
  const invs=supplierInvoicesOf(s.id), pays=supplierPaymentsOf(s.id);
  const bal=supplierBalance(s);
  const sec=(title,rows,empty)=>'<h4 class="mt mb">'+title+'</h4>'+
    (rows.length?rows.join(''):'<p class="muted small">'+empty+'</p>');
  openModal('📒 كشف حساب — '+s.name,
    '<div class="grid kpis" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">' +
    '<div class="card kpi"><div class="l">رصيد افتتاحي</div><div class="v money">'+money(s.opening_balance||0)+'</div></div>' +
    '<div class="card kpi"><div class="l">إجمالي الفواتير</div><div class="v money">'+money(invs.reduce((x,i)=>x+num(i.total),0))+'</div></div>' +
    '<div class="card kpi"><div class="l">إجمالي المدفوعات</div><div class="v money">'+money(pays.reduce((x,p)=>x+num(p.amount),0))+'</div></div>' +
    '<div class="card kpi"><div class="l">المستحق دلوقتي</div><div class="v money" style="color:var(--red)">'+money(bal)+'</div></div></div>' +
    '<div class="row mt"><button class="btn btn-orange" id="st-inv">🧾 تسجيل فاتورة يدوية</button>' +
    '<button class="btn btn-green" id="st-pay">💵 تسجيل سداد</button></div>' +
    sec('🧾 أوامر الشراء',pos.map(p=>lineRow('<b>'+esc(poLabel(p))+'</b> <span class="badge '+(p.status==='received'?'green':p.status==='cancelled'?'red':'amber')+'">'+esc(L.po[p.status]||p.status)+'</span>'+
      '<br><span class="small muted">'+poLinesOf(p.id).map(x=>esc(ingName(x.ingredient_id))+' × '+num(x.qty)).join('، ')+' · '+dateOf(p.created_at)+'</span>',
      '<b class="money">'+money(p.total)+'</b>')),'مافيش أوامر شراء للمورد ده لسه') +
    sec('📥 الاستلامات',receipts.map(p=>lineRow('<b>'+esc(poLabel(p))+'</b> '+(p.payment_type==='cash'?'<span class="badge green">نقدي</span>':'<span class="badge amber">آجل</span>')+
      '<br><span class="small muted">'+poLinesOf(p.id).map(x=>esc(ingName(x.ingredient_id))+' × '+num(x.qty)+(x.expiry_date?' (صلاحية '+esc(x.expiry_date)+')':'')).join('، ')+
      ' · '+(p.received_at?dateOf(p.received_at):dateOf(p.created_at))+'</span>',
      '<b class="money">'+money(p.total)+'</b>')),'مافيش استلامات لسه') +
    sec('🧾 فواتير المورد',invs.map(i=>lineRow('<b>'+esc(docLabel('purchase_invoice',i.doc_number))+'</b> <span class="muted small">عند المورد: '+esc(i.invoice_number||'—')+'</span> '+
      '<span class="badge gray">'+(i.source==='manual'?'يدوية':'من أمر شراء')+'</span>'+
      '<br><span class="small muted">'+esc(i.invoice_date||dateOf(i.created_at))+(i.notes?' · '+esc(i.notes):'')+'</span>',
      '<b class="money" style="color:var(--red)">+ '+money(i.total)+'</b>')),'مافيش فواتير مسجلة لسه') +
    sec('💵 المدفوعات',pays.map(p=>lineRow('<b>'+esc(p.method_name||'نقدي')+'</b>'+
      '<br><span class="small muted">'+esc(p.payment_date||dateOf(p.created_at))+(p.notes?' · '+esc(p.notes):'')+'</span>',
      '<b class="money" style="color:var(--green)">− '+money(p.amount)+'</b>')),'مافيش مدفوعات مسجلة لسه'),
    {wide:true,focus:false});
  const reopen=()=>{ render(); supplierStatement(byId('suppliers',s.id)); };
  $('#st-inv').onclick=()=>manualSupplierInvoiceForm(byId('suppliers',s.id),reopen);
  $('#st-pay').onclick=()=>supplierPaymentForm(byId('suppliers',s.id),reopen);
}
/* تعديل سطور أمر شراء (ولو مستلم: عكس الاستلام الأول وبعد الحفظ استلام من جديد) */
function poEditorModal(po){
  const wasReceived=po.status==='received';
  let lines=poLinesOf(po.id).map(x=>({ingredient_id:x.ingredient_id,qty:num(x.qty),
    unit_cost:num(x.unit_cost),expiry_date:x.expiry_date||''}));
  let supplierId=po.supplier_id, notes=po.notes||'', search='';
  const draw=()=>{
    const ings=DB.ingredients.filter(g=>!search||g.name.includes(search));
    openModal('✏️ تعديل أمر شراء '+poLabel(po),
      (wasReceived?'<p class="small mb" style="color:var(--red);font-weight:800">الأمر ده مستلم: الحفظ هيعكس الاستلام (مخزون وفاتورة ودفعة) وبعدين هيفتح الاستلام من جديد بالسطور المعدلة.</p>':'') +
      '<label>المورد</label><select id="pe-sup" class="mb">'+DB.suppliers.map(s=>'<option value="'+s.id+'"'+(s.id===supplierId?' selected':'')+'>'+esc(s.name)+'</option>').join('')+'</select>' +
      '<div class="form-grid"><div><label>بحث عن مكون</label><input id="pe-search" placeholder="🔍 اسم المكون…" value="'+esc(search)+'"></div>' +
      '<div><label>المكون</label><select id="pe-ing">'+ings.map(g=>'<option value="'+g.id+'">'+esc(g.name)+' ('+esc(g.unit)+') — مخزون '+num(g.stock_qty)+'</option>').join('')+'</select></div>' +
      '<div><label>الكمية</label><input id="pe-qty" type="number" step="0.001" min="0" value="10"></div>' +
      '<div><label>تكلفة الوحدة (ج.م)</label><input id="pe-cost" type="number" step="0.01" min="0" value="0"></div>' +
      '<div><label>تاريخ الصلاحية (اختياري)</label><input id="pe-exp" type="date"></div>' +
      '<div style="align-self:end"><button class="btn btn-block" id="pe-add">+ ضيف سطر</button></div></div>' +
      '<div class="mt">'+(lines.length?lines.map((l,i)=>'<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span>'+esc(ingName(l.ingredient_id))+' × '+num(l.qty)+(l.expiry_date?' <span class="small muted">صلاحية '+esc(l.expiry_date)+'</span>':'')+'</span><span class="row"><b class="money">'+money(num(l.qty)*num(l.unit_cost))+'</b><button class="btn btn-sm btn-ghost" data-pe-rm="'+i+'" style="color:var(--red)">✕</button></span></div>').join(''):'<p class="muted small">لسه مافيش سطور</p>')+'</div>' +
      '<label class="mt">ملاحظات</label><input id="pe-notes" value="'+esc(notes)+'" placeholder="ملاحظات على الأمر">' +
      '<div class="tot-row grand"><span>الإجمالي</span><span class="money">'+money(lines.reduce((s,l)=>s+num(l.qty)*num(l.unit_cost),0))+'</span></div>' +
      '<button class="btn btn-primary btn-block mt" id="pe-save" style="min-height:56px">'+(wasReceived?'حفظ وعكس ثم استلام من جديد':'حفظ التعديل')+'</button>',
      {wide:true,focus:false});
    const syncCost=()=>{ const g=byId('ingredients',$('#pe-ing').value); if(g) $('#pe-cost').value=g.cost_per_unit; };
    $('#pe-ing').onchange=syncCost; syncCost();
    $('#pe-search').oninput=e=>{ search=e.target.value.trim(); supplierId=$('#pe-sup').value; notes=$('#pe-notes').value;
      const sel=$('#pe-ing'); sel.innerHTML=DB.ingredients.filter(g=>!search||g.name.includes(search))
        .map(g=>'<option value="'+g.id+'">'+esc(g.name)+' ('+esc(g.unit)+') — مخزون '+num(g.stock_qty)+'</option>').join(''); syncCost(); };
    $('#pe-add').onclick=()=>{
      const qty=num($('#pe-qty').value);
      if(!$('#pe-ing').value||qty<=0){ toast('اختار مكون واكتب كمية صح',true); return; }
      supplierId=$('#pe-sup').value; notes=$('#pe-notes').value;
      lines.push({ingredient_id:$('#pe-ing').value,qty:qty,unit_cost:num($('#pe-cost').value),expiry_date:$('#pe-exp').value||''});
      draw();
    };
    $$('#modal-body [data-pe-rm]').forEach(b=>b.onclick=()=>{ supplierId=$('#pe-sup').value; notes=$('#pe-notes').value; lines.splice(+b.dataset.peRm,1); draw(); });
    $('#pe-save').onclick=()=>{
      if(!lines.length){ toast('ضيف سطر واحد على الأقل',true); return; }
      supplierId=$('#pe-sup').value; notes=$('#pe-notes').value.trim();
      if(wasReceived) reversePurchaseReceipt(byId('purchase_orders',po.id));
      const total=r2(lines.reduce((s,l)=>s+num(l.qty)*num(l.unit_cost),0));
      dbUpdate('purchase_orders',po.id,{supplier_id:supplierId,notes:notes,total:total,
        status:po.status==='draft'?'draft':'pending'});
      poLinesOf(po.id).slice().forEach(x=>dbDelete('purchase_order_items',x.id));
      lines.forEach(l=>dbInsert('purchase_order_items',{id:uid(),po_id:po.id,ingredient_id:l.ingredient_id,
        qty:num(l.qty),unit_cost:num(l.unit_cost),expiry_date:l.expiry_date||null}));
      audit('purchase_edit','تعديل أمر شراء '+poLabel(po)+' بقيمة '+money(total));
      closeModal(); render();
      if(wasReceived){ toast('اتعكس الاستلام القديم — استلم من جديد بالسطور المعدلة 📥'); receiveModal(byId('purchase_orders',po.id)); }
      else toast('اتحفظ تعديل أمر الشراء ✅');
    };
  };
  draw();
}
/* استلام بسطور قابلة للتعديل ودفع آجل أو نقدي */
function receiveModal(po){
  if(!po) return;
  const lines=poLinesOf(po.id).map(x=>({ingredient_id:x.ingredient_id,qty:num(x.qty),
    unit_cost:num(x.unit_cost),expiry_date:x.expiry_date||''}));
  const s=byId('suppliers',po.supplier_id);
  openModal('📥 استلام أمر شراء '+poLabel(po)+(s?' — '+s.name:''),
    '<p class="small muted mb">عدّل الكمية والتكلفة والصلاحية على اللي وصل فعليًا. الاستلام بيزود المخزون بمتوسط مرجح، وبيعمل دفعة وفاتورة مورد تلقائية.</p>' +
    lines.map((l,i)=>'<div class="form-grid" style="align-items:end;border-bottom:1px dashed var(--line);padding-bottom:10px;margin-bottom:10px">' +
      '<div><label>المكون</label><b>'+esc(ingName(l.ingredient_id))+'</b></div>' +
      '<div><label>الكمية المستلمة</label><input data-rc-qty="'+i+'" type="number" step="0.001" min="0" value="'+num(l.qty)+'"></div>' +
      '<div><label>تكلفة الوحدة (ج.م)</label><input data-rc-cost="'+i+'" type="number" step="0.01" min="0" value="'+num(l.unit_cost)+'"></div>' +
      '<div><label>تاريخ الصلاحية</label><input data-rc-exp="'+i+'" type="date" value="'+esc(l.expiry_date||'')+'"></div></div>').join('') +
    '<div class="form-grid"><div><label>الدفع</label><select id="rc-paytype">' +
      '<option value="credit">آجل — يتضاف على رصيد المورد</option>' +
      '<option value="cash">نقدي — دفعة كاملة مع الاستلام</option></select></div>' +
    '<div><label>طريقة الدفع (لو نقدي)</label><select id="rc-method">' +
      supplierPayMethods(true).map(m=>'<option value="'+esc(m.id||m.code)+'">'+esc(m.name)+'</option>').join('')+'</select></div></div>' +
    '<div class="tot-row grand"><span>إجمالي الاستلام</span><span class="money" id="rc-total"></span></div>' +
    '<button class="btn btn-primary btn-block mt" id="rc-go" style="min-height:58px">📥 تأكيد الاستلام</button>',
    {wide:true,focus:false});
  const readLines=()=>lines.map((l,i)=>({ingredient_id:l.ingredient_id,
    qty:num(($('[data-rc-qty="'+i+'"]')||{}).value),
    unit_cost:num(($('[data-rc-cost="'+i+'"]')||{}).value),
    expiry_date:($('[data-rc-exp="'+i+'"]')||{}).value||''}));
  const updTotal=()=>{ $('#rc-total').textContent=money(readLines().reduce((x,l)=>x+l.qty*l.unit_cost,0)); };
  $$('#modal-body [data-rc-qty], #modal-body [data-rc-cost]').forEach(inp=>inp.oninput=updTotal);
  updTotal();
  $('#rc-go').onclick=async ()=>{
    const ls=readLines().filter(l=>l.qty>0);
    if(!ls.length){ toast('اكتب كمية مستلمة واحدة على الأقل',true); return; }
    const m=supplierPayMethods(false).find(x=>x.id===$('#rc-method').value||x.code===$('#rc-method').value);
    await receivePurchaseOrder(byId('purchase_orders',po.id),ls,$('#rc-paytype').value,m?m.id:null);
    closeModal(); toast('تم الاستلام والمخزون اتزود 📥'); render();
  };
}
/* أصناف سريعة في أول الكاشير (من الإعدادات — اختصارات الاصناف) */
function quickItemIds(){
  try{ const v=JSON.parse(appSetting('quick_items','[]')||'[]'); return Array.isArray(v)?v:[]; }catch(e){ return []; }
}
const receiptShow=(key,def)=>appSetting('receipt_'+key,def===false?'0':'1')!=='0';
const onlineOrderLink=()=>location.origin+location.pathname.replace(/[^/]*$/,'')+'order/';
function downloadText(filename,text,mime){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([text],{type:mime||'application/json;charset=utf-8'}));
  a.download=filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  toast('اتنزل ملف '+filename+' ⬇️');
}
/* اختصارات كيبورد */
document.addEventListener('keydown',e=>{
  if(!session || !DB) return;
  const ae=document.activeElement;
  const typing=ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName);
  if(e.key==='Escape'){ closeModal(); return; }
  if(typing) return;
  const go=r=>{ if(NAV.some(n=>n[0]===r && n[3].includes(session.role))){ e.preventDefault(); route=r; render(); } };
  if(e.key==='F2') go('pos');
  else if(e.key==='F3') go('orders');
  else if(e.key==='F4') go('delivery');
  else if(e.key==='F6') go('kds');
  else if(e.key==='F8') go('online');
  else if(e.key==='/' && route==='pos'){ e.preventDefault(); const s=$('#pos-search'); if(s) s.focus(); }
});


/* ---------- أقسام إضافية (augment) قبل تقسيم التابات ---------- */
function augCard(tab, title, bodyHTML){
  const d=document.createElement('div');
  d.className='card mt'; d.dataset.subtab=tab;
  d.innerHTML='<h3 class="mb">'+title+'</h3>'+bodyHTML;
  return d;
}
const rowsHTML=(rows,empty)=>rows.length?rows.join(''):'<p class="muted">'+empty+'</p>';
const lineRow=(main,side)=>'<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)"><span>'+main+'</span><span class="row">'+side+'</span></div>';
function historyRowsHTML(limit, filterFn){
  const rows=(DB.order_status_history||[]).filter(filterFn||(()=>true))
    .slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,limit||20);
  return rowsHTML(rows.map(h=>{
    const o=byId('orders',h.order_id);
    return lineRow('<b>#'+esc(o?o.order_number:'—')+'</b> '+
      (h.from_status?esc(L.status[h.from_status]||h.from_status)+' ← ':'')+
      '<b>'+esc(L.status[h.to_status]||h.to_status)+'</b>'+
      (h.note?'<br><span class="small muted">'+esc(h.note)+'</span>':''),
      '<span class="small muted">'+dateOf(h.created_at)+' '+timeOf(h.created_at)+'</span>');
  }),'مافيش سجل حالات لسه — هيتسجل تلقائيًا مع كل تغيير حالة طلب');
}
function discountsRowsHTML(limit){
  const rows=(DB.discounts_applied||[]).slice()
    .sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,limit||20);
  return rowsHTML(rows.map(d=>{
    const o=byId('orders',d.order_id);
    return lineRow('<b>#'+esc(o?o.order_number:'—')+'</b> · '+esc(d.reason||'')+
      ' <span class="badge gray">'+esc({manual:'يدوي',coupon:'كوبون',offer:'عرض'}[d.source]||d.source)+'</span>',
      '<b class="money" style="color:var(--green)">− '+money(d.amount)+'</b>');
  }),'مافيش خصومات مسجلة لسه');
}
function notificationsHTML(){
  const rows=(DB.notifications||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,15);
  return rowsHTML(rows.map(n=>lineRow(
    '<b>'+esc(n.title)+'</b>'+(n.body?'<br><span class="small muted">'+esc(n.body)+'</span>':''),
    (n.is_read?'<span class="badge gray">مقروء</span>':'<span class="badge orange">جديد</span>')+
    '<span class="small muted">'+timeOf(n.created_at)+'</span>')),
    'مافيش إشعارات لسه');
}
function reportWindow(){
  const now=Date.now(), day=86400000;
  const startToday=new Date(); startToday.setHours(0,0,0,0);
  if(reportRange==='today') return {from:startToday.getTime(),to:now,prevFrom:startToday.getTime()-day,prevTo:startToday.getTime(),label:'امبارح'};
  if(reportRange==='7') return {from:now-7*day,to:now,prevFrom:now-14*day,prevTo:now-7*day,label:'الـ7 أيام اللي قبلهم'};
  if(reportRange==='30') return {from:now-30*day,to:now,prevFrom:now-60*day,prevTo:now-30*day,label:'الـ30 يوم اللي قبلهم'};
  if(reportRange==='custom' && reportFrom && reportTo){
    const from=new Date(reportFrom+'T00:00:00').getTime(), to=new Date(reportTo+'T23:59:59').getTime();
    const len=Math.max(day,to-from);
    return {from:from,to:to,prevFrom:from-len,prevTo:from,label:'الفترة اللي قبلها بنفس الطول'};
  }
  return {from:0,to:now,prevFrom:null,prevTo:null,label:''};
}
function periodMetrics(from,to){
  const inW=iso=>{ const t=new Date(iso).getTime(); return t>=from&&t<=to; };
  const orders=DB.orders.filter(o=>inW(o.created_at)&&o.status!=='cancelled');
  const pays=DB.payments.filter(p=>inW(p.created_at));
  const sales=orders.reduce((s,o)=>s+num(o.total),0);
  const netItems=orders.reduce((s,o)=>s+num(o.subtotal)-num(o.discount),0);
  let foodCost=0;
  DB.order_items.forEach(l=>{
    const o=byId('orders',l.order_id);
    if(o&&inW(o.created_at)&&o.status!=='cancelled') foodCost+=lineFoodCost(l);
  });
  return {orders:orders.length,sales:r2(sales),avg:orders.length?r2(sales/orders.length):0,
    collected:r2(pays.reduce((s,p)=>s+num(p.amount),0)),
    tips:r2(pays.reduce((s,p)=>s+num(p.tip_amount),0)),
    discounts:r2(orders.reduce((s,o)=>s+num(o.discount),0)),
    foodCost:r2(foodCost),grossProfit:r2(netItems-foodCost),
    foodPct:netItems>0?Math.round(foodCost/netItems*1000)/10:0};
}
function augmentView(routeName, el){
  if(!el || !DB) return;
  const add=node=>el.appendChild(node);
  if(routeName==='dashboard'){
    add(augCard('alerts','🔔 الإشعارات الداخلية', notificationsHTML()+
      '<p class="small muted mt">طلبات الأونلاين الجديدة بتوصل هنا مع صوت تنبيه بيرن لحد القبول.</p>'));
  }
  if(routeName==='orders'){
    add(augCard('log','🧭 سجل حالات الطلبات', historyRowsHTML(25)));
    add(augCard('log','🏷️ الخصومات المطبقة وأسبابها', discountsRowsHTML(25)));
  }
  if(routeName==='online'){
    add(augCard('log','🔔 إشعارات الطلبات الأونلاين', notificationsHTML()));
    add(augCard('log','🧭 سجل حالات طلبات الأونلاين',
      historyRowsHTML(25,h=>{ const o=byId('orders',h.order_id); return o&&o.channel!=='pos'; })));
  }
  if(routeName==='menu'){
    const groups=DB.modifier_groups||[];
    const modsCard=augCard('mods','➕ مجموعات الإضافات',
      rowsHTML(groups.map(g=>{
        const mods=DB.modifiers.filter(m=>m.group_id===g.id);
        const linked=(DB.item_modifier_groups||[]).filter(x=>x.group_id===g.id).length;
        return lineRow('<b>'+esc(g.name)+'</b>'+(g.is_required?' <span class="badge orange">لازم اختيار</span>':'')+
          '<br><span class="small muted">'+mods.map(m=>esc(m.name)+(num(m.price)?' +'+money(m.price):'')).join(' · ')+
          ' — مربوطة بـ '+linked+' صنف</span>','');
      }),'مافيش مجموعات إضافات لسه')+
      '<button class="btn btn-orange mt" id="aug-mod-add">+ مجموعة إضافات جديدة</button>'+
      '<p class="small muted mt">ربط المجموعة بصنف بيتم من «تعديل والأحجام والإضافات» على الصنف نفسه.</p>');
    add(modsCard);
    const modBtn=modsCard.querySelector('#aug-mod-add');
    if(modBtn) modBtn.onclick=()=>modifierGroupForm(()=>render());
    const withRecipe=DB.menu_items.filter(i=>DB.recipes.some(r=>r.item_id===i.id));
    add(augCard('recipes','🥘 الوصفات وتكلفة الأصناف',
      rowsHTML(withRecipe.map(i=>{
        const cost=recipeCostOfItem(i.id);
        return lineRow('<b>'+esc(i.name)+'</b><br><span class="small muted">سعر البيع '+money(i.price)+'</span>',
          '<span class="money">تكلفة '+money(cost)+'</span>'+
          '<b class="money" style="color:var(--green)">هامش '+money(num(i.price)-cost)+'</b>');
      }),'مافيش وصفات لسه — ضيف وصفة من تعديل الصنف عشان التكلفة تتحسب وتتخصم من المخزون')+
      '<p class="small muted mt">التكلفة من مكونات الوصفة × تكلفة الوحدة في المخزون (مع نسبة الهالك).</p>'));
  }
  if(routeName==='customers'){
    const ledger=(DB.customer_credit_ledger||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    const totalCredit=DB.customers.reduce((s,c)=>s+num(c.credit_balance),0);
    add(augCard('credit','📒 كشف حساب الآجل',
      '<div class="tot-row grand"><span>إجمالي الآجل المستحق</span><span class="money">'+money(totalCredit)+'</span></div>'+
      rowsHTML(ledger.slice(0,30).map(r=>{
        const c=byId('customers',r.customer_id);
        const o=r.order_id?byId('orders',r.order_id):null;
        return lineRow('<b>'+esc(c?c.name:'عميل')+'</b> · '+(r.type==='payment'?'سداد':'آجل')+
          (o?' طلب #'+esc(orderLabel(o)):'')+'<br><span class="small muted">'+esc(r.note||'')+
          ' · '+dateOf(r.created_at)+' '+timeOf(r.created_at)+'</span>',
          '<b class="money" style="color:'+(num(r.amount)<0?'var(--green)':'var(--red)')+'">'+
          (num(r.amount)<0?'−':'+')+money(Math.abs(num(r.amount)))+'</b>'+
          '<span class="small muted">رصيد بعدها '+money(r.balance_after)+'</span>');
      }),'مافيش حركات آجل مسجلة لسه — هتتسجل مع كل دفع آجل وسداد')));
    const loy=(DB.loyalty_ledger||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    add(augCard('loyalty','⭐ سجل نقاط الولاء',
      rowsHTML(loy.slice(0,25).map(r=>{
        const c=byId('customers',r.customer_id);
        return lineRow('<b>'+esc(c?c.name:'عميل')+'</b><br><span class="small muted">'+esc(r.note||'')+
          ' · '+dateOf(r.created_at)+'</span>',
          '<b style="color:'+(num(r.points)<0?'var(--red)':'var(--green)')+'">'+
          (num(r.points)>0?'+':'')+num(r.points)+' نقطة</b>');
      }),'مافيش حركات نقاط لسه')));
  }
  if(routeName==='delivery' && session.role!=='driver'){
    const rows=(DB.driver_settlements||[]).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    const totExp=rows.reduce((s,r)=>s+num(r.amount_expected),0);
    const totSet=rows.reduce((s,r)=>s+num(r.amount_settled),0);
    add(augCard('settlements','🧾 سجل تسويات السواقين',
      '<div class="tot-row"><span>المفروض يتسلم (كل التسويات)</span><span class="money">'+money(totExp)+'</span></div>'+
      '<div class="tot-row"><span>اللي اتسلم فعليًا</span><span class="money">'+money(totSet)+'</span></div>'+
      '<div class="tot-row grand"><span>الفرق</span><span class="money" style="color:'+(totSet-totExp<0?'var(--red)':'var(--green)')+'">'+money(totSet-totExp)+'</span></div>'+
      rowsHTML(rows.slice(0,30).map(r=>{
        const d=byId('drivers',r.driver_id);
        return lineRow('<b>'+esc(d?d.name:'طيار')+'</b><br><span class="small muted">'+esc(r.note||'')+
          ' · '+dateOf(r.created_at)+' '+timeOf(r.created_at)+'</span>',
          '<span class="money">سلّم '+money(r.amount_settled)+' من '+money(r.amount_expected)+'</span>'+
          (num(r.difference)?'<b class="money" style="color:var(--red)">فرق '+money(r.difference)+'</b>':'<span class="badge green">كاملة</span>'));
      }),'مافيش تسويات مسجلة لسه — هتتسجل مع كل «تسوية كاش» من كارت الطيار')));
  }
  if(routeName==='users'){
    const members=DB.tenant_members||[];
    add(augCard('members','🔐 أعضاء المطعم (ربط الدخول الحقيقي)',
      rowsHTML(members.map(m=>lineRow('<b dir="ltr">'+esc(m.email||'—')+'</b>'+
        '<br><span class="small muted">الدور: '+esc(L.role[m.role]||m.role||'')+'</span>',
        '<span class="badge '+(m.is_active?'green':'gray')+'">'+(m.is_active?'مفعّل':'غير مفعّل')+'</span>')),
        'مافيش أعضاء مربوطين بـ Supabase Auth لسه — العزل الحقيقي بين المطاعم بيبدأ من هنا (لسه محتاج إنشاء حسابات Auth وتفعيل auth-lockdown)')+
      '<p class="small muted mt">الدخول الحالي باسم مستخدم وكلمة سر من فريق العمل. الدخول الحقيقي بـ Auth خطوة منفصلة لسه ما اتفعلتش.</p>'));
  }
  if(routeName==='shifts'){
    const shift=openShift();
    if(shift){
      const f=shiftFigures(shift);
      add(augCard('current','🤲 بقشيش الوردية',
        '<div class="tot-row"><span>إجمالي البقشيش</span><span class="money bold">'+money(f.tips||0)+'</span></div>'+
        '<div class="tot-row"><span>منه كاش في الدرج</span><span class="money">'+money(f.cashTips||0)+'</span></div>'+
        '<p class="small muted mt">البقشيش الكاش محسوب في «كاش متوقع في الدرج».</p>'));
    }
  }
  if(routeName==='marketing'){
    add(augCard('coupons','🏷️ سجل الخصومات المطبقة وأسبابها', discountsRowsHTML(25)));
  }
  if(routeName==='audit'){
    add(augCard('history','🧭 سجل حالات الطلبات', historyRowsHTML(40)));
    add(augCard('discounts','🏷️ الخصومات المطبقة وأسبابها', discountsRowsHTML(40)));
  }
  if(routeName==='reports'){
    const w=reportWindow();
    const cur=periodMetrics(w.from,w.to);
    if(w.prevFrom!=null){
      const prev=periodMetrics(w.prevFrom,w.prevTo);
      const diff=(a,b)=>{ const d=r2(a-b); const pct=b?Math.round(d/Math.abs(b)*1000)/10:null;
        return '<b class="money" style="color:'+(d>=0?'var(--green)':'var(--red)')+'">'+(d>=0?'+':'')+money(d)+
          (pct!=null?' ('+(pct>=0?'+':'')+pct+'%)':'')+'</b>'; };
      add(augCard('overview','📊 مقارنة بـ '+w.label,
        '<div class="tot-row"><span>المبيعات</span><span class="money">'+money(cur.sales)+' مقابل '+money(prev.sales)+'</span>'+diff(cur.sales,prev.sales)+'</div>'+
        '<div class="tot-row"><span>عدد الطلبات</span><span>'+cur.orders+' مقابل '+prev.orders+'</span>'+
        '<b style="color:'+(cur.orders>=prev.orders?'var(--green)':'var(--red)')+'">'+(cur.orders-prev.orders>=0?'+':'')+(cur.orders-prev.orders)+'</b></div>'+
        '<div class="tot-row"><span>متوسط الفاتورة</span><span class="money">'+money(cur.avg)+' مقابل '+money(prev.avg)+'</span>'+diff(cur.avg,prev.avg)+'</div>'+
        '<div class="tot-row"><span>المحصل</span><span class="money">'+money(cur.collected)+' مقابل '+money(prev.collected)+'</span>'+diff(cur.collected,prev.collected)+'</div>'+
        '<div class="tot-row"><span>ربح تقريبي بعد تكلفة الأكل</span><span class="money">'+money(cur.grossProfit)+' مقابل '+money(prev.grossProfit)+'</span>'+diff(cur.grossProfit,prev.grossProfit)+'</div>'));
    }
    add(augCard('items','🍳 تكلفة الأكل والربح التقريبي',
      '<div class="tot-row"><span>مبيعات الأصناف بعد الخصم</span><span class="money">'+money(cur.sales)+'</span></div>'+
      '<div class="tot-row"><span>تكلفة الأكل (من الوصفات)</span><span class="money" style="color:var(--red)">− '+money(cur.foodCost)+'</span></div>'+
      '<div class="tot-row grand"><span>ربح تقريبي قبل المصروفات</span><span class="money" style="color:var(--green)">'+money(cur.grossProfit)+'</span></div>'+
      '<div class="tot-row"><span>نسبة تكلفة الأكل</span><span class="bold">'+cur.foodPct+'%</span></div>'+
      '<p class="small muted mt">تقريبي: الأصناف اللي ليها وصفة بس هي اللي بتتحسب تكلفتها. كل ما الوصفات تكمل، الرقم يقرب للحقيقي.</p>'));
    const byReason={};
    (DB.discounts_applied||[]).forEach(d=>{
      const t=new Date(d.created_at).getTime();
      if(t>=w.from&&t<=w.to){ const k=d.reason||'بدون سبب'; byReason[k]=(byReason[k]||0)+num(d.amount); }
    });
    add(augCard('discounts','🏷️ الخصومات حسب السبب',
      rowsHTML(Object.entries(byReason).sort((a,b)=>b[1]-a[1]).map(([k,v])=>
        lineRow(esc(k),'<b class="money" style="color:var(--green)">− '+money(v)+'</b>')),
        'مافيش خصومات مسجلة بأسباب في الفترة دي')));
    add(augCard('expenses','🤲 البقشيش',
      '<div class="tot-row grand"><span>إجمالي بقشيش الفترة</span><span class="money">'+money(cur.tips)+'</span></div>'+
      '<p class="small muted mt">بيتسجل من شاشة الدفع مع كل فاتورة.</p>'));
  }
}

/* ---------- تابات داخلية لكل صفحة ---------- */
const SUBTAB_DEFS={
  dashboard:[['overview','📊 نظرة عامة'],['alerts','🔔 التنبيهات والإشعارات']],
  orders:[['list','📋 الطلبات'],['log','🧭 السجل والخصومات']],
  online:[['list','🌐 الطلبات'],['log','🔔 الإشعارات والسجل']],
  menu:[['items','🍽️ الأصناف'],['cats','🗂️ التصنيفات'],['mods','➕ الإضافات'],['recipes','🥘 الوصفات والتكلفة']],
  inventory:[['items','📦 المكونات'],['batches','🏷️ الدفعات والصلاحية'],['counts','📋 الجرد'],['moves','🔁 الحركات']],
  suppliers:[['suppliers','🚚 الموردين'],['newpo','🧾 أمر شراء جديد'],['pos','🧾 أوامر الشراء'],['direct','📥 استلام مباشر'],['balances','💳 الأرصدة والتقارير']],
  customers:[['list','👥 العملاء'],['credit','📒 كشف حساب الآجل'],['loyalty','⭐ نقاط الولاء']],
  marketing:[['channels','📡 قنوات الطلبات'],['offers','🎁 العروض'],['combos','🍱 الكومبو'],['coupons','🏷️ الكوبونات'],
    ['loyalty','⭐ الولاء'],['gifts','🎁 الهدايا'],['reviews','⭐ التقييمات'],['campaigns','💬 الحملات']],
  delivery:[['orders','🛵 الطلبات'],['drivers','🧑‍✈️ الطيارين'],['zones','📍 مناطق التوصيل'],['settlements','🧾 تسويات السواقين']],
  reservations:[['res','📅 الحجوزات'],['wait','⏳ قائمة الانتظار']],
  shifts:[['current','💰 الوردية الحالية'],['moves','💸 حركات الخزنة والمصروفات'],['history','🗂️ ورديات سابقة']],
  reports:[['overview','📊 نظرة عامة والمقارنة'],['sales','💵 المبيعات'],['items','🍳 الأصناف وتكلفة الأكل'],
    ['discounts','🏷️ الخصومات والإلغاءات'],['expenses','💸 المصروفات والبقشيش']],
  audit:[['log','🕵️ سجل التدقيق'],['history','🧭 سجل حالات الطلبات'],['discounts','🏷️ الخصومات المطبقة']],
  users:[['team','👥 فريق العمل'],['roles','🔐 الصلاحيات'],['members','🧑‍💻 أعضاء المطعم والدخول']],
  settings:[['shop','المحل والفاتورة'],['pay','طرق الدفع'],['sync','المزامنة والنسخ الاحتياطي'],
    ['online','الديليفري والاون لاين'],['pins','ارقام سرية'],['numbering','الترقيم'],
    ['branches','الفروع'],['shortcuts','اختصارات الاصناف']]
};
const SUBTAB_KEYWORDS={
  dashboard:[['alerts',['تنبيهات','إشعارات','مخزون منخفض']]],
  menu:[['cats',['تصنيف']],['mods',['إضافات']],['recipes',['وصفات','تكلفة']]],
  inventory:[['batches',['دفعات','صلاحية']],['counts',['جرد']],['moves',['حركات']]],
  suppliers:[['newpo',['أمر شراء جديد']],['direct',['استلام مباشر']],['pos',['أوامر الشراء']],['balances',['أرصدة']]],
  marketing:[['channels',['قنوات']],['offers',['العروض']],['combos',['كومبو']],['coupons',['أكواد الخصم','كوبون','الخصومات المطبقة']],
    ['gifts',['بطاقات الهدايا','هدايا']],['loyalty',['نقاط الولاء','الولاء']],['reviews',['تقييمات']],['campaigns',['حملات']]],
  delivery:[['settlements',['تسويات']],['drivers',['الطيارين']],['zones',['مناطق التوصيل']],['orders',['طلبات الدليفري']]],
  reservations:[['wait',['الانتظار']],['res',['الحجوزات']]],
  shifts:[['history',['ورديات سابقة']],['moves',['حركات الخزنة','مصروفات النهاردة']],
    ['current',['الدفعات حسب الطريقة','وردية مفتوحة','بقشيش']]],
  reports:[['discounts',['أكبر الخصومات','الإلغاءات','الاسترجاعات','الخصومات حسب']],
    ['expenses',['المصروفات','البقشيش']],
    ['items',['مبيعات الأصناف','تكلفة الأكل']],
    ['overview',['مقارنة']],
    ['sales',['تفصيل المبيعات','حسب القناة','حسب نوع','حسب طريقة','بالساعة','حسب الموظف']]],
  users:[['roles',['الصلاحيات']],['members',['أعضاء المطعم']],['team',['فريق العمل']]],
  settings:[['shop',['المحل والفاتورة']],['pay',['طرق الدفع']],['sync',['المزامنة والنسخ']],
    ['online',['الديليفري والاون لاين']],['pins',['ارقام سرية']],['numbering',['الترقيم']],
    ['branches',['الفروع']],['shortcuts',['اختصارات الاصناف']]]
};
const subtabMemory={};
function subtabSelected(routeName, defs){
  let v=subtabMemory[routeName];
  if(!v){ try{ v=sessionStorage.getItem('restaurant_subtab_'+routeName)||''; }catch(e){} }
  return defs.some(d=>d[0]===v)?v:defs[0][0];
}
function applySubtabs(routeName, el){
  if(!el) return;
  if(routeName==='delivery' && session && session.role==='driver') return;
  let defs=SUBTAB_DEFS[routeName];
  if(routeName==='tables'){
    const areas=DB.dining_areas.filter(a=>a.branch_id===branch().id);
    if(areas.length<2) return;
    defs=areas.map(a=>[a.name,'🪑 '+a.name]);
  }
  if(!defs) return; /* كاشير/KDS/خريطة صالة: تقسيمها هيضر الشغل أو متقسمة أصلًا */
  /* فك الشبكات اللي جواها كروت بعناوين عشان كل كارت يروح تابه */
  const nodes=[];
  Array.from(el.children).forEach(child=>{
    if(child.classList && child.classList.contains('grid') && !child.classList.contains('kpis') &&
       !child.classList.contains('orders-grid') && !child.classList.contains('tables-grid') &&
       !child.classList.contains('kds-grid') && !child.id && child.children.length>1 &&
       Array.from(child.children).every(c=>c.querySelector && c.querySelector('h3'))){
      Array.from(child.children).forEach(c=>nodes.push(c));
    } else nodes.push(child);
  });
  /* عناصر ثابتة فوق التابات (بحث/أدوات بتخص الصفحة كلها) */
  const pinned=[];
  const isPinned=(node,idx)=>{
    if(routeName==='tables' && idx===0) return true;
    if(routeName==='inventory' && node.classList.contains('toolbar')) return true;
    if(routeName==='customers' && node.classList.contains('toolbar')) return true;
    if(routeName==='audit' && node.classList.contains('toolbar')) return true;
    if(routeName==='orders' && node.classList.contains('toolbar')) return true;
    if(routeName==='reports' && (node.classList.contains('tabs') ||
       (node.classList.contains('row') && node.querySelector('#csv-orders')) ||
       node.querySelector && node.querySelector('#rr-go'))) return true;
    return false;
  };
  /* تجميع: عنوان + اللي بعده، أو كارت بعنوانه */
  const groups=[];
  let cur=null;
  nodes.forEach((node,idx)=>{
    if(isPinned(node,idx)){ pinned.push(node); return; }
    const h3=node.tagName==='H3'?node:(node.querySelector?node.querySelector(':scope > h3, :scope > .spread > h3'):null);
    const headingOnly=node.tagName==='H3' ||
      ((node.classList.contains('spread')||node.classList.contains('row')) && h3 && !node.classList.contains('card'));
    if(headingOnly){
      cur={heading:h3?h3.textContent.trim():'',nodes:[node]};
      groups.push(cur);
    } else if(cur && cur.nodes.length===1 && cur.heading && !node.dataset.subtab &&
              !(node.classList.contains('card') && h3)){
      cur.nodes.push(node); cur=null;
    } else {
      cur={heading:h3?h3.textContent.trim():'',nodes:[node]};
      groups.push(cur); cur=null;
    }
  });
  const classify=g=>{
    const tagged=g.nodes.find(n=>n.dataset && n.dataset.subtab);
    if(tagged) return tagged.dataset.subtab;
    if(routeName==='tables') return defs.some(d=>d[0]===g.heading)?g.heading:defs[0][0];
    if(g.nodes.some(n=>n.id==='cat-admin')) return 'cats';
    if(g.nodes.some(n=>n.id==='cust-grid')) return 'list';
    if(g.nodes.some(n=>n.classList && n.classList.contains('kpis')))
      return routeName==='shifts'?'current':'overview';
    const kws=SUBTAB_KEYWORDS[routeName]||[];
    for(const [key,words] of kws) if(words.some(w=>g.heading.includes(w))) return key;
    return defs[0][0];
  };
  const byTab={};
  groups.forEach(g=>{ const k=classify(g); (byTab[k]=byTab[k]||[]).push(g); });
  const usedDefs=defs.filter(d=>byTab[d[0]] && byTab[d[0]].length);
  if(usedDefs.length<2) return;
  const selected=subtabSelected(routeName, usedDefs);
  const bar=document.createElement('div');
  bar.className='subtabs'; bar.setAttribute('role','tablist');
  bar.innerHTML=usedDefs.map(d=>'<button role="tab" data-subtab-btn="'+esc(d[0])+'" class="'+
    (d[0]===selected?'on':'')+'" aria-selected="'+(d[0]===selected)+'">'+esc(d[1])+'</button>').join('');
  const panels={};
  usedDefs.forEach(d=>{
    const panel=document.createElement('div');
    panel.className='subtab-panel'; panel.dataset.subtabPanel=d[0];
    panel.style.display=d[0]===selected?'':'none';
    byTab[d[0]].forEach(g=>g.nodes.forEach(n=>panel.appendChild(n)));
    panels[d[0]]=panel;
  });
  pinned.forEach(n=>el.appendChild(n));
  el.appendChild(bar);
  usedDefs.forEach(d=>el.appendChild(panels[d[0]]));
  bar.querySelectorAll('[data-subtab-btn]').forEach(b=>b.onclick=()=>{
    const key=b.dataset.subtabBtn;
    subtabMemory[routeName]=key;
    try{ sessionStorage.setItem('restaurant_subtab_'+routeName,key); }catch(e){}
    bar.querySelectorAll('[data-subtab-btn]').forEach(x=>{
      x.classList.toggle('on',x===b); x.setAttribute('aria-selected',x===b); });
    Object.keys(panels).forEach(k=>{ panels[k].style.display=k===key?'':'none'; });
  });
}


/* ---------- بداية التشغيل ---------- */
(async function boot(){
  $('#app').innerHTML='<div class="login-wrap"><div class="login-card" style="text-align:center"><div class="logo-mark">ج</div><h2>كاشير المطاعم</h2><p class="muted mt">بنجهز السيستم…</p></div></div>';
  await loadData();
  if(session && !DB.app_users.some(u=>u.id===session.user_id && u.is_active!==false)){
    /* جلسة قديمة مش موجودة في البيانات الحالية */
    const u=DB.app_users.find(x=>x.username===session.username);
    if(u){ session={tenant_id:u.tenant_id,user_id:u.id,username:u.username,full_name:u.full_name,role:u.role}; }
    else { session=null; localStorage.removeItem(SESSION_KEY); }
  }
  if(session) route=homeForRole(session.role);
  render();
  if(MODE==='live' && outbox.length) processOutbox(); /* الطابور الواقف يفرغ من أول الفتح */
  if(session) checkPlatformLicense();
})();
