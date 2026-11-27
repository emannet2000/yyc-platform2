// Driver app: share the phone's real GPS position while the driver has an active job.
// Browsers only give location on https:// (or localhost) and after the driver allows it.
// Note: a web page cannot send location while the phone is locked or the browser is in the background.
import {api} from './api.js';

const SEND_EVERY_MS=10000;   // at most one point every 10 s...
const SEND_IF_MOVED_M=40;    // ...unless the truck moved this far
let retryTimer=null,heartbeat=null,watchId=null,last=null,lastSent=null,sending=false,state='off',detail='';
const subs=new Set();

function set(s,d=''){state=s;detail=d;subs.forEach(f=>f(status()))}
export const status=()=>({state,detail,last,lastSent});
/** Called whenever the sharing status changes. Returns an unsubscribe function. */
export const onChange=f=>(subs.add(f),()=>subs.delete(f));
/** Last known position of this phone, used to stamp photos with where they were taken. */
export const lastFix=()=>last&&Date.now()-last.at<5*60e3?{lat:last.lat,lng:last.lng}:{};

const moved=(a,b)=>{const R=6371e3,r=x=>x*Math.PI/180;
  const h=Math.sin(r(b.lat-a.lat)/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(r(b.lng-a.lng)/2)**2;
  return 2*R*Math.asin(Math.sqrt(h))};

async function maybeSend(force=false){
  if(!last||sending)return;
  if(!force&&lastSent&&Date.now()-lastSent.at<SEND_EVERY_MS&&moved(lastSent,last)<SEND_IF_MOVED_M)return;
  sending=true;
  const p={...last};
  try{
    const r=await api.tracking.report({lat:p.lat,lng:p.lng,accuracy:p.accuracy,speed:p.speed,heading:p.heading});
    if(r.skipped){clearTimeout(retryTimer);retryTimer=setTimeout(()=>maybeSend(true),5000)}  // sent too soon after the last one
    else lastSent={...p,at:Date.now()};
    set('sharing');
  }catch(err){
    if(err.status===409){stop();set('nojob','No active job, so your location is not shared.')}
    else if(err.status===422)set('weak','GPS signal is weak. Waiting for a better fix…');
    else set('offline','Could not reach YYC. Will retry.');
  }finally{sending=false}
}

function onPos(pos,force=false){
  const c=pos.coords;
  last={lat:c.latitude,lng:c.longitude,accuracy:c.accuracy,speed:c.speed,heading:c.heading,at:Date.now()};
  maybeSend(force);
}
function onErr(err){
  if(err.code===1){stop();set('denied','Location is blocked. Allow location for this site in your browser settings.')}
  else set('weak','Looking for GPS signal…');
}
const OPTS={enableHighAccuracy:true,maximumAge:5000,timeout:30000};

/** Start sharing (or, if already sharing, send the current position now, e.g. when a new job starts). */
export function start(){
  if(watchId!=null){if(last)maybeSend(true);return}
  if(!('geolocation' in navigator))return set('unsupported','This browser has no GPS access.');
  if(!window.isSecureContext)return set('insecure','Location needs a secure (https://) address.');
  set('waiting','Waiting for GPS…');
  lockScreenOn();
  watchId=navigator.geolocation.watchPosition(p=>onPos(p),onErr,OPTS);
  // The watch only fires when the phone moves; ask again every 30 s so a parked truck still shows as live.
  heartbeat=setInterval(()=>navigator.geolocation.getCurrentPosition(p=>onPos(p,!lastSent||Date.now()-lastSent.at>25000),()=>{},OPTS),30000);
}

// A locked phone stops sending location from a web page, so keep the screen on while sharing (Wake Lock API).
let wake=null;
export const keepAwake={supported:'wakeLock' in navigator,get on(){return !!wake}};
async function lockScreenOn(){
  if(!keepAwake.supported||wake||document.visibilityState!=='visible'||watchId==null)return;
  try{wake=await navigator.wakeLock.request('screen');wake.addEventListener('release',()=>{wake=null;subs.forEach(f=>f(status()))});subs.forEach(f=>f(status()))}catch{}
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')lockScreenOn()});

export function stop(){
  wake?.release().catch(()=>{});wake=null;
  if(watchId!=null)navigator.geolocation.clearWatch(watchId);
  clearInterval(heartbeat);clearTimeout(retryTimer);watchId=null;heartbeat=null;
  if(state!=='denied')set('off');
}

document.addEventListener('yyc:logout',stop);
