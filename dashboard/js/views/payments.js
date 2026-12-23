"use strict";
/* تبويب: المدفوعات */
function vPayments(){
  var list = DB.payments.slice().sort(function(a,b){ return b.date<a.date ? -1 : 1; });
  var total = list.reduce(function(s,p){ return s+Number(p.amount||0); },0);
  var now = new Date();
  var month = list.filter(function(p){
    var d=new Date(p.date);
    return d.getMonth()===now.getMonth() && d.getFullYear()===now.getFullYear();
  }).reduce(function(s,p){ return s+Number(p.amount||0); },0);
  return '<div class="kpis">'
    + kpi("إجمالي المدفوعات المسجلة", money(total), list.length+" عملية")
    + kpi("مدفوعات الشهر الحالي", money(month), "من تجديدات واشتراكات جديدة")
    + '</div>'
    + '<div class="card"><div class="tblwrap"><table><thead><tr>'
    + '<th>التاريخ</th><th>العميل</th><th>المبلغ</th><th>الطريقة</th><th>ملاحظة</th>'
    + '</tr></thead><tbody>'
    + (list.length ? list.map(function(p){
        var c = DB.clients.find(function(x){ return x.id===p.clientId; });
        return '<tr>'
          + td("التاريخ", p.date)
          + td("العميل", '<b>'+esc(c ? c.name : "عميل محذوف")+'</b>'
              + (c ? '<div class="mut">'+esc(sysById(c.system).name)+' · '+(c.type==="shared"?"Shared":"Dedicated")+'</div>' : ""))
          + td("المبلغ", '<b>'+money(p.amount)+'</b>')
          + td("الطريقة", esc(p.method||""))
          + td("ملاحظة", '<span class="mut">'+esc(p.note||"")+'</span>')
          + '</tr>';
      }).join("") : '<tr><td><div class="empty">مفيش مدفوعات مسجلة.</div></td></tr>')
    + '</tbody></table></div></div>';
}
