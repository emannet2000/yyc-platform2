import {api} from '/shared/js/api.js';
import {badge,E} from '/shared/js/ui/badge.js';
export async function render(){
  const list=await api.shipments.list();
  const groups=[['Ready',['Ready to assign','Offered']],['Moving',['Assigned','In transit','Delivery failed','Returning']],['Review',['Awaiting quote','Quote ready','Delivered','Returned','Cancelled']]];
  return `<div class="heading"><div><h1>Plan the next move.</h1><p>Grouped by operational state.</p></div></div>
  <div class="grid3">${groups.map(([n,st])=>`<div class="card"><h3>${n}</h3>${list.filter(s=>st.includes(s.status)).map(s=>
    `<div class="activity" style="cursor:pointer" onclick="window.__open('${s.id}')"><b>${s.id}</b> · ${E(s.destination)}<br><small>${badge(s.status)}</small></div>`).join('')||'<p class="muted">Empty.</p>'}</div>`).join('')}</div>`;
}
