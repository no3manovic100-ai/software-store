"use strict";
/* ===== كل الفورمات: عميل، تجديد، نظام، طلب تجربة، تذكرة دعم ===== */

/* ---------- عميل ---------- */
var draft = null;
function openClient(id, prefill){
  var c = id ? DB.clients.find(function(x){return x.id===id;}) : null;
  var today = new Date().toISOString().slice(0,10);
  draft = c ? JSON.parse(JSON.stringify(c)) : Object.assign(
    {id:null,name:"",phone:"",email:"",type:"shared",system:DB.systems[0].id,plan:"basic",
     features:[],addons:[],customPrice:"",start:today,end:"",status:"trial",graceDays:5,
     gmail:"",github:"",supabase:"",liveUrl:"",version:"",prov:"none",loginCode:"",notes:""},
    prefill || {});
  if(!draft.end){
    var e=new Date();
    e.setDate(e.getDate() + (draft.status==="trial" ? (DB.settings.trialDays||14) : 30));
    draft.end = e.toISOString().slice(0,10);
  }
  if(!draft.features.length) applyPlanFeatures();
  renderClientModal();
  document.getElementById("overlay").classList.add("on");
}
function applyPlanFeatures(){
  draft.features = featuresOf(draft.system)
    .filter(function(f){ return PLAN_ORDER[f.plan] <= PLAN_ORDER[draft.plan]; })
    .map(function(f){ return f.id; });
  draft.addons = (draft.addons||[]).filter(function(id){ return draft.features.indexOf(id)<0; });
}
function renderClientModal(){
  var d=draft, ded=d.type==="dedicated";
  document.getElementById("modalBox").innerHTML =
    '<h2>'+(d.id ? "تعديل عميل" : "عميل جديد")+'</h2>'
    + '<div class="mut">اختار النوع والنظام والباقة، وعدّل صلاحيات العميل وإضافاته زي ما تحب.</div>'
    + '<div class="frm">'
    + '<div class="full"><label class="f">نوع العميل</label><div class="seg">'
    + '<button class="'+(!ded?"on":"")+'" onclick="draft.type=\'shared\';renderClientModal()">👥 Shared — على قاعدة النظام المشتركة</button>'
    + '<button class="'+(ded?"on":"")+'" onclick="draft.type=\'dedicated\';renderClientModal()">🏢 Dedicated — حسابات وبنية مستقلة</button>'
    + '</div></div>'
    + field("اسم العميل / المحل", '<input class="inp" value="'+esc(d.name)+'" oninput="draft.name=this.value" placeholder="مثال: سوبر ماركت النور">')
    + field("رقم الموبايل", '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.phone)+'" oninput="draft.phone=this.value">')
    + field("النظام", '<select class="inp" onchange="draft.system=this.value;applyPlanFeatures();renderClientModal()">'
        + DB.systems.map(function(s){
            return '<option value="'+s.id+'"'+(d.system===s.id?" selected":"")+'>'
              + s.icon+" "+esc(s.name)+"</option>";
          }).join("") + '</select>')
    + field("الباقة", '<select class="inp" onchange="draft.plan=this.value;applyPlanFeatures();renderClientModal()">'
        + Object.keys(PLANS).map(function(k){
            return '<option value="'+k+'"'+(d.plan===k?" selected":"")+'>'
              + PLANS[k].name+" — "+money(PLANS[k].price)+"/شهر</option>";
          }).join("") + '</select>')
    + '<div class="full"><label class="f">الصلاحيات والمميزات المفتوحة للعميل</label><div class="checks">'
    + featuresOf(d.system).map(function(f){
        var inPlan = PLAN_ORDER[f.plan] <= PLAN_ORDER[d.plan];
        var on = d.features.indexOf(f.id)>=0 || d.addons.indexOf(f.id)>=0;
        return '<label class="chk'+(inPlan?"":" addon")+'">'
          + '<input type="checkbox" '+(on?"checked":"")+' onchange="toggleFeature(\''+f.id+'\',this.checked)">'
          + '<span><b>'+esc(f.name)+'</b><span>'+esc(f.desc)+" · "
          + (inPlan ? "ضمن باقة "+PLANS[f.plan].name : "إضافة لوحدها بـ "+money(f.addonPrice)+"/شهر")
          + '</span></span></label>';
      }).join("")
    + '</div><div class="mut" style="margin-top:6px">المميزات اللي بره الباقة تقدر تفتحها للعميل ده بس كإضافة بسعرها، من غير ما تنقله لباقة أعلى.</div></div>'
    + field("بداية الاشتراك", '<input type="date" class="inp" value="'+d.start+'" onchange="draft.start=this.value">')
    + field("نهاية الاشتراك", '<input type="date" class="inp" value="'+d.end+'" onchange="draft.end=this.value">')
    + field("الحالة", '<select class="inp" onchange="draft.status=this.value">'
        + ["trial","active","suspended"].map(function(k){
            return '<option value="'+k+'"'+(d.status===k?" selected":"")+'>'+STATUS[k].n+'</option>';
          }).join("") + '</select>')
    + field("فترة السماح بعد الانتهاء (أيام)",
        '<input type="number" min="0" class="inp" value="'+(d.graceDays||0)+'" onchange="draft.graceDays=Number(this.value)">')
    + field("سعر شهري مخصص (اختياري)",
        '<input type="number" min="0" class="inp" value="'+esc(d.customPrice==null?"":d.customPrice)
        +'" placeholder="سيبه فاضي للحساب التلقائي" onchange="draft.customPrice=this.value===\'\'?\'\':Number(this.value);renderClientModal()">')
    + field("كود دخول العميل (Shared)",
        '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.loginCode||"")
        +'" placeholder="بيتولد من زرار توليد دخول" oninput="draft.loginCode=this.value">')
    + (ded
        ? '<div class="full"><label class="f">حسابات وبنية العميل المستقلة</label></div>'
          + field("Gmail العميل", '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.gmail||"")+'" oninput="draft.gmail=this.value" placeholder="client@gmail.com">')
          + field("رابط GitHub", '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.github||"")+'" oninput="draft.github=this.value" placeholder="https://github.com/…">')
          + field("رابط مشروع Supabase", '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.supabase||"")+'" oninput="draft.supabase=this.value" placeholder="https://supabase.com/dashboard/project/…">')
          + field("رابط النظام المنشور", '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.liveUrl||"")+'" oninput="draft.liveUrl=this.value">')
          + field("حالة التجهيز", '<select class="inp" onchange="draft.prov=this.value">'
              + Object.keys(PROV).map(function(k){
                  return '<option value="'+k+'"'+((d.prov||"none")===k?" selected":"")+'>'+PROV[k].n+'</option>';
                }).join("") + '</select>')
          + '<div class="full mut">كلمات السر والتوكنز مش بتتخزن هنا أبدًا، روابط ومراجع بس. حسابك الرئيسي بيتدعى Developer على حسابات العميل.</div>'
        : "")
    + '<div class="full"><label class="f">ملاحظات</label>'
    + '<textarea class="inp" rows="2" oninput="draft.notes=this.value">'+esc(d.notes||"")+'</textarea></div>'
    + '<div class="full totalbox"><div><b>الإجمالي الشهري</b><div class="mut">باقة '+PLANS[d.plan].name+" "+money(PLANS[d.plan].price)
    + ((d.addons||[]).length ? " + إضافات "+money(clientPrice(d)-PLANS[d.plan].price) : "")
    + (d.customPrice!=="" && d.customPrice!=null ? " · بسعر مخصص" : "")
    + '</div></div><div class="big">'+money(clientPrice(d))+'<span style="font-size:13px;color:var(--mut)"> /شهر</span></div></div>'
    + '</div>'
    + '<div class="mfoot"><button class="btn primary" onclick="saveClient()">حفظ العميل</button>'
    + (ded && d.id ? '<button class="btn orange" onclick="saveClient(true)">حفظ + إنشاء المشروع</button>' : "")
    + '<button class="btn" onclick="closeModal()">إلغاء</button>'
    + (d.id ? '<span style="flex:1"></span><button class="btn danger" onclick="deleteClient()">حذف العميل</button>' : "")
    + '</div>';
}
function toggleFeature(id, on){
  var f = featuresOf(draft.system).find(function(x){ return x.id===id; });
  var inPlan = PLAN_ORDER[f.plan] <= PLAN_ORDER[draft.plan];
  draft.features = draft.features.filter(function(x){ return x!==id; });
  draft.addons = draft.addons.filter(function(x){ return x!==id; });
  if(on){ if(inPlan) draft.features.push(id); else draft.addons.push(id); }
  renderClientModal();
}
async function saveClient(andProvision){
  if(!draft.name.trim()){ toast("اكتب اسم العميل الأول"); return; }
  var isNew = !draft.id;
  var trialId = draft.trialId; delete draft.trialId;
  try{ await apiSaveClient(draft); }
  catch(err){ apiErr("مش قادر أحفظ العميل", err); return; }
  var i = DB.clients.findIndex(function(x){ return x.id===draft.id; });
  if(i>=0) DB.clients[i]=draft; else DB.clients.unshift(draft);
  if(trialId){
    var t=DB.trials.find(function(x){ return x.id===trialId; });
    if(t) t.status="converted";
    apiUpdateTrial(trialId, "converted");
  }
  closeModal();
  logAct((isNew ? "اتضاف عميل " : "اتعدل عميل ") + draft.name
    + " ("+(draft.type==="shared"?"Shared":"Dedicated")+" · "+sysById(draft.system).name+")");
  location.hash = "#/" + draft.type;
  render();
  toast(isNew ? "اتضاف العميل "+draft.name : "اتحفظت تعديلات "+draft.name);
  if(andProvision) provision(draft.id);
}
async function deleteClient(){
  if(!confirm("حذف اشتراك العميل "+draft.name+" نهائيًا؟ مدفوعاته هتفضل مسجلة.")) return;
  try{ await apiDeleteClient(draft); }
  catch(err){ apiErr("مش قادر أحذف العميل", err); return; }
  DB.clients = DB.clients.filter(function(x){ return x.id!==draft.id; });
  closeModal(); render();
  logAct("اتحذف عميل "+draft.name);
  toast("اتحذف العميل");
}

/* ---------- تجديد اشتراك ---------- */
var renewDraft = null;
function openRenew(id){
  var c=DB.clients.find(function(x){ return x.id===id; }); if(!c) return;
  renewDraft = {clientId:id, months:1, amount:clientPrice(c), method:"تحويل"};
  renderRenew();
  document.getElementById("overlay").classList.add("on");
}
function renderRenew(){
  var c=DB.clients.find(function(x){ return x.id===renewDraft.clientId; });
  var base=new Date(Math.max(new Date(), new Date(c.end)));
  var ne=new Date(base); ne.setMonth(ne.getMonth()+renewDraft.months);
  document.getElementById("modalBox").innerHTML =
    '<h2>تجديد اشتراك '+esc(c.name)+'</h2>'
    + '<div class="mut">'+esc(sysById(c.system).name)+" · باقة "+PLANS[c.plan].name
    + " · الاشتراك الحالي يخلص "+c.end+'</div>'
    + '<div class="frm">'
    + field("مدة التجديد",
        '<select class="inp" onchange="renewDraft.months=Number(this.value);'
        + 'renewDraft.amount=Math.round('+clientPrice(c)+'*renewDraft.months*(renewDraft.months===12?10/12:1));renderRenew()">'
        + [1,3,6,12].map(function(m){
            return '<option value="'+m+'"'+(renewDraft.months===m?" selected":"")+'>'
              + (m===12 ? "سنة (بسعر 10 شهور)" : m+" شهر") + '</option>';
          }).join("") + '</select>')
    + field("المبلغ المدفوع (جنيه)",
        '<input type="number" class="inp" value="'+renewDraft.amount+'" onchange="renewDraft.amount=Number(this.value)">')
    + field("طريقة الدفع",
        '<select class="inp" onchange="renewDraft.method=this.value">'
        + ["تحويل","كاش","محفظة","انستاباي"].map(function(m){
            return '<option'+(renewDraft.method===m?" selected":"")+'>'+m+'</option>';
          }).join("") + '</select>')
    + '<div class="full totalbox"><div><b>النهاية الجديدة</b><div class="mut">من '+c.end+'</div></div>'
    + '<div class="big" style="font-size:20px">'+ne.toISOString().slice(0,10)+'</div></div>'
    + '</div><div class="mfoot">'
    + '<button class="btn primary" onclick="doRenew()">تأكيد التجديد وتسجيل الدفع</button>'
    + '<button class="btn" onclick="closeModal()">إلغاء</button></div>';
}
async function doRenew(){
  var c=DB.clients.find(function(x){ return x.id===renewDraft.clientId; }); if(!c) return;
  var base=new Date(Math.max(new Date(), new Date(c.end)));
  base.setMonth(base.getMonth()+renewDraft.months);
  c.end = base.toISOString().slice(0,10);
  if(c.status!=="suspended") c.status="active";
  var pay = {id:uid(), clientId:c.id, amount:renewDraft.amount,
    method:renewDraft.method, date:new Date().toISOString().slice(0,10),
    note:"تجديد "+renewDraft.months+" شهر"};
  DB.payments.unshift(pay);
  apiUpdateProduct(c.id, {ends_at:c.end, status:c.status});
  var payId = await apiInsertPayment(pay);
  if(payId) pay.id = payId;
  closeModal(); render();
  logAct("اتجدد اشتراك "+c.name+" لحد "+c.end+" ("+money(renewDraft.amount)+")");
  toast("اتجدد اشتراك "+c.name+" لحد "+c.end);
}

/* ---------- نظام جديد / تعديل نظام ----------
   إضافة نظام بتولّد له صفحة عرض لوحده على #system/<slug> */
var sysDraft = null;
function openSystem(id){
  var s = id ? DB.systems.find(function(x){ return x.id===id; }) : null;
  sysDraft = s ? JSON.parse(JSON.stringify(s)) : {
    id:"", name:"", owner:"", icon:"🧩", category:"", priceM:99, priceY:990,
    trialDays:DB.settings.trialDays||14, version:"", status:"active", visible:true,
    order:DB.systems.length+1, desc:"", appUrl:"", backendRef:"", shots:["🖥️|الشاشة الرئيسية"]
  };
  renderSystemModal();
  document.getElementById("overlay").classList.add("on");
}
function renderSystemModal(){
  var d=sysDraft, isNew=!DB.systems.some(function(x){ return x.id===d.id; }) || !d.id;
  document.getElementById("modalBox").innerHTML =
    '<h2>'+(isNew ? "نظام جديد" : "تعديل "+esc(d.name))+'</h2>'
    + '<div class="mut">أول ما تحفظ، النظام هيبقى له صفحة عرض لوحده بالمميزات والصور والأسعار، '
    + 'وزرار طلب تجربة بيوصلك في تبويب طلبات التجربة.</div>'
    + '<div class="frm">'
    + field("اسم النظام *", '<input class="inp" value="'+esc(d.name)+'" oninput="sysDraft.name=this.value" placeholder="مثال: كاشير الصيدلية">')
    + field("رابط الصفحة (slug بالإنجليزي) *",
        '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.id)
        +'" placeholder="pharmacy" oninput="sysDraft.id=this.value.toLowerCase().replace(/[^a-z0-9-]/g,\'\')">')
    + field("الأيقونة (إيموجي أو حرف)", '<input class="inp" value="'+esc(d.icon)+'" oninput="sysDraft.icon=this.value">')
    + field("التصنيف", '<input class="inp" value="'+esc(d.category)+'" oninput="sysDraft.category=this.value" placeholder="مثال: صيدليات">')
    + field("ترتيب العرض", '<input type="number" class="inp" value="'+(d.order||1)+'" onchange="sysDraft.order=Number(this.value)">')
    + field("السعر الشهري يبدأ من (جنيه)", '<input type="number" class="inp" value="'+d.priceM+'" onchange="sysDraft.priceM=Number(this.value)">')
    + field("السعر السنوي (جنيه)", '<input type="number" class="inp" value="'+d.priceY+'" onchange="sysDraft.priceY=Number(this.value)">')
    + field("أيام التجربة المجانية", '<input type="number" class="inp" value="'+d.trialDays+'" onchange="sysDraft.trialDays=Number(this.value)">')
    + field("رابط تشغيل النظام للعميل", '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.appUrl)+'" oninput="sysDraft.appUrl=this.value" placeholder="https://…">')
    + field("مرجع قاعدة البيانات (ليك أنت بس)", '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.backendRef)+'" oninput="sysDraft.backendRef=this.value">')
    + '<div class="full"><label class="f">وصف النظام (بيظهر في صفحته)</label>'
    + '<textarea class="inp" rows="3" oninput="sysDraft.desc=this.value">'+esc(d.desc||"")+'</textarea></div>'
    + '<div class="full"><label class="f">صور شاشات النظام — سطر لكل صورة</label>'
    + '<textarea class="inp" rows="4" dir="ltr" style="text-align:right" '
    + 'placeholder="https://…/shot1.png|شاشة الكاشير" '
    + 'oninput="sysDraft.shots=this.value.split(\'\\n\').map(function(x){return x.trim()}).filter(Boolean)">'
    + esc((d.shots||[]).join("\n")) + '</textarea>'
    + '<div class="mut">حط رابط صورة وبعده | وعنوانها. في النسخة التجريبية تقدر تكتب إيموجي بدل الرابط كصورة مؤقتة.</div></div>'
    + '<div class="full"><label class="chk"><input type="checkbox" '+(d.visible?"checked":"")
    + ' onchange="sysDraft.visible=this.checked"><span><b>ظاهر في المتجر</b>'
    + '<span>العملاء يشوفوا النظام وصفحته في موقع العرض</span></span></label></div>'
    + '</div>'
    + '<div class="mfoot"><button class="btn primary" onclick="saveSystem()">'
    + (isNew ? "حفظ وتوليد صفحة النظام" : "حفظ التعديلات") + '</button>'
    + '<button class="btn" onclick="closeModal()">إلغاء</button></div>';
}
async function saveSystem(){
  if(!sysDraft.name.trim()){ toast("اكتب اسم النظام"); return; }
  if(!sysDraft.id.trim()){ toast("اكتب رابط الصفحة بالإنجليزي (slug)"); return; }
  var i = DB.systems.findIndex(function(x){ return x.id===sysDraft.id; });
  var isNew = i < 0;
  if(!isNew) sysDraft.dbId = DB.systems[i].dbId;
  try{ await apiSaveSystem(sysDraft); }
  catch(err){ apiErr("مش قادر أحفظ النظام", err); return; }
  if(isNew) DB.systems.push(sysDraft); else DB.systems[i] = sysDraft;
  closeModal();
  logAct((isNew ? "اتضاف نظام جديد: " : "اتعدل نظام ") + sysDraft.name);
  toast(isNew ? "اتولدت صفحة "+sysDraft.name+" ✅" : "اتحفظت تعديلات "+sysDraft.name);
  openSystemPage(sysDraft.id);
}

/* ---------- طلب تجربة (يدوي أو من صفحة النظام) ---------- */
var trialDraft = null;
function openTrial(){ openTrialRequest(DB.systems[0].id, "basic", true); }
function openTrialRequest(systemId, plan, manual){
  trialDraft = {name:"", phone:"", system:systemId, plan:plan || "basic",
                source: manual ? "يدوي" : "صفحة النظام", notes:""};
  renderTrialModal(manual);
  document.getElementById("overlay").classList.add("on");
}
function renderTrialModal(manual){
  var d=trialDraft, s=sysById(d.system);
  document.getElementById("modalBox").innerHTML =
    '<h2>طلب تجربة '+esc(s.name)+'</h2>'
    + '<div class="mut">تجربة مجانية '+s.trialDays+' يوم. الطلب هيظهر في تبويب طلبات التجربة عشان تتابع وتحوله لعميل.</div>'
    + '<div class="frm">'
    + field("الاسم / اسم المحل *", '<input class="inp" value="'+esc(d.name)+'" oninput="trialDraft.name=this.value">')
    + field("رقم الموبايل / واتساب *", '<input class="inp" dir="ltr" style="text-align:right" value="'+esc(d.phone)+'" oninput="trialDraft.phone=this.value">')
    + field("النظام", '<select class="inp" onchange="trialDraft.system=this.value;renderTrialModal('+(manual?"true":"false")+')">'
        + DB.systems.map(function(x){
            return '<option value="'+x.id+'"'+(d.system===x.id?" selected":"")+'>'+x.icon+" "+esc(x.name)+'</option>';
          }).join("") + '</select>')
    + field("الباقة المهتم بيها", '<select class="inp" onchange="trialDraft.plan=this.value">'
        + Object.keys(PLANS).map(function(k){
            return '<option value="'+k+'"'+(d.plan===k?" selected":"")+'>'
              + PLANS[k].name+" — "+money(PLANS[k].price)+"/شهر</option>";
          }).join("") + '</select>')
    + field("مصدر الطلب", '<select class="inp" onchange="trialDraft.source=this.value">'
        + ["صفحة النظام","الموقع","واتساب","يدوي","ترشيح عميل"].map(function(m){
            return '<option'+(d.source===m?" selected":"")+'>'+m+'</option>';
          }).join("") + '</select>')
    + '<div class="full"><label class="f">ملاحظات</label>'
    + '<textarea class="inp" rows="2" oninput="trialDraft.notes=this.value">'+esc(d.notes)+'</textarea></div>'
    + '</div><div class="mfoot">'
    + '<button class="btn primary" onclick="saveTrial()">إرسال طلب التجربة</button>'
    + '<button class="btn" onclick="closeModal()">إلغاء</button></div>';
}
async function saveTrial(){
  if(!trialDraft.name.trim() || !trialDraft.phone.trim()){
    toast("اكتب الاسم ورقم الموبايل"); return;
  }
  var row = Object.assign({id:uid(), date:new Date().toISOString().slice(0,10), status:"new"}, trialDraft);
  try{ row.id = await apiSaveTrial(trialDraft); }
  catch(err){ apiErr("مش قادر أبعت طلب التجربة", err); return; }
  DB.trials.unshift(row);
  closeModal();
  logAct("طلب تجربة جديد: "+trialDraft.name+" ("+sysById(trialDraft.system).name+")");
  toast("وصل طلب التجربة ✅ هتلاقيه في تبويب طلبات التجربة");
  if(curView!=="syspage") render();
}

/* ---------- تذكرة دعم ---------- */
var ticketDraft = null;
function openTicket(){
  ticketDraft = {title:"", system:DB.systems[0].id, client:""};
  document.getElementById("modalBox").innerHTML =
    '<h2>تذكرة دعم جديدة</h2><div class="frm">'
    + '<div class="full">' + field("عنوان المشكلة *",
        '<input class="inp" oninput="ticketDraft.title=this.value" placeholder="مثال: الطابعة مش بتطبع">') + '</div>'
    + field("العميل", '<input class="inp" list="clientNames" oninput="ticketDraft.client=this.value">'
        + '<datalist id="clientNames">'
        + DB.clients.map(function(c){ return '<option value="'+esc(c.name)+'">'; }).join("")
        + '</datalist>')
    + field("النظام", '<select class="inp" onchange="ticketDraft.system=this.value">'
        + DB.systems.map(function(s){
            return '<option value="'+s.id+'">'+s.icon+" "+esc(s.name)+"</option>";
          }).join("") + '</select>')
    + '</div><div class="mfoot">'
    + '<button class="btn primary" onclick="saveTicket()">فتح التذكرة</button>'
    + '<button class="btn" onclick="closeModal()">إلغاء</button></div>';
  document.getElementById("overlay").classList.add("on");
}
async function saveTicket(){
  if(!ticketDraft.title.trim()){ toast("اكتب عنوان المشكلة"); return; }
  var row = Object.assign(
    {id:uid(), date:new Date().toISOString().slice(0,10), status:"open"}, ticketDraft);
  try{ row.id = await apiSaveTicket(ticketDraft); }
  catch(err){ apiErr("مش قادر أفتح التذكرة", err); return; }
  DB.tickets.unshift(row);
  closeModal(); render();
  logAct("اتفتحت تذكرة دعم: "+ticketDraft.title);
  toast("اتفتحت التذكرة ("+sysById(ticketDraft.system).name+")");
}
