import {api} from '/shared/js/api.js';
import {badge,money,E} from '/shared/js/ui/badge.js';
export async function render(){
  const list=await api.shipments.list();
  return `<div class="heading"><div><h1>Your deliveries.</h1><p>Open any delivery to see the next step.</p></div></div>
  <div class="card"><table class="tablewrap"><thead><tr><th>REF</th><th>ROUTE</th><th>QUOTE</th><th>STATUS</th><th></th></tr></thead><tbody>
    ${list.map(s=>`<tr><td><b>${s.id}</b><small>${E(s.requested_date)}</small></td><td>${E(s.destination)}</td>
      <td>${money(s.price)}</td><td>${badge(s.status)}</td>
      <td><button class="tablebtn" onclick="window.__open('${s.id}')">View →</button></td></tr>`).join('')}
  </tbody></table></div>`;
}
