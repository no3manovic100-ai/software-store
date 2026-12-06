import { isCloud, sbRpc } from "../api.js";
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
    return '<div style="margin:6px 0 10px">'
      + '<div class="mini" style="margin-bottom:4px">'+esc(GRP_NAMES[g]||g)+'</div>'
      + '<div style="display:flex;flex-wrap:wrap;gap:6px 16px">'
      + groups[g].map(function(p){
          var on = (role.perms||[]).indexOf(p.key) >= 0;
          return '<label style="display:flex;align-items:center;gap:6px;font-size:13px">'
            + '<input type="checkbox" data-role="'+esc(role.id)+'" data-perm="'+esc(p.key)+'"'+(on?' checked':'')+'>'
            + '<span>'+esc(p.name)
            + (PERM_NOTES[p.key] ? '<span class="mini" style="display:block;font-weight:400;opacity:.8">'+esc(PERM_NOTES[p.key])+'</span>' : '')
            + '</span></label>';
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
  $("rolesList").innerHTML = ROLES.map(function(r){
    return '<div class="card" style="margin-bottom:12px">'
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

  document.querySelectorAll("[data-rsave]").forEach(function(b){
    b.addEventListener("click", async function(){
      var rid = this.getAttribute("data-rsave");
      var name = (document.querySelector('.role-name[data-rid="'+rid+'"]')||{}).value || "";
      var perms = [];
      document.querySelectorAll('input[type=checkbox][data-role="'+rid+'"]').forEach(function(c){ if(c.checked) perms.push(c.getAttribute("data-perm")); });
      try{
        await sbRpc("pos_role_save", { p_token:S.sbToken, p_payload:{ id:rid, name:name.trim(), perms:perms } });
        toast("اتحفظت صلاحيات "+name.trim());
        await loadRoles(); renderRoles();
      } catch(e){ toast("مقدرناش نحفظ: "+(e.message||e)); }
    });
  });

  document.querySelectorAll("[data-rdel]").forEach(function(b){
    b.addEventListener("click", async function(){
      if(!confirm("تحذف الدور ده؟")) return;
      try{
        await sbRpc("pos_role_delete", { p_token:S.sbToken, p_role_id:this.getAttribute("data-rdel") });
        toast("اتحذف الدور");
        await loadRoles(); renderRoles();
      } catch(e){ toast("مقدرناش نحذف: "+(e.message||e)); }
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
