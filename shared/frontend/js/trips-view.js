import {req} from './api/client.js';
import {E} from './ui/badge.js';
import {field} from './ui/field.js';
export async function render({actor}){
 const trips=await req('/trips'),selected=sessionStorage.getItem('yyc.trip')||trips[0]?.id;
 const plan=selected&&trips.some(t=>t.id===selected)?await req('/trips/'+selected):null;
 let create='';if(actor.role==='broker'){
  const drivers=await req('/drivers');create=`<form class="card" onsubmit="window.__saveTrip(event)"><h2>Arrange a daily trip</h2><p>List jobs in order. Each pickup is followed by its drop-offs before the next load. Jobs must already have accepted quotes and share the service date.</p>${field('name','Trip name')}<select name="driver_id">${drivers.map(d=>`<option value="${d.id}">${E(d.name)}</option>`).join('')}</select>${field('service_date','Service date','date')}${field('departure_time','Departure time','time','','08:00')}${field('shipment_ids','YYC numbers in order','text','YYC-1001, YYC-1002')}<button class="btn">Save trip</button></form>`;
 }
 return `<div class="heading"><div><h1>Daily trips</h1><p>Arrival times include an estimated 15 minutes at each stop. Actual traffic and handling times vary.</p></div></div>${create}<div class="card">${trips.map(t=>`<button class="textbtn" onclick="window.__viewTrip('${t.id}')">${E(t.service_date)} · ${E(t.name)} · ${E(t.driver_name)}</button>`).join('')||'No trips planned.'}</div>${plan?`<div class="card"><h2>${E(plan.name)} · ${plan.distance_km} km</h2>${plan.items.map(p=>`<div class="activity"><b>${p.seq}. ${E(p.kind)} · ${E(p.shipment_id)}</b><span>${E(p.address)} ${p.travel_minutes!=null?'· '+p.travel_minutes+' min drive from previous stop':''} · ${p.completed?'Done':p.estimated_arrival?new Date(p.estimated_arrival).toLocaleTimeString():'Travel time unavailable'}</span><button class="textbtn" onclick="window.__open('${p.shipment_id}')">Open</button></div>`).join('')}</div>`:''}`;
}
