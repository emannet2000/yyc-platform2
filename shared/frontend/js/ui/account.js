// Account settings cards shared by every app's profile page.
import {field} from './field.js';
import {E} from './badge.js';

export function passwordCard(){
  return `<form class="card" style="margin-top:16px" onsubmit="window.__changePassword(event)"><h2>Password</h2>
    <p class="muted" style="margin-bottom:14px">Changing it signs you out on every other device.</p>
    <div class="grid2">${field('current','Current password','password','')}${field('next','New password (8+ characters)','password','')}</div>
    <button class="btn light">Change password</button></form>`;
}

/** Email / text message settings. Everything also shows in the bell inbox. */
export function notifyCard(actor){
  const chk=(name,on,label)=>`<label class="row" style="gap:10px;font-weight:500;margin:8px 0"><input type="checkbox" name="${name}" ${on?'checked':''} style="width:auto"> ${label}</label>`;
  return `<form class="card" style="margin-top:16px" onsubmit="window.__saveNotify(event)"><h2>Notifications</h2>
    <p class="muted">Everything shows under the 🔔 bell. You can also get it by email or text.</p>
    ${chk('notify_email',actor.notify_email,`Email me (${E(actor.email)})`)}
    ${chk('notify_sms',actor.notify_sms,'Text me urgent updates (quotes, job offers, arriving soon, delays)')}
    ${field('phone','Mobile number for texts','tel','403-555-0123',actor.phone||'',false)}
    <button class="btn light">Save notification settings</button></form>`;
}
