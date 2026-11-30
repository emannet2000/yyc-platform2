import {api} from '/shared/js/api.js';
import {E} from '/shared/js/ui/badge.js';
import {docList} from '/shared/js/ui/documents.js';
export async function render(){
  const drivers=await api.drivers.list();
  const docs=await Promise.all(drivers.map(d=>api.documents.forDriver(d.id)));
  const order=drivers.map((d,i)=>({d,docs:docs[i]})).sort((a,b)=>(a.d.approved-b.d.approved)||(!!b.d.docProblem-!!a.d.docProblem));
  return `<div class="heading"><div><h1>Review the people behind the deliveries.</h1><p>Driver approvals and documents. Pending drivers and document problems first.</p></div></div>
  ${order.map(({d,docs})=>`<div class="card" style="margin-top:12px;${d.docProblem?'border-left:4px solid #b14932':''}">
    <div class="row between"><h2>${E(d.name)}${d.score?.count?` <span class="tag amber">★ ${d.score.avg}</span>`:''}</h2>
      <span class="tag ${d.approved?'':'amber'}">${d.approved?'✓ Approved':'Pending review'}</span></div>
    <p class="muted">${E(d.truck||'')} · ${E(d.plate||'')} · ${E(d.type||'')} · ${d.kg||0} kg · ${d.pallets||0} pallets${d.liftgate?' · liftgate':''} · ${E(d.email||'')} ${E(d.phone||'')}</p>
    ${d.docProblem?`<p style="color:#b14932;margin-top:8px"><b>${E(d.docProblem)}</b>: no new jobs until renewed.</p>`:''}
    ${docs.missing.length?`<p class="notice">Missing: ${docs.missing.map(E).join(', ')}</p>`:''}
    <h3 style="margin-top:14px">Documents</h3>${docList(docs.items,{canVerify:true})}
    ${d.approved?'':`<div class="row" style="margin-top:12px;gap:8px"><button class="btn" onclick="window.__approve('${d.id}')">Approve driver</button><button class="btn light" onclick="window.__rejectDriver('${d.id}')">Reject</button></div>`}</div>`).join('')}`;
}
