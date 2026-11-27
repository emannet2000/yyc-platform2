// Button and form handlers used by the views' onclick/onsubmit attributes (window.__xxx).
import {api} from './api.js';
import {session} from './session.js';
import {mount} from './app.js';
import {toast} from './ui/toast.js';
import {caseView,NEEDS_INPUT,ACTION_LABELS} from './case.js';
import {photoFromForm} from './photo.js';
import {signatureFromForm} from './ui/signature.js';
import {lastFix} from './gps.js';
import * as gps from './gps.js';
import * as live from './live.js';

let openId=null;
const overlay=()=>document.querySelector('#overlay');
const formData=e=>Object.fromEntries(new FormData(e.target));

/** Run an API call, show its error as a toast, and keep the button from being double-clicked. */
async function run(e,fn){
  e?.preventDefault?.();
  const btn=e?.submitter||e?.target?.querySelector?.('button:not([type=button])');
  if(btn)btn.disabled=true;
  try{return await fn()}
  catch(err){toast(err.message||'Something went wrong')}
  finally{if(btn)btn.disabled=false;dirtyAt=0}
}

/** Re-render the current page, and the open shipment drawer if there is one. */
async function refresh(){
  await mount();
  if(openId)await openCase(openId);
}

let openSeq=0;   // only the latest open request may draw the drawer (a slow older one must not replace it)
async function openCase(id){
  const seq=++openSeq;
  const actor=session.state.actor;
  const [s,quotes,issues,reasons,drivers,photos]=await Promise.all([
    api.shipments.get(id),api.quotes.forShipment(id),api.issues.forShipment(id),api.issues.reasons(),
    actor.role==='broker'?api.drivers.list(id):[],api.photos.forShipment(id)
  ]);
  if(seq!==openSeq)return;
  openId=id;
  overlay().innerHTML=caseView(s,actor,{quotes,issues,reasons,drivers,photos});
}

/* Live: when someone else changes a delivery this user can see, tell them and refresh the screen —
   unless they are in the middle of typing, so their form isn't wiped. */
let dirtyAt=0,refreshTimer=null;
const touched=e=>{if(e.target.matches?.('input,select,textarea'))dirtyAt=Date.now()};
document.addEventListener('input',touched,true);
document.addEventListener('change',touched,true);
live.on('shipment',ev=>{
  const me=session.state.actor;
  if(!me||ev.actorId===me.id)return;            // our own actions already refreshed the screen
  // (the bell's notification shows the message; here we only refresh what's on screen)
  const busy=()=>Date.now()-dirtyAt<60000||document.activeElement?.matches?.('input,select,textarea');
  if(busy())return;
  clearTimeout(refreshTimer);
  refreshTimer=setTimeout(()=>{if(!busy())refresh().catch(()=>{})},700);   // check again: they may have started typing
});

window.__open=id=>run(null,()=>openCase(id));
window.__close=()=>{openSeq++;openId=null;overlay().innerHTML=''};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&openId)window.__close()});

window.__act=(id,action,e)=>{
  if(NEEDS_INPUT.includes(action)&&!e)return window.__open(id); // needs details: show the form in the drawer
  return run(e,async()=>{
    const {photo:_file,...f}=e?formData(e):{};
    const photo=e?await photoFromForm(e.target,lastFix()):null;   // proof photo, stamped with where it was taken
    const sig=e?signatureFromForm(e.target):undefined;
    if(sig===null)throw new Error('Ask the receiver to sign in the box first');
    const payload=action==='quote'||action==='requote'
      ?{priceCents:Math.round(Number(f.price)*100),rateCents:Math.round(Number(f.rate)*100),reason:f.reason}
      :{...f,...(photo?{photo}:{}),...(sig?{signature:{dataUrl:sig}}:{})};
    await api.shipments.action(id,action,payload);
    toast(`${ACTION_LABELS[action]||action}: done`);
    if(action==='decline')openId=null; // the driver can no longer see a declined offer
    await refresh();
  });
};

window.__book=e=>run(e,async()=>{
  // The form field can't be named "window": inside a form's onsubmit it would hide the global window object.
  const {timeWindow,...f}=formData(e);
  const s=await api.shipments.create({...f,window:timeWindow});
  toast(`Request ${s.id} sent. YYC will send a quote.`);
  window.__nav('shipments');
  await openCase(s.id);
});

window.__approve=id=>run(null,async()=>{
  await api.drivers.approve(id);
  toast('Driver approved');
  await refresh();
});

window.__saveProfile=e=>run(e,async()=>{
  const {name,email,phone}=formData(e);
  const actor=await api.auth.updateMe({name,email,phone});
  session.set(actor,session.state.token);
  toast('Profile saved');
  await refresh();
});

window.__reportIssue=(shipmentId,e)=>run(e,async()=>{
  const {photo:_file,...f}=formData(e);
  const photo=await photoFromForm(e.target,lastFix());
  await api.issues.report(shipmentId,{...f,...(photo?{photo}:{})});
  toast('Problem reported to YYC');
  await refresh();
});

window.__resolveIssue=(issueId,shipmentId,e)=>run(e,async()=>{
  await api.issues.resolve(issueId,formData(e));
  toast('Issue resolved');
  if(shipmentId&&!openId)return mount();
  await refresh();
});

window.__addPhoto=(shipmentId,e)=>run(e,async()=>{
  const {caption:note}=formData(e);
  const photo=await photoFromForm(e.target,lastFix());
  if(!photo)throw new Error('Choose or take a photo first');
  await api.photos.add(shipmentId,{...photo,note});
  toast('Photo added');
  await refresh();
});

/** Broker demo: move the driver one step along the route (for trying the live map without a phone). */
window.__simulate=(shipmentId,e)=>run(e,async()=>{
  const r=await api.demo.advance(shipmentId);
  toast(`Driver moved (step ${r.step} of ${r.of})`);
});

/** Driver app: start or stop sharing the phone's location. */
window.__gps=on=>on?gps.start():gps.stop();

window.__changePassword=e=>run(e,async()=>{
  const {current,next}=formData(e);
  const {token,actor}=await api.auth.changePassword({current,next});
  session.set(actor,token);    // this device stays signed in with a fresh token
  e.target.reset();
  toast('Password changed. Other devices are signed out.');
});

window.__addBroker=e=>run(e,async()=>{
  const f=formData(e);
  await api.team.add(f);
  toast(`${f.email} added. Give them the password; they should change it after signing in.`);
  await refresh();
});
window.__setBrokerActive=(id,on)=>run(null,async()=>{
  await (on?api.team.enable(id):api.team.disable(id));
  toast(on?'Account enabled':'Account disabled. They are signed out.');
  await refresh();
});

/** Copy the public tracking link (for the person receiving the goods). */
window.__copyLink=(url)=>run(null,async()=>{
  try{await navigator.clipboard.writeText(url);toast('Tracking link copied. Send it to whoever receives the goods.')}
  catch{prompt('Copy this tracking link:',url)}
});
window.__saveNotify=e=>run(e,async()=>{
  const f=new FormData(e.target);
  await api.notifications.preferences({notify_email:f.has('notify_email'),notify_sms:f.has('notify_sms')});
  if(f.get('phone')!=null)await api.auth.updateMe({phone:f.get('phone')});
  const actor=await api.auth.me();session.set(actor,session.state.token);
  toast('Notification settings saved');
});
import './money-ui.js';
window.__checkAlerts=()=>run(null,async()=>{const r=await api.alerts.check();toast(`${r.open.length} open alert(s)`);await mount()});
