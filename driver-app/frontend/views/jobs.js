import {api} from '/shared/js/api.js';
import {badge,money,E} from '/shared/js/ui/badge.js';
import {loadList,filters,more} from '/shared/js/ui/listing.js';
export async function render(){
  const [r,done,score]=await Promise.all([loadList('driver-jobs'),api.shipments.search({status:'Delivered',limit:200}),api.availability.score()]);
  const weekAgo=Date.now()-7*864e5;
  const t=s=>Date.parse((s.arrived_at||s.updated_at||'').replace(' ','T')+(/Z|\+/.test(s.arrived_at||s.updated_at||'')?'':'Z'));
  const sum=a=>a.reduce((n,s)=>n+(s.rate||0),0);
  return `<div class="heading"><div><h1>My jobs.</h1><p>Your deliveries and earnings.</p></div></div>
  <div class="kpis">
    <div class="card"><small class="muted">EARNED THIS WEEK</small><h2>${money(sum(done.items.filter(s=>t(s)>=weekAgo)))}</h2></div>
    <div class="card"><small class="muted">EARNED ALL TIME</small><h2>${money(sum(done.items))}</h2></div>
    <div class="card"><small class="muted">DELIVERIES COMPLETED</small><h2>${done.total}</h2></div>
    <div class="card"><small class="muted">YOUR RATING</small><h2>${score.count?`★ ${score.avg}`:'—'}</h2><small class="muted">${score.count} rating(s) from stores</small></div></div>
  <div class="card">${filters('driver-jobs',r.state,['','open','Offered','Assigned','In transit','Delivery failed','Returning','Returned','Delivered'])}
  <table class="tablewrap"><thead><tr><th>REF</th><th>ROUTE</th><th>DATE</th><th>RATE</th><th>STATUS</th><th></th></tr></thead><tbody>
  ${r.items.map(s=>`<tr><td><b>${E(s.id)}</b></td><td>${E(s.pickup)} → ${E(s.destination)}</td><td>${E(s.requested_date||'')}</td><td>${money(s.rate)}</td><td>${badge(s.status)}</td>
    <td><button class="tablebtn" onclick="window.__open('${s.id}')">View →</button></td></tr>`).join('')||'<tr><td colspan="6" class="muted">No jobs match.</td></tr>'}
  </tbody></table>${more('driver-jobs',r)}</div>`;
}
