import {field} from '/shared/js/ui/field.js';
import {E} from '/shared/js/ui/badge.js';
import {passwordCard,notifyCard} from '/shared/js/ui/account.js';
export async function render({actor}){
  return `<div class="heading"><div><h1>Your truck.</h1><p>Profile used for job suitability.</p></div></div>
  <div class="card"><h2>${E(actor.name)}</h2><p class="muted">${E(actor.truck||'Truck pending')}</p>
  <p style="margin-top:12px">Approval: <b>${actor.approved?'Approved':'Pending review'}</b></p></div>
  ${notifyCard(actor)}
  ${passwordCard()}`;
}
