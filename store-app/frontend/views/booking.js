import {api} from '/shared/js/api.js';
import {field,select,TRUCK_TYPES,UNLOADING} from '/shared/js/ui/field.js';
import {E} from '/shared/js/ui/badge.js';
import {mapBox} from '/shared/js/ui/map.js';

export const DAYS=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const dayChecks=(sel=[])=>`<div class="row wrap" style="gap:10px">${DAYS.map((d,i)=>`<label class="row" style="gap:4px;font-weight:500;margin:0">
  <input type="checkbox" name="repeat_days" value="${i+1}" ${sel.includes(i+1)?'checked':''} style="width:auto">${d}</label>`).join('')}</div>`;

export async function render({actor}){
  const tomorrow=new Date(Date.now()+864e5).toLocaleDateString('en-CA');
  const saved=await api.templates.list();
  const {req}=await import('/shared/js/api/client.js');const locations=await req('/locations');
  // "Book again" and saved bookings fill the form through this
  const p=JSON.parse(sessionStorage.getItem('yyc.prefill')||'{}');sessionStorage.removeItem('yyc.prefill');
  const v=k=>p[k]??'';
  return `<div class="heading"><div><h1>Request a delivery.</h1><p>Tell us what needs to move. YYC replies with a price, usually within 2 business hours.</p></div></div>
  ${saved.length?`<div class="card" style="max-width:820px;margin:0 auto 16px"><h3>Your saved bookings</h3>
    <div class="chips" style="margin-top:10px">${saved.map(t=>`<button class="chip" onclick="window.__useTemplate('${t.id}')" title="${E(t.fields.pickup)} → ${E(t.fields.destination)}">${E(t.name)}${t.repeat_days.length?` · repeats ${t.repeat_days.map(d=>DAYS[d-1]).join(', ')}`:''}</button>`).join('')}</div>
    <details style="margin-top:10px"><summary class="muted">Manage saved bookings</summary>
    ${saved.map(t=>`<form class="activity" style="display:block" onsubmit="window.__saveRepeat('${t.id}',event)">
      <b>${E(t.name)}</b> <small class="muted">${E(t.fields.pickup)} → ${E(t.fields.destination)} · ${E(t.fields.goods)}</small>
      <details><summary>Edit saved booking details</summary>${[['pickup','Pickup'],['destination','Destination'],['goods','Goods'],['kg','Weight (kg)'],['pallets','Pallets'],['type','Truck type'],['window','Delivery window'],['receiver_name','Receiver'],['receiver_phone','Receiver phone'],['receiver_email','Receiver email']].map(([k,label])=>field(k==='window'?'timeWindow':k,label,'text','',t.fields[k]??'',false)).join('')}</details>
      <div style="margin:8px 0"><small class="muted">Book automatically every (2 days ahead):</small>${dayChecks(t.repeat_days)}</div>
      ${(t.failures||[]).length?`<p class="notice">Repeat booking needs attention: ${t.failures.map(x=>`${E(x.service_date)}: ${E(x.error)}`).join('<br>')}</p>`:''}
      <button class="btn small light">Save repeat days</button> <button type="button" class="textbtn" style="color:#b14932" onclick="window.__deleteTemplate('${t.id}')">Delete</button></form>`).join('')}
    </details></div>`:''}
  <form class="card" style="max-width:820px;margin:auto" onsubmit="window.__book(event)">
    <p class="muted" style="margin-bottom:16px">Requesting as <b>${E(actor.name)}</b> · ${E(actor.email)}${actor.phone?' · '+E(actor.phone):''}${p.pickup?` · <b>filled from ${E(p._from||'a previous booking')}</b>`:''}</p>
    <div class="grid2">${field('customer_ref','Customer reference','text','',v('customer_ref'),false)}${field('po_number','Purchase order','text','',v('po_number'),false)}</div>
    <h3>Route</h3>
    ${locations.length?`<div class="row wrap">${locations.map(l=>`<span>${E(l.name)}: <button type="button" class="textbtn" onclick="window.__useLocation('${l.id}','pickup')">Use as pickup</button><button type="button" class="textbtn" onclick="window.__useLocation('${l.id}','destination')">Use as destination</button></span>`).join('')}</div>`:''}
    <div class="grid2">${field('pickup','Pickup address','text','Warehouse street, city',v('pickup'))}${field('destination','Delivery address','text','Street, city',v('destination')||actor.address||'')}
      ${field('requested_date','Pickup date','date','',tomorrow)}${select('timeWindow','Delivery window',['09:00–12:00','13:00–16:00','Flexible'],v('window'))}</div>
    <div class="field"><label for="stops">Extra stops on the way (optional, one address per line)</label>
      <textarea id="stops" name="stops" rows="2" placeholder="e.g. 1st St SW, Calgary&#10;Airdrie Store 07">${E([].concat(p.stops||[]).join('\n'))}</textarea>
      <small class="muted">The truck drops part of the load at each stop, in this order, then finishes at the delivery address.</small></div>
    ${['pickup_lat','pickup_lng','dest_lat','dest_lng'].map(n=>`<input type="hidden" name="${n}" value="${E(v(n))}">`).join('')}
    ${mapBox({picker:true,height:260})}
    <div style="height:18px"></div>
    <h3>Load</h3>
    ${field('goods','What are we moving?','text','e.g. Packaged household supplies',v('goods'))}
    <div class="grid2">${field('pallets','Pallets','number','4',v('pallets'))}${field('kg','Total weight (kg)','number','900',v('kg'))}
      ${select('type','Truck needed',TRUCK_TYPES,v('type'))}${select('unloading','Unloading at destination',UNLOADING,v('unloading'))}</div>
    <h3 style="margin-top:8px">Who receives it? <span class="muted" style="font-weight:400">(optional)</span></h3>
    <p class="muted" style="margin:4px 0 10px">We text and/or email them the live tracking link when the truck leaves, and tell them if it's running late or about 15 minutes away.</p>
    <div class="grid2">${field('receiver_name','Receiver name','text','e.g. Jordan at Airdrie receiving',v('receiver_name'),false)}
      ${field('receiver_phone','Receiver mobile','tel','403-555-0101',v('receiver_phone'),false)}
      ${field('receiver_email','Receiver email','email','receiving@example.com',v('receiver_email'),false)}</div>
    ${field('notes','Notes for the driver (optional)','text','e.g. Ring at rear door, receiving closes 4pm',v('notes'),false)}
    <details style="margin-top:6px"><summary><b>Save this as a reusable booking</b> <span class="muted">(for routes you send often)</span></summary>
      <div style="margin-top:10px">${field('template_name','Name','text','e.g. Weekly Airdrie restock','',false)}
      <small class="muted">Also book it automatically every (optional):</small>${dayChecks()}</div></details>
    <button class="btn" style="margin-top:16px">Request quote →</button>
  </form>`;
}
