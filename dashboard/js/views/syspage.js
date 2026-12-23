"use strict";
/* صفحة النظام: دي اللي العميل بيشوفها لما يدوس على النظام في المتجر.
   كل نظام له صفحته برابطها #system/<id> وبتتولد تلقائيًا من بياناته. */
function shotHTML(sh){
  var parts = String(sh).split("|");
  var isUrl = /^https?:\/\//.test(parts[0]);
  if(isUrl){
    return '<div class="shot"><img src="'+esc(parts[0])+'" alt="">'
      + '<div class="cap">'+esc(parts[1]||"شاشة من النظام")+'</div></div>';
  }
  return '<div class="shot"><div class="ph"><span>'+esc(parts[0]||"🖥️")+'</span></div>'
    + '<div class="cap">'+esc(parts[1]||"شاشة من النظام")+'</div></div>';
}
function vSysPage(s){
  var feats = featuresOf(s.id);
  var planCards = Object.keys(PLANS).map(function(k){
    var p = PLANS[k];
    var included = feats.filter(function(f){ return PLAN_ORDER[f.plan]<=PLAN_ORDER[k]; });
    return '<div class="card price-card'+(k==="pro"?" hot":"")+'">'
      + (k==="pro" ? '<span class="badge b-orange">الأكثر اختيارًا</span>' : '<span class="badge b-gray">باقة</span>')
      + '<h3 style="margin:8px 0 0">'+p.name+'</h3>'
      + '<div class="p">'+money(p.price)+'<span style="font-size:13px;color:var(--mut)"> /شهر</span></div>'
      + '<div class="mut">أو '+money(p.price*10)+' في السنة (شهرين مجانًا)</div>'
      + '<div class="mut" style="margin:10px 0">'+included.length+' ميزة مفتوحة</div>'
      + '<button class="btn '+(k==="pro"?"primary":"")+'" style="width:100%" '
      + 'onclick="openTrialRequest(\''+s.id+'\',\''+k+'\')">اطلب تجربة '+s.trialDays+' يوم</button></div>';
  }).join("");

  return '<div class="filters"><button class="btn" onclick="go(\'systems\')">← كل الأنظمة</button>'
    + '<button class="btn" onclick="openSystem(\''+s.id+'\')">تعديل بيانات النظام</button>'
    + (s.appUrl ? '<a class="btn" href="'+esc(s.appUrl)+'" target="_blank">فتح التطبيق</a>' : "")
    + '<span class="mut" style="align-self:center" dir="ltr">#system/'+s.id+'</span></div>'

    + '<div class="hero"><div class="sysicon">'+s.icon+'</div>'
    + '<h2>'+esc(s.name)+'</h2><p>'+esc(s.desc||"")+'</p>'
    + '<div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">'
    + '<button class="btn orange" onclick="openTrialRequest(\''+s.id+'\',\'pro\')">ابدأ تجربة مجانية '+s.trialDays+' يوم</button>'
    + '<span class="badge b-green" style="align-self:center">يبدأ من '+money(s.priceM)+' /شهر</span>'
    + '<span class="badge b-blue" style="align-self:center">إصدار '+esc(s.version||"—")+'</span>'
    + (s.visible ? '' : '<span class="badge b-red" style="align-self:center">مخفي من المتجر حاليًا</span>')
    + '</div></div>'

    + '<div class="card"><h3>📸 شاشات من النظام</h3><div class="shots">'
    + ((s.shots && s.shots.length) ? s.shots.map(shotHTML).join("")
        : '<div class="empty">لسه مفيش صور شاشات. ضيفها من «تعديل بيانات النظام».</div>')
    + '</div></div>'

    + '<div class="card"><h3>✨ مميزات النظام</h3><ul class="feat-list">'
    + feats.map(function(f){
        return '<li><b>'+(PLAN_ORDER[f.plan]===1?"✅":"⭐")+' '+esc(f.name)+'</b>'
          + '<span class="mut">'+esc(f.desc)+' · ضمن باقة '+PLANS[f.plan].name
          + (f.addonPrice ? ' أو إضافة بـ '+money(f.addonPrice)+'/شهر' : '') + '</span></li>';
      }).join("")
    + '</ul></div>'

    + '<h3 style="margin:18px 0 10px">الباقات والأسعار</h3>'
    + '<div class="grid3">'+planCards+'</div>'

    + '<div class="card"><h3>معلومات للإدارة</h3><div class="mut" style="font-size:13.5px;line-height:2">'
    + 'المسؤول عن النظام: <b>'+esc(s.owner)+'</b> · التصنيف: '+esc(s.category||"—")
    + '<br>مرجع قاعدة البيانات: <span dir="ltr">'+esc(s.backendRef||"—")+'</span>'
    + '<br>عملاء النظام: '+DB.clients.filter(function(c){return c.system===s.id;}).length
    + ' ('+DB.clients.filter(function(c){return c.system===s.id && c.type==="shared";}).length+' Shared · '
    + DB.clients.filter(function(c){return c.system===s.id && c.type==="dedicated";}).length+' Dedicated)'
    + '</div></div>';
}
