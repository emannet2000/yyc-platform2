import {api} from '/shared/js/api.js';
import {badge,money,E} from '/shared/js/ui/badge.js';
export async function render(){
  const list=(await api.shipments.list()).filter(s=>s.status!=='Offered');
  const done=list.filter(s=>s.status==='Delivered');
  const weekAgo=Date.now()-7*864e5;
  const t=s=>Date.parse((s.arrived_at||s.updated_at||'').replace(' ','T')+(/Z|\+/.test(s.arrived_at||s.updated_at||'')?'':'Z'));
  const sum=a=>a.reduce((n,s)=>n+(s.rate||0),0);
  return `<div class="heading"><div><h1>My jobs.</h1><p>Your deliveries and earnings.</p></div></div>
  <div class="kpis">
    <div class="card"><small class="muted">EARNED THIS WEEK</small><h2>${money(sum(done.filter(s=>t(s)>=weekAgo)))}</h2></div>
    <div class="card"><small class="muted">EARNED ALL TIME</small><h2>${money(sum(done))}</h2></div>
    <div class="card"><small class="muted">DELIVERIES COMPLETED</small><h2>${done.length}</h2></div></div>
  <div class="card"><table class="tablewrap"><thead><tr><th>REF</th><th>ROUTE</th><th>DATE</th><th>RATE</th><th>STATUS</th><th></th></tr></thead><tbody>
  ${list.map(s=>`<tr><td><b>${E(s.id)}</b></td><td>${E(s.pickup)} → ${E(s.destination)}</td><td>${E(s.requested_date||'')}</td><td>${money(s.rate)}</td><td>${badge(s.status)}</td>
    <td><button class="tablebtn" onclick="window.__open('${s.id}')">View →</button></td></tr>`).join('')||'<tr><td colspan="6" class="muted">No jobs yet.</td></tr>'}
  </tbody></table></div>`;
}
