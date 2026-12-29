import { sbRpc } from "../api.js";
import { S } from "../config.js";
import { $, dateTimeStr, esc, fmtP, qtyLabel } from "../util.js";

var cache=null, shown=10, seenIds=null;
function ding(){try{var C=window.AudioContext||window.webkitAudioContext;if(!C)return;var ctx=new C();var o=ctx.createOscillator(),g=ctx.createGain();o.frequency.value=880;o.connect(g);g.connect(ctx.destination);g.gain.setValueAtTime(.15,ctx.currentTime);g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.4);o.start();o.stop(ctx.currentTime+.4);}catch(e){}}
async function pollNotifications(){var list=await loadNotifications();var ids=list.map(function(n){return n.id;});if(seenIds){var fresh=ids.filter(function(id){return seenIds.indexOf(id)<0;});if(fresh.length)ding();}seenIds=ids;updateBellBadge();}
function buildNotifications(){
  var out=[], now=Date.now();
  (S.products||[]).forEach(function(p){
    var milli=Number(p.stock_milli||0);
    var rp=Number(p.reorder_point||0);
    if(milli<=0) out.push({id:"out-"+p.id,title:"صنف خلصان",body:p.name+" خلص من المخزون",at:now,view:"inventory"});
    else if(rp&&milli/1000<=rp) out.push({id:"low-"+p.id,title:"مخزون قرب يخلص",body:p.name+" باقي منه "+qtyLabel(milli,p.unit),at:now,view:"inventory"});
  });
  if(S.shift&&S.shift.opened_at){
    var hrs=(now-new Date(S.shift.opened_at).getTime())/36e5;
    if(hrs>=10) out.push({id:"shift-long",title:"وردية مفتوحة من زمان",body:"الوردية مفتوحة من "+Math.floor(hrs)+" ساعة",at:now,view:"shift"});
  }
  return out;
}
function readIds(){try{return JSON.parse(localStorage.getItem("rpos_notify_read")||"[]");}catch(e){return[];}}
function markRead(id){var ids=readIds();if(ids.indexOf(id)<0)ids.push(id);try{localStorage.setItem("rpos_notify_read",JSON.stringify(ids));}catch(e){} updateBellBadge();}
async function loadNotifications(){
  var list=buildNotifications();
  try{
    var r=await sbRpc("pos_online_orders",{p_token:S.sbToken,p_days:7});
    var orders=Array.isArray(r)?r:(r&&r.orders)||[];
    orders.forEach(function(o){
      list.push({id:"order-"+o.id,title:o.status==="new"||o.status==="pending"?"أوردر دليفري جديد":"أوردر دليفري",body:"أوردر "+(o.order_no||"")+" من "+(o.customer_name||"عميل")+" بقيمة "+fmtP(o.total||0),at:new Date(o.created_at||Date.now()).getTime(),view:"delivery"});
    });
  }catch(e){}
  list.sort(function(a,b){return b.at-a.at;});
  cache=list; return list;
}
function updateBellBadge(){
  var bell=$("notifyBtn"); if(!bell)return;
  var read=readIds();
  var n=(cache||buildNotifications()).filter(function(x){return read.indexOf(x.id)<0;}).length;
  var badge=bell.querySelector(".bell-badge");
  if(!badge){badge=document.createElement("span");badge.className="bell-badge";badge.style.cssText="position:absolute;top:-4px;inset-inline-end:-4px;background:#c62828;color:#fff;border-radius:999px;min-width:18px;height:18px;font-size:11px;line-height:18px;text-align:center;padding:0 4px";bell.style.position="relative";bell.appendChild(badge);}
  badge.textContent=n>99?"99+":n; badge.style.display=n?"":"none";
}
function itemHtml(n,read){
  var unread=read.indexOf(n.id)<0;
  return '<div data-notify="'+esc(n.id)+'" data-view-go="'+esc(n.view)+'" style="padding:10px 12px;border-bottom:1px solid var(--line,#e3e8e4);cursor:pointer;'+(unread?"background:rgba(27,127,77,.08)":"")+'"><b>'+esc(n.title)+'</b>'+(unread?' <span class="badge">جديد</span>':'')+'<div>'+esc(n.body)+'</div><div class="mini">'+dateTimeStr(new Date(n.at).toISOString())+'</div></div>';
}
async function toggleBellPanel(){
  var panel=$("notifyPanel");
  if(panel){panel.remove();return;}
  panel=document.createElement("div");panel.id="notifyPanel";
  var br=$("notifyBtn").getBoundingClientRect();panel.style.cssText="position:fixed;top:"+(br.bottom+8)+"px;left:"+Math.max(8,Math.min(br.left,window.innerWidth-388))+"px;width:min(380px,92vw);max-height:70vh;overflow:auto;background:var(--card,#fff);border:1px solid var(--line,#ddd);border-radius:14px;box-shadow:0 12px 32px rgba(0,0,0,.18);z-index:9998";
  panel.innerHTML='<div style="padding:12px;font-weight:700;border-bottom:1px solid var(--line,#e3e8e4);display:flex;justify-content:space-between;align-items:center"><span>الإشعارات</span><button class="btn-ghost btn-sm" id="notifyMarkAll">تعليم كمقروء</button></div><div id="notifyList"><div class="mini" style="padding:12px">جاري التحميل…</div></div>';
  document.body.appendChild(panel);
  shown=10;
  var list=await loadNotifications();
  function paint(){
    var read=readIds();
    var el=$("notifyList"); if(!el)return;
    el.innerHTML=list.length?list.slice(0,shown).map(function(n){return itemHtml(n,read);}).join(""):'<div class="mini" style="padding:12px">مفيش إشعارات دلوقتي.</div>';
    el.querySelectorAll("[data-notify]").forEach(function(x){x.onclick=function(){markRead(x.getAttribute("data-notify"));panel.remove();import("../router.js").then(function(m){m.switchView(x.getAttribute("data-view-go"));});};});
  }
  paint(); updateBellBadge();
  var ma=$("notifyMarkAll"); if(ma)ma.onclick=function(){try{localStorage.setItem("rpos_notify_read",JSON.stringify(list.map(function(n){return n.id;})));}catch(e){} paint(); updateBellBadge();};
  panel.onscroll=function(){if(panel.scrollTop+panel.clientHeight>=panel.scrollHeight-40&&shown<list.length){shown+=10;paint();}};
  setTimeout(function(){document.addEventListener("click",function h(e){if(!panel.contains(e.target)&&e.target.id!=="notifyBtn"&&!$("notifyBtn").contains(e.target)){panel.remove();document.removeEventListener("click",h);}});},0);
}
async function renderNotificationsView(){
  var host=$("view-notifications"); if(!host)return;
  var list=await loadNotifications(); var read=readIds();
  host.innerHTML='<div class="card"><h3 style="margin:0 0 10px">الإشعارات</h3>'+(list.length?list.map(function(n){return itemHtml(n,read);}).join(""):'<div class="empty-note">مفيش إشعارات دلوقتي.</div>')+'</div>';
  host.querySelectorAll("[data-notify]").forEach(function(x){x.onclick=function(){markRead(x.getAttribute("data-notify"));import("../router.js").then(function(m){m.switchView(x.getAttribute("data-view-go"));});};});
  updateBellBadge();
}
export { renderNotificationsView, toggleBellPanel, updateBellBadge, loadNotifications, pollNotifications };
