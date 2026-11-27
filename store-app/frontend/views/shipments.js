import {badge,money,E} from '/shared/js/ui/badge.js';
import {loadList,filters,more} from '/shared/js/ui/listing.js';
export async function render(){
  const r=await loadList('store-shipments');
  return `<div class="heading"><div><h1>Your deliveries.</h1><p>Open any delivery to see the next step.</p></div>
    <button class="btn small" onclick="window.__nav('booking')">New delivery</button></div>
  <div class="card">${filters('store-shipments',r.state)}
  <table class="tablewrap"><thead><tr><th>REF</th><th>ROUTE</th><th>QUOTE</th><th>STATUS</th><th></th></tr></thead><tbody>
    ${r.items.map(s=>`<tr><td><b>${E(s.id)}</b><small>${E(s.requested_date||'')}</small></td><td>${E(s.pickup)} → ${E(s.destination)}<small>${E(s.goods)}</small></td>
      <td>${money(s.price)}</td><td>${badge(s.status)}</td>
      <td><button class="tablebtn" onclick="window.__open('${s.id}')">View →</button></td></tr>`).join('')||'<tr><td colspan="5" class="muted">No deliveries match.</td></tr>'}
  </tbody></table>${more('store-shipments',r)}</div>`;
}
