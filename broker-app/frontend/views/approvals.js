import {api} from '/shared/js/api.js';
import {E} from '/shared/js/ui/badge.js';
export async function render(){
  const drivers=await api.drivers.list();
  return `<div class="heading"><div><h1>Review the people behind the deliveries.</h1><p>Driver and truck approvals.</p></div></div>
  ${drivers.map(d=>`<div class="card" style="margin-top:12px"><h2>${E(d.name)}</h2>
    <p class="muted">${E(d.truck||'')} · ${E(d.plate||'')} · ${d.kg||0} kg</p>
    <p style="margin-top:12px">${d.approved?'✓ Approved':'Pending review'}</p>
    ${d.approved?'':`<button class="btn" style="margin-top:12px" onclick="window.__approve('${d.id}')">Approve driver</button>`}</div>`).join('')}`;
}
