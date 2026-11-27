// Account settings cards shared by every app's profile page.
import {field} from './field.js';

export function passwordCard(){
  return `<form class="card" style="margin-top:16px" onsubmit="window.__changePassword(event)"><h2>Password</h2>
    <p class="muted" style="margin-bottom:14px">Changing it signs you out on every other device.</p>
    <div class="grid2">${field('current','Current password','password','')}${field('next','New password (8+ characters)','password','')}</div>
    <button class="btn light">Change password</button></form>`;
}
