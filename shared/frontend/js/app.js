// Shared start-up, routing and login for the three role apps. Each app calls startApp() from its own main.js.
import {session} from './session.js';
import './pwa.js';
import {api} from './api.js';
import {shell} from './ui/shell.js';
import {toast} from './ui/toast.js';
import {authView,loginHandler,registerHandler} from './ui/auth.js';
import * as live from './live.js';
import './actions.js';
import './ui/map.js';   // builds maps when they appear on the page
import './photo.js';    // loads photos when they appear on the page
import {refreshInbox} from './ui/inbox.js';
import './ui/signature.js';

let cfg=null;
let renderVersion=0;
let needsRetry=false;
const deliveryLink=()=>/^#open=([\w-]+)$/.exec(location.hash);

const route=page=>page===cfg.home?'#/':'#/'+page;
export const pageHref=(_role,page)=>route(page);

export function currentPage(){
  const h=location.hash||'#/';
  const hit=cfg.nav.find(n=>route(n.page)===h);
  return hit?hit.page:cfg.home;
}

function showUnavailable(root,actor,page){
  needsRetry=true;
  root.innerHTML=shell(actor,page,`<section class="card empty connection-error">
    <h2>YYC is temporarily unavailable</h2>
    <p>Check your connection, then try again.</p>
    <button class="btn" type="button" onclick="window.__mount()">Try again</button>
  </section>`,cfg);
}

export async function mount(){
  const version=++renderVersion;
  const actor=session.state.actor;
  const root=document.querySelector('#root');
  if(!actor){needsRetry=false;root.innerHTML='';window.__auth({mode:'login'});return}
  const deep=deliveryLink();
  const page=currentPage();
  root.innerHTML='<div class="main" style="padding:40px;margin:0;width:100%">Loading…</div>';
  try{
    const mod=await cfg.loadView(page);
    const content=await mod.render({actor,page});
    if(version!==renderVersion)return;
    root.innerHTML=shell(actor,page,content,cfg);
    needsRetry=false;
    if(deep){
      history.replaceState(null,'','#/');
      window.__open(deep[1]);
    }
    refreshInbox();
  }catch(err){
    if(version!==renderVersion)return;
    if(err.status===401||err.status===403){session.clear();return mount()}
    if(err.connection||!navigator.onLine||err.status>=500){
      showUnavailable(root,actor,page);
      return;
    }
    console.error(err);
    needsRetry=false;
    toast('Could not load '+page);
    root.innerHTML=shell(actor,page,'<div class="card empty"><h2>Could not load this view.</h2></div>',cfg);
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
    if(!session.state.actor)document.querySelector('#root').innerHTML=authView(authState,cfg);
  };
  window.__login=e=>loginHandler(e,cfg.role);
  window.__register=(e,step)=>registerHandler(e,cfg.role,step);
  window.__href=page=>route(page);
  // Changing the hash fires 'hashchange', which re-renders; only mount directly if the hash is unchanged.
  window.__nav=page=>{const h=route(page);if(location.hash===h||(!location.hash&&h==='#/'))mount();else location.hash=h};
  window.__logout=()=>{renderVersion++;needsRetry=false;document.dispatchEvent(new Event('yyc:logout'));session.clear();window.__close?.();authState={mode:'login',step:1,data:{}};location.hash='';window.__auth({})};
  window.__mount=mount;
  window.addEventListener('hashchange',mount);

  const menuButton=()=>document.querySelector('#mobile-nav-toggle');
  window.__mobileMenu=()=>{
    const button=menuButton();
    button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded')==='false'));
  };
  document.addEventListener('keydown',event=>{
    const button=menuButton();
    if(event.key==='Escape'&&button?.getAttribute('aria-expanded')==='true'){
      button.setAttribute('aria-expanded','false');
      button.focus();
    }
  });

  const connectionBanner=document.querySelector('#connection-banner');
  const updateConnection=()=>{connectionBanner.hidden=navigator.onLine};
  window.addEventListener('offline',updateConnection);
  window.addEventListener('online',()=>{
    updateConnection();
    if(needsRetry&&session.state.actor)mount();
  });
  updateConnection();
  // Live updates run while someone is signed in.
  session.subscribe(st=>st.token?live.start():live.stop());
  session.load();
  if(session.state.token)live.start();
  if(session.state.actor){
    const token=session.state.token;
    const version=renderVersion;
    api.auth.me().then(actor=>{
      if(token!==session.state.token||version!==renderVersion)return;
      session.set(actor,token);
      mount();
    }).catch(err=>{
      if(token!==session.state.token||version!==renderVersion)return;
      if(err.status===401||err.status===403){
        session.clear();
        mount();
        return;
      }
      showUnavailable(document.querySelector('#root'),session.state.actor,currentPage());
    });
  }else window.__auth({});
}
