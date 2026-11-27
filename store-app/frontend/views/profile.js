import {field} from '/shared/js/ui/field.js';
import {E} from '/shared/js/ui/badge.js';
import {passwordCard,notifyCard} from '/shared/js/ui/account.js';
export async function render({actor}){
  return `<div class="heading"><div><h1>Your store.</h1><p>Profile used to prefill new requests.</p></div></div>
  <form class="card" onsubmit="window.__saveProfile(event)">
    <div class="grid2">${field('name','Store / business name','text','',actor.name)}${field('email','Contact email','email','',actor.email)}</div>
    ${field('phone','Contact phone','tel','',actor.phone||'',false)}
    <button class="btn" style="margin-top:16px">Save profile</button></form>
  ${notifyCard(actor)}
  ${passwordCard()}`;
}
