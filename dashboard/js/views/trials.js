"use strict";
/* تبويب: طلبات التجربة */
function trialsTable(list){
  if(!list.length) return '<div class="empty">مفيش طلبات تجربة جديدة.</div>';
  return '<div class="tblwrap"><table><thead><tr>'
    + '<th>الاسم</th><th>الموبايل</th><th>النظام</th><th>الباقة</th><th>المصدر</th><th>التاريخ</th><th>ملاحظات</th><th></th>'
    + '</tr></thead><tbody>'
    + list.map(function(t){
        return '<tr>'
          + td("الاسم", '<b>'+esc(t.name)+'</b>')
          + td("الموبايل", '<span dir="ltr">'+esc(t.phone)+'</span>')
          + td("النظام", esc(sysById(t.system).name))
          + td("الباقة", PLANS[t.plan] ? PLANS[t.plan].name : t.plan)
          + td("المصدر", esc(t.source||"الموقع"))
          + td("التاريخ", t.date)
          + td("ملاحظات", '<span class="mut">'+esc(t.notes||"")+'</span>')
          + td("إجراءات", '<div class="act">'
              + '<button class="btn sm primary" onclick="convertTrial(\''+t.id+'\')">تحويل لعميل</button>'
              + '<button class="btn sm" onclick="followTrial(\''+t.id+'\')">متابعة</button>'
              + '<button class="btn sm danger" onclick="rejectTrial(\''+t.id+'\')">رفض</button></div>')
          + '</tr>';
      }).join("")
    + '</tbody></table></div>';
}
function vTrials(){
  var done = DB.trials.filter(function(t){ return t.status!=="new"; });
  return '<div class="filters"><button class="btn primary" onclick="openTrial()">+ طلب تجربة يدوي</button></div>'
    + '<div class="card"><h3>طلبات جديدة</h3>'
    + trialsTable(DB.trials.filter(function(t){ return t.status==="new"; })) + '</div>'
    + '<div class="card"><h3>طلبات اتعالجت</h3>'
    + (done.length
        ? '<div class="tblwrap"><table><tbody>' + done.map(function(t){
            return '<tr>' + td("الاسم",'<b>'+esc(t.name)+'</b>')
              + td("النظام", esc(sysById(t.system).name))
              + td("التاريخ", t.date)
              + td("الحالة", '<span class="badge '+(t.status==="converted"?"b-green":"b-gray")+'">'
                  + (t.status==="converted" ? "اتحول لعميل" : "اترفض") + '</span>')
              + '</tr>';
          }).join("") + '</tbody></table></div>'
        : '<div class="empty">لسه مفيش.</div>')
    + '</div>';
}
function rejectTrial(id){
  var t=DB.trials.find(function(x){return x.id===id;});
  if(t){ t.status="rejected"; apiUpdateTrial(t.id,"rejected"); logAct("اترفض طلب تجربة "+t.name); }
  render();
}
function followTrial(id){
  var t=DB.trials.find(function(x){return x.id===id;}); if(!t) return;
  toast("متابعة "+t.name+": كلمه على "+t.phone+" (واتساب) بخصوص "+sysById(t.system).name);
  logAct("اتعملت متابعة لطلب تجربة "+t.name);
}
function convertTrial(id){
  var t=DB.trials.find(function(x){return x.id===id;}); if(!t) return;
  openClient(null, {name:t.name, phone:t.phone, system:t.system, plan:t.plan,
                    status:"trial", trialId:id, notes:t.notes||""});
}
