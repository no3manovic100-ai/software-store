"use strict";
/* تبويب: الأنظمة — دوس على أي نظام تفتح صفحته، وإضافة نظام جديد بتولّد له صفحة لوحدها */
function vSystems(){
  var list = DB.systems.slice().sort(function(a,b){ return (a.order||0)-(b.order||0); });
  return '<div class="filters"><button class="btn primary" onclick="openSystem()">+ نظام جديد</button>'
    + '<span class="mut" style="align-self:center">أي نظام جديد تضيفه بتتولد له صفحة عرض لوحده برابطها، زي اللي العميل بيشوفها في المتجر.</span></div>'
    + '<div class="grid3">'
    + list.map(function(s){
        var cs = DB.clients.filter(function(c){ return c.system===s.id; });
        var outdated = cs.filter(function(c){
          return c.type==="dedicated" && c.version && c.version!==s.version;
        });
        return '<div class="card"><div class="syscard"><div class="sysicon">'+s.icon+'</div>'
          + '<div style="flex:1;min-width:0"><h3 style="margin:0">'+esc(s.name)+'</h3>'
          + '<div class="mut">'+esc(s.category||"")+' · المسؤول: '+esc(s.owner)+'</div>'
          + '<div class="mut">آخر إصدار: <b>'+esc(s.version||"—")+'</b> · يبدأ من '+money(s.priceM)+'/شهر · تجربة '+s.trialDays+' يوم</div>'
          + '<div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap">'
          + '<span class="badge b-blue">'+cs.filter(function(c){return c.type==="shared";}).length+' Shared</span>'
          + '<span class="badge b-orange">'+cs.filter(function(c){return c.type==="dedicated";}).length+' Dedicated</span>'
          + '<span class="badge b-green">'+cs.filter(function(c){return effStatus(c)==="active";}).length+' اشتراك شغال</span>'
          + (s.visible ? '<span class="badge b-green">ظاهر في المتجر</span>' : '<span class="badge b-gray">مخفي من المتجر</span>')
          + (outdated.length ? '<span class="badge b-amber">'+outdated.length+' نسخة متأخرة</span>' : "")
          + '</div>'
          + '<div class="act" style="margin-top:12px">'
          + '<button class="btn sm primary" onclick="openSystemPage(\''+s.id+'\')">فتح صفحة النظام</button>'
          + '<button class="btn sm" onclick="openSystem(\''+s.id+'\')">تعديل</button>'
          + (s.appUrl ? '<a class="btn sm" href="'+esc(s.appUrl)+'" target="_blank">فتح التطبيق</a>' : "")
          + '</div></div></div></div>';
      }).join("")
    + '</div>'
    + '<div class="card"><h3>حزم التجهيز</h3>'
    + '<div class="mut" style="font-size:13.5px;line-height:1.9">عشان عميل Dedicated يتبني تلقائيًا، كل نظام محتاج حزمة تجهيز: '
    + 'ملف SQL الأساسي لبناء الجداول من الصفر، ونسخة قالب على GitHub، ومكان واضح لإعدادات العميل. '
    + 'الملابس حزمتها جاهزة ومتجربة، والسوبر ماركت عنده ملف schema في الريبو، والجيم عنده ملفات schema وseed في '
    + '<span dir="ltr">gym/supabase-migrations</span>.</div></div>';
}
