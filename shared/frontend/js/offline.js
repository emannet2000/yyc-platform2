import {optimistic,acknowledged} from './offline-policy.js';
export {optimistic} from './offline-policy.js';
// Durable driver evidence queue. Tokens stay in the session; queued work is scoped to its author.
import {session} from './session.js';
let opening,flushing=false;
const owner=()=>session.state.actor?.user_id||session.state.actor?.id;
const emit=()=>document.dispatchEvent(new Event('yyc:queue'));
function database(){
 if(!globalThis.indexedDB)return Promise.reject(new Error('Offline storage is unavailable. Keep this page open and try again online.'));
 return opening||(opening=new Promise((resolve,reject)=>{const r=indexedDB.open('yyc-driver-work',1);r.onupgradeneeded=()=>{r.result.createObjectStore('queue',{keyPath:'id'});r.result.createObjectStore('cache',{keyPath:'id'})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)}));
}
async function transaction(store,mode,fn){const db=await database();return new Promise((resolve,reject)=>{const tx=db.transaction(store,mode),r=fn(tx.objectStore(store));tx.oncomplete=()=>resolve(r?.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)})}
const all=()=>transaction('queue','readonly',s=>s.getAll());
export async function pending(){const id=owner();return (await all()).filter(x=>x.owner===id).sort((a,b)=>a.created-b.created)}
export const canQueue=path=>/^\/shipments\/[^/]+\/(custody|check-in|pickup|deliver|confirm-return|fail-delivery|stops\/[^/]+\/complete)$/.test(path);
export async function cacheResponse(path,data){if(session.state.actor?.role!=='driver')return;const identity=owner();return transaction('cache','readwrite',s=>s.put({id:identity+':'+path,data,saved:Date.now()}))}
export async function cachedResponse(path){
 const c=await transaction('cache','readonly',s=>s.get(owner()+':'+path));if(c&&!path.startsWith('/shipments/search'))return c.data;
 if(path.startsWith('/shipments/search')){
  const stored=await transaction('cache','readonly',s=>s.get(owner()+':/shipments'));
  if(stored){const f=new URLSearchParams(path.split('?')[1]||''),q=(f.get('q')||'').toLowerCase(),status=f.get('status'),from=f.get('from'),to=f.get('to');
   const rows=optimistic(stored.data,await pending(),Date.now()).filter(s=>(!q||[s.id,s.pickup,s.destination,s.goods,s.customer,s.customer_ref,s.po_number].some(v=>String(v||'').toLowerCase().includes(q)))&&(!status||(status==='open'?!['Delivered','Cancelled','Returned'].includes(s.status):status==='done'?['Delivered','Cancelled','Returned'].includes(s.status):s.status===status))&&(!from||(s.requested_date&&s.requested_date>=from))&&(!to||(s.requested_date&&s.requested_date<=to)));
   const limit=Math.min(200,Math.max(1,Math.trunc(Number(f.get('limit'))||50))),offset=Math.max(0,Math.trunc(Number(f.get('offset'))||0));return {items:rows.slice(offset,offset+limit),total:rows.length,limit,offset};
  }
 }
 if(c)return c.data;
 throw new Error('This screen is not available offline yet. Open it while connected first.');
}
export async function overlay(data){return session.state.actor?.role==='driver'?optimistic(data,await pending(),Date.now()):data}
export async function enqueue(path,body){
 if(session.state.actor?.role!=='driver'||!canQueue(path))throw new Error('This action requires a connection');
 const identity=owner();
 body=structuredClone({...body,observed_at:body.observed_at||new Date().toISOString()});
 const db=await database();
 // Read and insert in one transaction so simultaneous taps cannot bypass deduplication
 // or assign the same ordering timestamp to dependent evidence.
 const row=await new Promise((resolve,reject)=>{
  const tx=db.transaction('queue','readwrite'),queue=tx.objectStore('queue');
  let saved,failure;
  const request=queue.getAll();
  request.onsuccess=()=>{
   if(owner()!==identity||session.state.actor?.role!=='driver'){
    failure=new Error('Your account changed before this action could be saved');tx.abort();return;
   }
   const work=request.result.filter(w=>w.owner===identity);
   if(work.some(w=>w.path===path&&(path.endsWith('/custody')?w.body.code===body.code&&w.body.kind===body.kind:!path.endsWith('/check-in')||w.body.place===body.place))){
    failure=new Error('This action is already saved in your pending queue');tx.abort();return;
   }
   saved={id:crypto.randomUUID(),owner:identity,path,body,created:work.reduce((at,w)=>Math.max(at,w.created+1),Date.now()),status:'pending',error:''};
   queue.put(saved);
  };
  tx.oncomplete=()=>resolve(saved);
  tx.onerror=()=>reject(failure||tx.error);
  tx.onabort=()=>reject(failure||tx.error);
 });
 emit();
 await flush();
 const remaining=(await all()).find(x=>x.id===row.id);
 return remaining?{queued:true,id:row.id}:{queued:false};
}
// Persist the server acknowledgement and remove its queue overlay atomically, under
// the submitting author even when the active login changes while the request runs.
async function acknowledge(row,result){
 const db=await database();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(['cache','queue'],'readwrite'),cache=tx.objectStore('cache');
  let failure;
  const request=cache.getAll();
  request.onsuccess=()=>{
   try{
    const prefix=row.owner+':',shipment=row.path.split('/')[2];
    for(const entry of request.result.filter(c=>c.id.startsWith(prefix))){
     const path=entry.id.slice(prefix.length),data=acknowledged(path,entry.data,row,result);
     if(data!==entry.data)cache.put({...entry,data,saved:Date.now()});
    }
    if(row.path.endsWith('/custody'))cache.put({id:prefix+'/shipments/'+shipment+'/manifest',data:result,saved:Date.now()});
    tx.objectStore('queue').delete(row.id);
   }catch(e){failure=e;tx.abort()}
  };
  tx.oncomplete=()=>resolve();tx.onerror=()=>reject(failure||tx.error);tx.onabort=()=>reject(failure||tx.error);
 });
}
export async function flush(){
 if(flushing||!session.state.token||session.state.actor?.role!=='driver'||navigator.onLine===false)return;
 flushing=true;const login=session.state;
 try{
  for(const row of await pending()){
   if(session.state!==login)break;
   if(row.status==='blocked')continue;
   // Preserve per-shipment ordering, including dependencies on an earlier blocked submission.
   const current=await pending();
   if(session.state!==login)break;
   if(!current.some(w=>w.id===row.id)||current.some(w=>w.created<row.created&&w.path.split('/')[2]===row.path.split('/')[2]))continue;
   try{
    const res=await fetch('/api'+row.path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+login.token,'Idempotency-Key':row.id},body:JSON.stringify(row.body)});
    if(!res.ok){const data=await res.json().catch(()=>({}));const error=new Error(data.error||'Could not sync');error.status=res.status;throw error}
    const result=await res.json();
    await acknowledge(row,result);emit();
   }catch(e){
    row.error=e.message;row.status=e.status>=400&&e.status<500&&e.status!==401&&e.status!==408&&e.status!==429?'blocked':'pending';
    // Removing evidence while a request is in flight must not be undone by its failure.
    await transaction('queue','readwrite',s=>{const r=s.get(row.id);r.onsuccess=()=>{if(r.result)s.put(row)};return r});emit();
    if(!e.status||e.status===401||e.status===408||e.status===429||e.status>=500)break;
   }
  }
 }finally{flushing=false}
}
export async function retry(id){const row=(await pending()).find(x=>x.id===id);if(!row)return;row.status='pending';row.error='';await transaction('queue','readwrite',s=>s.put(row));return flush()}
export async function discard(id){const row=(await pending()).find(x=>x.id===id);if(row)await transaction('queue','readwrite',s=>s.delete(row.id));emit()}
export function exportWork(row){return JSON.stringify(row,null,2)}
if(typeof window.addEventListener==='function'){window.addEventListener('online',()=>flush().catch(()=>{}));setInterval(()=>flush().catch(()=>{}),30000)}
session.subscribe(()=>flush().catch(()=>{}));
