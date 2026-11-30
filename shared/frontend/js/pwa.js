// Install and update controls remain outside the routed page, including the login screen.
export function initPwa(role){
 if(document.querySelector('#pwa-bar'))return;
 const bar=document.createElement('section');bar.id='pwa-bar';bar.className='pwa-bar';bar.setAttribute('aria-label','App installation and connection');document.body.prepend(bar);
 let prompt=null,waiting=null,instructions=false,reload=false;
 const installed=()=>window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 const ios=()=>/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1;
 const draw=()=>{
  const offline=navigator.onLine===false;
  bar.hidden=!offline&&installed()&&!waiting;
  bar.innerHTML=`${offline?`<span role="status">${role==='driver'?'Offline · saved evidence will upload when connected.':'Offline · saved screens are available. Changes need a connection.'}</span>`:'<span>YYC on your home screen</span>'}${!installed()?'<button type="button" data-install>Install app</button>':''}${waiting?'<button type="button" data-update>Update and reload</button>':''}${instructions?`<div class="pwa-help" role="status">${ios()?'In Safari, tap Share, then Add to Home Screen.':'Open your browser menu and choose Install app or Add to Home Screen.'}<button type="button" data-close aria-label="Close installation instructions">Close</button></div>`:''}`;
  bar.querySelector('[data-install]')?.addEventListener('click',async()=>{
   if(!prompt){instructions=!instructions;draw();return}
   const event=prompt;prompt=null;
   try{await event.prompt();await event.userChoice}catch{instructions=true}draw();
  });
  bar.querySelector('[data-close]')?.addEventListener('click',()=>{instructions=false;draw()});
  bar.querySelector('[data-update]')?.addEventListener('click',()=>{reload=true;waiting.postMessage({type:'SKIP_WAITING'})});
 };
 window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();prompt=event;draw()});
 window.addEventListener('appinstalled',()=>{prompt=null;instructions=false;draw()});
 window.addEventListener('online',draw);window.addEventListener('offline',draw);draw();
 if(!('serviceWorker' in navigator)||!window.isSecureContext)return;
 navigator.serviceWorker.addEventListener('controllerchange',()=>{if(reload){reload=false;location.reload()}});
 navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).then(registration=>{
  const check=()=>{if(registration.waiting&&navigator.serviceWorker.controller){waiting=registration.waiting;draw()}};
  check();registration.addEventListener('updatefound',()=>registration.installing?.addEventListener('statechange',check));
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')registration.update().catch(()=>{})});
 }).catch(()=>{});
}
