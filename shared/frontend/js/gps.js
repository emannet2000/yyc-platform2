// Driver app: share the phone's real GPS position while the driver has an active job.
// Browsers only give location on https:// (or localhost) and after the driver allows it.
// Note: a web page cannot send location while the phone is locked or the browser is in the background.
// Inside the YYC Driver phone app (mobile/driver, a Capacitor wrapper around this page), the native
// background-location plugin is used instead, so tracking continues with the screen off.
import {api} from './api.js';

/** The native plugin when running in the phone app, otherwise null (normal browser). */
const nativeGeo=(()=>{
  const C=globalThis.Capacitor;
  try{return C?.isNativePlatform?.()&&C.isPluginAvailable?.('BackgroundGeolocation')?C.registerPlugin('BackgroundGeolocation'):null}catch{return null}
})();
export const native=!!nativeGeo;
let nativeWatch=null,nativeStarting=false,generation=0;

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
  const p={...last},run=generation;
  try{
    const r=await api.tracking.report({lat:p.lat,lng:p.lng,accuracy:p.accuracy,speed:p.speed,heading:p.heading});
    if(run!==generation)return;
    if(r.skipped){clearTimeout(retryTimer);retryTimer=setTimeout(()=>maybeSend(true),5000)}  // sent too soon after the last one
    else lastSent={...p,at:Date.now()};
    set('sharing');
  }catch(err){
    if(run!==generation)return;
    if(err.status===409){stop();set('nojob','No active job, so your location is not shared.')}
    else if(err.status===422)set('weak','GPS signal is weak. Waiting for a better fix…');
    else set('offline','Could not reach YYC. Will retry.');
  }finally{if(run===generation)sending=false}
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

/** Native app: background location with a persistent notification, so the OS keeps it running. */
async function startNative(){
  const run=generation;nativeStarting=true;
  set('waiting','Waiting for GPS…');
  try{
    const id=await nativeGeo.addWatcher({backgroundTitle:'YYC Driver is sharing your location',
      backgroundMessage:'Only while you have an active delivery. Open the app to stop.',
      requestPermissions:true,stale:false,distanceFilter:SEND_IF_MOVED_M},
    (loc,err)=>{
      if(run!==generation)return;
      if(err){
        if(err.code==='NOT_AUTHORIZED'){stop();set('denied','Location is blocked. Allow "Always" location for YYC Driver in your phone settings.')}
        else set('weak','Looking for GPS signal…');
        return;
      }
      onPos({coords:{latitude:loc.latitude,longitude:loc.longitude,accuracy:loc.accuracy,speed:loc.speed,heading:loc.bearing}});
    });
    if(run!==generation){await nativeGeo.removeWatcher({id}).catch(()=>{});return}
    nativeWatch=id;
    // The plugin only reports movement; resend the last fix every 30 s so a parked truck still shows as live.
    heartbeat=setInterval(()=>{if(last&&(!lastSent||Date.now()-lastSent.at>25000))maybeSend(true)},30000);
  }catch(e){if(run===generation){nativeWatch=null;set('unsupported','Could not start background location: '+(e.message||e))}}
  finally{if(run===generation)nativeStarting=false}
}
function stopNative(){
  if(nativeWatch!=null)nativeGeo.removeWatcher({id:nativeWatch}).catch(()=>{});
  nativeWatch=null;
}

/** Start sharing (or, if already sharing, send the current position now, e.g. when a new job starts). */
export function start(){
  if(nativeStarting)return;
  if(watchId!=null||nativeWatch!=null){if(last)maybeSend(true);return}
  generation++;
  if(nativeGeo)return void startNative();
  if(!('geolocation' in navigator))return set('unsupported','This browser has no GPS access.');
  if(!window.isSecureContext)return set('insecure','Location needs a secure (https://) address.');
  set('waiting','Waiting for GPS…');
  const run=generation;
  watchId=navigator.geolocation.watchPosition(p=>{if(run===generation)onPos(p)},e=>{if(run===generation)onErr(e)},OPTS);
  lockScreenOn();
  // The watch only fires when the phone moves; ask again every 30 s so a parked truck still shows as live.
  heartbeat=setInterval(()=>navigator.geolocation.getCurrentPosition(p=>{if(run===generation)onPos(p,!lastSent||Date.now()-lastSent.at>25000)},()=>{},OPTS),30000);
}

// A locked phone stops sending location from a web page, so keep the screen on while sharing (Wake Lock API).
// Not needed in the phone app, which keeps sending in the background.
let wake=null;
export const keepAwake={supported:'wakeLock' in navigator&&!nativeGeo,background:!!nativeGeo,get on(){return !!wake}};
async function lockScreenOn(){
  if(!keepAwake.supported||wake||document.visibilityState!=='visible'||watchId==null)return;
  const run=generation;
  try{const lock=await navigator.wakeLock.request('screen');
    if(run!==generation||watchId==null){await lock.release().catch(()=>{});return}
    wake=lock;lock.addEventListener('release',()=>{if(wake===lock)wake=null;subs.forEach(f=>f(status()))});subs.forEach(f=>f(status()))
  }catch{}
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')lockScreenOn()});

export function stop(){
  generation++;nativeStarting=false;sending=false;last=null;lastSent=null;
  wake?.release().catch(()=>{});wake=null;
  if(watchId!=null)navigator.geolocation.clearWatch(watchId);
  stopNative();
  clearInterval(heartbeat);clearTimeout(retryTimer);watchId=null;heartbeat=null;
  if(state!=='denied')set('off');
}

document.addEventListener('yyc:logout',stop);
