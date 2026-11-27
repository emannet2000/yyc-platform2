import {badge,money,E} from '/shared/js/ui/badge.js';
import {loadList,filters,more} from '/shared/js/ui/listing.js';
export async function render(){
  const r=await loadList('broker-deliveries');
  const margin=s=>s.price!=null&&s.rate!=null?s.price-s.rate:null;
  const pct=s=>margin(s)!=null&&s.price?Math.round(margin(s)/s.price*100)+'%':'';
  return `<div class="heading"><div><h1>Deliveries.</h1><p>All shipments across the network.</p></div></div>
  <div class="card">${filters('broker-deliveries',r.state)}
  <table class="tablewrap"><thead><tr><th>REF</th><th>CUSTOMER</th><th>ROUTE</th><th>PRICE</th><th>DRIVER RATE</th><th>MARGIN</th><th>STATUS</th><th></th></tr></thead><tbody>
  ${r.items.map(s=>`<tr><td><b>${E(s.id)}</b><small>${E(s.requested_date||'')}</small></td><td>${E(s.customer)}</td><td>${E(s.destination)}</td>
    <td>${money(s.price)}</td><td>${s.rate!=null?money(s.rate):'—'}</td>
    <td>${margin(s)!=null?`<b>${money(margin(s))}</b> <small class="muted">${pct(s)}</small>`:'—'}</td><td>${badge(s.status)}</td>
    <td><button class="tablebtn" onclick="window.__open('${s.id}')">View →</button></td></tr>`).join('')||'<tr><td colspan="8" class="muted">No deliveries match.</td></tr>'}
  </tbody></table>${more('broker-deliveries',r)}</div>`;
}
