import {api} from '/shared/js/api.js';
import {money,E} from '/shared/js/ui/badge.js';
import {ACTION_LABELS} from '/shared/js/case.js';
import {approvalNotice} from './notice.js';
export async function render({actor}){
  const list=(await api.shipments.list()).filter(s=>s.status==='Offered');
  return `<div class="heading"><div><h1>Job offers.</h1><p>Loads matched to your truck. Accept to lock it in.</p></div></div>
  ${approvalNotice(actor)}
  <div class="grid2">${list.map(s=>`<div class="card">
    <div class="row between"><b>${E(s.id)}</b><b style="font-size:22px">${money(s.rate)}</b></div>
    <h3 style="margin:12px 0 4px">${E(s.pickup)} → ${E(s.destination)}</h3>
    <p class="muted">${s.requested_date?E(s.requested_date):'Date flexible'} · ${E(s.window||'Flexible window')}</p>
    <p class="muted">${E(s.goods)} · ${s.pallets} pallets · ${s.kg} kg${s.unloading?' · '+E(s.unloading):''}</p>
    ${s.notes?`<p style="margin-top:6px"><small>Note: ${E(s.notes)}</small></p>`:''}
    <div class="row" style="margin-top:14px;gap:8px">${(s.allowedActions||[]).map(a=>
      `<button class="btn small ${a==='decline'?'light':''}" onclick="window.__act('${s.id}','${a}')">${ACTION_LABELS[a]||a}</button>`).join('')}</div>
  </div>`).join('')||`<div class="card"><p class="muted">${actor.approved?'No offers right now. New jobs appear here when YYC matches one to your truck.':'Offers start once your account is approved.'}</p></div>`}</div>`;
}
