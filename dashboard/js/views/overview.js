"use strict";
/* تبويب: نظرة عامة */
function kpi(t,v,d){ return '<div class="kpi"><div class="t">'+t+'</div><div class="v">'+v+'</div><div class="d">'+d+'</div></div>'; }

function vOverview(){
  var act = DB.clients.filter(function(c){ return ["active","trial","grace"].indexOf(effStatus(c))>=0; });
  var expiring = DB.clients.filter(function(c){
      var dl=daysLeft(c); return dl>=-7 && dl<=7 && effStatus(c)!=="suspended";
    }).sort(function(a,b){ return daysLeft(a)-daysLeft(b); });
  var now = new Date();
  var monthRev = DB.payments.filter(function(p){
      var d=new Date(p.date); return d.getMonth()===now.getMonth() && d.getFullYear()===now.getFullYear();
    }).reduce(function(s,p){ return s+Number(p.amount||0); },0);
  var mrr = act.filter(function(c){return effStatus(c)==="active";})
               .reduce(function(s,c){ return s+clientPrice(c); },0);
  var bySys = DB.systems.map(function(s){
    return {s:s,
      rev: act.filter(function(c){return c.system===s.id && effStatus(c)==="active";})
              .reduce(function(sum,c){return sum+clientPrice(c);},0),
      n: DB.clients.filter(function(c){return c.system===s.id;}).length};
  });
  var maxRev = Math.max.apply(null, bySys.map(function(x){return x.rev;}).concat([1]));

  return '<div class="kpis">'
    + kpi("إجمالي العملاء", DB.clients.length,
        DB.clients.filter(function(c){return c.type==="shared";}).length+" Shared · "
        +DB.clients.filter(function(c){return c.type==="dedicated";}).length+" Dedicated")
    + kpi("اشتراكات شغالة", act.filter(function(c){return effStatus(c)==="active";}).length,
        act.filter(function(c){return effStatus(c)==="trial";}).length+" في فترة تجربة")
    + kpi("إيراد شهري متكرر", money(mrr), "من الاشتراكات الشغالة")
    + kpi("مدفوعات الشهر", money(monthRev), DB.payments.length+" عملية مسجلة")
    + kpi("طلبات تجربة جديدة", DB.trials.filter(function(t){return t.status==="new";}).length, "محتاجة متابعة")
    + kpi("تذاكر دعم مفتوحة", DB.tickets.filter(function(t){return t.status==="open";}).length, "في تبويب الدعم")
    + '</div>'

    + '<div class="card"><h3>إجراءات سريعة</h3><div class="act">'
    + '<button class="btn primary" onclick="openClient()">+ عميل جديد</button>'
    + '<button class="btn" onclick="openSystem()">+ نظام جديد</button>'
    + '<button class="btn" onclick="openTrial()">+ طلب تجربة يدوي</button>'
    + '<button class="btn" onclick="go(\'trials\')">متابعة طلبات التجربة</button>'
    + '<button class="btn" onclick="exportData()">تصدير نسخة من البيانات</button>'
    + '</div></div>'

    + '<div class="grid2">'
    + '<div class="card"><h3>⚠️ اشتراكات قربت تخلص</h3>'
    + (expiring.length ? expiring.map(function(c){
        var dl=daysLeft(c), st=STATUS[effStatus(c)];
        return '<div class="revrow"><span class="nm" style="flex:1">'+esc(c.name)
          +'<div class="mut">'+sysById(c.system).name+' · '+(c.type==="shared"?"Shared":"Dedicated")+'</div></span>'
          +'<span class="badge '+st.c+'">'+st.n+'</span><b>'
          +(dl<0 ? "خلص من "+(-dl)+" يوم" : "باقي "+dl+" يوم")+'</b>'
          +'<button class="btn sm primary" onclick="openRenew(\''+c.id+'\')">تجديد</button></div>';
      }).join("") : '<div class="empty">مفيش اشتراكات قربت تخلص 🎉</div>')
    + '</div>'

    + '<div class="card"><h3>الإيراد الشهري وأسعار الأنظمة</h3>'
    + bySys.map(function(x){
        return '<div class="revrow"><span class="nm" style="width:130px">'+x.s.icon+" "+esc(x.s.name.replace("كاشير ",""))+'</span>'
          +'<span class="bar" style="flex:1"><i style="width:'+Math.round(x.rev/maxRev*100)+'%"></i></span>'
          +'<b>'+money(x.rev)+'</b><span class="mut">'+x.n+' عميل · يبدأ من '+money(x.s.priceM)+'/شهر</span></div>';
      }).join("")
    + '<div class="mut" style="margin-top:10px">المسؤولين: '
    + DB.systems.map(function(s){ return esc(s.name)+" مع "+esc(s.owner); }).join(" · ") + '</div></div>'
    + '</div>'

    + '<div class="grid2">'
    + '<div class="card"><h3>أحدث طلبات التجربة</h3>'
    + trialsTable(DB.trials.filter(function(t){return t.status==="new";}).slice(0,5)) + '</div>'
    + '<div class="card"><h3>آخر نشاط</h3><ul class="log">'
    + (DB.activity.length ? DB.activity.slice(0,8).map(function(a){
        return '<li><span>'+esc(a.text)+'</span><span class="mut">'+a.date+'</span></li>';
      }).join("") : '<li class="mut">لسه مفيش نشاط مسجل.</li>')
    + '</ul></div></div>';
}
