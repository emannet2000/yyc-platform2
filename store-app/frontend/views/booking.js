import {field,select,TRUCK_TYPES,UNLOADING} from '/shared/js/ui/field.js';
import {E} from '/shared/js/ui/badge.js';
import {mapBox} from '/shared/js/ui/map.js';
export async function render({actor}){
  const tomorrow=new Date(Date.now()+864e5).toISOString().slice(0,10);
  return `<div class="heading"><div><h1>Request a delivery.</h1><p>Tell us what needs to move. YYC replies with a price, usually within 2 business hours.</p></div></div>
  <form class="card" style="max-width:820px;margin:auto" onsubmit="window.__book(event)">
    <p class="muted" style="margin-bottom:16px">Requesting as <b>${E(actor.name)}</b> · ${E(actor.email)}${actor.phone?' · '+E(actor.phone):''}</p>
    <h3>Route</h3>
    <div class="grid2">${field('pickup','Pickup address','text','Warehouse street, city')}${field('destination','Delivery address','text','Street, city',actor.address||'')}
      ${field('requested_date','Pickup date','date','',tomorrow)}${select('timeWindow','Delivery window',['09:00–12:00','13:00–16:00','Flexible'])}</div>
    ${['pickup_lat','pickup_lng','dest_lat','dest_lng'].map(n=>`<input type="hidden" name="${n}">`).join('')}
    ${mapBox({picker:true,height:260})}
    <div style="height:18px"></div>
    <h3>Load</h3>
    ${field('goods','What are we moving?','text','e.g. Packaged household supplies')}
    <div class="grid2">${field('pallets','Pallets','number','4')}${field('kg','Total weight (kg)','number','900')}
      ${select('type','Truck needed',TRUCK_TYPES)}${select('unloading','Unloading at destination',UNLOADING)}</div>
    ${field('notes','Notes for the driver (optional)','text','e.g. Ring at rear door, receiving closes 4pm','',false)}
    <button class="btn" style="margin-top:16px">Request quote →</button>
  </form>`;
}
