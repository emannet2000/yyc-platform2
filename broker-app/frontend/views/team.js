import {api} from '/shared/js/api.js';
import {req} from '/shared/js/api/client.js';
import {E} from '/shared/js/ui/badge.js';
import {field} from '/shared/js/ui/field.js';
import {passwordCard,notifyCard} from '/shared/js/ui/account.js';
export async function render({actor}){
  const [people, auditLog, errorAlerts]=await Promise.all([
    api.team.list(),
    req('/audit-log?limit=50').catch(()=>({rows:[],total:0})),
    req('/error-alerts').catch(()=>[])
  ]);
  const fmtDate=s=>s?new Date(s.replace(' ','T')+'Z').toLocaleString('en-CA',{dateStyle:'short',timeStyle:'short'}):'';
  return `<div class="heading"><div><h1>YYC team.</h1><p>Broker accounts, activity log, and server health.</p></div></div>
  <div class="grid2"><div class="card"><h2>Brokers (${people.length})</h2>
    ${people.map(p=>`<div class="activity"><b>${E(p.name)}</b> · ${E(p.email)}${p.id===actor.id?' <span class="tag">you</span>':''}
      ${p.disabled?'<span class="tag gray">Disabled</span>':''}
      ${p.id===actor.id?'':`<button class="textbtn" onclick="window.__setBrokerActive('${p.id}',${p.disabled?'true':'false'})">${p.disabled?'Enable':'Disable'}</button>`}</div>`).join('')}</div>
  <form class="card" onsubmit="window.__addBroker(event)"><h2>Add a broker</h2>
    ${field('name','Full name','text','')}${field('email','Email','email','name@yyc.ca')}
    ${field('phone','Mobile (for text alerts)','tel','','',false)}
    ${field('password','Temporary password (8+ characters)','text','')}
    <button class="btn">Add broker</button></form></div>
  ${errorAlerts.length?`<div class="card" style="border-left:4px solid #b14932;margin-top:12px"><h2>Server errors (${errorAlerts.length} active)</h2>
    <p class="muted">These routes returned 500-class errors. Emails were sent to all brokers.</p>
    ${errorAlerts.map(e=>`<div class="activity"><div class="row between"><b>${E(e.route)}</b><span class="tag amber">${e.count}×</span></div>
      <small class="muted">${E(e.message)} · first ${fmtDate(e.first_at)} · last ${fmtDate(e.last_at)}</small>
      <button class="textbtn" onclick="window.__resolveError('${e.id}')">Mark resolved</button></div>`).join('')}</div>`:''}
  <div class="card" style="margin-top:12px"><h2>Account activity log</h2>
    <p class="muted">Account changes: who enabled/disabled accounts, added brokers, sent password resets. Last 50.</p>
    ${(auditLog.rows||[]).map(e=>`<div class="activity"><div class="row between"><b>${E(e.action)}</b><small class="muted">${fmtDate(e.created_at)}</small></div>
      <small class="muted">By ${E(e.actor_name)} (${E(e.actor_role)})${e.target_name?' → '+E(e.target_name):''}${e.detail?' · '+E(e.detail):''}</small></div>`).join('')||'<p class="muted">No account changes recorded yet.</p>'}
  </div>
  ${notifyCard(actor)}
  ${passwordCard()}`;
}
