import './advanced.js';
import {initPwa} from './pwa.js';
// Shared start-up, routing and login for the three role apps. Each app calls startApp() from its own main.js.
import {visibleNav,landingPage} from './navigation.js';
import {session} from './session.js';
import {api} from './api.js';
import {shell} from './ui/shell.js';
import {toast} from './ui/toast.js';
import {authView,loginHandler,registerHandler} from './ui/auth.js';
import * as live from './live.js';
import './actions.js';
import './platform.js';
import './ui/map.js';   // builds maps when they appear on the page
import './photo.js';    // loads photos when they appear on the page
import {refreshInbox} from './ui/inbox.js';
import './ui/signature.js';

let cfg=null;

const route=page=>page===cfg.home?'#/':'#/'+page;
export const pageHref=(_role,page)=>route(page);

export function currentPage(){
  const h=location.hash||'#/';
  const actor=session.state.actor,hit=visibleNav(actor,cfg.nav).find(n=>route(n.page)===h);
  return hit?hit.page:landingPage(actor,cfg.nav,cfg.home);
}

export async function mount(){
  if(location.hash.startsWith('#account=')){const p=new URLSearchParams(location.hash.slice(1));window.__auth({mode:p.get('account'),data:{token:p.get('token')}});return}
  const actor=session.state.actor;
  // Links in emails/texts look like #open=YYC-1042: show the home page with that delivery open.
  const deep=/^#open=([\w-]+)$/.exec(location.hash);
  if(deep){history.replaceState(null,'','#/');if(actor)setTimeout(()=>window.__open(deep[1]),0)}
  const root=document.querySelector('#root');
  if(!actor){root.innerHTML='';window.__auth({mode:'login'});return}
  const page=currentPage();
  root.innerHTML='<div class="main" style="padding:40px;margin:0;width:100%">Loading…</div>';
  try{
    const mod=await cfg.loadView(page);
    root.innerHTML=shell(actor,page,await mod.render({actor,page}),cfg);
    refreshInbox();
  }catch(err){
    console.error(err);
    if(err.status===401){session.clear();return mount()}
    toast('Could not load '+page);
    root.innerHTML=shell(actor,page,`<div class="card empty"><h2>Could not load this view.</h2><p>${err.message}</p></div>`,cfg);
  }
}

/**
 * @param {object} config
 * @param {'store'|'driver'|'broker'} config.role
 * @param {string} config.label         e.g. "Store owner"
 * @param {string} config.tagline       one line under the login heading
 * @param {boolean} config.allowRegister
 * @param {string} config.home          page shown at "#/"
 * @param {{page:string,icon:string,label:string}[]} config.nav
 * @param {(page:string)=>Promise<{render:Function}>} config.loadView  imports ./views/<page>.js from the app
 */
export function startApp(config){
  cfg=config;
  let authState={mode:'login',step:1,data:{}};
  window.__regData={};
  window.__auth=patch=>{
    Object.assign(authState,patch);
    if(patch.step===1||!authState.data)window.__regData={};
    if(!session.state.actor||['forgot','reset','verify','invite'].includes(authState.mode))document.querySelector('#root').innerHTML=authView(authState,cfg);
  };
  window.__login=e=>loginHandler(e,cfg.role);
  window.__register=(e,step)=>registerHandler(e,cfg.role,step);
  window.__href=page=>route(page);
  // Changing the hash fires 'hashchange', which re-renders; only mount directly if the hash is unchanged.
  window.__nav=page=>{const h=route(page);if(location.hash===h||(!location.hash&&h==='#/'))mount();else location.hash=h};
  window.__logout=()=>{document.dispatchEvent(new Event('yyc:logout'));session.clear();window.__close?.();authState={mode:'login',step:1,data:{}};location.hash='';window.__auth({})};
  window.__mount=mount;
  window.addEventListener('hashchange',mount);

  // Installable app + opens without signal (service worker; needs https or localhost).
  initPwa(cfg.role);
  // Live updates run while someone is signed in.
  session.subscribe(st=>st.token?live.start():live.stop());
  session.load();
  if(location.hash.startsWith('#account=')){mount();return}
  if(session.state.token)live.start();
  if(session.state.actor){
    api.auth.me().then(a=>session.set(a,session.state.token)).catch(e=>{if(e.status===401||e.status===403)session.clear()}).finally(mount);
  }else window.__auth({});
}
