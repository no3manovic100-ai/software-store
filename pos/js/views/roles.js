import { isCloud, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { $, esc, toast } from "../util.js";


/* ===================== الأدوار والصلاحيات ===================== */

var ROLES = [], CATALOG = [];
var PERM_NOTES = { delete_sale:"حذف فاتورة نهائيًا من التقارير وإرجاع المخزون — بتفضل في سلة المحذوفات لحد ما ترجّعها." };
var GRP_NAMES = { selling:"البيع", inventory:"المخزون", money:"التكلفة والأرباح", reports:"التقارير", shift:"الورديات", admin:"الإدارة", purchase:"المشتريات", general:"عام" };


function online(){ return isCloud() && !!S.sbToken && navigator.onLine; }


async function loadRoles(){
  if(!online()) return false;
  ROLES = (await sbRpc("pos_roles_list", { p_token:S.sbToken })) || [];
  if(!CATALOG.length) CATALOG = (await sbRpc("pos_perms_list", { p_token:S.sbToken })) || [];
  return true;
}


function permBoxes(role){
  var groups = {};
  CATALOG.forEach(function(p){ (groups[p.grp] = groups[p.grp] || []).push(p); });
  return Object.keys(groups).map(function(g){
    return '<div style="margin:4px 0 8px">'
      + '<div class="mini" style="margin-bottom:2px;font-weight:700">'+esc(GRP_NAMES[g]||g)+'</div>'
      + '<div class="perm-grid">'
      + groups[g].map(function(p){
          var on = (role.perms||[]).indexOf(p.key) >= 0;
          return '<label title="'+esc(PERM_NOTES[p.key]||p.name)+'">'
            + '<input type="checkbox" data-role="'+esc(role.id)+'" data-perm="'+esc(p.key)+'"'+(on?' checked':'')+'>'
            + '<span>'+esc(p.name)+'</span></label>';
        }).join("")
      + '</div></div>';
  }).join("");
}


function renderRoles(){
  if(!can("manage_roles")){
    $("rolesList").innerHTML = '<div class="card">مالكش صلاحية إدارة الأدوار.</div>';
    return;
  }
  if(!online()){
    $("rolesList").innerHTML = '<div class="card">إدارة الأدوار بتحتاج اتصال بالإنترنت.</div>';
    return;
  }
  var _savedRole = null;
  try{ _savedRole = localStorage.getItem("pos_roles_current"); }catch(e){}
  var _curRole = ROLES.some(function(r){ return String(r.id) === String(_savedRole); }) ? String(_savedRole) : (ROLES[0] ? String(ROLES[0].id) : "");
  $("rolesList").innerHTML =
    '<div class="settings-nav" role="group" aria-label="الأدوار">'
    + ROLES.map(function(r){
        return '<button type="button" class="settings-nav-btn'+(String(r.id)===_curRole?' active':'')+'" data-rolebtn="'+esc(r.id)+'" aria-pressed="'+(String(r.id)===_curRole)+'">'+esc(r.name)+'</button>';
      }).join("")
    + '</div>'
    + ROLES.map(function(r){
    return '<div class="card role-card'+(String(r.id)===_curRole?'':' hidden')+'" data-rolecard="'+esc(r.id)+'">'
      + '<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">'
      +   '<input class="role-name" data-rid="'+esc(r.id)+'" value="'+esc(r.name)+'" style="font-weight:700;font-size:15px;border:1px solid var(--line);border-radius:8px;padding:6px 10px;min-width:180px">'
      +   (r.is_system ? '<span class="chip">دور مبدئي</span>' : '<span class="chip">'+esc(String(r.users||0))+' مستخدم</span>')
      +   '<div style="flex:1"></div>'
      +   '<button class="btn-green btn-sm" data-rsave="'+esc(r.id)+'">حفظ الصلاحيات</button>'
      +   (r.is_system ? '' : ' <button class="btn-ghost btn-sm" data-rdel="'+esc(r.id)+'">حذف</button>')
      + '</div>'
      + permBoxes(r)
      + '</div>';
  }).join("") || '<div class="card">مفيش أدوار.</div>';

  document.querySelectorAll("[data-rolebtn]").forEach(function(b){
    b.addEventListener("click", function(){
      var rid = this.getAttribute("data-rolebtn");
      try{ localStorage.setItem("pos_roles_current", rid); }catch(e){}
      document.querySelectorAll("[data-rolecard]").forEach(function(c){ c.classList.toggle("hidden", c.getAttribute("data-rolecard") !== rid); });
      document.querySelectorAll("[data-rolebtn]").forEach(function(x){
        var on = x.getAttribute("data-rolebtn") === rid;
        x.classList.toggle("active", on); x.setAttribute("aria-pressed", on ? "true" : "false");
      });
    });
  });

  document.querySelectorAll("[data-rsave]").forEach(function(b){
    b.addEventListener("click", function(){
      var rid = this.getAttribute("data-rsave");
      var name = (document.querySelector('.role-name[data-rid="'+rid+'"]')||{}).value || "";
      var perms = [];
      document.querySelectorAll('input[type=checkbox][data-role="'+rid+'"]').forEach(function(c){ if(c.checked) perms.push(c.getAttribute("data-perm")); });
      /* حفظ صلاحيات/اسم دور موجود = تعديل، بيحتاج رقم سر المدير حتى لو اللي داخل مدير */
      requireManager("حفظ صلاحيات الدور — محتاج رقم سر المدير", async function(){
        try{
          await sbRpc("pos_role_save", { p_token:S.sbToken, p_payload:{ id:rid, name:name.trim(), perms:perms } });
          toast("اتحفظت صلاحيات "+name.trim());
          await loadRoles(); renderRoles();
        } catch(e){ toast("مقدرناش نحفظ: "+(e.message||e)); }
      }, true);
    });
  });

  document.querySelectorAll("[data-rdel]").forEach(function(b){
    b.addEventListener("click", function(){
      var rid = this.getAttribute("data-rdel");
      requireManager("حذف دور — محتاج رقم سر المدير", async function(){
        if(!confirm("تحذف الدور ده؟")) return;
        try{
          await sbRpc("pos_role_delete", { p_token:S.sbToken, p_role_id:rid });
          toast("اتحذف الدور");
          await loadRoles(); renderRoles();
        } catch(e){ toast("مقدرناش نحذف: "+(e.message||e)); }
      }, true);
    });
  });
}


$("roleForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var name = $("newRoleName").value.trim();
  if(!name) return toast("اكتب اسم الدور");
  try{
    await sbRpc("pos_role_save", { p_token:S.sbToken, p_payload:{ name:name, perms:["sell"] } });
    $("newRoleName").value = "";
    toast("اتضاف الدور — فعّل له الصلاحيات تحت");
    await loadRoles(); renderRoles();
  } catch(err){ toast("مقدرناش نضيف: "+(err.message||err)); }
});


async function renderRolesView(){
  try { await loadRoles(); } catch(e){ /* أوفلاين */ }
  renderRoles();
}


export { renderRolesView, loadRoles, ROLES, CATALOG };
