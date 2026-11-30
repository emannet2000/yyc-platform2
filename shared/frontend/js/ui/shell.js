import {visibleNav} from '../navigation.js';
import {icon} from './icon.js';
import {E} from './badge.js';
import {bellButton} from './inbox.js';

/** Page frame with the app's menu. `app` is the config passed to startApp() (nav, label). */
export function shell(actor,page,body,app){
  const name=actor.name||actor.email||'User';
  const nav=visibleNav(actor,app.nav);
  const TITLES=Object.fromEntries(app.nav.map(n=>[n.page,n.label]));
  return `<div class="app">
    <aside class="side">
      <div class="brandlogo"><img src="/shared/assets/icon-192.png" alt="YYC" width="88" height="88">
        <div class="brandword">YYC BROKERS<small>${E(app.label.toUpperCase())} APP</small></div></div>
      <nav aria-label="Primary">${nav.map(({page:p,icon:i,label:l})=>
        `<button class="${page===p?'active':''}" onclick="window.__nav('${p}')">${icon(i)}${E(l)}</button>`).join('')}</nav>
      <div class="sidebottom"><b>Built around your deliveries.</b><br>Calgary · Alberta
        <button class="textbtn" style="color:#b8cbb9;padding:12px 0 0;display:block" onclick="window.__logout()">${icon('exit')} Sign out</button></div>
    </aside>
    <main class="main">
      <header class="top">
        <span class="muted" style="font-size:11px">Workspace / <b>${TITLES[page]||page}</b></span>
        <div class="row">${bellButton()}<div class="avatar">${E(name.slice(0,2).toUpperCase())}</div>
          <span class="accountname">${E(name)}</span>
          <span class="tag ${actor.role==='driver'?'amber':''}">${E(actor.role)}</span></div>
      </header>
      ${!actor.email_verified_at?'<div class="notice">Verify your email address. <button class="textbtn" onclick="window.__sendVerification()">Send verification link</button></div>':''}
      ${actor.role==='driver'?'<div class="notice"><a href="#/sync">Pending uploads</a> — evidence stays on this device until synced.</div>':''}
      ${body}
    </main>
  </div>`;
}
