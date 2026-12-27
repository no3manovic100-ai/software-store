import { isCloud, sbRpc } from "../api.js";
import { refreshRememberUsers, requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { dbGet, dbPut } from "../db.js";
import { $, esc, genModal, toast } from "../util.js";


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
    /* والنسخة المحلية + «تذكرني» كمان، عشان تبديل المستخدم يلاقي
       الجديد/اللي اتشغّل فوراً من غير دخول جديد (الـPIN المحلي يفضل) */
    for(var i=0;i<USERS.length;i++){
      var u = USERS[i];
      var old = await dbGet("users", u.id);
      var rec = Object.assign({}, old || {}, { id:u.id, store_id:S.store.id, name:u.name, role:u.role, active:!!u.active });
      await dbPut("users", rec);
    }
    refreshRememberUsers();
  }
  return true;
}


function roleOptions(sel){
  if(!ROLES.length) return '<option value="">مفيش أدوار متاحة</option>';
  return ROLES.map(function(r){
    return '<option value="'+esc(r.id)+'"'+(r.id===sel?' selected':'')+'>'+esc(r.name)+'</option>';
  }).join("");
}


/* حذف نهائي: الفواتير والورديات والحركات القديمة حافظة اسم الموظف كنص،
   والسيرفر بيصفّر الرابط بس (pos_user_delete) فالتاريخ يفضل باسمه.
   ممنوع حذف النفس أو آخر مدير شغال — والسيرفر بيفرض نفس القواعد. */
function confirmDeleteUser(u){
  if(S.user && S.user.id === u.id) return toast("مش ممكن تحذف حسابك انت");
  var activeManagers = USERS.filter(function(x){ return x.active && x.role === "manager"; });
  if(u.active && u.role === "manager" && activeManagers.length <= 1)
    return toast("ده آخر مدير شغال في المحل — عيّن مدير تاني الأول");
  genModal("حذف مستخدم نهائياً",
    '<p style="margin:0 0 8px">هتحذف حساب <b>'+esc(u.name)+'</b> نهائياً ومش هينفع يرجع، وجلساته المفتوحة هتتلغي على طول.</p>'
    + '<p class="mini" style="margin:0">الفواتير والورديات والحركات القديمة هتفضل موجودة وباسم '+esc(u.name)+' زي ما هي، الحذف للحساب بس. لو عايز توقفه مؤقتاً استخدم «إيقاف» بدل الحذف.</p>',
    [{ label:"حذف نهائي", cls:"btn-red", cb: async function(){
      try{
        await sbRpc("pos_user_delete", { p_token:S.sbToken, p_user_id:u.id });
      } catch(e){
        var m = String((e && e.message) || e || "");
        if(/pos_user_delete|schema cache|PGRST202|could not find|does not exist/i.test(m))
          toast("حذف المستخدم لسه مش مفعّل على السيرفر — لازم ملف db/2026-12-19-delete-user.sql يتنفذ الأول، ودلوقتي تقدر توقّف الحساب بدل الحذف.");
        else
          toast("مقدرناش نحذف: "+m);
        return false; /* النافذة تفضل مفتوحة عشان الرسالة تتقري */
      }
      if($("userEditId").value === u.id){
        $("userEditId").value = ""; $("uName").value = ""; $("uPin").value = "";
        $("userFormTitle").textContent = "إضافة مستخدم";
      }
      toast("اتحذف حساب "+u.name+" نهائياً");
      await loadUsers(); renderUsers();
    } }]);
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
      + '<td style="white-space:normal">'
      +   '<button class="btn-ghost btn-sm" data-uedit="'+esc(u.id)+'">تعديل</button> '
      +   '<button class="btn-ghost btn-sm" data-upin="'+esc(u.id)+'">تصفير الرقم السري</button> '
      +   '<button class="btn-ghost btn-sm" data-utog="'+esc(u.id)+'">'+(u.active?'إيقاف':'تشغيل')+'</button> '
      +   '<button class="btn-ghost btn-sm" data-udel="'+esc(u.id)+'" style="color:var(--red,#b3261e)">حذف</button>'
      + '</td></tr>';
  }).join("") || '<tr><td colspan="5" class="empty-note">مفيش مستخدمين.</td></tr>';

  var bs = document.querySelectorAll("[data-uedit],[data-upin],[data-utog],[data-udel]");
  for(var i=0;i<bs.length;i++){
    bs[i].addEventListener("click", function(){
      var btn = this;
      var id = btn.getAttribute("data-uedit") || btn.getAttribute("data-upin") || btn.getAttribute("data-utog") || btn.getAttribute("data-udel");
      var u = USERS.filter(function(x){ return x.id===id; })[0];
      if(!u) return;
      /* أي تعديل/حذف/تشغيل/إيقاف على مستخدم موجود بيحتاج رقم سر المدير الأول، حتى لو اللي داخل مدير */
      var note = btn.hasAttribute("data-udel") ? "حذف مستخدم — محتاج رقم سر المدير"
        : btn.hasAttribute("data-upin") ? "تصفير الرقم السري — محتاج رقم سر المدير"
        : btn.hasAttribute("data-utog") ? (u.active ? "إيقاف مستخدم" : "تشغيل مستخدم") + " — محتاج رقم سر المدير"
        : "تعديل مستخدم — محتاج رقم سر المدير";
      requireManager(note, async function(){
      if(btn.hasAttribute("data-udel")){ confirmDeleteUser(u); return; }
      try{
        if(btn.hasAttribute("data-utog")){
          await sbRpc("pos_user_set_active", { p_token:S.sbToken, p_user_id:id, p_active:!u.active });
          toast(u.active ? "اتوقف حساب "+u.name : "اتفعّل حساب "+u.name);
        } else if(btn.hasAttribute("data-upin")){
          var pin = prompt("الرقم السري الجديد لـ "+u.name+" (٤ أرقام على الأقل):");
          if(!pin) return;
          await sbRpc("pos_user_reset_pin", { p_token:S.sbToken, p_user_id:id, p_pin:pin });
          toast("اتغيّر الرقم السري لـ "+u.name);
        } else {
          $("uName").value = u.name;
          $("uRole").innerHTML = roleOptions(u.role_id);
          $("uPin").value = "";
          $("userEditId").value = u.id;
          $("userFormTitle").textContent = "تعديل مستخدم: " + u.name;
          $("uName").focus();
          return;
        }
        await loadUsers(); renderUsers();
      } catch(e){ toast("مقدرناش: "+(e.message||e)); }
      }, true);
    });
  }
  if(!$("uRole").options.length || !$("uRole").value) $("uRole").innerHTML = roleOptions($("uRole").value || null);
}


$("userAddForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var id = $("userEditId").value || null;
  var payload = { name:$("uName").value.trim(), role_id:$("uRole").value, pin:$("uPin").value.trim() || null };
  if(id) payload.id = id;
  if(!payload.name) return toast("اسم المستخدم مطلوب");
  if(!payload.role_id) return toast("اختار الدور");
  if(!id && !payload.pin) return toast("الرقم السري مطلوب للمستخدم الجديد");
  try{
    await sbRpc("pos_user_save", { p_token:S.sbToken, p_payload:payload });
    toast(id ? "اتحفظ التعديل" : "اتضاف المستخدم");
    $("userEditId").value = ""; $("uName").value = ""; $("uPin").value = "";
    $("userFormTitle").textContent = "إضافة مستخدم";
    await loadUsers(); renderUsers();
  } catch(err){ toast("مقدرناش نحفظ: "+(err.message||err)); }
});


$("userCancelEdit").addEventListener("click", function(){
  $("userEditId").value = ""; $("uName").value = ""; $("uPin").value = "";
  $("userFormTitle").textContent = "إضافة مستخدم";
});


function ensureUserTabs(){
  var host=$("view-users"); if(!host||document.getElementById("usrTabs")) return;
  var nav=document.createElement("div"); nav.id="usrTabs"; nav.className="settings-nav";
  nav.innerHTML='<button type="button" class="settings-nav-btn active" data-utab="users">المستخدمين</button><button type="button" class="settings-nav-btn" data-utab="roles">الأدوار والصلاحيات</button>';
  host.insertBefore(nav, host.firstChild);
  var wrap=document.createElement("div"); wrap.id="usrPane-users";
  while(host.children.length>1) wrap.appendChild(host.children[1]);
  host.appendChild(wrap);
  var roles=$("view-roles"), rp=document.createElement("div"); rp.id="usrPane-roles"; rp.className="hidden";
  if(roles){ while(roles.firstChild) rp.appendChild(roles.firstChild); }
  host.appendChild(rp);
  nav.addEventListener("click", function(e){
    var b=e.target.closest?e.target.closest("[data-utab]"):null; if(!b)return;
    nav.querySelectorAll("[data-utab]").forEach(function(x){x.classList.toggle("active",x===b);});
    $("usrPane-users").classList.toggle("hidden", b.getAttribute("data-utab")!=="users");
    $("usrPane-roles").classList.toggle("hidden", b.getAttribute("data-utab")!=="roles");
    if(b.getAttribute("data-utab")==="roles") import("./roles.js").then(function(m){m.renderRolesView();});
  });
}
async function renderUsersView(){
  ensureUserTabs();
  try { await loadUsers(); } catch(e){ /* أوفلاين أو مفيش صلاحية */ }
  renderUsers();
}


export { renderUsersView, loadUsers, USERS, ROLES };
