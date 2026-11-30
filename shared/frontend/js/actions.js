// Button and form handlers used by the views' onclick/onsubmit attributes (window.__xxx).
import {enqueue,canQueue,pending,flush,retry,discard,exportWork} from './offline.js';
import {api} from './api.js';
import {req,reqBlob} from './api/client.js';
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
  const [s,quotes,issues,reasons,drivers,photos,messages,advanced]=await Promise.all([
    api.shipments.get(id),api.quotes.forShipment(id),api.issues.forShipment(id),api.issues.reasons(),
    actor.role==='broker'?api.drivers.list(id):[],api.photos.forShipment(id),req(`/shipments/${id}/messages`),req(`/shipments/${id}/advanced`)
  ]);
  // Broker quoting: a suggested price from distance, load and past jobs
  const suggestion=actor.role==='broker'&&(s.allowedActions||[]).some(a=>a==='quote'||a==='requote')
    ?await api.pricing.suggest(id).catch(()=>null):null;
  // AI reassignment suggestions when shipment needs a driver
  let reassign=null;
  if(actor.role==='broker'&&['Ready to assign','Offered'].includes(s.status))
    reassign=await req('/ai/reassign',{method:'POST',body:{shipmentId:id}}).catch(()=>null);
  if(seq!==openSeq)return;
  openId=id;
  overlay().innerHTML=caseView(s,actor,{quotes,issues,reasons,drivers,photos,suggestion,messages,advanced,reassign});
}

/* Live: when someone else changes a delivery this user can see, tell them and refresh the screen —
   unless they are in the middle of typing, so their form isn't wiped. */
let dirtyAt=0,refreshTimer=null;
const touched=e=>{if(e.target.matches?.('input,select,textarea'))dirtyAt=Date.now()};
document.addEventListener('input',touched,true);
document.addEventListener('change',touched,true);
live.on('shipment',ev=>{
  const me=session.state.actor;
  if(!me||ev.actorId===(me.user_id||me.id))return;            // our own actions already refreshed the screen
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
    const {photo:_file,timeWindow,...f}=e?formData(e):{};
    if(timeWindow!==undefined)f.window=timeWindow;
    const photo=e?await photoFromForm(e.target,lastFix()):null;   // proof photo, stamped with where it was taken
    const sig=e?signatureFromForm(e.target):undefined;
    if(sig===null)throw new Error('Ask the receiver to sign in the box first');
    const payload=action==='quote'||action==='requote'
      ?{priceCents:Math.round(Number(f.price)*100),rateCents:Math.round(Number(f.rate)*100),reason:f.reason}
      :{...f,...(photo?{photo}:{}),...(sig?{signature:{dataUrl:sig}}:{})};
    const result=session.state.actor?.role==='driver'&&canQueue(`/shipments/${id}/${action}`)?await enqueue(`/shipments/${id}/${action}`,payload):await api.shipments.action(id,action,payload);
    if(['deliver','confirm-return','fail-delivery'].includes(action))gps.stop();
    if(action==='accept-job'||action==='pickup')gps.start();   // driver: share location from the moment the job is theirs
    toast(result?.queued?'Saved on this device. Waiting to sync.':`${ACTION_LABELS[action]||action}: done`);
    if(action==='decline')openId=null; // the driver can no longer see a declined offer
    await refresh();
  });
};

window.__book=e=>run(e,async()=>{
  // The form field can't be named "window": inside a form's onsubmit it would hide the global window object.
  const {timeWindow,template_name,repeat_days,...f}=formData(e);
  const s=await api.shipments.create({...f,window:timeWindow});
  if(template_name?.trim()){
    const {requested_date,...fields}=f;
    await api.templates.save({name:template_name,fields:{...fields,window:timeWindow},repeat_days:new FormData(e.target).getAll('repeat_days').map(Number)});
  }
  toast(`Request ${s.id} sent. YYC will send a quote.${template_name?.trim()?' Saved for next time.':''}`);
  window.__nav('shipments');
  await openCase(s.id);
});

window.__approve=id=>run(null,async()=>{
  await api.drivers.approve(id);
  toast('Driver approved');
  await refresh();
});
window.__rejectDriver=(id,reason)=>run(null,async()=>{
  if(!reason){reason=window.prompt('Reason for rejection (sent to driver):');if(!reason)return}
  await api.drivers.reject(id,reason);
  toast('Driver notified');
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
window.__resolveError=(id)=>run(null,async()=>{
  await req('/error-alerts/'+id+'/resolve',{method:'POST'});
  toast('Marked resolved.');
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

/** Open a PDF from the API (receipt, pay statement) in a new tab. The tab opens first so pop-up blockers allow it. */
window.__openPdf=path=>{
  const w=window.open('','_blank');
  run(null,async()=>{
    try{
      const url=URL.createObjectURL(await reqBlob(path));
      if(w)w.location.href=url;else location.href=url;
      setTimeout(()=>URL.revokeObjectURL(url),60e3);
    }catch(e){w?.close();throw e.status===409?new Error('The receipt is ready once the delivery is complete'):e}
  });
};

/* Saved and repeat bookings (store app) */
const prefill=(fields,from)=>{sessionStorage.setItem('yyc.prefill',JSON.stringify({...fields,_from:from}));window.__close?.();window.__nav('booking')};
window.__bookAgain=id=>run(null,async()=>{
  const s=await api.shipments.get(id);
  prefill({customer_ref:s.customer_ref,po_number:s.po_number,pickup:s.pickup,destination:s.destination,goods:s.goods,pallets:s.pallets,kg:s.kg,type:s.type,window:s.window,unloading:s.unloading,notes:s.notes,
    receiver_name:s.receiver_name,receiver_phone:s.receiver_phone,receiver_email:s.receiver_email,
    pickup_lat:s.pickup_lat,pickup_lng:s.pickup_lng,dest_lat:s.dest_lat,dest_lng:s.dest_lng,stops:(s.stops||[]).map(x=>x.address)},s.id);
});
window.__useTemplate=id=>run(null,async()=>{
  const t=(await api.templates.list()).find(x=>x.id===id);
  if(t)prefill(t.fields,t.name);
});
window.__saveRepeat=(id,e)=>run(e,async()=>{
  const days=new FormData(e.target).getAll('repeat_days').map(Number);
  const fields=Object.fromEntries([...new FormData(e.target)].filter(([k])=>k!=='repeat_days').map(([k,v])=>[k==='timeWindow'?'window':k,v]));
  await api.templates.update(id,{repeat_days:days,fields});
  toast(days.length?'Repeat days saved. Requests are created 2 days ahead.':'Repeat turned off');
  await mount();
});
window.__deleteTemplate=id=>run(null,async()=>{
  if(!confirm('Delete this saved booking?'))return;
  await api.templates.remove(id);toast('Saved booking deleted');await mount();
});

/* Ratings (store app) */
window.__pickStars=(n,btn)=>{const f=btn.form;f.stars.value=n;f.querySelectorAll('.stars button').forEach((b,i)=>b.classList.toggle('on',i<n))};
window.__rate=(id,e)=>run(e,async()=>{
  const f=formData(e);
  if(!f.stars)throw new Error('Choose 1 to 5 stars');
  await api.shipments.rate(id,{stars:Number(f.stars),comment:f.comment});
  toast('Thanks for rating this delivery');
  await refresh();
});

/* Driver availability */
window.__setWorkDays=e=>run(e,async()=>{
  await api.availability.set({work_days:new FormData(e.target).getAll('work_days').map(Number)});
  toast('Usual working days saved');await mount();
});
window.__toggleDay=(date,next)=>run(null,async()=>{
  await api.availability.set({date,available:next==='reset'?null:next==='on'});
  await mount();
});

/* Driver documents */
const fileToDataUrl=f=>new Promise((ok,bad)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>bad(new Error('Could not read the file'));r.readAsDataURL(f)});
window.__uploadDoc=e=>run(e,async()=>{
  const form=e.target,f=formData(e),file=form.querySelector('input[type=file]').files[0];
  const kinds=await (await import('./api/client.js')).req('/documents/kinds');
  const kind=Object.keys(kinds).find(k=>kinds[k]===f.kind)||f.kind;
  const {compressImage}=await import('./photo.js');
  const dataUrl=file.type==='application/pdf'?await fileToDataUrl(file):await compressImage(file,2000,.85);
  await api.documents.upload({kind,number:f.number,expires_on:f.expires_on,file:{dataUrl}});
  toast('Document uploaded. YYC will verify it.');await mount();
});
window.__viewDoc=id=>run(null,async()=>{
  const w=window.open('','_blank');
  try{const blob=await api.documents.file(id);w.location=URL.createObjectURL(blob)}catch(err){w.close();throw err}
});
window.__verifyDoc=id=>run(null,async()=>{await api.documents.verify(id);toast('Document verified');await mount()});

/* Multi-stop: the driver completes a stop */
window.__completeStop=(id,stopId,e)=>run(e,async()=>{
  const {photo:_f,...f}=formData(e);
  const photo=await photoFromForm(e.target,lastFix());
  if(!photo)throw new Error('Take a photo of the goods left at this stop');
  const result=await enqueue(`/shipments/${id}/stops/${stopId}/complete`,{...f,photo});
  toast(result?.queued?'Stop saved on this device. Waiting to sync.':'Stop completed');await refresh();
});

/* Price suggestion fills the quote form */
window.__useSuggestion=(btn,price,rate)=>{const f=btn.closest('form');f.price.value=price;f.rate.value=rate;window.__margin(f)};

window.__retryNotice=(id,notice)=>run(null,async()=>{await req(`/shipments/${id}/receiver-notices/${notice}/retry`,{method:'POST'});toast('Message queued');await refresh()});
window.__selectTracking=id=>run(null,async()=>{await req('/tracking/select',{method:'POST',body:{shipmentId:id}});gps.start();await refresh()});
window.__settleException=(id,e)=>run(e,async()=>{const f=formData(e);await req(`/shipments/${id}/settle`,{method:'POST',body:{priceCents:Math.round(Number(f.price)*100),rateCents:Math.round(Number(f.rate)*100),reason:f.reason}});toast('Settlement recorded');await refresh()});

window.__flushQueue=()=>run(null,async()=>{await flush();await mount()});
window.__retryQueue=id=>run(null,async()=>{await retry(id);await mount()});
window.__discardQueue=id=>run(null,async()=>{if(confirm('Remove this saved action and its evidence from this device? Export it first if you need to keep a copy.')){await discard(id);await mount()}});
window.__exportQueue=id=>run(null,async()=>{const row=(await pending()).find(x=>x.id===id);if(!row)return;const url=URL.createObjectURL(new Blob([exportWork(row)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='yyc-pending-'+id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000)});

window.__arrive=(id,place)=>run(null,async()=>{const result=await enqueue(`/shipments/${id}/check-in`,{place,...lastFix()});toast(result?.queued?'Arrival saved on this device':'Arrival recorded');await refresh()});

const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
function aiOffline(el,retryFn){el.innerHTML=`<small class="muted">AI unavailable. <button class="textbtn" style="font-size:11px;padding:2px 4px" onclick="(${retryFn.toString()})(this.closest('[id]').id)">Retry</button></small>`}

window.__aiQuote=async(shipmentId,containerId)=>{
  const el=document.getElementById(containerId);if(!el)return;
  el.innerHTML='<small class="muted">Asking AI…</small>';
  try{
    const r=await req('/ai/quote-suggestion',{method:'POST',body:{shipmentId}});
    if(r?.unavailable||!r?.ai){aiOffline(el,id=>window.__aiQuote(shipmentId,id));return}
    const {explanation,confidence,flags}=r.ai;
    const confColor={high:'#2a7a4b',medium:'#c9a24a',low:'#b14932'}[confidence]||'#666';
    el.innerHTML=`<div class="notice" style="margin:4px 0 8px"><b style="color:${confColor}">AI · ${esc(confidence)} confidence</b><br>${esc(explanation)}${flags?.length?`<br><small class="muted">Note: ${flags.map(f=>esc(f)).join(' · ')}</small>`:''}</div>`;
  }catch{aiOffline(el,id=>window.__aiQuote(shipmentId,id))}
};

window.__aiClaimReview=async(claimId,containerId)=>{
  const el=document.getElementById(containerId);if(!el)return;
  el.innerHTML='<small class="muted">Asking AI…</small>';
  try{
    const r=await req('/ai/claim-review',{method:'POST',body:{claimId}});
    if(r?.unavailable||!r?.ai){aiOffline(el,id=>window.__aiClaimReview(claimId,id));return}
    const ai=r.ai;
    el.innerHTML=`<div class="notice" style="margin:4px 0 8px"><b>AI review</b><br>${esc(ai.summary)}${ai.suggestedCents?`<br><span class="tag amber">Suggested approval: $${(ai.suggestedCents/100).toFixed(0)}</span>`:''}</div>`;
  }catch{aiOffline(el,id=>window.__aiClaimReview(claimId,id))}
};

window.__aiDispatch=async(planId,containerId)=>{
  const el=document.getElementById(containerId);if(!el)return;
  el.innerHTML='<small class="muted">Asking AI…</small>';
  try{
    const r=await req('/ai/dispatch-narrative',{method:'POST',body:{planId}});
    if(r?.unavailable||!r?.narrative){aiOffline(el,id=>window.__aiDispatch(planId,id));return}
    el.innerHTML=`<div class="notice" style="margin:8px 0"><b>AI summary</b><br>${esc(r.narrative)}</div>`;
  }catch{aiOffline(el,id=>window.__aiDispatch(planId,id))}
};
