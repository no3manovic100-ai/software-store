"use strict";
/* تبويب: الاشتراكات */
function vSubs(){
  var list = DB.clients.slice()
    .sort(function(a,b){ return daysLeft(a)-daysLeft(b); })
    .filter(matchQ);
  return filterBar()
    + '<div class="card"><div class="tblwrap"><table><thead><tr>'
    + '<th>العميل</th><th>النوع والنظام</th><th>الباقة والإضافات</th><th>بدأ</th><th>يخلص</th><th>المتبقي</th><th>الحالة</th><th></th>'
    + '</tr></thead><tbody>'
    + (list.length ? list.map(function(c){
        var dl=daysLeft(c), st=STATUS[effStatus(c)];
        var addonNames=(c.addons||[]).map(function(id){
          var f=featuresOf(c.system).find(function(x){return x.id===id;});
          return f ? f.name : id;
        }).join("، ");
        return '<tr>'
          + td("العميل", '<b>'+esc(c.name)+'</b>')
          + td("النوع والنظام", (c.type==="shared"?"Shared":"Dedicated")
              +'<div class="mut">'+esc(sysById(c.system).name)+'</div>')
          + td("الباقة والإضافات", PLANS[c.plan].name
              + (addonNames ? '<div class="mut">+ '+esc(addonNames)+'</div>' : "")
              + '<div class="mut">'+money(clientPrice(c))+'/شهر</div>')
          + td("بدأ", c.start)
          + td("يخلص", c.end)
          + td("المتبقي", '<b style="color:'+(dl<0?"var(--red)":dl<=7?"#9a6414":"var(--brand2)")+'">'
              + (dl<0 ? "انتهى من "+(-dl)+" يوم" : dl+" يوم") + '</b>'
              + (effStatus(c)==="grace" ? '<div class="mut">في فترة السماح ('+(c.graceDays||0)+' أيام)</div>' : ""))
          + td("الحالة", '<span class="badge '+st.c+'">'+st.n+'</span>')
          + td("إجراءات", '<div class="act">'
              + '<button class="btn sm primary" onclick="openRenew(\''+c.id+'\')">تجديد</button>'
              + '<button class="btn sm" onclick="openClient(\''+c.id+'\')">تعديل</button></div>')
          + '</tr>';
      }).join("") : '<tr><td><div class="empty">مفيش اشتراكات مطابقة.</div></td></tr>')
    + '</tbody></table></div></div>';
}
