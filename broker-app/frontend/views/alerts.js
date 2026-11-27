import {api} from '/shared/js/api.js';
import {badge,E} from '/shared/js/ui/badge.js';
export async function render(){
  const list=await api.shipments.list();
  const pending=list.filter(s=>['Awaiting quote','Ready to assign'].includes(s.status));
  return `<div class="heading"><div><h1>Attention, where it matters.</h1><p>Requests waiting for a decision.</p></div></div>
  ${pending.map(s=>`<div class="card" style="margin-top:12px"><div class="row between"><b>${s.id} · ${E(s.destination)}</b>${badge(s.status)}</div>
    <button class="btn small" style="margin-top:12px" onclick="window.__open('${s.id}')">Review →</button></div>`).join('')||'<div class="card"><p class="muted">No open alerts.</p></div>'}`;
}
