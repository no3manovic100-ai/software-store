/* سيستم إدارة الجيم — الحقيقي، مربوط بـ Supabase (Auth + REST).
   السيرفر أولًا: كل البيانات من قاعدة البيانات، والجهاز بيحفظ الجلسة وتفضيلات الشكل بس.
   ممنوع أي باسورد أو service_role هنا — المفتاح العام من config.js بس. */
(function () {
  "use strict";
  var CFG = window.GYM_CONFIG || {};
  var BASE = (CFG.supabaseUrl || "").replace(/\/$/, "");
  var KEY = CFG.supabaseAnonKey || "";
  var TITLES = {home:"الرئيسية",checkin:"تسجيل الحضور",members:"الأعضاء","member-profile":"ملف العضو",schedule:"الجدول","class-roster":"كشف الكلاس",payments:"التحصيل والفلوس",pos:"نقطة البيع",leads:"العملاء المحتملون",whatsapp:"رسائل واتساب",reports:"التقارير","trainers-pt":"المدربون والجلسات الخاصة",plans:"الباقات",staff:"الموظفون والصلاحيات",settings:"الإعدادات","add-member":"إضافة عضو"};
  var ROLES = {owner:"مالك",manager:"مدير",reception:"استقبال",trainer:"مدرب",accountant:"محاسب"};
  var METHODS = {cash:"كاش",instapay:"إنستاباي",wallet:"محفظة",card_manual:"كارت (يدوي)"};
  var KINDS = {subscription:"اشتراك",pos:"نقطة بيع",expense:"مصروف",refund:"استرداد",other:"أخرى"};
  var SUB_STATUS = {active:"نشط",expired:"منتهي",frozen:"مجمّد",cancelled:"ملغي"};
  var LEAD_STAGES = {new:"جديد",contacted:"تم التواصل",trial_booked:"حجز تجربة",trial_attended:"حضر تجربة",subscribed:"اشترك",lost:"خسرناه"};

  var session = null;      // {access_token, refresh_token, expires_at, user}
  var me = null;           // staff row + tenant
  var DB = {};             // كاش قراءة من السيرفر، بيتملى بعد الدخول وبيتحدث بعد كل كتابة
  var selectedMember = null, selectedClass = null, cart = [];

  var main = document.getElementById("screen");
  var sidebar = document.getElementById("sidebar");
  var scrim = document.getElementById("scrim");

  /* ---------- أدوات ---------- */
  function esc(v){return String(v==null?"":v).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
  function money(n){return Number(n||0).toLocaleString("en-US",{maximumFractionDigits:2})+" ج.م";}
  function dstr(d){if(!d)return"—";var x=new Date(d);return isNaN(x)?esc(d):x.toLocaleDateString("ar-EG-u-nu-latn",{year:"numeric",month:"short",day:"numeric"});}
  function tstr(d){if(!d)return"—";var x=new Date(d);return isNaN(x)?"":x.toLocaleTimeString("ar-EG-u-nu-latn",{hour:"numeric",minute:"2-digit"});}
  function todayISO(){var d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
  function startOfDayISO(offset){var d=new Date();d.setDate(d.getDate()+(offset||0));d.setHours(0,0,0,0);return d.toISOString();}
  function toast(msg){var t=document.getElementById("toast");t.textContent=msg;t.hidden=false;clearTimeout(t._h);t._h=setTimeout(function(){t.hidden=true;},3000);}
  function byId(list,id){return (list||[]).find(function(x){return x.id===id;})||null;}
  function memberName(id){var m=byId(DB.members,id);return m?m.name:"—";}
  function planName(id){var p=byId(DB.plans,id);return p?p.name:"—";}
  function trainerName(id){var t=byId(DB.trainers,id);return t?t.name:"—";}

  /* ---------- Supabase REST / Auth (fetch مباشرة، من غير مكتبات) ---------- */
  function headers(extra){
    var h={"apikey":KEY,"Content-Type":"application/json"};
    if(session&&session.access_token)h["Authorization"]="Bearer "+session.access_token;
    return Object.assign(h,extra||{});
  }
  function api(path,opts){
    opts=opts||{};
    return fetch(BASE+path,{method:opts.method||"GET",headers:headers(opts.headers),body:opts.body?JSON.stringify(opts.body):undefined})
      .then(function(r){return r.text().then(function(txt){
        var data=null;try{data=txt?JSON.parse(txt):null;}catch(e){}
        if(!r.ok)throw new Error((data&&(data.message||data.msg||data.error_description||data.hint))||("خطأ "+r.status));
        return data;
      });});
  }
  function select(table,query){return api("/rest/v1/"+table+"?select=*"+(query||""));}
  function insert(table,row){return api("/rest/v1/"+table,{method:"POST",headers:{"Prefer":"return=representation"},body:Object.assign({tenant_id:me.tenant_id},row)});}
  function patch(table,id,row){return api("/rest/v1/"+table+"?id=eq."+id,{method:"PATCH",headers:{"Prefer":"return=representation"},body:row});}

  function saveSession(s){session=s;try{localStorage.setItem("gym-session",JSON.stringify(s));}catch(e){}}
  function clearSession(){session=null;me=null;DB={};try{localStorage.removeItem("gym-session");}catch(e){}}
  function loadSession(){try{session=JSON.parse(localStorage.getItem("gym-session")||"null");}catch(e){session=null;}}
  function refreshIfNeeded(){
    if(!session)return Promise.resolve(false);
    if(session.expires_at&&session.expires_at*1000>Date.now()+60000)return Promise.resolve(true);
    if(!session.refresh_token)return Promise.resolve(false);
    return api("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:{refresh_token:session.refresh_token}})
      .then(function(s){saveSession(s);return true;}).catch(function(){clearSession();return false;});
  }
  function signIn(email,password){
    return api("/auth/v1/token?grant_type=password",{method:"POST",body:{email:email,password:password}})
      .then(function(s){saveSession(s);return s;});
  }
  function signOut(){
    var done=function(){clearSession();showLogin();};
    if(session)api("/auth/v1/logout",{method:"POST"}).then(done,done);else done();
  }

  /* ---------- تحميل البيانات ---------- */
  function loadMe(){
    return select("staff","&auth_user_id=eq."+session.user.id+"&active=eq.true&limit=1").then(function(rows){
      if(!rows||!rows.length)throw new Error("NO_STAFF");
      me=rows[0];
      return Promise.all([
        select("tenants","&id=eq."+me.tenant_id+"&limit=1"),
        select("branches","&order=created_at.asc")
      ]).then(function(r){me.tenant=(r[0]&&r[0][0])||{name:"الجيم"};DB.branches=r[1]||[];});
    });
  }
  function loadAll(){
    var tables={
      members:"&order=created_at.desc",plans:"&order=created_at.asc",
      subscriptions:"&order=created_at.desc",payments:"&order=created_at.desc&limit=500",
      checkins:"&order=checked_in_at.desc&limit=500",classes:"&order=starts_at.asc&limit=200",
      bookings:"&order=created_at.asc&limit=500",trainers:"&order=created_at.asc",
      pt_packages:"&order=created_at.desc",pt_sessions:"&order=starts_at.asc&limit=200",
      products:"&order=name.asc",pos_orders:"&order=created_at.desc&limit=200",
      leads:"&order=created_at.desc",whatsapp_templates:"&order=created_at.asc",
      whatsapp_log:"&order=created_at.desc&limit=100",staff:"&order=created_at.asc",
      shifts:"&order=opened_at.desc&limit=50",freezes:"&order=created_at.desc",
      audit_log:"&order=created_at.desc&limit=50"
    };
    return Promise.all(Object.keys(tables).map(function(t){
      return select(t,tables[t]).then(function(rows){DB[t]=rows||[];}).catch(function(){DB[t]=[];});
    }));
  }
  function reload(renderAfter){return loadAll().then(function(){if(renderAfter!==false)render();});}

  /* ---------- مكوّنات عرض ---------- */
  function pageHead(title,sub,action){
    return '<div class="page-head"><div><h1>'+esc(title)+'</h1>'+(sub?'<p>'+esc(sub)+'</p>':"")+'</div>'+(action||"")+'</div>';
  }
  function kpi(label,value,icon,href){
    var inner='<span class="material-symbols-outlined">'+icon+'</span><div><div class="kpi-value">'+esc(value)+'</div><div class="kpi-label">'+esc(label)+'</div></div>';
    return href?'<a class="card kpi" href="'+href+'">'+inner+'</a>':'<div class="card kpi">'+inner+'</div>';
  }
  function badge(text,kind){return '<span class="badge badge-'+(kind||"muted")+'">'+esc(text)+'</span>';}
  function subBadge(s){
    if(!s)return badge("بدون اشتراك","error");
    var soon=s.status==="active"&&s.ends_on&&(new Date(s.ends_on)-new Date())<7*864e5&&(new Date(s.ends_on)-new Date())>=0;
    if(soon)return badge("بينتهي قريب — "+dstr(s.ends_on),"warning");
    return badge(SUB_STATUS[s.status]||s.status,s.status==="active"?"success":s.status==="frozen"?"warning":"error");
  }
  function latestSub(memberId){
    return (DB.subscriptions||[]).filter(function(s){return s.member_id===memberId;})
      .sort(function(a,b){return new Date(b.created_at)-new Date(a.created_at);})[0]||null;
  }
  function table(head,rows,empty){
    if(!rows.length)return '<div class="card empty">'+esc(empty||"مفيش بيانات لسه")+'</div>';
    return '<div class="card table-wrap"><table class="tbl"><thead><tr>'+head.map(function(h){return "<th>"+esc(h)+"</th>";}).join("")+'</tr></thead><tbody>'+rows.join("")+'</tbody></table></div>';
  }
  function memberOptions(sel){
    return branchMembers().concat(sel&&!memberInBranch(sel)&&byId(DB.members,sel)?[byId(DB.members,sel)]:[]).map(function(m){return '<option value="'+m.id+'"'+(m.id===sel?" selected":"")+'>'+esc(m.name)+" — "+esc(m.phone)+"</option>";}).join("");
  }
  function branchName(id){var b=byId(DB.branches,id);return b?b.name:"—";}
  /* فلترة الفرع المختار: «كل الفروع» (null) يعرض الكل */
  function inBranch(row){var b=selectedBranchId();return !b||!row||row.branch_id===b;}
  function memberInBranch(id){var b=selectedBranchId();if(!b)return true;var m=byId(DB.members,id);return !!m&&m.branch_id===b;}
  function branchMembers(){return (DB.members||[]).filter(inBranch);}

  /* ---------- الشاشات ---------- */
  function scrHome(){
    var today=todayISO(),month=today.slice(0,7);
    var activeSubs=(DB.subscriptions||[]).filter(function(s){return s.status==="active"&&memberInBranch(s.member_id);});
    var activeMembers=new Set(activeSubs.map(function(s){return s.member_id;})).size;
    var checkinsToday=(DB.checkins||[]).filter(function(c){return c.checked_in_at>=startOfDayISO(0)&&inBranch(c);});
    var payToday=(DB.payments||[]).filter(function(p){return p.created_at>=startOfDayISO(0)&&Number(p.amount)>0&&inBranch(p);});
    var payMonth=(DB.payments||[]).filter(function(p){return String(p.created_at).slice(0,7)===month&&Number(p.amount)>0&&inBranch(p);});
    var debts=(DB.payments||[]).filter(function(p){return Number(p.due_amount)>0&&inBranch(p);});
    var soon=activeSubs.filter(function(s){return s.ends_on&&(new Date(s.ends_on)-new Date())<7*864e5&&(new Date(s.ends_on)-new Date())>=-864e5;});
    var sum=function(l){return l.reduce(function(a,p){return a+Number(p.amount||0);},0);};
    var html=pageHead("الرئيسية","يوم "+dstr(new Date())+" — "+(me.tenant?me.tenant.name:""),
      '<a class="btn btn-primary" href="#/checkin">تسجيل حضور</a>');
    html+='<div class="grid-kpi">'
      +kpi("أعضاء نشطين",activeMembers,"group","#/members")
      +kpi("حضور النهاردة",checkinsToday.length,"qr_code_scanner","#/checkin")
      +kpi("تحصيل النهاردة",money(sum(payToday)),"payments","#/payments")
      +kpi("تحصيل الشهر",money(sum(payMonth)),"calendar_month","#/reports")
      +kpi("مديونيات",money(debts.reduce(function(a,p){return a+Number(p.due_amount);},0)),"warning","#/payments")
      +kpi("بينتهي خلال أسبوع",soon.length,"schedule","#/members")
      +"</div>";
    html+='<h2 class="sec-title">محتاج متابعة — اشتراكات بتنتهي قريب</h2>'
      +table(["العضو","الباقة","بينتهي","الحالة"],soon.map(function(s){
        return '<tr><td><a href="#/member-profile" data-member="'+s.member_id+'">'+esc(memberName(s.member_id))+'</a></td><td>'+esc(planName(s.plan_id))+'</td><td>'+dstr(s.ends_on)+'</td><td>'+subBadge(s)+'</td></tr>';
      }),"مفيش اشتراكات بتنتهي قريب");
    html+='<h2 class="sec-title">آخر حضور النهاردة</h2>'
      +table(["العضو","الوقت","الفرع"],checkinsToday.slice(0,10).map(function(c){
        return '<tr><td><a href="#/member-profile" data-member="'+c.member_id+'">'+esc(memberName(c.member_id))+'</a></td><td>'+tstr(c.checked_in_at)+'</td><td>'+esc(branchName(c.branch_id))+'</td></tr>';
      }),"لسه مفيش حضور النهاردة");
    html+='<h2 class="sec-title">كلاسات النهاردة</h2>'
      +table(["الكلاس","الوقت","المدرب","الحالة"],(DB.classes||[]).filter(function(c){return String(c.starts_at).slice(0,10)===today&&inBranch(c);}).map(function(c){
        return '<tr><td><a href="#/class-roster" data-class="'+c.id+'">'+esc(c.name)+'</a></td><td>'+tstr(c.starts_at)+'</td><td>'+esc(trainerName(c.trainer_id))+'</td><td>'+badge(c.status==="scheduled"?"مجدول":c.status==="done"?"خلص":"ملغي",c.status==="scheduled"?"success":"muted")+'</td><td>'+editBtn("class",c.id)+'</td></tr>';
      }),"مفيش كلاسات النهاردة");
    return html;
  }

  function scrCheckin(){
    var today=(DB.checkins||[]).filter(function(c){return c.checked_in_at>=startOfDayISO(0)&&inBranch(c);});
    var html=pageHead("تسجيل الحضور","ابحث بالاسم أو الموبايل أو الكود وسجّل دخول العضو");
    html+='<div class="card"><label class="field"><span>بحث عضو</span><input id="ciSearch" type="search" placeholder="اسم / موبايل / كود…" autocomplete="off"></label>'
      +'<div id="ciResults" class="ci-results"></div></div>';
    html+='<h2 class="sec-title">حضور النهاردة ('+today.length+')</h2>'
      +table(["العضو","دخل","خرج","الفرع","ملحوظة"],today.map(function(c){
        return '<tr><td><a href="#/member-profile" data-member="'+c.member_id+'">'+esc(memberName(c.member_id))+'</a></td><td>'+tstr(c.checked_in_at)+'</td><td>'+(c.checked_out_at?tstr(c.checked_out_at):"—")+'</td><td>'+esc(branchName(c.branch_id))+'</td><td>'+(c.exceptional?badge("دخول استثنائي","warning"):"")+'</td></tr>';
      }),"لسه مفيش حضور النهاردة");
    return html;
  }
  function wireCheckin(){
    var input=document.getElementById("ciSearch"),box=document.getElementById("ciResults");
    if(!input)return;
    function draw(){
      var q=input.value.trim();
      if(!q){box.innerHTML="";return;}
      var hits=branchMembers().filter(function(m){
        return m.name.indexOf(q)>-1||String(m.phone).indexOf(q)>-1||String(m.code).indexOf(q)>-1;
      }).slice(0,10);
      box.innerHTML=hits.length?hits.map(function(m){
        var s=latestSub(m.id);
        return '<div class="ci-row"><div><strong>'+esc(m.name)+'</strong> <span class="muted" dir="ltr">'+esc(m.phone)+'</span> '+subBadge(s)+'</div>'
          +'<button class="btn btn-primary" data-checkin="'+m.id+'">تسجيل حضور</button></div>';
      }).join(""):'<p class="muted">مفيش عضو مطابق</p>';
    }
    input.addEventListener("input",draw);input.focus();
  }

  function scrMembers(){
    var html=pageHead("الأعضاء","كل أعضاء "+(me.tenant?me.tenant.name:""),'<a class="btn btn-primary" href="#/add-member">إضافة عضو</a>');
    html+='<div class="card"><label class="field"><span>بحث</span><input id="mSearch" type="search" placeholder="اسم / موبايل / كود…"></label></div>';
    html+='<div id="mTable"></div>';
    return html;
  }
  function membersTable(q){
    var list=branchMembers().filter(function(m){
      return !q||m.name.indexOf(q)>-1||String(m.phone).indexOf(q)>-1||String(m.code).indexOf(q)>-1;
    });
    return table(["الكود","الاسم","الموبايل","الفرع","الاشتراك","بينتهي","إجراء"],list.map(function(m){
      var s=latestSub(m.id);
      return '<tr><td dir="ltr">'+esc(m.code)+'</td><td><a href="#/member-profile" data-member="'+m.id+'">'+esc(m.name)+'</a></td><td dir="ltr">'+esc(m.phone)+'</td><td>'+esc(branchName(m.branch_id))+'</td><td>'+subBadge(s)+'</td><td>'+(s?dstr(s.ends_on):"—")+'</td><td>'+editBtn("member",m.id)+'</td></tr>';
    }),"مفيش أعضاء");
  }
  function wireMembers(){
    var input=document.getElementById("mSearch"),box=document.getElementById("mTable");
    if(!input)return;
    box.innerHTML=membersTable("");
    input.addEventListener("input",function(){box.innerHTML=membersTable(input.value.trim());});
  }

  function scrMemberProfile(){
    if((!selectedMember||!memberInBranch(selectedMember))&&branchMembers().length)selectedMember=branchMembers()[0].id;
    var m=byId(DB.members,selectedMember);
    var html=pageHead("ملف العضو","");
    html+='<div class="card"><label class="field"><span>اختار عضو</span><select id="mpSelect">'+memberOptions(selectedMember)+'</select></label></div>';
    if(!m)return html+'<div class="card empty">مفيش أعضاء لسه — <a href="#/add-member">ضيف عضو</a></div>';
    var subs=(DB.subscriptions||[]).filter(function(s){return s.member_id===m.id;});
    var pays=(DB.payments||[]).filter(function(p){return p.member_id===m.id;});
    var cins=(DB.checkins||[]).filter(function(c){return c.member_id===m.id;});
    var debt=pays.reduce(function(a,p){return a+Number(p.due_amount||0);},0);
    html+='<div class="card"><h2 class="card-title">'+esc(m.name)+' '+subBadge(latestSub(m.id))+'</h2>'
      +'<div class="info-grid">'
      +'<div><span>الكود</span><strong dir="ltr">'+esc(m.code)+'</strong></div>'
      +'<div><span>الموبايل</span><strong dir="ltr">'+esc(m.phone)+'</strong></div>'
      +'<div><span>الفرع</span><strong>'+esc(branchName(m.branch_id))+'</strong></div>'
      +'<div><span>عضو من</span><strong>'+dstr(m.created_at)+'</strong></div>'
      +'<div><span>مديونية</span><strong>'+money(debt)+'</strong></div>'
      +'<div><span>مرات الحضور</span><strong>'+cins.length+'</strong></div>'
      +(m.notes?'<div><span>ملحوظات</span><strong>'+esc(m.notes)+'</strong></div>':"")
      +'</div><div class="row-gap"><button class="btn btn-primary" data-checkin="'+m.id+'">تسجيل حضور</button>'
      +'<button class="btn" data-edit="member:'+m.id+'">تعديل بيانات العضو</button>'
      +'<button class="btn btn-primary" data-renew="'+m.id+'">تجديد اشتراك</button>'
      +'<a class="btn" href="#/payments">تحصيل</a>'
      +'<a class="btn" href="https://wa.me/2'+esc(String(m.phone).replace(/\D/g,""))+'" target="_blank" rel="noopener">واتساب</a></div></div>';
    html+='<h2 class="sec-title">الاشتراكات</h2>'+table(["الباقة","من","إلى","السعر","الحالة","إجراء"],subs.map(function(s){
      return '<tr><td>'+esc(planName(s.plan_id))+'</td><td>'+dstr(s.starts_on)+'</td><td>'+dstr(s.ends_on)+'</td><td>'+money(s.price_snapshot)+'</td><td>'+subBadge(s)+'</td><td><div class="row-gap">'+editBtn("subscription",s.id)
        +(s.status==="active"?'<button class="btn btn-small" data-freeze="'+s.id+'">تجميد</button>':"")
        +(s.status==="frozen"?'<button class="btn btn-small" data-unfreeze="'+s.id+'">فك تجميد</button>':"")+'</div></td></tr>';
    }),"مفيش اشتراكات");
    html+='<h2 class="sec-title">المدفوعات</h2>'+table(["التاريخ","النوع","الطريقة","المبلغ","متبقي","إجراء"],pays.map(function(p){
      return '<tr><td>'+dstr(p.created_at)+'</td><td>'+esc(KINDS[p.kind]||p.kind)+'</td><td>'+esc(METHODS[p.method]||p.method)+'</td><td>'+money(p.amount)+'</td><td>'+(Number(p.due_amount)>0?badge(money(p.due_amount),"warning"):"—")+'</td><td>'+editBtn("payment",p.id)+'</td></tr>';
    }),"مفيش مدفوعات");
    html+='<h2 class="sec-title">آخر حضور</h2>'+table(["التاريخ","الوقت","الفرع"],cins.slice(0,10).map(function(c){
      return '<tr><td>'+dstr(c.checked_in_at)+'</td><td>'+tstr(c.checked_in_at)+'</td><td>'+esc(branchName(c.branch_id))+'</td></tr>';
    }),"مفيش حضور مسجل");
    return html;
  }
  function wireMemberProfile(){
    var sel=document.getElementById("mpSelect");
    if(sel)sel.addEventListener("change",function(){selectedMember=sel.value;render();});
  }

  function scrSchedule(){
    var upcoming=(DB.classes||[]).filter(function(c){return new Date(c.ends_at)>=new Date(Date.now()-864e5)&&inBranch(c);});
    var html=pageHead("الجدول والكلاسات","كلاسات النهاردة واللي جاي",addBtn("class","إضافة كلاس"));
    html+=table(["الكلاس","التاريخ","الوقت","المدرب","القاعة","السعة","الحجوزات","الحالة","إجراء"],upcoming.map(function(c){
      var booked=(DB.bookings||[]).filter(function(b){return b.class_id===c.id&&b.status!=="cancelled";}).length;
      return '<tr><td><a href="#/class-roster" data-class="'+c.id+'">'+esc(c.name)+'</a></td><td>'+dstr(c.starts_at)+'</td><td>'+tstr(c.starts_at)+" – "+tstr(c.ends_at)+'</td><td>'+esc(trainerName(c.trainer_id))+'</td><td>'+esc(c.room||"—")+'</td><td>'+booked+" / "+esc(c.capacity)+'</td><td>'+booked+'</td><td>'+badge(c.status==="scheduled"?"مجدول":c.status==="done"?"خلص":"ملغي",c.status==="scheduled"?"success":"muted")+'</td></tr>';
    }),"مفيش كلاسات مجدولة");
    return html;
  }
  function scrClassRoster(){
    var branchClasses=(DB.classes||[]).filter(inBranch);
    if((!selectedClass||!branchClasses.some(function(c){return c.id===selectedClass;}))&&branchClasses.length){
      var t=branchClasses.find(function(c){return String(c.starts_at).slice(0,10)===todayISO();});
      selectedClass=(t||branchClasses[0]).id;
    }
    var c=byId(DB.classes,selectedClass);
    var html=pageHead("كشف الكلاس","");
    html+='<div class="card"><label class="field"><span>اختار كلاس</span><select id="crSelect">'
      +branchClasses.map(function(x){return '<option value="'+x.id+'"'+(x.id===selectedClass?" selected":"")+'>'+esc(x.name)+" — "+dstr(x.starts_at)+" "+tstr(x.starts_at)+"</option>";}).join("")
      +'</select></label></div>';
    if(!c)return html+'<div class="card empty">مفيش كلاسات</div>';
    var books=(DB.bookings||[]).filter(function(b){return b.class_id===c.id;});
    var st={booked:["محجوز","muted"],attended:["حضر","success"],absent:["غايب","error"],waitlist:["انتظار","warning"],cancelled:["ملغي","error"],late_cancel:["إلغاء متأخر","warning"]};
    html+='<div class="card"><div class="page-head"><h2 class="card-title">'+esc(c.name)+'</h2><button class="btn btn-primary" data-add-booking="'+c.id+'">إضافة حجز</button></div>'+'<p class="muted">'+dstr(c.starts_at)+" — "+tstr(c.starts_at)+" • المدرب: "+esc(trainerName(c.trainer_id))+" • السعة: "+esc(c.capacity)+'</p></div>';
    html+=table(["العضو","الموبايل","الحالة","إجراء"],books.map(function(b){
      var m=byId(DB.members,b.member_id),s=st[b.status]||[b.status,"muted"];
      return '<tr><td><a href="#/member-profile" data-member="'+b.member_id+'">'+esc(memberName(b.member_id))+'</a></td><td dir="ltr">'+esc(m?m.phone:"")+'</td><td>'+badge(s[0],s[1])+'</td>'
        +'<td><div class="row-gap">'+(b.status==="booked"?'<button class="btn btn-small" data-attend="'+b.id+'">تسجيل حضور</button>':"")+editBtn("booking",b.id)+'</div></td></tr>';
    }),"مفيش حجوزات في الكلاس ده");
    return html;
  }
  function wireClassRoster(){
    var sel=document.getElementById("crSelect");
    if(sel)sel.addEventListener("change",function(){selectedClass=sel.value;render();});
  }

  function scrPayments(){
    var debts=(DB.payments||[]).filter(function(p){return Number(p.due_amount)>0&&inBranch(p);});
    var html=pageHead("التحصيل والفلوس","مدفوعات ومديونيات "+(me.tenant?me.tenant.name:""));
    html+='<div class="card"><h2 class="card-title">تحصيل جديد</h2><form id="payForm" class="form-grid">'
      +'<label class="field"><span>العضو</span><select name="member_id">'+memberOptions()+'</select></label>'
      +'<label class="field"><span>المبلغ (ج.م)</span><input name="amount" type="number" min="0" step="0.01" required></label>'
      +'<label class="field"><span>الطريقة</span><select name="method">'+Object.keys(METHODS).map(function(k){return '<option value="'+k+'">'+METHODS[k]+'</option>';}).join("")+'</select></label>'
      +'<label class="field"><span>النوع</span><select name="kind">'+Object.keys(KINDS).map(function(k){return '<option value="'+k+'">'+KINDS[k]+'</option>';}).join("")+'</select></label>'
      +'<label class="field"><span>متبقي (مديونية)</span><input name="due_amount" type="number" min="0" step="0.01" value="0"></label>'
      +'<label class="field"><span>ملحوظة</span><input name="note" type="text"></label>'
      +'<button class="btn btn-primary" type="submit">تسجيل التحصيل</button></form></div>';
    if(debts.length){
      html+='<h2 class="sec-title">المديونيات</h2>'+table(["العضو","المتبقي","الاستحقاق","من عملية بتاريخ"],debts.map(function(p){
        return '<tr><td><a href="#/member-profile" data-member="'+p.member_id+'">'+esc(memberName(p.member_id))+'</a></td><td>'+badge(money(p.due_amount),"warning")+'</td><td>'+dstr(p.due_date)+'</td><td>'+dstr(p.created_at)+'</td></tr>';
      }));
    }
    html+='<h2 class="sec-title">آخر المدفوعات</h2>'+table(["التاريخ","العضو","النوع","الطريقة","المبلغ","متبقي","إجراء"],(DB.payments||[]).filter(inBranch).slice(0,50).map(function(p){
      return '<tr><td>'+dstr(p.created_at)+'</td><td>'+(p.member_id?'<a href="#/member-profile" data-member="'+p.member_id+'">'+esc(memberName(p.member_id))+"</a>":"—")+'</td><td>'+esc(KINDS[p.kind]||p.kind)+'</td><td>'+esc(METHODS[p.method]||p.method)+'</td><td>'+money(p.amount)+'</td><td>'+(Number(p.due_amount)>0?money(p.due_amount):"—")+'</td><td>'+editBtn("payment",p.id)+'</td></tr>';
    }),"مفيش مدفوعات لسه");
    var shifts=(DB.shifts||[]).filter(inBranch);
    html+='<div class="page-head"><h2 class="sec-title">الورديات</h2>'+addBtn("shift","فتح وردية")+'</div>'
      +table(["اتفتحت","اتقفلت","كاش متوقع","كاش معدود","إجراء"],shifts.slice(0,10).map(function(s){
      return '<tr><td>'+dstr(s.opened_at)+" "+tstr(s.opened_at)+'</td><td>'+(s.closed_at?dstr(s.closed_at)+" "+tstr(s.closed_at):badge("مفتوحة","success"))+'</td><td>'+money(s.expected_cash)+'</td><td>'+money(s.counted_cash)+'</td><td>'+editBtn("shift",s.id)+'</td></tr>';
    }),"مفيش ورديات");
    return html;
  }
  function wirePayments(){
    var f=document.getElementById("payForm");if(!f)return;
    f.addEventListener("submit",function(e){
      e.preventDefault();var fd=new FormData(f);
      insert("payments",{member_id:fd.get("member_id")||null,amount:Number(fd.get("amount")),method:fd.get("method"),
        kind:fd.get("kind"),due_amount:Number(fd.get("due_amount")||0),note:fd.get("note")||null,
        branch_id:me.branch_id||null,created_by:me.id})
        .then(function(){toast("اتسجل التحصيل ✅");return reload();})
        .catch(function(err){toast("ما اتسجلش: "+err.message);});
    });
  }

  function scrPos(){
    var html=pageHead("نقطة البيع","منتجات ومخزون — دوس على منتج عشان تضيفه للفاتورة");
    html+='<div class="grid-pos"><div class="grid-products">'
      +(DB.products||[]).filter(function(p){return p.active;}).map(function(p){
        return '<button class="card product" data-product="'+p.id+'"'+(Number(p.stock)<=0?" disabled":"")+'>'
          +'<strong>'+esc(p.name)+'</strong><span>'+money(p.price)+'</span>'
          +'<span class="muted">مخزون: '+esc(p.stock)+'</span>'
          +(Number(p.stock)<=Number(p.min_stock)?badge("مخزون قليل","warning"):"")+'</button>';
      }).join("")+'</div>';
    var total=cart.reduce(function(a,i){return a+i.price*i.qty;},0);
    html+='<div class="card cart"><h2 class="card-title">الفاتورة</h2>'
      +(cart.length?cart.map(function(i,idx){
          return '<div class="ci-row"><span>'+esc(i.name)+" × "+i.qty+'</span><span>'+money(i.price*i.qty)
            +' <button class="btn btn-small" data-cart-del="'+idx+'">شيل</button></span></div>';
        }).join(""):'<p class="muted">الفاتورة فاضية</p>')
      +'<div class="cart-total">الإجمالي: '+money(total)+'</div>'
      +'<label class="field"><span>العضو (اختياري)</span><select id="posMember"><option value="">عميل عابر</option>'+memberOptions()+'</select></label>'
      +'<label class="field"><span>الطريقة</span><select id="posMethod">'+Object.keys(METHODS).map(function(k){return '<option value="'+k+'">'+METHODS[k]+'</option>';}).join("")+'</select></label>'
      +'<button class="btn btn-primary btn-block" id="posCheckout"'+(cart.length?"":" disabled")+'>إتمام البيع</button></div></div>';
    html+='<div class="page-head"><h2 class="sec-title">المنتجات والمخزون</h2>'+addBtn("product","إضافة منتج")+'</div>'
      +table(["المنتج","الباركود","السعر","المخزون","حد التنبيه","شغال","إجراء"],(DB.products||[]).map(function(pr){
        return '<tr><td>'+esc(pr.name)+'</td><td dir="ltr">'+esc(pr.barcode||"—")+'</td><td>'+money(pr.price)+'</td><td>'+esc(pr.stock)+'</td><td>'+esc(pr.min_stock)+'</td><td>'+(pr.active?badge("شغال","success"):badge("موقوف","muted"))+'</td><td>'+editBtn("product",pr.id)+'</td></tr>';
      }),"مفيش منتجات");
    html+='<h2 class="sec-title">آخر مبيعات</h2>'+table(["التاريخ","العضو","الإجمالي","الطريقة"],(DB.pos_orders||[]).filter(inBranch).slice(0,20).map(function(o){
      return '<tr><td>'+dstr(o.created_at)+" "+tstr(o.created_at)+'</td><td>'+(o.member_id?esc(memberName(o.member_id)):"عميل عابر")+'</td><td>'+money(o.total)+'</td><td>'+esc(METHODS[o.method]||o.method)+'</td></tr>';
    }),"مفيش مبيعات لسه");
    return html;
  }
  function wirePos(){
    main.querySelectorAll("[data-product]").forEach(function(b){
      b.addEventListener("click",function(){
        var p=byId(DB.products,b.dataset.product);if(!p)return;
        var line=cart.find(function(i){return i.id===p.id;});
        if(line){if(line.qty>=Number(p.stock)){toast("المخزون خلص");return;}line.qty++;}
        else cart.push({id:p.id,name:p.name,price:Number(p.price),qty:1});
        render();
      });
    });
    main.querySelectorAll("[data-cart-del]").forEach(function(b){
      b.addEventListener("click",function(){cart.splice(Number(b.dataset.cartDel),1);render();});
    });
    var co=document.getElementById("posCheckout");
    if(co)co.addEventListener("click",function(){
      var total=cart.reduce(function(a,i){return a+i.price*i.qty;},0);
      var memberId=document.getElementById("posMember").value||null;
      var method=document.getElementById("posMethod").value;
      var items=cart.map(function(i){return{product_id:i.id,name:i.name,price:i.price,qty:i.qty};});
      insert("pos_orders",{member_id:memberId,items:items,total:total,method:method,branch_id:me.branch_id||null,created_by:me.id})
        .then(function(){
          return Promise.all(cart.map(function(i){
            var p=byId(DB.products,i.id);
            return patch("products",i.id,{stock:Math.max(0,Number(p.stock)-i.qty)});
          }));
        })
        .then(function(){return insert("payments",{member_id:memberId,kind:"pos",method:method,amount:total,branch_id:me.branch_id||null,created_by:me.id});})
        .then(function(){cart=[];toast("تم البيع ✅");return reload();})
        .catch(function(err){toast("البيع ما كملش: "+err.message);});
    });
  }

  function scrLeads(){
    var html=pageHead("العملاء المحتملون","متابعة اللي سألوا ولسه ما اشتركوش");
    html+='<div class="card"><h2 class="card-title">عميل محتمل جديد</h2><form id="leadForm" class="form-grid">'
      +'<label class="field"><span>الاسم</span><input name="name" required></label>'
      +'<label class="field"><span>الموبايل</span><input name="phone" dir="ltr" inputmode="tel"></label>'
      +'<label class="field"><span>جه منين</span><input name="source" placeholder="فيسبوك / صديق / مرور"></label>'
      +'<button class="btn btn-primary" type="submit">إضافة</button></form></div>';
    html+=table(["الاسم","الموبايل","المصدر","المرحلة","متابعة","إجراء"],(DB.leads||[]).map(function(l){
      return '<tr><td>'+esc(l.name)+'</td><td dir="ltr">'+esc(l.phone||"")+'</td><td>'+esc(l.source||"—")+'</td>'
        +'<td><select data-lead-stage="'+l.id+'">'+Object.keys(LEAD_STAGES).map(function(k){
            return '<option value="'+k+'"'+(k===l.stage?" selected":"")+'>'+LEAD_STAGES[k]+'</option>';}).join("")+'</select></td>'
        +'<td>'+dstr(l.follow_up_at)+'</td><td>'+editBtn("lead",l.id)+'</td></tr>';
    }),"مفيش عملاء محتملين");
    return html;
  }
  function wireLeads(){
    var f=document.getElementById("leadForm");
    if(f)f.addEventListener("submit",function(e){
      e.preventDefault();var fd=new FormData(f);
      insert("leads",{name:fd.get("name"),phone:fd.get("phone")||null,source:fd.get("source")||null})
        .then(function(){toast("اتضاف ✅");return reload();})
        .catch(function(err){toast("ما اتضافش: "+err.message);});
    });
    main.querySelectorAll("[data-lead-stage]").forEach(function(sel){
      sel.addEventListener("change",function(){
        patch("leads",sel.dataset.leadStage,{stage:sel.value,last_contact_at:new Date().toISOString()})
          .then(function(){toast("اتحدثت المرحلة ✅");return reload();})
          .catch(function(err){toast(err.message);});
      });
    });
  }

  function scrWhatsapp(){
    var html=pageHead("رسائل واتساب","قوالب جاهزة وسجل إرسال — الإرسال الفعلي من واتساب العضو");
    html+='<div class="page-head"><h2 class="sec-title">القوالب</h2>'+addBtn("template","إضافة قالب")+'</div>'+table(["القالب","النص","التوقيت","شغال","إجراء"],(DB.whatsapp_templates||[]).map(function(t){
      return '<tr><td>'+esc(t.name)+'</td><td>'+esc(t.body)+'</td><td>'+esc(t.timing||"—")+'</td><td>'+(t.enabled?badge("شغال","success"):badge("مقفول","muted"))+'</td><td>'+editBtn("template",t.id)+'</td></tr>';
    }),"مفيش قوالب");
    html+='<div class="card"><h2 class="card-title">تسجيل رسالة</h2><form id="waForm" class="form-grid">'
      +'<label class="field"><span>العضو</span><select name="member_id">'+memberOptions()+'</select></label>'
      +'<label class="field"><span>القالب</span><select name="template_key">'
      +(DB.whatsapp_templates||[]).map(function(t){return '<option value="'+esc(t.key)+'">'+esc(t.name)+'</option>';}).join("")
      +'</select></label><button class="btn btn-primary" type="submit">سجّل وافتح واتساب</button></form></div>';
    html+='<h2 class="sec-title">سجل الإرسال</h2>'+table(["التاريخ","العضو","القالب","الحالة"],(DB.whatsapp_log||[]).filter(function(l){return memberInBranch(l.member_id);}).slice(0,30).map(function(l){
      return '<tr><td>'+dstr(l.created_at)+'</td><td>'+esc(memberName(l.member_id))+'</td><td>'+esc(l.template_key||"—")+'</td><td>'+badge(l.status,l.status==="sent"?"success":"muted")+'</td></tr>';
    }),"مفيش رسايل متسجلة");
    return html;
  }
  function wireWhatsapp(){
    var f=document.getElementById("waForm");if(!f)return;
    f.addEventListener("submit",function(e){
      e.preventDefault();var fd=new FormData(f);
      var m=byId(DB.members,fd.get("member_id"));
      var tpl=(DB.whatsapp_templates||[]).find(function(t){return t.key===fd.get("template_key");});
      var body=tpl?tpl.body.replace(/\{name\}/g,m?m.name:""):"";
      insert("whatsapp_log",{member_id:m?m.id:null,phone:m?m.phone:null,template_key:fd.get("template_key"),body:body,status:"sent",sent_at:new Date().toISOString()})
        .then(function(){
          if(m)window.open("https://wa.me/2"+String(m.phone).replace(/\D/g,"")+"?text="+encodeURIComponent(body),"_blank");
          toast("اتسجلت الرسالة ✅");return reload();
        }).catch(function(err){toast(err.message);});
    });
  }

  function scrReports(){
    var month=todayISO().slice(0,7);
    var pays=(DB.payments||[]).filter(function(p){return String(p.created_at).slice(0,7)===month&&inBranch(p);});
    var byMethod={},byKind={};
    pays.forEach(function(p){
      byMethod[p.method]=(byMethod[p.method]||0)+Number(p.amount);
      byKind[p.kind]=(byKind[p.kind]||0)+Number(p.amount);
    });
    var subs=(DB.subscriptions||[]).filter(function(x){return memberInBranch(x.member_id);});
    var last7=(DB.checkins||[]).filter(function(c){return c.checked_in_at>=startOfDayISO(-6)&&inBranch(c);});
    var html=pageHead("التقارير","أرقام الشهر الحالي محسوبة من البيانات الحقيقية");
    html+='<div class="grid-kpi">'
      +kpi("إجمالي أعضاء",branchMembers().length,"group","#/members")
      +kpi("اشتراكات نشطة",subs.filter(function(s){return s.status==="active";}).length,"card_membership","#/members")
      +kpi("اشتراكات منتهية",subs.filter(function(s){return s.status==="expired";}).length,"warning","#/members")
      +kpi("حضور آخر 7 أيام",last7.length,"qr_code_scanner","#/checkin")
      +kpi("مبيعات نقطة البيع (الشهر)",money((DB.pos_orders||[]).filter(function(o){return String(o.created_at).slice(0,7)===month&&inBranch(o);}).reduce(function(a,o){return a+Number(o.total);},0)),"point_of_sale","#/pos")
      +kpi("عملاء محتملين",(DB.leads||[]).length,"person_add","#/leads")
      +"</div>";
    html+='<h2 class="sec-title">تحصيل الشهر حسب الطريقة</h2>'+table(["الطريقة","المبلغ"],
      Object.keys(byMethod).map(function(k){return '<tr><td>'+esc(METHODS[k]||k)+'</td><td>'+money(byMethod[k])+'</td></tr>';}),"مفيش تحصيل الشهر ده");
    html+='<h2 class="sec-title">تحصيل الشهر حسب النوع</h2>'+table(["النوع","المبلغ"],
      Object.keys(byKind).map(function(k){return '<tr><td>'+esc(KINDS[k]||k)+'</td><td>'+money(byKind[k])+'</td></tr>';}),"مفيش تحصيل الشهر ده");
    return html;
  }

  function scrTrainers(){
    var html=pageHead("المدربون والجلسات الخاصة","");
    html+='<div class="page-head"><h2 class="sec-title">المدربون</h2>'+addBtn("trainer","إضافة مدرب")+'</div>'+table(["الاسم","الموبايل","نسبة العمولة","شغال","إجراء"],(DB.trainers||[]).map(function(t){
      return '<tr><td>'+esc(t.name)+'</td><td dir="ltr">'+esc(t.phone||"")+'</td><td>'+esc(t.commission_rate)+'%</td><td>'+(t.active?badge("شغال","success"):badge("موقوف","muted"))+'</td><td>'+editBtn("trainer",t.id)+'</td></tr>';
    }),"مفيش مدربين");
    html+='<div class="page-head"><h2 class="sec-title">باقات التدريب الخاص</h2>'+addBtn("pt_package","إضافة باقة PT")+'</div>'+table(["العضو","المدرب","الجلسات","السعر","بينتهي","إجراء"],(DB.pt_packages||[]).filter(function(p){return memberInBranch(p.member_id);}).map(function(p){
      return '<tr><td><a href="#/member-profile" data-member="'+p.member_id+'">'+esc(memberName(p.member_id))+'</a></td><td>'+esc(trainerName(p.trainer_id))+'</td><td>'+esc(p.sessions_used)+" / "+esc(p.sessions_total)+'</td><td>'+money(p.price_snapshot)+'</td><td>'+dstr(p.ends_on)+'</td><td>'+editBtn("pt_package",p.id)+'</td></tr>';
    }),"مفيش باقات PT");
    html+='<div class="page-head"><h2 class="sec-title">جلسات PT</h2>'+addBtn("pt_session","إضافة جلسة PT")+'</div>'+table(["العضو","المدرب","التاريخ","الوقت","الحالة","العمولة","إجراء"],(DB.pt_sessions||[]).filter(function(s){return memberInBranch(s.member_id);}).slice(0,30).map(function(s){
      return '<tr><td>'+esc(memberName(s.member_id))+'</td><td>'+esc(trainerName(s.trainer_id))+'</td><td>'+dstr(s.starts_at)+'</td><td>'+tstr(s.starts_at)+'</td><td>'+badge(s.status,s.status==="done"?"success":"muted")+'</td><td>'+money(s.commission_amount)+'</td><td>'+editBtn("pt_session",s.id)+'</td></tr>';
    }),"مفيش جلسات");
    return html;
  }

  function scrPlans(){
    var html=pageHead("الباقات","أسعار ومدد الاشتراكات");
    html+=table(["الباقة","النوع","المدة/الجلسات","السعر","رسوم انضمام","تجميد","شغالة","إجراء"],(DB.plans||[]).map(function(p){
      return '<tr><td>'+esc(p.name)+'</td><td>'+(p.kind==="sessions"?"جلسات":"مدة")+'</td><td>'+(p.kind==="sessions"?esc(p.sessions_count)+" جلسة":esc(p.duration_days)+" يوم")+'</td><td>'+money(p.price)+'</td><td>'+money(p.join_fee)+'</td><td>'+esc(p.freeze_days)+" يوم × "+esc(p.freeze_times)+'</td><td>'+(p.active?badge("شغالة","success"):badge("موقوفة","muted"))+'</td><td>'+editBtn("plan",p.id)+'</td></tr>';
    }),"مفيش باقات");
    html+='<div class="card"><h2 class="card-title">باقة جديدة</h2><form id="planForm" class="form-grid">'
      +'<label class="field"><span>الاسم</span><input name="name" required placeholder="شهري / 3 شهور / سنوي"></label>'
      +'<label class="field"><span>النوع</span><select name="kind"><option value="duration">مدة</option><option value="sessions">جلسات</option></select></label>'
      +'<label class="field"><span>عدد الأيام</span><input name="duration_days" type="number" min="1"></label>'
      +'<label class="field"><span>عدد الجلسات</span><input name="sessions_count" type="number" min="1"></label>'
      +'<label class="field"><span>السعر (ج.م)</span><input name="price" type="number" min="0" step="0.01" required></label>'
      +'<label class="field"><span>رسوم انضمام</span><input name="join_fee" type="number" min="0" step="0.01" value="0"></label>'
      +'<label class="field"><span>أيام تجميد</span><input name="freeze_days" type="number" min="0" value="0"></label>'
      +'<button class="btn btn-primary" type="submit">إضافة الباقة</button></form></div>';
    return html;
  }
  function wirePlans(){
    var f=document.getElementById("planForm");if(!f)return;
    f.addEventListener("submit",function(e){
      e.preventDefault();var fd=new FormData(f);
      insert("plans",{name:fd.get("name"),kind:fd.get("kind"),
        duration_days:fd.get("duration_days")?Number(fd.get("duration_days")):null,
        sessions_count:fd.get("sessions_count")?Number(fd.get("sessions_count")):null,
        price:Number(fd.get("price")),join_fee:Number(fd.get("join_fee")||0),freeze_days:Number(fd.get("freeze_days")||0)})
        .then(function(){toast("اتضافت الباقة ✅");return reload();})
        .catch(function(err){toast("ما اتضافتش: "+err.message);});
    });
  }

  function scrStaff(){
    var html=pageHead("الموظفون والصلاحيات","فريق "+(me.tenant?me.tenant.name:""),addBtn("staff","إضافة موظف"));
    html+=table(["الاسم","الموبايل","الدور","الفرع","حساب دخول","شغال","إجراء"],(DB.staff||[]).filter(function(s){return !selectedBranchId()||!s.branch_id||s.branch_id===selectedBranchId();}).map(function(s){
      return '<tr><td>'+esc(s.name)+'</td><td dir="ltr">'+esc(s.phone||"")+'</td><td>'+badge(ROLES[s.role]||s.role,"muted")+'</td><td>'+esc(branchName(s.branch_id))+'</td><td>'+(s.auth_user_id?badge("مرتبط","success"):badge("مش مرتبط","warning"))+'</td><td>'+(s.active?badge("شغال","success"):badge("موقوف","error"))+'</td><td>'+editBtn("staff",s.id)+'</td></tr>';
    }),"مفيش موظفين");
    html+='<p class="muted">إضافة موظف هنا بتضيف بياناته وصلاحيته بس، من غير حساب دخول. ربط حساب الدخول بيتم من لوحة Supabase: يتعمل مستخدم Auth وبعدين يتربط بـ auth_user_id في جدول staff.</p>';
    return html;
  }

  function scrSettings(){
    var t=me.tenant||{};
    var html=pageHead("الإعدادات","بيانات الجيم والفروع");
    html+='<div class="card"><h2 class="card-title">بيانات الجيم</h2><form id="tenantForm" class="form-grid">'
      +'<label class="field"><span>اسم الجيم</span><input name="name" value="'+esc(t.name||"")+'" required></label>'
      +'<label class="field"><span>كود المحل في جاهز</span><input name="shop_code" dir="ltr" value="'+esc(t.shop_code||"")+'"></label>'
      +'<label class="field"><span>الموبايل</span><input name="phone" dir="ltr" value="'+esc(t.phone||"")+'"></label>'
      +'<label class="field"><span>واتساب</span><input name="whatsapp" dir="ltr" value="'+esc(t.whatsapp||"")+'"></label>'
      +'<button class="btn btn-primary" type="submit">حفظ</button></form></div>';
    html+='<div class="page-head"><h2 class="sec-title">الفروع</h2>'+addBtn("branch","إضافة فرع")+'</div>'+table(["الفرع","العنوان","واتساب","إجراء"],(DB.branches||[]).map(function(b){
      return '<tr><td>'+esc(b.name)+'</td><td>'+esc(b.address||"—")+'</td><td dir="ltr">'+esc(b.whatsapp||"")+'</td><td>'+editBtn("branch",b.id)+'</td></tr>';
    }),"مفيش فروع");
    html+='<div class="card"><h2 class="card-title">حسابك</h2><div class="info-grid">'
      +'<div><span>الاسم</span><strong>'+esc(me.name)+'</strong></div>'
      +'<div><span>الدور</span><strong>'+esc(ROLES[me.role]||me.role)+'</strong></div>'
      +'<div><span>الإيميل</span><strong dir="ltr">'+esc(session&&session.user?session.user.email:"")+'</strong></div>'
      +'<div><span>إصدار السيستم</span><strong dir="ltr">'+esc(CFG.version||"")+'</strong></div>'
      +'</div><div class="row-gap"><a class="btn" href="demo/">نسخة الشرح للعملاء</a>'
      +'<button class="btn btn-danger" id="logoutBtn2">تسجيل خروج</button></div></div>';
    return html;
  }
  function wireSettings(){
    var f=document.getElementById("tenantForm");
    if(f)f.addEventListener("submit",function(e){
      e.preventDefault();var fd=new FormData(f);
      patch("tenants",me.tenant_id,{name:fd.get("name"),shop_code:fd.get("shop_code")||null,phone:fd.get("phone")||null,whatsapp:fd.get("whatsapp")||null})
        .then(function(rows){me.tenant=rows[0]||me.tenant;applyIdentity();toast("اتحفظت الإعدادات ✅");render();})
        .catch(function(err){toast("ما اتحفظتش: "+err.message);});
    });
    var b=document.getElementById("logoutBtn2");
    if(b)b.addEventListener("click",signOut);
  }

  function scrAddMember(){
    var html=pageHead("إضافة عضو","الاسم والموبايل بس إجباري، والباقة اختيارية");
    html+='<div class="card"><form id="addForm" class="form-grid">'
      +'<label class="field"><span>الاسم</span><input name="name" required></label>'
      +'<label class="field"><span>الموبايل</span><input name="phone" dir="ltr" inputmode="tel" required placeholder="01xxxxxxxxx"></label>'
      +'<label class="field"><span>النوع</span><select name="gender"><option value="">—</option><option value="male">ذكر</option><option value="female">أنثى</option></select></label>'
      +'<label class="field"><span>الفرع</span><select name="branch_id"><option value="">—</option>'
      +(DB.branches||[]).map(function(b){return '<option value="'+b.id+'">'+esc(b.name)+'</option>';}).join("")+'</select></label>'
      +'<label class="field"><span>جه منين</span><input name="source" placeholder="فيسبوك / صديق / مرور"></label>'
      +'<label class="field"><span>ملحوظات</span><input name="notes"></label>'
      +'<label class="field"><span>باقة الاشتراك (اختياري)</span><select name="plan_id"><option value="">بدون اشتراك دلوقتي</option>'
      +(DB.plans||[]).filter(function(p){return p.active;}).map(function(p){return '<option value="'+p.id+'">'+esc(p.name)+" — "+money(p.price)+'</option>';}).join("")+'</select></label>'
      +'<label class="field"><span>المدفوع دلوقتي</span><input name="paid" type="number" min="0" step="0.01" placeholder="سيبه فاضي = سعر الباقة كامل"></label>'
      +'<label class="field"><span>طريقة الدفع</span><select name="method">'+Object.keys(METHODS).map(function(k){return '<option value="'+k+'">'+METHODS[k]+'</option>';}).join("")+'</select></label>'
      +'<button class="btn btn-primary" type="submit">حفظ العضو</button></form></div>';
    return html;
  }
  function wireAddMember(){
    var f=document.getElementById("addForm");if(!f)return;
    f.addEventListener("submit",function(e){
      e.preventDefault();var fd=new FormData(f);
      var code="M-"+Date.now().toString().slice(-6);
      insert("members",{code:code,name:fd.get("name"),phone:fd.get("phone"),gender:fd.get("gender")||null,
        branch_id:fd.get("branch_id")||me.branch_id||null,source:fd.get("source")||null,notes:fd.get("notes")||null})
        .then(function(rows){
          var member=rows[0];selectedMember=member.id;
          var planId=fd.get("plan_id");
          if(!planId)return null;
          var plan=byId(DB.plans,planId);
          var starts=new Date(),ends=null;
          if(plan&&plan.duration_days){ends=new Date(starts.getTime()+plan.duration_days*864e5);}
          return insert("subscriptions",{member_id:member.id,plan_id:planId,
            price_snapshot:plan?plan.price:0,starts_on:todayISO(),
            ends_on:ends?ends.toISOString().slice(0,10):null,
            sessions_total:plan?plan.sessions_count:null,status:"active",created_by:me.id})
            .then(function(subRows){
              var total=Number(plan?plan.price:0)+Number(plan?plan.join_fee:0);
              var paid=fd.get("paid")===""||fd.get("paid")==null?total:Number(fd.get("paid"));
              return insert("payments",{member_id:member.id,subscription_id:subRows[0].id,kind:"subscription",
                method:fd.get("method"),amount:paid,due_amount:Math.max(0,total-paid),
                branch_id:member.branch_id,created_by:me.id});
            });
        })
        .then(function(){toast("اتضاف العضو ✅");return reload(false);})
        .then(function(){location.hash="#/member-profile";render();})
        .catch(function(err){toast("ما اتضافش: "+err.message);});
    });
  }


  /* ---------- إضافة وتعديل كل الكيانات (مودال موحد) ---------- */
  function opts(list,label,empty){
    return (empty?'<option value="">'+empty+'</option>':"")+(list||[]).map(function(x){
      return '<option value="'+x.id+'">'+esc(label(x))+'</option>';}).join("");
  }
  function enumOpts(map){return Object.keys(map).map(function(k){return '<option value="'+k+'">'+map[k]+'</option>';}).join("");}
  var AUDIENCE={mixed:"مختلط",men:"رجال",women:"سيدات"};
  var CLASS_STATUS={scheduled:"مجدول",done:"خلص",cancelled:"ملغي"};
  var BOOKING_STATUS={booked:"محجوز",attended:"حضر",absent:"غايب",waitlist:"انتظار",cancelled:"ملغي",late_cancel:"إلغاء متأخر"};
  var PT_STATUS={booked:"محجوزة",done:"تمت",late_cancel:"إلغاء متأخر",cancelled:"ملغية"};
  var ENTITIES={
    member:{table:"members",title:"عضو",fields:[
      ["code","الكود","text",1],["name","الاسم","text",1],["phone","الموبايل","tel",1],
      ["gender","النوع","select",0,function(){return '<option value="">—</option><option value="male">ذكر</option><option value="female">أنثى</option>';}],
      ["branch_id","الفرع","select",0,function(){return opts(DB.branches,function(b){return b.name;},"—");}],
      ["birth_date","تاريخ الميلاد","date"],["emergency_phone","موبايل الطوارئ","tel"],
      ["source","جه منين","text"],["notes","ملحوظات","textarea"],
      ["whatsapp_opt_in","موافق على رسايل واتساب","checkbox"]]},
    subscription:{table:"subscriptions",title:"اشتراك",fields:[
      ["member_id","العضو","select",1,function(){return opts(DB.members,function(m){return m.name+" — "+m.phone;});}],
      ["plan_id","الباقة","select",0,function(){return opts(DB.plans,function(x){return x.name+" — "+money(x.price);},"بدون باقة");}],
      ["starts_on","تاريخ البداية","date",1],["ends_on","تاريخ النهاية","date"],
      ["price_snapshot","سعر الاشتراك (ج.م)","number"],["sessions_total","عدد الجلسات","number"],
      ["sessions_used","جلسات مستخدمة","number"],
      ["status","الحالة","select",1,function(){return enumOpts(SUB_STATUS);}]]},
    plan:{table:"plans",title:"باقة",fields:[
      ["name","الاسم","text",1],
      ["kind","النوع","select",1,function(){return '<option value="duration">مدة</option><option value="sessions">جلسات</option>';}],
      ["duration_days","عدد الأيام","number"],["sessions_count","عدد الجلسات","number"],
      ["price","السعر (ج.م)","number",1],["join_fee","رسوم انضمام","number"],
      ["freeze_days","أيام تجميد","number"],["freeze_times","مرات تجميد","number"],
      ["all_branches","كل الفروع","checkbox"],["active","شغالة","checkbox"]]},
    staff:{table:"staff",title:"موظف",fields:[
      ["name","الاسم","text",1],["phone","الموبايل","tel"],
      ["role","الدور / الصلاحية","select",1,function(){return enumOpts(ROLES);}],
      ["branch_id","الفرع","select",0,function(){return opts(DB.branches,function(b){return b.name;},"—");}],
      ["active","شغال","checkbox"]]},
    trainer:{table:"trainers",title:"مدرب",fields:[
      ["name","الاسم","text",1],["phone","الموبايل","tel"],
      ["commission_rate","نسبة العمولة %","number"],["active","شغال","checkbox"]]},
    class:{table:"classes",title:"كلاس",fields:[
      ["name","اسم الكلاس","text",1],
      ["trainer_id","المدرب","select",0,function(){return opts(DB.trainers,function(t){return t.name;},"—");}],
      ["branch_id","الفرع","select",0,function(){return opts(DB.branches,function(b){return b.name;},"—");}],
      ["room","القاعة","text"],
      ["audience","الفئة","select",1,function(){return enumOpts(AUDIENCE);}],
      ["starts_at","البداية","datetime-local",1],["ends_at","النهاية","datetime-local",1],
      ["capacity","السعة","number"],
      ["status","الحالة","select",1,function(){return enumOpts(CLASS_STATUS);}]]},
    booking:{table:"bookings",title:"حجز كلاس",fields:[
      ["class_id","الكلاس","select",1,function(){return opts(DB.classes,function(c){return c.name+" — "+dstr(c.starts_at);});}],
      ["member_id","العضو","select",1,function(){return opts(DB.members,function(m){return m.name;});}],
      ["status","الحالة","select",1,function(){return enumOpts(BOOKING_STATUS);}]]},
    product:{table:"products",title:"منتج",fields:[
      ["name","الاسم","text",1],["barcode","الباركود","text"],
      ["price","السعر (ج.م)","number",1],["stock","المخزون","number"],
      ["min_stock","حد التنبيه","number"],["active","شغال","checkbox"]]},
    lead:{table:"leads",title:"عميل محتمل",fields:[
      ["name","الاسم","text",1],["phone","الموبايل","tel"],["source","جه منين","text"],
      ["stage","المرحلة","select",1,function(){return enumOpts(LEAD_STAGES);}],
      ["follow_up_at","ميعاد المتابعة","datetime-local"],["lost_reason","سبب الخسارة","text"]]},
    template:{table:"whatsapp_templates",title:"قالب واتساب",fields:[
      ["key","المفتاح (إنجليزي)","text",1],["name","اسم القالب","text",1],
      ["body","نص الرسالة — {name} لاسم العضو","textarea",1],["timing","التوقيت","text"],
      ["enabled","شغال","checkbox"]]},
    branch:{table:"branches",title:"فرع",fields:[
      ["name","اسم الفرع","text",1],["address","العنوان","text"],["whatsapp","واتساب","tel"]]},
    pt_package:{table:"pt_packages",title:"باقة تدريب خاص",fields:[
      ["member_id","العضو","select",1,function(){return opts(DB.members,function(m){return m.name;});}],
      ["trainer_id","المدرب","select",0,function(){return opts(DB.trainers,function(t){return t.name;},"—");}],
      ["sessions_total","عدد الجلسات","number",1],["sessions_used","جلسات مستخدمة","number"],
      ["price_snapshot","السعر (ج.م)","number"],["ends_on","بينتهي","date"]]},
    pt_session:{table:"pt_sessions",title:"جلسة تدريب خاص",fields:[
      ["member_id","العضو","select",1,function(){return opts(DB.members,function(m){return m.name;});}],
      ["trainer_id","المدرب","select",0,function(){return opts(DB.trainers,function(t){return t.name;},"—");}],
      ["package_id","باقة PT","select",0,function(){return opts(DB.pt_packages,function(x){return memberName(x.member_id)+" — "+x.sessions_used+"/"+x.sessions_total;},"بدون باقة");}],
      ["starts_at","البداية","datetime-local",1],["ends_at","النهاية","datetime-local",1],
      ["status","الحالة","select",1,function(){return enumOpts(PT_STATUS);}],
      ["commission_amount","العمولة (ج.م)","number"]]},
    payment:{table:"payments",title:"عملية تحصيل",fields:[
      ["member_id","العضو","select",0,function(){return opts(DB.members,function(m){return m.name;},"—");}],
      ["kind","النوع","select",1,function(){return enumOpts(KINDS);}],
      ["method","الطريقة","select",1,function(){return enumOpts(METHODS);}],
      ["amount","المبلغ (ج.م)","number",1],["due_amount","متبقي (مديونية)","number"],
      ["due_date","تاريخ الاستحقاق","date"],["note","ملحوظة","text"]]},
    shift:{table:"shifts",title:"وردية",fields:[
      ["branch_id","الفرع","select",0,function(){return opts(DB.branches,function(b){return b.name;},"—");}],
      ["opened_at","اتفتحت","datetime-local",1],["closed_at","اتقفلت (فاضي = مفتوحة)","datetime-local"],
      ["expected_cash","كاش متوقع","number"],["counted_cash","كاش معدود","number"],["note","ملحوظة","text"]]}
  };
  function editBtn(entity,id){return '<button class="btn btn-small" data-edit="'+entity+':'+id+'">تعديل</button>';}
  function addBtn(entity,label){return '<button class="btn btn-primary" data-add="'+entity+'">'+esc(label||"إضافة")+'</button>';}
  function fieldValue(f,row){
    var v=row?row[f[0]]:null;
    if(v==null)return "";
    if(f[2]==="datetime-local")return String(v).slice(0,16);
    if(f[2]==="date")return String(v).slice(0,10);
    return v;
  }
  function openEditor(entity,id,preset){
    var cfg=ENTITIES[entity];if(!cfg)return;
    var row=id?byId(DB[cfg.table],id):null;
    if(id&&!row){toast("العنصر مش موجود، حدّث الصفحة");return;}
    closeEditor();
    var defaults={active:true,enabled:true,whatsapp_opt_in:true,status:entity==="booking"||entity==="pt_session"?"booked":"active",
      starts_on:todayISO(),opened_at:new Date().toISOString().slice(0,16),kind:"duration",audience:"mixed",stage:"new"};
    var wrap=document.createElement("div");
    wrap.id="editorWrap";wrap.className="editor-wrap";
    wrap.innerHTML='<div class="editor-scrim" data-editor-close></div><div class="card editor" role="dialog" aria-modal="true">'
      +'<div class="page-head"><h2 class="card-title">'+(row?"تعديل ":"إضافة ")+esc(cfg.title)+'</h2>'
      +'<button class="btn btn-small" data-editor-close>إغلاق</button></div>'
      +'<form id="editorForm" class="form-grid">'
      +cfg.fields.map(function(f){
        var v=row?fieldValue(f,row):(preset&&preset[f[0]]!=null?preset[f[0]]:(defaults[f[0]]!=null?defaults[f[0]]:""));
        if(f[2]==="checkbox")return '<label class="field check-field"><span>'+esc(f[1])+'</span><input name="'+f[0]+'" type="checkbox"'+(v?" checked":"")+'></label>';
        if(f[2]==="select")return '<label class="field"><span>'+esc(f[1])+'</span><select name="'+f[0]+'"'+(f[3]?" required":"")+'>'+f[4]()+'</select></label>';
        if(f[2]==="textarea")return '<label class="field field-wide"><span>'+esc(f[1])+'</span><textarea name="'+f[0]+'" rows="3"'+(f[3]?" required":"")+'>'+esc(v)+'</textarea></label>';
        return '<label class="field"><span>'+esc(f[1])+'</span><input name="'+f[0]+'" type="'+f[2]+'" value="'+esc(v)+'"'
          +(f[2]==="number"?' step="0.01"':"")+(f[2]==="tel"?' dir="ltr" inputmode="tel"':"")+(f[3]?" required":"")+'></label>';
      }).join("")
      +'<div class="row-gap field-wide"><button class="btn btn-primary" type="submit">'+(row?"حفظ التعديل":"إضافة")+'</button>'
      +'<button class="btn" type="button" data-editor-close>إلغاء</button></div></form></div>';
    document.body.appendChild(wrap);
    document.body.classList.add("drawer-open");
    var form=document.getElementById("editorForm");
    cfg.fields.forEach(function(f){
      if(f[2]!=="select")return;
      var v=row?row[f[0]]:(preset?preset[f[0]]:defaults[f[0]]);
      if(v!=null&&form.elements[f[0]])form.elements[f[0]].value=v;
    });
    wrap.querySelectorAll("[data-editor-close]").forEach(function(b){b.addEventListener("click",closeEditor);});
    form.addEventListener("submit",function(e){
      e.preventDefault();
      var data={};
      cfg.fields.forEach(function(f){
        var el=form.elements[f[0]];
        if(f[2]==="checkbox")data[f[0]]=el.checked;
        else if(el.value==="")data[f[0]]=null;
        else if(f[2]==="number")data[f[0]]=Number(el.value);
        else if(f[2]==="datetime-local")data[f[0]]=new Date(el.value).toISOString();
        else data[f[0]]=el.value.trim?el.value.trim():el.value;
      });
      if(entity==="member"&&!row&&!data.code)data.code="M-"+Date.now().toString().slice(-6);
      if(entity==="shift"&&!row)data.staff_id=me.id;
      var btn=form.querySelector('[type="submit"]');btn.disabled=true;
      (row?patch(cfg.table,row.id,data):insert(cfg.table,data))
        .then(function(rows){
          var saved=rows&&rows[0]?rows[0]:Object.assign({},row||{},data);
          if(!DB[cfg.table])DB[cfg.table]=[];
          var ix=DB[cfg.table].findIndex(function(x){return x.id===saved.id;});
          if(ix>-1)DB[cfg.table][ix]=Object.assign({},DB[cfg.table][ix],saved);
          else if(saved.id)DB[cfg.table].unshift(saved);
          closeEditor();toast(row?"اتحفظ التعديل ✅":"اتضاف ✅");render();
          return reload();
        })
        .catch(function(err){btn.disabled=false;toast("ما اتحفظش: "+err.message);});
    });
    var first=form.querySelector("input,select,textarea");if(first)first.focus();
  }
  function closeEditor(){
    var w=document.getElementById("editorWrap");
    if(w)w.remove();
    document.body.classList.remove("drawer-open");
  }
  function openFreeze(subId){
    var sub=byId(DB.subscriptions,subId);if(!sub)return;
    closeEditor();
    var wrap=document.createElement("div");
    wrap.id="editorWrap";wrap.className="editor-wrap";
    wrap.innerHTML='<div class="editor-scrim" data-editor-close></div><div class="card editor" role="dialog" aria-modal="true">'
      +'<div class="page-head"><h2 class="card-title">تجميد اشتراك '+esc(memberName(sub.member_id))+'</h2>'
      +'<button class="btn btn-small" data-editor-close>إغلاق</button></div>'
      +'<form id="freezeForm" class="form-grid">'
      +'<label class="field"><span>من تاريخ</span><input name="from_date" type="date" value="'+todayISO()+'" required></label>'
      +'<label class="field"><span>إلى تاريخ</span><input name="to_date" type="date" required></label>'
      +'<label class="field field-wide"><span>السبب</span><input name="reason"></label>'
      +'<div class="row-gap field-wide"><button class="btn btn-primary" type="submit">تجميد</button>'
      +'<button class="btn" type="button" data-editor-close>إلغاء</button></div></form></div>';
    document.body.appendChild(wrap);document.body.classList.add("drawer-open");
    wrap.querySelectorAll("[data-editor-close]").forEach(function(b){b.addEventListener("click",closeEditor);});
    document.getElementById("freezeForm").addEventListener("submit",function(e){
      e.preventDefault();var fd=new FormData(e.target);
      insert("freezes",{subscription_id:subId,from_date:fd.get("from_date"),to_date:fd.get("to_date"),reason:fd.get("reason")||null})
        .then(function(){
          var patchData={status:"frozen"};
          if(sub.ends_on){
            var days=Math.round((new Date(fd.get("to_date"))-new Date(fd.get("from_date")))/864e5);
            if(days>0)patchData.ends_on=new Date(new Date(sub.ends_on).getTime()+days*864e5).toISOString().slice(0,10);
          }
          return patch("subscriptions",subId,patchData);
        })
        .then(function(){closeEditor();toast("اتجمد الاشتراك واترحل تاريخ النهاية ✅");return reload();})
        .catch(function(err){toast("التجميد ما تمش: "+err.message);});
    });
  }

  var SCREENS={home:[scrHome,null],checkin:[scrCheckin,wireCheckin],members:[scrMembers,wireMembers],
    "member-profile":[scrMemberProfile,wireMemberProfile],schedule:[scrSchedule,null],
    "class-roster":[scrClassRoster,wireClassRoster],payments:[scrPayments,wirePayments],
    pos:[scrPos,wirePos],leads:[scrLeads,wireLeads],whatsapp:[scrWhatsapp,wireWhatsapp],
    reports:[scrReports,null],"trainers-pt":[scrTrainers,null],plans:[scrPlans,wirePlans],
    staff:[scrStaff,null],settings:[scrSettings,wireSettings],"add-member":[scrAddMember,wireAddMember]};

  /* ---------- الهيكل والتنقل ---------- */
  function closeSidebar(){sidebar.classList.remove("open");scrim.hidden=true;document.body.classList.remove("drawer-open");}
  document.getElementById("openSidebar").addEventListener("click",function(){sidebar.classList.add("open");scrim.hidden=false;document.body.classList.add("drawer-open");});
  document.getElementById("closeSidebar").addEventListener("click",closeSidebar);
  scrim.addEventListener("click",closeSidebar);

  function setTheme(theme){
    document.documentElement.dataset.theme=theme;
    try{localStorage.setItem("gym-theme",theme);}catch(e){}
    document.querySelectorAll("[data-theme-btn]").forEach(function(b){
      b.classList.toggle("active",b.dataset.themeBtn===theme);
    });
  }
  document.querySelectorAll("[data-theme-btn]").forEach(function(b){
    b.addEventListener("click",function(){setTheme(b.dataset.themeBtn);});
  });
  setTheme(document.documentElement.dataset.theme||"dark");

  function applyIdentity(){
    document.getElementById("brandName").textContent=me.tenant?me.tenant.name:"سيستم إدارة الجيم";
    document.getElementById("userName").textContent=me.name;
    document.getElementById("userRole").textContent=ROLES[me.role]||me.role;
    document.getElementById("userAvatar").textContent=(me.name||"؟").trim().charAt(0);
    var savedBranch=null;try{savedBranch=localStorage.getItem("gym-branch");}catch(e){}
    if(savedBranch==="all")me.branch_id=null;
    else if(savedBranch&&byId(DB.branches,savedBranch))me.branch_id=savedBranch;
    applyBranchLabel();
    document.title="سيستم إدارة الجيم — "+(me.tenant?me.tenant.name:"");
  }
  function render(){
    if(!me)return;
    var id=(location.hash.replace("#/","")||"home");
    if(!SCREENS[id])id="home";
    main.innerHTML=SCREENS[id][0]();
    main.dataset.screen=id;
    document.title=TITLES[id]+" — "+(me.tenant?me.tenant.name:"سيستم إدارة الجيم");
    document.querySelectorAll("[data-nav]").forEach(function(a){
      a.classList.toggle("active",a.dataset.nav===id);
    });
    if(SCREENS[id][1])SCREENS[id][1]();
    closeSidebar();window.scrollTo(0,0);
    try{localStorage.setItem("gym-last-screen",id);}catch(e){}
  }
  window.addEventListener("hashchange",render);

  /* روابط الأعضاء/الكلاسات وأزرار الحضور من أي شاشة */
  main.addEventListener("click",function(e){
    var ed=e.target.closest("[data-edit]");
    if(ed){var parts=ed.dataset.edit.split(":");openEditor(parts[0],parts.slice(1).join(":"));return;}
    var ad=e.target.closest("[data-add]");
    if(ad){openEditor(ad.dataset.add);return;}
    var ab=e.target.closest("[data-add-booking]");
    if(ab){openEditor("booking",null,{class_id:ab.dataset.addBooking,status:"booked"});return;}
    var rn=e.target.closest("[data-renew]");
    if(rn){
      var last=latestSub(rn.dataset.renew),plan=last?byId(DB.plans,last.plan_id):null;
      var ends=plan&&plan.duration_days?new Date(Date.now()+plan.duration_days*864e5).toISOString().slice(0,10):"";
      openEditor("subscription",null,{member_id:rn.dataset.renew,plan_id:last?last.plan_id:"",
        starts_on:todayISO(),ends_on:ends,price_snapshot:plan?plan.price:"",sessions_total:plan?plan.sessions_count:"",sessions_used:0,status:"active"});
      return;
    }
    var fz=e.target.closest("[data-freeze]");
    if(fz){openFreeze(fz.dataset.freeze);return;}
    var uf=e.target.closest("[data-unfreeze]");
    if(uf){
      patch("subscriptions",uf.dataset.unfreeze,{status:"active"})
        .then(function(){toast("اتفك التجميد ✅");return reload();})
        .catch(function(err){toast(err.message);});
      return;
    }
    var a=e.target.closest("[data-member]");
    if(a){selectedMember=a.dataset.member;return;}
    var c=e.target.closest("[data-class]");
    if(c){selectedClass=c.dataset.class;return;}
    var ci=e.target.closest("[data-checkin]");
    if(ci){
      var memberId=ci.dataset.checkin,sub=latestSub(memberId);
      var exceptional=!sub||sub.status!=="active";
      insert("checkins",{member_id:memberId,branch_id:me.branch_id||null,created_by:me.id,
        exceptional:exceptional,exception_reason:exceptional?"اشتراك مش نشط وقت الدخول":null})
        .then(function(){toast(exceptional?"اتسجل حضور استثنائي ⚠️ الاشتراك مش نشط":"اتسجل الحضور ✅");return reload();})
        .catch(function(err){toast("الحضور ما اتسجلش: "+err.message);});
      return;
    }
    var at=e.target.closest("[data-attend]");
    if(at){
      patch("bookings",at.dataset.attend,{status:"attended"})
        .then(function(){toast("اتسجل حضور الكلاس ✅");return reload();})
        .catch(function(err){toast(err.message);});
    }
  });
  document.getElementById("globalSearch").addEventListener("keydown",function(e){
    if(e.key==="Enter"&&e.target.value.trim()){
      var q=e.target.value.trim();
      var hit=branchMembers().find(function(m){return m.name.indexOf(q)>-1||String(m.phone).indexOf(q)>-1||String(m.code).indexOf(q)>-1;});
      if(hit){selectedMember=hit.id;location.hash="#/member-profile";render();}
      else{location.hash="#/members";toast("مفيش عضو مطابق لـ: "+q);}
    }
  });

  /* مبدّل الفرع في التوب بار */
  var branchBtn=document.getElementById("branchBtn"),branchMenu=document.getElementById("branchMenu");
  function selectedBranchId(){
    var saved=null;try{saved=localStorage.getItem("gym-branch");}catch(e){}
    if(saved==="all")return null;
    if(saved&&byId(DB.branches,saved))return saved;
    return me?me.branch_id||((DB.branches||[])[0]||{}).id||null:null;
  }
  function applyBranchLabel(){
    var b=byId(DB.branches,selectedBranchId());
    document.getElementById("branchLabel").textContent=(me&&me.tenant?me.tenant.name:"")+(b?" — "+b.name:" — كل الفروع");
  }
  function closeBranchMenu(){branchMenu.hidden=true;branchBtn.setAttribute("aria-expanded","false");}
  function drawBranchMenu(){
    var cur=selectedBranchId();
    branchMenu.innerHTML='<button type="button" data-branch-pick="all" class="'+(!cur?"active":"")+'">كل الفروع'+(!cur?'<span>✓</span>':"")+'</button>'
      +(DB.branches||[]).map(function(b){
        return '<button type="button" data-branch-pick="'+b.id+'" class="'+(b.id===cur?"active":"")+'">'+esc(b.name)+(b.id===cur?'<span>✓</span>':"")+'</button>';
      }).join("");
  }
  branchBtn.addEventListener("click",function(e){
    e.stopPropagation();
    if(branchMenu.hidden){drawBranchMenu();branchMenu.hidden=false;branchBtn.setAttribute("aria-expanded","true");}
    else closeBranchMenu();
  });
  branchMenu.addEventListener("click",function(e){
    var b=e.target.closest("[data-branch-pick]");if(!b)return;
    var id=b.dataset.branchPick;
    try{localStorage.setItem("gym-branch",id);}catch(err){}
    if(me)me.branch_id=id==="all"?null:id; /* الإضافات الجديدة تتسجل على الفرع المختار */
    applyBranchLabel();closeBranchMenu();render();
    toast(id==="all"?"كل الفروع":"الفرع الحالي: "+branchName(id));
  });
  document.addEventListener("click",function(e){
    if(!branchMenu.hidden&&!e.target.closest(".branch-wrap"))closeBranchMenu();
  });
  document.getElementById("logoutBtn").addEventListener("click",signOut);

  /* ---------- شاشة الدخول ---------- */
  function showLogin(msg){
    document.getElementById("appShell").hidden=true;
    var box=document.getElementById("loginScreen");
    box.hidden=false;
    document.getElementById("loginError").textContent=msg||"";
    document.getElementById("loginError").hidden=!msg;
  }
  function showApp(){
    document.getElementById("loginScreen").hidden=true;
    document.getElementById("appShell").hidden=false;
    applyIdentity();
    if(!location.hash){
      var last=null;try{last=localStorage.getItem("gym-last-screen");}catch(e){}
      location.hash="#/"+(SCREENS[last]?last:"home");
    }
    render();
  }
  function enter(){
    return loadMe().then(loadAll).then(showApp).catch(function(err){
      if(err.message==="NO_STAFF"){
        showLogin("حسابك مش مربوط بموظف في أي جيم لسه. كلم إدارة السيستم عشان يربطوا حسابك بجدول الموظفين (staff) وبعدين سجل دخول تاني.");
      }else{
        showLogin("حصلت مشكلة في تحميل بياناتك: "+err.message);
      }
    });
  }
  document.getElementById("loginForm").addEventListener("submit",function(e){
    e.preventDefault();
    var email=document.getElementById("loginEmail").value.trim();
    var password=document.getElementById("loginPassword").value;
    var btn=document.getElementById("loginBtn");
    btn.disabled=true;btn.textContent="بيسجل دخول…";
    signIn(email,password).then(enter).catch(function(err){
      showLogin("الدخول ما تمش: "+(/invalid/i.test(err.message)?"الإيميل أو الباسورد غلط":err.message));
    }).then(function(){btn.disabled=false;btn.textContent="تسجيل الدخول";});
  });
  document.querySelectorAll("#loginScreen [data-theme-btn]").forEach(function(b){
    b.addEventListener("click",function(){setTheme(b.dataset.themeBtn);});
  });

  /* ---------- البداية ---------- */
  loadSession();
  refreshIfNeeded().then(function(ok){
    if(ok&&session&&session.user)enter();
    else showLogin();
  });
  if("serviceWorker" in navigator&&location.protocol.indexOf("http")===0){
    navigator.serviceWorker.register("sw.js").catch(function(){});
  }
})();
