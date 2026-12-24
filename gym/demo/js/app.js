(function () {
  "use strict";
  var SCREENS = window.GYM_SCREENS || {};
  var TITLES = {home:"الرئيسية",checkin:"تسجيل الحضور","members":"الأعضاء","member-profile":"ملف العضو",schedule:"الجدول","class-roster":"كشف الكلاس",payments:"التحصيل والفلوس",pos:"نقطة البيع",leads:"العملاء المحتملون",whatsapp:"رسائل واتساب",reports:"التقارير","trainers-pt":"المدربون والجلسات الخاصة",plans:"الباقات",staff:"الموظفون والصلاحيات",settings:"الإعدادات","add-member":"إضافة عضو"};
  var main = document.getElementById("screen");
  var sidebar = document.getElementById("sidebar");
  var scrim = document.getElementById("scrim");

  function toast(msg) {
    var t = document.getElementById("toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(t._h); t._h = setTimeout(function () { t.hidden = true; }, 2600);
  }
  function closeSidebar() { sidebar.classList.remove("open"); scrim.hidden = true; document.body.classList.remove("drawer-open"); }
  document.getElementById("openSidebar").addEventListener("click", function () { sidebar.classList.add("open"); scrim.hidden = false; document.body.classList.add("drawer-open"); });
  document.getElementById("closeSidebar").addEventListener("click", closeSidebar);
  scrim.addEventListener("click", closeSidebar);

  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("gym-demo-theme", theme); } catch (e) {}
    document.querySelectorAll("[data-theme-btn]").forEach(function (b) {
      b.classList.toggle("active", b.dataset.themeBtn === theme);
    });
  }
  document.querySelectorAll("[data-theme-btn]").forEach(function (b) {
    b.addEventListener("click", function () { setTheme(b.dataset.themeBtn); });
  });
  setTheme(document.documentElement.dataset.theme || "dark");


  /* ---------- إضافة وتعديل تجريبي في الديمو (بيانات محلية في الصفحة) ---------- */
  function esc(v){return String(v==null?"":v).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
  var DEMO={
    member:{title:"عضو",rows:[{id:1,name:"أحمد محمود",phone:"01001234567",branch:"فرع مدينة نصر"},{id:2,name:"سارة علي",phone:"01112345678",branch:"فرع المعادي"}],
      fields:[["name","الاسم","text",1],["phone","الموبايل","tel",1],["branch","الفرع","text"],["notes","ملحوظات","textarea"]]},
    subscription:{title:"اشتراك",rows:[{id:1,member:"أحمد محمود",plan:"شهري",starts_on:"2026-12-01",ends_on:"2026-12-31",status:"نشط"}],
      fields:[["member","العضو","text",1],["plan","الباقة","text",1],["starts_on","تاريخ البداية","date"],["ends_on","تاريخ النهاية","date"],["status","الحالة","select",0,["نشط","منتهي","مجمّد","ملغي"]]]},
    plan:{title:"باقة",rows:[{id:1,name:"شهري",price:600,days:30},{id:2,name:"3 شهور",price:1500,days:90}],
      fields:[["name","الاسم","text",1],["price","السعر (ج.م)","number",1],["days","عدد الأيام","number"],["active","شغالة","checkbox"]]},
    staff:{title:"موظف",rows:[{id:1,name:"محمد المالك",role:"مالك"},{id:2,name:"منى الاستقبال",role:"استقبال"}],
      fields:[["name","الاسم","text",1],["phone","الموبايل","tel"],["role","الدور / الصلاحية","select",0,["مالك","مدير","استقبال","مدرب","محاسب"]],["active","شغال","checkbox"]]},
    trainer:{title:"مدرب",rows:[{id:1,name:"كابتن كريم",commission:20}],
      fields:[["name","الاسم","text",1],["phone","الموبايل","tel"],["commission","نسبة العمولة %","number"],["active","شغال","checkbox"]]},
    class:{title:"كلاس",rows:[{id:1,name:"يوجا صباحي",trainer:"كابتن كريم",capacity:20}],
      fields:[["name","اسم الكلاس","text",1],["trainer","المدرب","text"],["room","القاعة","text"],["starts_at","البداية","datetime-local"],["capacity","السعة","number"],["status","الحالة","select",0,["مجدول","خلص","ملغي"]]]},
    booking:{title:"حجز كلاس",rows:[{id:1,member:"أحمد محمود",status:"محجوز"}],
      fields:[["member","العضو","text",1],["status","الحالة","select",0,["محجوز","حضر","غايب","انتظار","ملغي"]]]},
    product:{title:"منتج",rows:[{id:1,name:"بروتين واي",price:1800,stock:12},{id:2,name:"مياه معدنية",price:15,stock:120}],
      fields:[["name","الاسم","text",1],["barcode","الباركود","text"],["price","السعر (ج.م)","number",1],["stock","المخزون","number"],["active","شغال","checkbox"]]},
    lead:{title:"عميل محتمل",rows:[{id:1,name:"يوسف حسن",phone:"01223456789",stage:"جديد"}],
      fields:[["name","الاسم","text",1],["phone","الموبايل","tel"],["source","جه منين","text"],["stage","المرحلة","select",0,["جديد","تم التواصل","حجز تجربة","اشترك","خسرناه"]]]},
    template:{title:"قالب واتساب",rows:[{id:1,name:"تذكير تجديد",body:"أهلًا {name}، اشتراكك قرب ينتهي"}],
      fields:[["name","اسم القالب","text",1],["body","نص الرسالة","textarea",1],["timing","التوقيت","text"],["enabled","شغال","checkbox"]]},
    branch:{title:"فرع",rows:[{id:1,name:"فرع مدينة نصر",address:"مدينة نصر"},{id:2,name:"فرع المعادي",address:"المعادي"}],
      fields:[["name","اسم الفرع","text",1],["address","العنوان","text"],["whatsapp","واتساب","tel"]]},
    tenant:{title:"بيانات الجيم",rows:[{id:1,name:"جيم الأبطال",phone:"01000000001"}],
      fields:[["name","اسم الجيم","text",1],["phone","الموبايل","tel"],["whatsapp","واتساب","tel"]]},
    pt_package:{title:"باقة تدريب خاص",rows:[{id:1,member:"أحمد محمود",trainer:"كابتن كريم",sessions:12,price:3000}],
      fields:[["member","العضو","text",1],["trainer","المدرب","text"],["sessions","عدد الجلسات","number"],["price","السعر (ج.م)","number"],["ends_on","بينتهي","date"]]},
    pt_session:{title:"جلسة تدريب خاص",rows:[{id:1,member:"أحمد محمود",trainer:"كابتن كريم",status:"محجوزة"}],
      fields:[["member","العضو","text",1],["trainer","المدرب","text"],["starts_at","البداية","datetime-local"],["status","الحالة","select",0,["محجوزة","تمت","ملغية"]]]},
    payment:{title:"عملية تحصيل",rows:[{id:1,member:"أحمد محمود",amount:600,method:"كاش"}],
      fields:[["member","العضو","text"],["amount","المبلغ (ج.م)","number",1],["method","الطريقة","select",0,["كاش","إنستاباي","محفظة","كارت (يدوي)"]],["note","ملحوظة","text"]]},
    shift:{title:"وردية",rows:[{id:1,expected:5000,counted:5000}],
      fields:[["opened_at","اتفتحت","datetime-local"],["closed_at","اتقفلت","datetime-local"],["expected","كاش متوقع","number"],["counted","كاش معدود","number"],["note","ملحوظة","text"]]}
  };
  Object.keys(DEMO).forEach(function(k){DEMO[k].rows.forEach(function(r){if(r.active==null)r.active=true;if(r.enabled==null)r.enabled=true;});});
  var SCREEN_ENTITIES={home:["member","subscription"],checkin:["member"],members:["member","subscription"],
    "member-profile":["member","subscription","payment"],schedule:["class"],"class-roster":["booking","class"],
    payments:["payment","shift"],pos:["product"],leads:["lead"],whatsapp:["template"],reports:["payment"],
    "trainers-pt":["trainer","pt_package","pt_session"],plans:["plan"],staff:["staff"],
    settings:["tenant","branch"],"add-member":["member","subscription"]};
  function demoPanel(entity){
    var cfg=DEMO[entity];
    var cols=cfg.fields.slice(0,4);
    return '<section class="demo-crud"><div class="page-head"><div><h2>جرّب: إضافة وتعديل '+esc(cfg.title)+'</h2>'
      +'<p>بيانات تجريبية في الصفحة دي بس، عدّل وضيف براحتك ومش هتتحفظ في قاعدة بيانات.</p></div>'
      +'<button class="btn btn-primary" data-demo-add="'+entity+'">إضافة '+esc(cfg.title)+'</button></div>'
      +'<div class="table-wrap"><table class="tbl"><thead><tr>'+cols.map(function(f){return "<th>"+esc(f[1])+"</th>";}).join("")+'<th>إجراء</th></tr></thead><tbody>'
      +cfg.rows.map(function(r){
        return "<tr>"+cols.map(function(f){return "<td>"+esc(r[f[0]]==null?"—":r[f[0]])+"</td>";}).join("")
          +'<td><button class="btn btn-small" data-demo-edit="'+entity+':'+r.id+'">تعديل</button></td></tr>';
      }).join("")+"</tbody></table></div></section>";
  }
  function injectDemoCrud(screenId){
    (SCREEN_ENTITIES[screenId]||[]).slice().reverse().forEach(function(entity){
      var div=document.createElement("div");div.innerHTML=demoPanel(entity);
      main.insertBefore(div.firstChild,main.firstChild);
    });
  }
  function closeDemoEditor(){var w=document.getElementById("editorWrap");if(w)w.remove();document.body.classList.remove("drawer-open");}
  function openDemoEditor(entity,id){
    var cfg=DEMO[entity],row=id?cfg.rows.find(function(r){return r.id===Number(id);}):null;
    closeDemoEditor();
    var wrap=document.createElement("div");wrap.id="editorWrap";wrap.className="editor-wrap";
    wrap.innerHTML='<div class="editor-scrim" data-editor-close></div><div class="card editor" role="dialog" aria-modal="true">'
      +'<div class="page-head"><h2 class="card-title">'+(row?"تعديل ":"إضافة ")+esc(cfg.title)+' (تجريبي)</h2>'
      +'<button class="btn btn-small" data-editor-close>إغلاق</button></div><form id="demoEditorForm" class="form-grid">'
      +cfg.fields.map(function(f){
        var v=row&&row[f[0]]!=null?row[f[0]]:"";
        if(f[2]==="checkbox")return '<label class="field check-field"><span>'+esc(f[1])+'</span><input name="'+f[0]+'" type="checkbox"'+(v?" checked":"")+'></label>';
        if(f[2]==="select")return '<label class="field"><span>'+esc(f[1])+'</span><select name="'+f[0]+'">'
          +f[4].map(function(o){return '<option'+(o===v?" selected":"")+'>'+esc(o)+'</option>';}).join("")+'</select></label>';
        if(f[2]==="textarea")return '<label class="field field-wide"><span>'+esc(f[1])+'</span><textarea name="'+f[0]+'" rows="3"'+(f[3]?" required":"")+'>'+esc(v)+'</textarea></label>';
        return '<label class="field"><span>'+esc(f[1])+'</span><input name="'+f[0]+'" type="'+f[2]+'" value="'+esc(v)+'"'+(f[3]?" required":"")+'></label>';
      }).join("")
      +'<div class="row-gap field-wide"><button class="btn btn-primary" type="submit">'+(row?"حفظ التعديل":"إضافة")+'</button>'
      +'<button class="btn" type="button" data-editor-close>إلغاء</button></div></form></div>';
    document.body.appendChild(wrap);document.body.classList.add("drawer-open");
    wrap.querySelectorAll("[data-editor-close]").forEach(function(b){b.addEventListener("click",closeDemoEditor);});
    document.getElementById("demoEditorForm").addEventListener("submit",function(e){
      e.preventDefault();var fd=new FormData(e.target),data=row||{id:Date.now()};
      cfg.fields.forEach(function(f){
        data[f[0]]=f[2]==="checkbox"?!!e.target.elements[f[0]].checked:(fd.get(f[0])||"");
      });
      if(!row)cfg.rows.unshift(data);
      closeDemoEditor();render();
      toast(row?"اتحفظ التعديل التجريبي ✅":"اتضاف تجريبيًا ✅");
    });
  }
  /* مبدّل الفرع في الديمو */
  var DEMO_BRANCHES=["فرع مدينة نصر","فرع المعادي","فرع التجمع"];
  var branchBtn=document.getElementById("branchBtn"),branchMenu=document.getElementById("branchMenu");
  var currentBranch=null;try{currentBranch=localStorage.getItem("gym-demo-branch");}catch(e){}
  function applyDemoBranch(){
    document.getElementById("branchLabel").textContent="جيم الأبطال — "+(currentBranch||"كل الفروع");
  }
  function closeBranchMenu(){branchMenu.hidden=true;branchBtn.setAttribute("aria-expanded","false");}
  branchBtn.addEventListener("click",function(e){
    e.stopPropagation();
    if(!branchMenu.hidden){closeBranchMenu();return;}
    branchMenu.innerHTML='<button type="button" data-branch-pick="" class="'+(!currentBranch?"active":"")+'">كل الفروع'+(!currentBranch?"<span>✓</span>":"")+"</button>"
      +DEMO_BRANCHES.map(function(b){
        return '<button type="button" data-branch-pick="'+esc(b)+'" class="'+(b===currentBranch?"active":"")+'">'+esc(b)+(b===currentBranch?"<span>✓</span>":"")+"</button>";
      }).join("");
    branchMenu.hidden=false;branchBtn.setAttribute("aria-expanded","true");
  });
  branchMenu.addEventListener("click",function(e){
    var b=e.target.closest("[data-branch-pick]");if(!b)return;
    currentBranch=b.dataset.branchPick||null;
    try{localStorage.setItem("gym-demo-branch",currentBranch||"");}catch(err){}
    applyDemoBranch();closeBranchMenu();
    toast(currentBranch?"الفرع الحالي: "+currentBranch:"كل الفروع");
  });
  document.addEventListener("click",function(e){
    if(!branchMenu.hidden&&!e.target.closest(".branch-wrap"))closeBranchMenu();
  });
  applyDemoBranch();

  function render() {
    var id = (location.hash.replace("#/", "") || "home");
    if (!SCREENS[id]) id = "home";
    main.innerHTML = SCREENS[id];
    injectDemoCrud(id);
    main.dataset.screen = id;
    document.title = TITLES[id] + " — نسخة شرح سيستم الجيم";
    document.querySelectorAll("[data-nav]").forEach(function (a) {
      a.classList.toggle("active", a.dataset.nav === id);
    });
    closeSidebar();
    window.scrollTo(0, 0);
    try { localStorage.setItem("gym-demo-last-screen", id); } catch (e) {}
  }
  window.addEventListener("hashchange", render);
  if (!location.hash) {
    var last = null;
    try { last = localStorage.getItem("gym-demo-last-screen"); } catch (e) {}
    location.hash = "#/" + (SCREENS[last] ? last : "home");
  }
  render();

  /* أزرار الشاشات في القالب: تنقّل معروف أو رسالة إنها هتتوصل بالسيرفر */
  var GOTO = {"إضافة عضو":"add-member","عضو جديد":"add-member","تسجيل الحضور":"checkin","الأعضاء":"members","التحصيل":"payments","تحصيل جديد":"payments","نقطة البيع":"pos","الجدول":"schedule","التقارير":"reports","الباقات":"plans","حفظ العضو":"members"};
  main.addEventListener("click", function (e) {
    var da = e.target.closest("[data-demo-add]");
    if (da) { openDemoEditor(da.dataset.demoAdd); return; }
    var de = e.target.closest("[data-demo-edit]");
    if (de) { var pp = de.dataset.demoEdit.split(":"); openDemoEditor(pp[0], pp[1]); return; }
    var a = e.target.closest("a[href='#']");
    if (a) { e.preventDefault(); return; }
    var btn = e.target.closest("button");
    if (!btn) return;
    var text = (btn.textContent || "").trim();
    for (var k in GOTO) if (text.indexOf(k) !== -1) { location.hash = "#/" + GOTO[k]; return; }
    if (btn.type !== "submit") toast("نسخة شرح — البيانات دي تجريبية للعرض بس");
  });
  document.getElementById("globalSearch").addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target.value.trim()) { location.hash = "#/members"; toast("بحث عن: " + e.target.value.trim()); }
  });

  if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
})();
