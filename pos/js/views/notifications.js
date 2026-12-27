import { sbRpc } from "../api.js";
import { S } from "../config.js";
import { $, dateTimeStr, esc, fmtN, fmtP } from "../util.js";

function buildNotifications(){
  var out=[], now=Date.now();
  (S.products||[]).forEach(function(p){
    var q=Number(p.qty!=null?p.qty:(p.stock!=null?p.stock:p.quantity))||0;
    var rp=Number(p.reorder_point||0);
    if(q<=0) out.push({id:"out-"+p.id,title:"صنف خلصان",body:p.name+" خلص من المخزون",at:now,view:"inventory"});
    else if(rp&&q<=rp) out.push({id:"low-"+p.id,title:"مخزون قرب يخلص",body:p.name+" باقي منه "+fmtN(q),at:now,view:"inventory"});
  });
  if(S.shift&&S.shift.opened_at){
    var hrs=(now-new Date(S.shift.opened_at).getTime())/36e5;
    if(hrs>=10) out.push({id:"shift-long",title:"وردية مفتوحة من زمان",body:"الوردية مفتوحة من "+Math.floor(hrs)+" ساعة",at:now,view:"shift"});
  }
  return out;
}
function readIds(){try{return JSON.parse(localStorage.getItem("pos_notify_read")||"[]");}catch(e){return[];}}
async function renderNotificationsView(){
  var host=$("view-notifications"); if(!host)return;
  var list=buildNotifications();
  try{
    var r=await sbRpc("pos_online_orders",{p_token:S.sbToken,p_days:2});
    var orders=Array.isArray(r)?r:(r&&r.orders)||[];
    orders.filter(function(o){return o.status==="new"||o.status==="pending";}).forEach(function(o){
      list.unshift({id:"order-"+o.id,title:"أوردر دليفري جديد",body:"أوردر "+(o.order_no||"")+" من "+(o.customer_name||"عميل")+" بقيمة "+fmtP(o.total||0),at:new Date(o.created_at||Date.now()).getTime(),view:"delivery"});
    });
  }catch(e){}
  var read=readIds();
  host.innerHTML='<div class="card"><div class="toolbar"><h3 style="margin:0">الإشعارات</h3><div class="spacer"></div><button class="btn-ghost btn-sm" id="notifyReadAll">تعليم الكل كمقروء</button></div>'
    +(list.length?list.map(function(n){var unread=read.indexOf(n.id)<0;
      return '<div class="card" data-notify="'+esc(n.id)+'" data-view-go="'+esc(n.view)+'" style="margin-top:10px;cursor:pointer;'+(unread?"border-inline-start:4px solid var(--green)":"opacity:.75")+'"><b>'+esc(n.title)+'</b>'+(unread?' <span class="badge">جديد</span>':'')+'<div>'+esc(n.body)+'</div><div class="mini">'+dateTimeStr(new Date(n.at).toISOString())+'</div></div>';
    }).join(""):'<div class="empty-note">مفيش إشعارات دلوقتي.</div>')
    +'</div>';
  host.querySelectorAll("[data-notify]").forEach(function(el){el.onclick=function(){
    var ids=readIds(); if(ids.indexOf(el.getAttribute("data-notify"))<0)ids.push(el.getAttribute("data-notify"));
    try{localStorage.setItem("pos_notify_read",JSON.stringify(ids));}catch(e){}
    import("../router.js").then(function(m){m.switchView(el.getAttribute("data-view-go"));});
  };});
  var ra=$("notifyReadAll"); if(ra)ra.onclick=function(){try{localStorage.setItem("pos_notify_read",JSON.stringify(list.map(function(n){return n.id;})));}catch(e){} renderNotificationsView();};
}
export { renderNotificationsView };
