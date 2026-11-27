import {api} from '/shared/js/api.js';
import {badge,E} from '/shared/js/ui/badge.js';
import {mapBox} from '/shared/js/ui/map.js';
export async function render(){
  const list=(await api.shipments.list()).filter(s=>s.driver_id&&['Assigned','In transit'].includes(s.status));
  if(!list.length) return `<div class="heading"><div><h1>Your delivery, in view.</h1><p>Live map and arrival time once a driver is on the way.</p></div></div>
    <div class="card empty"><h2>No delivery on the road right now.</h2><p class="muted">When a driver accepts your delivery, you'll see the truck move here.</p></div>`;
  return `<div class="heading"><div><h1>Your delivery, in view.</h1><p>The truck's live position and arrival time. Updates by itself.</p></div></div>
  ${list.map(s=>`<div class="card" style="margin-bottom:16px"><div class="row between"><div><b>${E(s.id)}</b> · ${E(s.goods)}</div>${badge(s.status)}</div>
    <p class="muted" style="margin-top:6px">${E(s.pickup)} → ${E(s.destination)}${s.window?' · window '+E(s.window):''}</p>
    ${mapBox({shipment:s.id,height:340})}
    <button class="textbtn" style="padding-left:0" onclick="window.__open('${s.id}')">Details, photos and history →</button></div>`).join('')}`;
}
