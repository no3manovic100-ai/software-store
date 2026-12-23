"use strict";
/* تبويب: عملاء Shared / عملاء Dedicated */
function filterBar(){
  return '<div class="filters"><select onchange="filters.system=this.value;render()">'
    + '<option value="all"'+(filters.system==="all"?" selected":"")+'>كل الأنظمة</option>'
    + DB.systems.map(function(s){
        return '<option value="'+s.id+'"'+(filters.system===s.id?" selected":"")+'>'+esc(s.name)+'</option>';
      }).join("")
    + '</select><select onchange="filters.status=this.value;render()">'
    + '<option value="all"'+(filters.status==="all"?" selected":"")+'>كل الحالات</option>'
    + Object.keys(STATUS).map(function(k){
        return '<option value="'+k+'"'+(filters.status===k?" selected":"")+'>'+STATUS[k].n+'</option>';
      }).join("")
    + '</select></div>';
}
function matchQ(c){
  var q = (document.getElementById("globalSearch").value||"").trim();
  if(filters.system!=="all" && c.system!==filters.system) return false;
  if(filters.status!=="all" && effStatus(c)!==filters.status) return false;
  if(q && c.name.indexOf(q)<0 && (c.phone||"").indexOf(q)<0) return false;
  return true;
}
function subCell(c){
  var dl=daysLeft(c);
  var total=Math.max(1, Math.round((new Date(c.end)-new Date(c.start))/86400000));
  var pct=Math.max(0, Math.min(100, Math.round(dl/total*100)));
  var cls=dl<0 ? "bad" : dl<=7 ? "warn" : "";
  return c.start+' ← '+c.end
    +'<div class="bar" style="margin:4px 0"><i class="'+cls+'" style="width:'+pct+'%"></i></div>'
    +'<span class="mut">'+(dl<0 ? "انتهى من "+(-dl)+" يوم" : "باقي "+dl+" يوم")+'</span>';
}
function clientRow(c, ded){
  var st=STATUS[effStatus(c)], s=sysById(c.system);
  var infra="";
  if(ded){
    var pv=PROV[c.prov||"none"];
    infra = td("البنية والتجهيز",
      '<span class="badge '+pv.c+'">'+pv.n+'</span>'
      + (c.liveUrl ? '<div><a href="'+esc(c.liveUrl)+'" target="_blank">رابط النظام</a></div>' : "")
      + (c.version ? '<div class="mut">إصدار '+esc(c.version)
          + (c.version!==s.latest ? ' · متأخر عن '+esc(s.latest) : ' · محدّث') + '</div>' : "")
      + '<div style="margin-top:5px"><button class="btn sm orange" onclick="provision(\''+c.id+'\')">إنشاء المشروع</button></div>');
  }
  return '<tr>'
    + td("العميل", '<b>'+esc(c.name)+'</b><div class="mut" dir="ltr" style="text-align:right">'+esc(c.phone||"")+'</div>'
        + (c.loginCode ? '<div class="mut">كود الدخول: <b dir="ltr">'+esc(c.loginCode)+'</b></div>' : ""))
    + td("النظام", s.icon+" "+esc(s.name)+'<div class="mut">مع '+esc(s.owner)+'</div>')
    + td("الباقة", PLANS[c.plan].name
        + '<div class="mut">'+money(clientPrice(c))+'/شهر'
        + ((c.addons||[]).length ? " · +"+c.addons.length+" إضافة" : "")
        + (c.customPrice!=="" && c.customPrice!=null ? " · سعر مخصص" : "") + '</div>')
    + td("الاشتراك", subCell(c))
    + td("الحالة", '<span class="badge '+st.c+'">'+st.n+'</span>')
    + infra
    + td("إجراءات", '<div class="act">'
        + '<button class="btn sm" onclick="openClient(\''+c.id+'\')">تعديل</button>'
        + '<button class="btn sm primary" onclick="openRenew(\''+c.id+'\')">تجديد</button>'
        + (!ded ? '<button class="btn sm" onclick="generateLogin(\''+c.id+'\')">توليد دخول</button>' : "")
        + (c.status==="suspended"
            ? '<button class="btn sm" onclick="toggleSuspend(\''+c.id+'\')">تفعيل</button>'
            : '<button class="btn sm danger" onclick="toggleSuspend(\''+c.id+'\')">إيقاف</button>')
        + '</div>')
    + '</tr>';
}
function vClients(type){
  var list = DB.clients.filter(function(c){ return c.type===type && matchQ(c); });
  var ded = type==="dedicated";
  return filterBar()
    + '<div class="card"><div class="tblwrap"><table><thead><tr>'
    + '<th>العميل</th><th>النظام</th><th>الباقة</th><th>الاشتراك</th><th>الحالة</th>'
    + (ded ? '<th>البنية والتجهيز</th>' : '') + '<th>إجراءات</th></tr></thead><tbody>'
    + (list.length ? list.map(function(c){ return clientRow(c,ded); }).join("")
        : '<tr><td><div class="empty">مفيش عملاء هنا لسه. دوس «+ عميل جديد» وضيف أول عميل.</div></td></tr>')
    + '</tbody></table></div></div>'
    + (ded ? '<div class="card"><h3>إزاي بيشتغل «إنشاء المشروع»؟</h3>'
        + '<div class="mut" style="font-size:13.5px;line-height:1.9">بعد ما تعمل حسابات العميل '
        + '(Gmail وGitHub وSupabase) وتدعو حسابك الرئيسي Developer، دوس الزرار فيتبعت طلب تجهيز لمسؤول النظام. '
        + 'هو بينشئ مشروع Supabase عند العميل، يبني جداول النظام من آخر نسخة، ينسخ النظام على GitHub بتاعه وينشره، '
        + 'وبعدين حالة العميل هنا تبقى «جاهز» بالروابط والإصدار. التوكنات بتستخدم وقت التجهيز بس ومش بتتخزن في الداشبورد.</div></div>' : "");
}
function toggleSuspend(id){
  var c=DB.clients.find(function(x){return x.id===id;}); if(!c) return;
  c.status = c.status==="suspended" ? "active" : "suspended";
  save(); render();
  logAct((c.status==="suspended" ? "اتوقف اشتراك " : "اتفعّل اشتراك ") + c.name);
  toast(c.status==="suspended" ? "تم إيقاف "+c.name : "تم تفعيل "+c.name);
}
function provision(id){
  var c=DB.clients.find(function(x){return x.id===id;}); if(!c) return;
  c.prov="queued"; save(); render();
  logAct("اتبعت طلب تجهيز مشروع "+c.name);
  toast("اتبعت طلب تجهيز "+c.name+" لمسؤول "+sysById(c.system).name+" ("+sysById(c.system).owner+")");
}
function generateLogin(id){
  var c=DB.clients.find(function(x){return x.id===id;}); if(!c) return;
  if(!c.loginCode){
    c.loginCode = c.system + "-" + Math.random().toString(36).slice(2,7);
  }
  var pass = Math.random().toString(36).slice(2,6) + "-" + Math.floor(1000+Math.random()*9000);
  save(); render();
  logAct("اتولدت بيانات دخول لعميل "+c.name);
  document.getElementById("modalBox").innerHTML =
    '<h2>بيانات دخول '+esc(c.name)+'</h2>'
    + '<div class="mut">ابعتها للعميل زي ما هي. كلمة السر بتظهر مرة واحدة هنا ومش بتتخزن في الداشبورد.</div>'
    + '<div class="frm">'
    + field("كود المحل", '<input class="inp" id="lgCode" dir="ltr" readonly value="'+esc(c.loginCode)+'">')
    + field("كلمة السر", '<input class="inp" id="lgPass" dir="ltr" readonly value="'+pass+'">')
    + '<div class="full"><label class="f">بيانات الدخول كاملة</label>'
    + '<textarea class="inp" id="lgFull" rows="4" readonly>'
    + esc("أهلًا بيك في "+sysById(c.system).name+"\nرابط النظام: "+(sysById(c.system).appUrl||"")
        +"\nكود المحل: "+c.loginCode+"\nكلمة السر: "+pass)
    + '</textarea></div></div>'
    + '<div class="mfoot">'
    + '<button class="btn primary" onclick="copyVal(\'lgFull\')">نسخ بيانات الدخول كاملة</button>'
    + '<button class="btn" onclick="copyVal(\'lgCode\')">نسخ الكود</button>'
    + '<button class="btn" onclick="copyVal(\'lgPass\')">نسخ كلمة السر</button>'
    + '<button class="btn" onclick="closeModal()">تمام</button></div>';
  document.getElementById("overlay").classList.add("on");
}
function copyVal(id){
  var el=document.getElementById(id); el.select();
  if(navigator.clipboard) navigator.clipboard.writeText(el.value);
  else document.execCommand("copy");
  toast("اتنسخ ✅");
}
