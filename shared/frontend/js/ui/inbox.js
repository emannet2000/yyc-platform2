// Bell icon with unread count, and the notifications panel it opens.
import {api} from '../api.js';
import * as live from '../live.js';
import {toast} from './toast.js';
import {E} from './badge.js';

let state={items:[],unread:0,channels:{}};
const ago=t=>{const m=Math.round((Date.now()-Date.parse(t.replace(' ','T')+'Z'))/6e4);return m<1?'just now':m<60?m+' min ago':m<1440?Math.round(m/60)+' h ago':Math.round(m/1440)+' d ago'};

export const bellButton=()=>`<button class="bell" id="bell" onclick="window.__inbox()" aria-label="Notifications">🔔<span class="count" ${state.unread?'':'hidden'}>${state.unread}</span></button>`;
function paintBell(){
  const c=document.querySelector('#bell .count');
  if(c){c.textContent=state.unread>99?'99+':state.unread;c.hidden=!state.unread}
  if(document.querySelector('#inboxpanel'))paintPanel();
}
export async function refreshInbox(){try{state=await api.notifications.list();paintBell()}catch{}}

function paintPanel(){
  const p=document.querySelector('#inboxpanel');
  p.innerHTML=`<div class="row between"><h3>Notifications</h3>
      ${state.unread?`<button class="textbtn" onclick="window.__readAll()">Mark all read</button>`:''}</div>
    ${state.items.map(n=>`<button class="note ${n.read_at?'':'unread'}" onclick="window.__readNote('${n.id}','${n.shipment_id||''}')">
      <b>${E(n.title)}</b><span>${E(n.body)}</span><small class="muted">${ago(n.created_at)}</small></button>`).join('')||'<p class="muted">Nothing yet.</p>'}
    ${!state.channels.email&&!state.channels.sms?'<p class="muted" style="font-size:11px;margin-top:10px">Email and text messages are not set up yet, so notifications appear here only.</p>':''}`;
}
window.__inbox=()=>{
  const open=document.querySelector('#inboxpanel');
  if(open){open.remove();return}
  const p=document.createElement('div');p.id='inboxpanel';p.className='inbox';
  document.body.appendChild(p);paintPanel();refreshInbox();
};
document.addEventListener('click',e=>{const p=document.querySelector('#inboxpanel');if(p&&!p.contains(e.target)&&!e.target.closest('#bell'))p.remove()});
window.__readNote=async(id,shipmentId)=>{
  state=await api.notifications.read({ids:[id]}).catch(()=>state);paintBell();
  document.querySelector('#inboxpanel')?.remove();
  if(shipmentId)window.__open(shipmentId);
};
window.__readAll=async()=>{state=await api.notifications.read({all:true}).catch(()=>state);paintBell()};

live.on('notification',n=>{toast(n.title);refreshInbox()});
live.on('status',up=>{if(up)refreshInbox()});
