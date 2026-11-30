import {evidenceOptions} from './advanced-views.js';
import {enqueue} from './offline.js';
import {req,reqBlob} from './api/client.js';
import {toast} from './ui/toast.js';
window.__advanced=async e=>{
 e.preventDefault();const form=e.target,button=e.submitter||form.querySelector('button');if(button)button.disabled=true;
 try{const fd=new FormData(form),body=Object.fromEntries(fd);for(const k of ['scopes','excluded_driver_ids','photo_ids'])if(form.querySelector('[name="'+k+'"][type=checkbox]'))body[k]=fd.getAll(k);for(const k of ['claimed','approved','hourly_cost'])if(body[k+'_amount']!==undefined){body[k+'_cents']=Math.round(Number(body[k+'_amount'])*100);delete body[k+'_amount']}for(const [k,v] of Object.entries(body)){
  if(['passed','blocking','private','active','rotate'].includes(k))body[k]=v==='true';
  if(['scopes','excluded_driver_ids','photo_ids'].includes(k))body[k]=Array.isArray(v)?v:v.split(/[\s,]+/).filter(Boolean);
 }if(form.dataset.api.endsWith('/custody'))body.code=body.code.trim().replace(/^\]C1/,'').replace(/^\(00\)/,'').replace(/^00(?=\d{18}$)/,'');const result=form.dataset.api.endsWith('/custody')?await enqueue(form.dataset.api,body):await req(form.dataset.api,{method:'POST',body});
 if(result.url&&form.dataset.oauth){location.assign(result.url);return}
 if(result.token||result.secret){const dialog=document.createElement('dialog'),p=document.createElement('p'),pre=document.createElement('pre'),close=document.createElement('button');p.textContent='Copy this credential now. It will not be shown again.';pre.textContent=result.token||result.secret;pre.style.cssText='white-space:pre-wrap;word-break:break-all;user-select:all';close.textContent='I have saved it';close.onclick=()=>dialog.remove();dialog.append(p,pre,close);document.body.append(dialog);dialog.showModal()}
 if(form.dataset.plan&&result.id)sessionStorage.setItem('yyc.plan',result.id);
 toast(result.queued?'Scan saved in pending uploads':'Saved');if(form.dataset.shipment)await window.__open(form.dataset.shipment);else await window.__mount();
 }catch(err){toast(err.message)}finally{if(button)button.disabled=false}
};
window.__planSelect=id=>{sessionStorage.setItem('yyc.plan',id);window.__mount()};
window.__integrationStore=id=>{sessionStorage.setItem('yyc.integration.store',id);window.__mount()};
window.__cargoLabel=async(id,unit)=>{try{const blob=await reqBlob('/shipments/'+id+'/units/'+unit+'/label.svg'),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='cargo-label.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}catch(e){toast(e.message)}};
window.__scanCamera=async button=>{
 if(!('BarcodeDetector' in window)){toast('Camera barcode detection is unavailable here. Use a scanner or enter the code.');return}
 let stream;const dialog=document.createElement('dialog'),video=document.createElement('video'),close=document.createElement('button');close.textContent='Close scanner';dialog.append(video,close);document.body.append(dialog);video.style.maxWidth='100%';video.muted=true;video.playsInline=true;
 try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});video.srcObject=stream;dialog.showModal();await video.play();const detector=new BarcodeDetector({formats:['code_128']});close.onclick=()=>dialog.close();while(dialog.open){const codes=await detector.detect(video);if(codes.length){button.form.elements.code.value=codes[0].rawValue;dialog.close();break}await new Promise(r=>setTimeout(r,200))}}catch(e){toast(e.message)}finally{stream?.getTracks().forEach(t=>t.stop());dialog.remove()}
};

window.__claimPhotos=async el=>{const box=el.form.querySelector('[data-claim-evidence]');if(!box)return;box.textContent='Loading evidence…';try{box.innerHTML=el.value?evidenceOptions(await req('/claims/options/'+encodeURIComponent(el.value))):''}catch(e){box.textContent=e.message}};
