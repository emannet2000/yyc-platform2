import {api} from '/shared/js/api.js';
import {badge,E} from '/shared/js/ui/badge.js';
import {req} from '/shared/js/api/client.js';

const aiTriageCache={};

export async function render(){
  const list=await api.issues.list();
  const open=list.filter(i=>!i.resolved),done=list.filter(i=>i.resolved);
  const row=i=>{
    const aiId='ai-issue-'+i.id;
    const cached=aiTriageCache[i.id];
    // Auto-triage: server may have already populated ai_priority/ai_suggestion on creation
    const autoAi=!cached&&i.ai_priority?{priority:i.ai_priority,suggestion:i.ai_suggestion,creditHint:i.ai_credit_hint}:null;
    const effective=cached||autoAi;
    const aiSection=i.resolved?'':`<div id="${aiId}">${effective
      ?`<div class="notice" style="margin:4px 0 8px"><b style="color:${({high:'#b14932',medium:'#c9a24a',low:'#2a7a4b'})[effective.priority]||'#666'}">AI · ${E(effective.priority)} priority</b><br>${E(effective.suggestion)}${effective.creditHint?` <span class="tag amber">Possible credit: $${effective.creditHint}</span>`:''}</div>`
      :`<button type="button" class="textbtn" style="font-size:12px;margin-top:4px" onclick="window.__aiIssueTriage('${E(i.id)}','${aiId}')">Ask AI for triage →</button>`}</div>`;
    return `<div class="card" style="margin-top:12px">
      <div class="row between"><b>${E(i.reason)} · ${E(i.shipment_id)} · ${E(i.destination)}</b>${badge(i.shipment_status)}</div>
      <p style="margin-top:8px">${E(i.note)}</p><small class="muted">Reported by ${E(i.reported_by_name||'')}</small>
      ${aiSection}
      ${i.resolved?`<p style="margin-top:8px">✓ ${E(i.resolution)} <small class="muted">— ${E(i.resolved_by_name||'')}</small></p>`:
        `<form class="row" style="margin-top:12px;gap:8px" onsubmit="window.__resolveIssue('${i.id}','${i.shipment_id}',event)">
          <input name="resolution" required placeholder="How was it resolved?" style="flex:1"><button class="btn small">Resolve</button>
          <button type="button" class="btn small light" onclick="window.__open('${i.shipment_id}')">View delivery</button></form>`}
    </div>`;
  };
  return `<div class="heading"><div><h1>Problems, handled.</h1><p>Issues reported by stores and drivers.</p></div></div>
  <h2>Open (${open.length})</h2>${open.map(row).join('')||'<div class="card"><p class="muted">No open issues.</p></div>'}
  ${done.length?`<h2 style="margin-top:28px">Resolved (${done.length})</h2>${done.map(row).join('')}`:''}`;
}

window.__aiIssueTriage=async(issueId,containerId)=>{
  const el=document.getElementById(containerId);if(!el)return;
  el.innerHTML='<small class="muted">Asking AI…</small>';
  const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const offline=()=>{el.innerHTML=`<small class="muted">AI unavailable. <button class="textbtn" style="font-size:11px;padding:2px 4px" onclick="window.__aiIssueTriage('${issueId}','${containerId}')">Retry</button></small>`};
  try{
    const r=await req('/ai/issue-triage',{method:'POST',body:{issueId}});
    if(r?.unavailable||!r?.ai){offline();return}
    const ai=r.ai;
    aiTriageCache[issueId]=ai;
    const color={high:'#b14932',medium:'#c9a24a',low:'#2a7a4b'}[ai.priority]||'#666';
    el.innerHTML=`<div class="notice" style="margin:4px 0 8px"><b style="color:${color}">AI · ${esc(ai.priority)} priority</b><br>${esc(ai.suggestion)}${ai.creditHint?` <span class="tag amber">Possible credit: $${ai.creditHint}</span>`:''}</div>`;
  }catch{offline()}
};
