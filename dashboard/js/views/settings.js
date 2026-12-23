"use strict";
/* تبويب: الإعدادات — إعدادات المتجر + نسخ احتياطي + تقرير أسعار */
function vSettings(){
  var s = DB.settings;
  function inp(key, label, dir){
    return field(label, '<input class="inp" '+(dir?'dir="ltr" style="text-align:right" ':'')
      +'value="'+esc(s[key]||"")+'" onchange="DB.settings.'+key+'=this.value;save()">');
  }
  return '<div class="card"><h3>بيانات المتجر</h3><div class="frm">'
    + inp("storeName","اسم المتجر")
    + inp("slug","الرابط المختصر (slug)",true)
    + inp("currency","العملة",true)
    + inp("desc","وصف قصير تحت اسم المتجر")
    + inp("whatsapp","رقم واتساب المبيعات",true)
    + inp("email","الإيميل",true)
    + inp("adminUser","اسم مستخدم الأدمن",true)
    + inp("recoveryEmail","إيميل استرداد الأدمن",true)
    + field("مدة التجربة المجانية (أيام)",
        '<input type="number" min="0" class="inp" value="'+(s.trialDays||14)+'" onchange="DB.settings.trialDays=Number(this.value);save()">')
    + inp("supportHours","مواعيد الدعم")
    + '<div class="full">' + inp("payMethods","طرق الدفع المتاحة") + '</div>'
    + '</div><div class="mfoot"><button class="btn primary" onclick="apiSaveSettings();logAct(\'اتحفظت إعدادات المتجر\')">حفظ الإعدادات</button></div></div>'

    + '<div class="grid2">'
    + '<div class="card"><h3>النسخ الاحتياطي والبيانات</h3>'
    + '<div class="mut" style="line-height:1.9;margin-bottom:12px">البيانات محفوظة في قاعدة جاهز على Supabase. '
    + 'صدّر نسخة JSON تحتفظ بيها، أو حدّث البيانات من القاعدة لو حد عدّل من صفحة الأدمن.</div>'
    + '<div class="act">'
    + '<button class="btn primary" onclick="exportData()">تنزيل نسخة البيانات (JSON)</button>'
    + '<button class="btn" onclick="loadAndRender();toast(\'بيتم تحديث البيانات من القاعدة…\')">تحديث البيانات من القاعدة</button>'
    + '</div></div>'

    + '<div class="card"><h3>تقرير الأنظمة والأسعار</h3>'
    + '<div class="tblwrap"><table><thead><tr><th>النظام</th><th>شهري</th><th>سنوي</th><th>تجربة</th></tr></thead><tbody>'
    + DB.systems.map(function(x){
        return '<tr>' + td("النظام", x.icon+" <b>"+esc(x.name)+"</b>")
          + td("شهري", money(x.priceM)) + td("سنوي", money(x.priceY))
          + td("تجربة", x.trialDays+" يوم") + '</tr>';
      }).join("")
    + '</tbody></table></div>'
    + '<div class="mfoot"><button class="btn" onclick="window.print()">🖨️ طباعة التقرير</button></div></div>'
    + '</div>'
    + '<div class="mut" style="text-align:center;font-size:11.5px">إصدار الداشبورد ' + VERSION + '</div>';
}
function exportData(){
  var blob = new Blob([JSON.stringify(DB,null,2)], {type:"application/json"});
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "jahiz-dashboard-" + new Date().toISOString().slice(0,10) + ".json";
  a.click();
  URL.revokeObjectURL(a.href);
  logAct("اتصدّرت نسخة من بيانات الداشبورد");
  toast("اتنزلت نسخة البيانات ✅");
}
