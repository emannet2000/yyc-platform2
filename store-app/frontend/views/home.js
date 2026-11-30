import {api} from '/shared/js/api.js';
import {badge,money,E} from '/shared/js/ui/badge.js';
export async function render({actor}){
  const list=await api.shipments.list();
  const quotes=list.filter(s=>s.status==='Quote ready');
  const active=list.filter(s=>!['Delivered','Returned','Cancelled','Quote ready'].includes(s.status));
  return `<div class="heading"><div><h1>Good things, on their way.</h1><p>From the warehouse to your store.</p></div>
    ${actor.store_permission!=='tracking'?`<button class="btn gold" onclick="window.__nav('booking')">+ Request a delivery</button>`:''}</div>
  ${quotes.length?`<h2>Quotes waiting for you (${quotes.length})</h2><div class="grid2" style="margin-bottom:20px">${quotes.map(s=>
    `<div class="card" style="border-left:4px solid #c9a24a"><div class="row between"><b>${E(s.id)}</b><b style="font-size:22px">${money(s.price)}</b></div>
      <h3 style="margin:10px 0">${E(s.destination)}</h3><p class="muted">${s.pallets} pallets · ${s.kg} kg · ${E(s.requested_date||'')}</p>
      <div class="row" style="margin-top:12px;gap:8px">${s.allowedActions?.includes('accept')?`<button class="btn small" onclick="window.__act('${s.id}','accept')">Accept ${money(s.price)}</button>`:''}
      <button class="btn small light" onclick="window.__open('${s.id}')">Details</button></div></div>`).join('')}</div>`:''}
  <h2>In progress</h2>
  <div class="grid2">${active.slice(0,4).map(s=>`<div class="card" style="cursor:pointer" onclick="window.__open('${s.id}')"><div class="row between"><b>${E(s.id)}</b>${badge(s.status)}</div>
    <h3 style="margin:10px 0">${E(s.destination)}</h3><p class="muted">${s.pallets} pallets · ${s.kg} kg</p></div>`).join('')||'<div class="card"><p class="muted">No active deliveries.</p></div>'}</div>`;
}
