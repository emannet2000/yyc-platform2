// Driver documents list (driver's My truck page and the broker's Approvals page).
import {E} from './badge.js';
const STATE={valid:['','Valid'],expiring:['amber','Expires soon'],expired:['red','Expired'],'no-expiry':['gray','No expiry']};
export function docList(items,{canVerify=false}={}){
  if(!items.length)return '<p class="muted">No documents uploaded.</p>';
  return items.map((d,i)=>{
    const [cls,label]=STATE[d.state];
    const old=items.findIndex(x=>x.kind===d.kind)!==i;   // an older upload of the same kind
    return `<div class="activity" style="${old?'opacity:.55':''}"><b>${E(d.label)}</b>${d.number?` · ${E(d.number)}`:''}
      <span class="tag ${cls}" style="${cls==='red'?'background:#fbe5df;color:#b14932':''}">${label}${d.expires_on?' · '+E(d.expires_on):''}</span>
      ${d.verified?'<span class="tag">✓ Verified</span>':old?'<small class="muted">replaced</small>':'<span class="tag gray">Not verified</span>'}
      <button class="textbtn" onclick="window.__viewDoc('${d.id}')">View</button>
      ${canVerify&&!d.verified&&!old?`<button class="textbtn" onclick="window.__verifyDoc('${d.id}')">Verify ✓</button>`:''}</div>`;
  }).join('');
}
