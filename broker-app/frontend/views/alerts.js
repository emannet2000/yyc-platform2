import {api} from '/shared/js/api.js';
import {badge,E} from '/shared/js/ui/badge.js';
const ago=t=>{const m=Math.round((Date.now()-Date.parse(t.replace(' ','T')+'Z'))/6e4);return m<60?m+' min':Math.round(m/60)+' h'};
export async function render(){
  const [list,al]=await Promise.all([api.shipments.list(),api.alerts.list()]);
  const pending=list.filter(s=>['Awaiting quote','Ready to assign'].includes(s.status));
  const warn=k=>['late','signal-lost','doc-expired'].includes(k);
  return `<div class="heading"><div><h1>Attention, where it matters.</h1><p>Checked automatically every minute. Alerts clear themselves when the problem is fixed.</p></div>
    <button class="btn small light" onclick="window.__checkAlerts()">Check now</button></div>
  <div class="card"><h2>Automatic alerts (${al.open.length})</h2>
    ${al.open.map(a=>`<div class="activity" style="${warn(a.kind)?'border-left:4px solid #b14932;padding-left:10px':''}">
      <span class="tag ${warn(a.kind)?'':'amber'}" style="${warn(a.kind)?'background:#fbe5df;color:#b14932':''}">${E(a.title)}</span>
      <span>${E(a.message)}</span><small class="muted">${ago(a.created_at)}</small>
      ${a.shipment_id?`<button class="textbtn" onclick="window.__open('${a.shipment_id}')">Open →</button>`:a.driver_id?`<button class="textbtn" onclick="window.__nav('approvals')">Driver →</button>`:''}</div>`).join('')||'<p class="muted">Nothing late, nothing stuck. 👍</p>'}
    ${al.recent.length?`<details style="margin-top:10px"><summary class="muted">Cleared in the last 2 days (${al.recent.length})</summary>
      ${al.recent.map(a=>`<div class="activity"><small>${E(a.title)}: ${E(a.message)}</small></div>`).join('')}</details>`:''}</div>
  <div class="card" style="margin-top:16px"><h2>Waiting for a decision (${pending.length})</h2>
  ${pending.map(s=>`<div class="activity"><b>${s.id} · ${E(s.destination)}</b>${badge(s.status)}
    <button class="textbtn" onclick="window.__open('${s.id}')">Review →</button></div>`).join('')||'<p class="muted">No requests waiting.</p>'}</div>`;
}
