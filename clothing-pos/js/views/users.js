import { isCloud, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { $, esc, toast } from "../util.js";


/* ===================== المستخدمون ===================== */

var USERS = [], ROLES = [];


function online(){ return isCloud() && !!S.sbToken && navigator.onLine; }


async function loadUsers(){
  if(!online()) return false;
  USERS = (await sbRpc("pos_users_list", { p_token:S.sbToken })) || [];
  ROLES = (await sbRpc("pos_roles_list", { p_token:S.sbToken })) || [];
  // نحدّث قايمة المستخدمين في الحالة عشان شاشة الدخول تشوف أي مستخدم جديد
  if(USERS.length && S.store){
    S.users = USERS.filter(function(u){ return u.active; }).map(function(u){
      return { id:u.id, store_id:S.store.id, name:u.name, role:u.role, active:true };
    });
  }
  return true;
}


function roleOptions(sel){
  if(!ROLES.length) return '<option value="">مفيش أدوار متاحة</option>';
  return ROLES.map(function(r){
    return '<option value="'+esc(r.id)+'"'+(r.id===sel?' selected':'')+'>'+esc(r.name)+'</option>';
  }).join("");
}


function renderUsers(){
  if(!can("manage_users")){
    $("usersBody").innerHTML = '<tr><td colspan="5" class="empty-note">مالكش صلاحية إدارة المستخدمين.</td></tr>';
    $("usersNote").innerHTML = "";
    return;
  }
  if(!online()){
    $("usersNote").innerHTML = '<div class="notice">إدارة المستخدمين بتحتاج اتصال بالإنترنت — الشاشة دي بتعدّل حسابات على السيرفر.</div>';
    $("usersBody").innerHTML = '<tr><td colspan="5" class="empty-note">مفيش اتصال.</td></tr>';
    return;
  }
  $("usersNote").innerHTML = "";
  // القايمة دايماً من أدوار المحل الحالية (أي دور جديد أو اسم متغيّر يظهر هنا فوراً)
  $("uRole").innerHTML = roleOptions($("uRole").value || null);
  $("usersBody").innerHTML = USERS.map(function(u){
    return '<tr>'
      + '<td><b>'+esc(u.name)+'</b>'+(u.active?'':' <span class="badge low">موقوف</span>')+'</td>'
      + '<td>'+esc(u.role_name||"")+'</td>'
      + '<td>'+(u.active?'<span class="badge ok">شغال</span>':'<span class="badge warn">موقوف</span>')+'</td>'
      + '<td style="direction:ltr;text-align:right"><span class="mini">'+esc(String(u.id).slice(0,8))+'</span></td>'
      + '<td style="white-space:nowrap">'
      +   '<button class="btn-ghost btn-sm" data-uedit="'+esc(u.id)+'">تعديل</button> '
      +   '<button class="btn-ghost btn-sm" data-upin="'+esc(u.id)+'">تصفير الرقم السري</button> '
      +   '<button class="btn-ghost btn-sm" data-utog="'+esc(u.id)+'">'+(u.active?'إيقاف':'تشغيل')+'</button>'
      + '</td></tr>';
  }).join("") || '<tr><td colspan="5" class="empty-note">مفيش مستخدمين.</td></tr>';

  var bs = document.querySelectorAll("[data-uedit],[data-upin],[data-utog]");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){
      var id = this.getAttribute("data-uedit") || this.getAttribute("data-upin") || this.getAttribute("data-utog");
      var u = USERS.filter(function(x){ return x.id===id; })[0];
      if(!u) return;
      if(this.hasAttribute("data-uedit")){
        $("uName").value = u.name;
        $("uRole").innerHTML = roleOptions(u.role_id);
        $("uPin").value = "";
        $("userEditId").value = u.id;
        $("userFormTitle").textContent = "تعديل مستخدم: " + u.name;
        $("uName").focus();
        return;
      }
      var isToggle = this.hasAttribute("data-utog");
      /* إيقاف/تشغيل حساب وتصفير رقم سري: رقم مدير جديد كل مرة (force) */
      requireManager((isToggle ? (u.active ? "إيقاف حساب " : "تشغيل حساب ") : "تصفير الرقم السري لـ ") + u.name + " — محتاج رقم سر المدير", async function(){
        try{
          if(isToggle){
            await sbRpc("pos_user_set_active", { p_token:S.sbToken, p_user_id:id, p_active:!u.active });
            toast(u.active ? "اتوقف حساب "+u.name : "اتفعّل حساب "+u.name);
          } else {
            var pin = prompt("الرقم السري الجديد لـ "+u.name+" (٤ أرقام على الأقل):");
            if(!pin) return;
            if(String(pin).trim().length < 4){ toast("الرقم السري لازم ٤ أرقام أو أكتر."); return; }
            await sbRpc("pos_user_reset_pin", { p_token:S.sbToken, p_user_id:id, p_pin:String(pin).trim() });
            toast("اتغيّر الرقم السري لـ "+u.name);
          }
          await loadUsers(); renderUsers();
        } catch(e){ toast("مقدرناش: "+(e.message||e)); }
      }, true);
    });
  }
  if(!$("uRole").options.length || !$("uRole").value) $("uRole").innerHTML = roleOptions($("uRole").value || null);
}


$("userAddForm").addEventListener("submit", function(e){
  e.preventDefault();
  var id = $("userEditId").value || null;
  var payload = { name:$("uName").value.trim(), role_id:$("uRole").value, pin:$("uPin").value.trim() || null };
  if(id) payload.id = id;
  if(!payload.name) return toast("اسم المستخدم مطلوب");
  if(!payload.role_id) return toast("اختار الدور");
  if(!id && !payload.pin) return toast("الرقم السري مطلوب للمستخدم الجديد");
  if(payload.pin && payload.pin.length < 4) return toast("الرقم السري لازم ٤ أرقام أو أكتر");
  requireManager((id ? "تعديل مستخدم" : "إضافة مستخدم") + " — محتاج رقم سر المدير", async function(){
    try{
      await sbRpc("pos_user_save", { p_token:S.sbToken, p_payload:payload });
      toast(id ? "اتحفظ التعديل" : "اتضاف المستخدم");
      $("userEditId").value = ""; $("uName").value = ""; $("uPin").value = "";
      $("userFormTitle").textContent = "إضافة مستخدم";
      await loadUsers(); renderUsers();
    } catch(err){ toast("مقدرناش نحفظ: "+(err.message||err)); }
  }, true);
});


$("userCancelEdit").addEventListener("click", function(){
  $("userEditId").value = ""; $("uName").value = ""; $("uPin").value = "";
  $("userFormTitle").textContent = "إضافة مستخدم";
});


async function renderUsersView(){
  try { await loadUsers(); } catch(e){ /* أوفلاين أو مفيش صلاحية */ }
  renderUsers();
}


export { renderUsersView, loadUsers, USERS, ROLES };
