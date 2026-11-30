import {req,reqBlob} from './api/client.js';
import {toast} from './ui/toast.js';
async function submit(e,fn){e.preventDefault();const b=e.submitter||e.target.querySelector('button:not([type=button])');if(b)b.disabled=true;try{await fn(Object.fromEntries(new FormData(e.target)),e.target);await window.__mount()}catch(err){toast(err.message)}finally{if(b)b.disabled=false}}
window.__attentionAssign=(key,e)=>submit(e,f=>req('/attention/assign',{method:'POST',body:{key,...f}}));
window.__rateAgreement=e=>submit(e,f=>{for(const k of ['base','per_km','per_pallet','per_stop','minimum','waiting_per_min','liftgate','redelivery','return']){f[k+'_cents']=Math.round(Number(f[k])*100);delete f[k]}return req('/rate-agreements',{method:'POST',body:f})});
window.__customerInvite=e=>submit(e,f=>req('/customer-team/invite',{method:'POST',body:f}).then(()=>toast('Invitation queued')));
window.__memberAccess=(id,e)=>submit(e,f=>req('/customer-team/'+id,{method:'POST',body:{permission:f.permission,active:f.active==='1'}}));
window.__location=e=>submit(e,f=>req('/locations',{method:'POST',body:f}));
window.__deleteLocation=async id=>{if(!confirm('Delete this location?'))return;try{await req('/locations/'+id+'/delete',{method:'POST'});window.__mount()}catch(e){toast(e.message)}};
window.__saveTrip=e=>submit(e,f=>req('/trips',{method:'POST',body:{...f,shipment_ids:f.shipment_ids.split(/[\s,]+/).filter(Boolean)}}));
window.__viewTrip=async id=>{try{sessionStorage.setItem('yyc.trip',id);window.__nav('trips');await window.__mount()}catch(e){toast(e.message)}};
window.__checkout=async id=>{const w=window.open('','_blank');try{const r=await req('/invoices/'+id+'/checkout',{method:'POST'});if(w)w.location.href=r.url;else location.href=r.url}catch(e){w?.close();toast(e.message)}};
window.__remindInvoices=async()=>{try{const r=await req('/invoice-reminders',{method:'POST'});toast(r.queued+' reminders queued')}catch(e){toast(e.message)}};
window.__reconcile=(id,e)=>submit(e,f=>req('/payment-events/'+id+'/reconcile',{method:'POST',body:f}));
window.__assistReset=async id=>{try{await req('/accounts/'+id+'/reset',{method:'POST'});toast('Password reset email queued')}catch(e){toast(e.message)}};
window.__postMessage=(id,e)=>submit(e,async(f,form)=>{const file=form.querySelector('input[type=file]')?.files[0];let attachment;if(file){const {compressImage}=await import('./photo.js');attachment={dataUrl:await compressImage(file,1800,.8)}}await req('/shipments/'+id+'/messages',{method:'POST',body:{body:f.body,attachment}});form.reset();toast('Message posted');await window.__open(id)});
window.__readMessages=async(id,last)=>{try{await req('/shipments/'+id+'/messages/read',{method:'POST',body:{last_row:last}});await window.__open(id)}catch(e){toast(e.message)}};
window.__useLocation=(id,kind)=>{req('/locations').then(rows=>{const l=rows.find(x=>x.id===id),form=document.querySelector('form[onsubmit*="__book"]');if(!l||!form)return;form.elements[kind].value=l.address;form.elements[kind].dispatchEvent(new Event('change',{bubbles:true}));if(kind==='destination'){form.elements.receiver_name.value=l.contact||'';form.elements.receiver_phone.value=l.phone||''}}).catch(e=>toast(e.message))};

window.__newShipmentFollowup=id=>{sessionStorage.setItem('yyc.followup.shipment',id);window.__close();window.__nav('followups')};
