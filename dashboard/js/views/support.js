"use strict";
/* تبويب: الدعم */
function vSupport(){
  var open = DB.tickets.filter(function(t){ return t.status==="open"; });
  var closed = DB.tickets.filter(function(t){ return t.status!=="open"; });
  function row(t){
    return '<tr>'
      + td("التذكرة", '<b>'+esc(t.title)+'</b>')
      + td("العميل", esc(t.client||"—"))
      + td("النظام", esc(sysById(t.system).name)+'<div class="mut">مع '+esc(sysById(t.system).owner)+'</div>')
      + td("التاريخ", t.date)
      + td("الحالة", '<span class="badge '+(t.status==="open"?"b-amber":"b-green")+'">'
          + (t.status==="open" ? "مفتوحة" : "اتقفلت") + '</span>')
      + td("إجراءات", t.status==="open"
          ? '<button class="btn sm primary" onclick="closeTicket(\''+t.id+'\')">قفل التذكرة</button>'
          : '<button class="btn sm" onclick="reopenTicket(\''+t.id+'\')">فتح تاني</button>')
      + '</tr>';
  }
  return '<div class="filters"><button class="btn primary" onclick="openTicket()">+ تذكرة دعم جديدة</button></div>'
    + '<div class="card"><h3>تذاكر مفتوحة ('+open.length+')</h3>'
    + (open.length
        ? '<div class="tblwrap"><table><thead><tr><th>التذكرة</th><th>العميل</th><th>النظام</th><th>التاريخ</th><th>الحالة</th><th></th></tr></thead><tbody>'
          + open.map(row).join("") + '</tbody></table></div>'
        : '<div class="empty">مفيش تذاكر مفتوحة 🎉</div>')
    + '</div>'
    + '<div class="card"><h3>تذاكر اتقفلت ('+closed.length+')</h3>'
    + (closed.length
        ? '<div class="tblwrap"><table><tbody>' + closed.map(row).join("") + '</tbody></table></div>'
        : '<div class="empty">لسه مفيش.</div>')
    + '</div>';
}
function closeTicket(id){
  var t=DB.tickets.find(function(x){return x.id===id;});
  if(t){ t.status="closed"; save(); logAct("اتقفلت تذكرة دعم: "+t.title); }
  render(); toast("اتقفلت التذكرة ✅");
}
function reopenTicket(id){
  var t=DB.tickets.find(function(x){return x.id===id;});
  if(t){ t.status="open"; save(); }
  render();
}
