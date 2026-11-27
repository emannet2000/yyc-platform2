import {api} from '/shared/js/api.js';
import {E} from '/shared/js/ui/badge.js';
import {field} from '/shared/js/ui/field.js';
import {passwordCard,notifyCard} from '/shared/js/ui/account.js';
export async function render({actor}){
  const people=await api.team.list();
  return `<div class="heading"><div><h1>YYC team.</h1><p>Broker accounts. Only brokers can add brokers.</p></div></div>
  <div class="grid2"><div class="card"><h2>Brokers (${people.length})</h2>
    ${people.map(p=>`<div class="activity"><b>${E(p.name)}</b> · ${E(p.email)}${p.id===actor.id?' <span class="tag">you</span>':''}
      ${p.disabled?'<span class="tag gray">Disabled</span>':''}
      ${p.id===actor.id?'':`<button class="textbtn" onclick="window.__setBrokerActive('${p.id}',${p.disabled?'true':'false'})">${p.disabled?'Enable':'Disable'}</button>`}</div>`).join('')}</div>
  <form class="card" onsubmit="window.__addBroker(event)"><h2>Add a broker</h2>
    ${field('name','Full name','text','')}${field('email','Email','email','name@yyc.ca')}
    ${field('phone','Mobile (for text alerts)','tel','','',false)}
    ${field('password','Temporary password (8+ characters)','text','')}
    <button class="btn">Add broker</button></form></div>
  ${notifyCard(actor)}
  ${passwordCard()}`;
}
