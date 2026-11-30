import {icon} from './icon.js';
import {E} from './badge.js';
import {bellButton} from './inbox.js';

/** Page frame with the app's menu. `app` is the config passed to startApp() (nav, label). */
export function shell(actor,page,body,app){
  const name=actor.name||actor.email||'User';
  const TITLES=Object.fromEntries(app.nav.map(n=>[n.page,n.label]));
  return `<div class="app">
    <aside class="side">
      <div class="brandlogo"><img src="/shared/assets/icon-192.png" alt="YYC" width="88" height="88">
        <div class="brandword">YYC BROKERS<small>${E(app.label.toUpperCase())} APP</small></div></div>
      <div class="mobile-bar">
        <span>${E(TITLES[page]||page)}</span>
        <button id="mobile-nav-toggle" type="button" aria-controls="workspace-nav" aria-expanded="false" onclick="window.__mobileMenu()">${icon('grid')} Menu</button>
      </div>
      <nav id="workspace-nav" aria-label="Primary">${app.nav.map(({page:p,icon:i,label:l})=>
        `<button type="button" class="${page===p?'active':''}" ${page===p?'aria-current="page"':''} onclick="window.__nav('${p}')">${icon(i)}${E(l)}</button>`).join('')}
        <button type="button" class="mobile-signout" onclick="window.__logout()">${icon('exit')} Sign out</button>
      </nav>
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
      ${body}
    </main>
  </div>`;
}
