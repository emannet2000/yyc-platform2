import {api} from '/shared/js/api.js';
import {badge,E} from '/shared/js/ui/badge.js';
export async function render(){
  const list=await api.issues.list();
  const open=list.filter(i=>!i.resolved),done=list.filter(i=>i.resolved);
  const row=i=>`<div class="card" style="margin-top:12px">
    <div class="row between"><b>${E(i.reason)} · ${E(i.shipment_id)} · ${E(i.destination)}</b>${badge(i.shipment_status)}</div>
    <p style="margin-top:8px">${E(i.note)}</p><small class="muted">Reported by ${E(i.reported_by_name||'')}</small>
    ${i.resolved?`<p style="margin-top:8px">✓ ${E(i.resolution)} <small class="muted">— ${E(i.resolved_by_name||'')}</small></p>`:
      `<form class="row" style="margin-top:12px;gap:8px" onsubmit="window.__resolveIssue('${i.id}','',event)">
        <input name="resolution" required placeholder="How was it resolved?" style="flex:1"><button class="btn small">Resolve</button>
        <button type="button" class="btn small light" onclick="window.__open('${i.shipment_id}')">View delivery</button></form>`}
  </div>`;
  return `<div class="heading"><div><h1>Problems, handled.</h1><p>Issues reported by stores and drivers.</p></div></div>
  <h2>Open (${open.length})</h2>${open.map(row).join('')||'<div class="card"><p class="muted">No open issues.</p></div>'}
  ${done.length?`<h2 style="margin-top:28px">Resolved (${done.length})</h2>${done.map(row).join('')}`:''}`;
}
