import { isCloud, sbRpc } from "../api.js";
import { requireManager } from "../auth.js";
import { S, can } from "../config.js";
import { $, esc, toast, genModal } from "../util.js";


/* ===================== الأدوار والصلاحيات ===================== */

var ROLES = [], CATALOG = [];
var PERM_NOTES = { delete_sale:"حذف فاتورة نهائيًا من التقارير وإرجاع المخزون — بتفضل في سلة المحذوفات لحد ما ترجّعها." };
var GRP_NAMES = { selling:"البيع", inventory:"المخزون", money:"التكلفة والأرباح", reports:"التقارير", shift:"الورديات", admin:"الإدارة", purchase:"المشتريات", general:"عام" };


function online(){ return isCloud() && !!S.sbToken && navigator.onLine; }


async function loadRoles(){
  if(!online()) return false;
  try{ var _r = await sbRpc("pos_roles_list", { p_token:S.sbToken });
    ROLES = Array.isArray(_r) ? _r : ((_r && (_r.roles || _r.rows)) || []);
  }catch(e){ toast("مقدرناش نجيب الأدوار: "+(e.message||e)); }
  try{ var _c = await sbRpc("pos_perms_list", { p_token:S.sbToken });
    CATALOG = Array.isArray(_c) ? _c : ((_c && (_c.perms || _c.catalog || _c.rows)) || []);
  }catch(e){ toast("مقدرناش نجيب الصلاحيات: "+(e.message||e)); }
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


async function openRoleModal(role){
  if(!CATALOG.length){ try{ await loadRoles(); }catch(e){} }
  var body='<div><label>الدور</label><input id="rmName" value="'+esc(role?role.name:"")+'" style="width:100%"></div>'
    +'<div style="margin-top:10px"><label>الصلاحيات</label>'+permBoxes(role||{id:"new",perms:[]})+'</div>';
  var m=document.querySelector("#genModal .modal"); if(m){m.style.maxWidth="min(900px,96vw)";m.style.width="min(900px,96vw)";}
  genModal(role?("تعديل دور: "+role.name):"إضافة دور", body, [{label:"حفظ",cls:"btn-green",cb:async function(){
    var name=$("rmName").value.trim(); if(!name){toast("اكتب اسم الدور");return false;}
    var perms=[]; document.querySelectorAll('#genBody input[type=checkbox][data-perm]').forEach(function(c){if(c.checked)perms.push(c.getAttribute("data-perm"));});
    try{
      var payload={name:name,perms:perms}; if(role)payload.id=role.id;
      await sbRpc("pos_role_save",{p_token:S.sbToken,p_payload:payload});
      toast("اتحفظ الدور"); await loadRoles(); renderRoles();
    }catch(e){toast("مقدرناش نحفظ: "+(e.message||e));return false;}
  }}]);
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
  var _rf=$("roleForm"); if(_rf&&_rf.closest(".card")) _rf.closest(".card").style.display="none";
  $("rolesList").innerHTML =
    '<div style="margin-bottom:12px"><button type="button" class="btn-green" id="addRoleBtn">+ إضافة دور</button></div>'
    + '<div class="card" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th>الدور</th><th>الوصف</th><th></th></tr></thead><tbody>'
    + ROLES.map(function(r){ return '<tr><td><b>'+esc(r.name)+'</b></td><td>'+esc((r.perms||[]).length+' صلاحية'+(r.is_system?' · دور مبدئي':' · '+(r.users||0)+' مستخدم'))+'</td><td><button class="btn-ghost btn-sm" data-redit="'+esc(r.id)+'">تعديل</button></td></tr>'; }).join("")
    + '</tbody></table></div>';
  var _arb=$("addRoleBtn"); if(_arb) _arb.onclick=function(){ openRoleModal(null); };
  document.querySelectorAll("[data-redit]").forEach(function(b){ b.onclick=function(){ var r=ROLES.filter(function(x){return String(x.id)===b.getAttribute("data-redit");})[0]; if(r) openRoleModal(r); }; });

  document.querySelectorAll("[data-rolebtn]").forEach(function(b){
    b.addEventListener("click", function(){
      var rid = this.getAttribute("data-rolebtn");
      try{ localStorage.setItem("rpos_roles_current", rid); }catch(e){}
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


if($("roleForm")) $("roleForm").addEventListener("submit", async function(e){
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
