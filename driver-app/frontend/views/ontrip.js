import {api} from '/shared/js/api.js';
import {badge,money,E} from '/shared/js/ui/badge.js';
import {ACTION_LABELS} from '/shared/js/case.js';
import {mapBox} from '/shared/js/ui/map.js';
import * as gps from '/shared/js/gps.js';
import {approvalNotice} from './notice.js';

const TEXT={off:'Location sharing is off.',waiting:'Waiting for GPS…',sharing:'Sharing your location with YYC and the customer.',
  nojob:'No active job, so your location is not shared.'};
function gpsBox(st){
  const on=st.state==='sharing',bad=['denied','insecure','unsupported','offline'].includes(st.state);
  const sent=st.lastSent?` · last sent ${new Date(st.lastSent.at).toLocaleTimeString('en-CA',{hour:'numeric',minute:'2-digit',second:'2-digit'})}`:'';
  const btn=['off','denied','nojob'].includes(st.state)
    ?`<button class="btn small" onclick="window.__gps(true)">Share my location</button>`
    :`<button class="btn small light" onclick="window.__gps(false)">Stop</button>`;
  const awake=gps.keepAwake.background?' · keeps sharing with the screen off':gps.keepAwake.on?' · screen stays on while you drive':gps.keepAwake.supported?'':' · keep the app open: a locked phone stops sharing';
  return `<span class="dot"></span><span style="flex:1">${E(st.detail||TEXT[st.state]||st.state)}${on?sent+awake:''}</span>${btn}`;
}
// Keep the status box current while this page is open.
gps.onChange(st=>{const el=document.querySelector('#gps');if(el){el.className='gps'+(st.state==='sharing'?' on':['denied','insecure','unsupported','offline'].includes(st.state)?' bad':'');el.innerHTML=gpsBox(st)}});

export async function render({actor}){
  const list=await api.shipments.list();
  const jobs=list.filter(s=>s.driver_id&&['Assigned','In transit','Returning','Delivery failed'].includes(s.status));
  const active=jobs.find(s=>['In transit','Returning','Delivery failed'].includes(s.status))||jobs.find(s=>s.active_tracking)||(jobs.length===1?jobs[0]:null);
  const offers=list.filter(s=>s.status==='Offered').length;
  if(active&&active.status!=='Delivery failed')setTimeout(()=>gps.start(),0);   // start sharing automatically during a job
  const st=gps.status();
  return `<div class="heading"><div><h1>On the road.</h1><p>Your current delivery.</p></div></div>
  ${approvalNotice(actor)}
  ${jobs.length>1?`<div class="card"><h2>Select current job</h2>${jobs.map(s=>`<button class="btn small light" onclick="window.__selectTracking('${s.id}')">${E(s.id)} · ${E(s.status)}</button>`).join('')}</div>`:''}
  ${active?`<div class="card"><div class="row between"><b>${E(active.id)}</b>${badge(active.status)}</div>
    ${active.pending_sync?'<p class="notice">Saved locally — waiting for YYC to confirm.</p>':''}
    <h2 style="margin-top:12px">${E(active.pickup)} → ${E(active.destination)}</h2>
    <p class="muted">${E(active.goods)} · ${active.pallets} pallets · ${active.kg} kg · ${E(active.window||'')}</p>
    ${active.notes?`<p><small>Note: ${E(active.notes)}</small></p>`:''}
    <p style="margin-top:8px">You earn <b>${money(active.rate)}</b> · Next stop: <b>${active.status==='Assigned'?'pickup':active.status==='Returning'?'return to pickup':active.status==='Delivery failed'?'broker decision':'delivery'}</b></p>
    <div id="gps" class="gps${st.state==='sharing'?' on':''}">${gpsBox(st)}</div>
    ${mapBox({shipment:active.id,navigate:true,height:320})}
    <div class="row wrap" style="margin-top:16px">
      ${(active.allowedActions||[]).map(a=>`<button class="btn" onclick="window.__act('${active.id}','${a}')">${ACTION_LABELS[a]||a}</button>`).join('')}
      <button class="btn light" onclick="window.__open('${active.id}')">Details / photos / report problem</button>
    </div></div>`:`<div class="card empty"><h2>No active job.</h2>
    ${offers?`<button class="btn" onclick="window.__nav('offers')">View ${offers} job offer${offers>1?'s':''}</button>`:'<p class="muted">No offers waiting.</p>'}</div>`}`;
}
