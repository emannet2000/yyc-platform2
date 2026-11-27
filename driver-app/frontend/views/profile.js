import {api} from '/shared/js/api.js';
import {field,select} from '/shared/js/ui/field.js';
import {E} from '/shared/js/ui/badge.js';
import {passwordCard,notifyCard} from '/shared/js/ui/account.js';
import {docList} from '/shared/js/ui/documents.js';
export async function render({actor}){
  const [docs,kinds]=await Promise.all([api.documents.mine(),fetchKinds()]);
  return `<div class="heading"><div><h1>Your truck.</h1><p>Profile used for job suitability.</p></div></div>
  <div class="card"><h2>${E(actor.name)}</h2><p class="muted">${E(actor.truck||'Truck pending')} · ${E(actor.plate||'')} · ${E(actor.type||'')} · ${actor.kg||0} kg · ${actor.pallets||0} pallets</p>
  <p style="margin-top:12px">Approval: <b>${actor.approved?'Approved':'Pending review'}</b></p></div>
  <div class="card" style="margin-top:16px"><h2>Documents</h2>
    <p class="muted">Keep your licence and insurance up to date. If one expires you won't get new jobs until you upload the renewed one.</p>
    ${docs.missing.length?`<p class="notice">Missing: <b>${docs.missing.map(E).join(', ')}</b></p>`:''}
    <div style="margin-top:10px">${docList(docs.items)}</div>
    <form style="margin-top:16px" onsubmit="window.__uploadDoc(event)"><h3>Upload a document</h3>
      <div class="grid2">${select('kind','Type',Object.values(kinds))}${field('number','Number (optional)','text','e.g. licence or policy number','',false)}
        ${field('expires_on','Expiry date','date','','',false)}
        <div class="field"><label for="docfile">Photo or PDF</label><input id="docfile" name="file" type="file" accept="image/*,application/pdf" required></div></div>
      <button class="btn small">Upload</button></form></div>
  ${notifyCard(actor)}
  ${passwordCard()}`;
}
let kindsCache=null;
async function fetchKinds(){
  if(!kindsCache){const {req}=await import('/shared/js/api/client.js');kindsCache=await req('/documents/kinds')}
  return kindsCache;
}
