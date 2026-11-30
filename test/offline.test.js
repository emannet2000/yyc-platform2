import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
globalThis.indexedDB=indexedDB;
globalThis.window={};
globalThis.document=new EventTarget();
Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
const storage=new Map();globalThis.sessionStorage={setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)||null,removeItem:k=>storage.delete(k)};
const {session}=await import('../shared/frontend/js/session.js');
const offline=await import('../shared/frontend/js/offline.js');
const set=(id)=>session.set({id,role:'driver'},'token-'+id);
const photo={dataUrl:'data:image/png;base64,'+'A'.repeat(5000)};

test('offline evidence is durable and retries use the original request identifier after a lost acknowledgement',async()=>{
 set('offline-driver');navigator.onLine=false;
 await offline.cacheResponse('/shipments',[{id:'YYC-1',status:'Assigned'}]);
 const queued=await offline.enqueue('/shipments/YYC-1/pickup',{photo});assert.equal(queued.queued,true);
 const rows=await offline.pending();assert.equal(rows.length,1);assert.equal(rows[0].body.photo.dataUrl,photo.dataUrl);
 const view=await offline.overlay(await offline.cachedResponse('/shipments'));assert.equal(view[0].status,'In transit');
 let calls=0,committed=new Map(),seen=[];
 globalThis.fetch=async(url,options)=>{calls++;const key=options.headers['Idempotency-Key'];seen.push(key);if(!committed.has(key))committed.set(key,{id:'YYC-1',status:'In transit',allowedActions:['deliver']});if(calls===1)throw new TypeError('Connection lost after server committed');return new Response(JSON.stringify(committed.get(key)),{status:200})};
 navigator.onLine=true;await offline.flush();assert.equal((await offline.pending()).length,1);
 await offline.flush();assert.equal((await offline.pending()).length,0);assert.equal(committed.size,1);assert.equal(seen[0],seen[1]);assert.equal((await offline.cachedResponse('/shipments'))[0].status,'In transit');
});

test('pending work is isolated by driver and survives sign-out without submitting under another account',async()=>{
 navigator.onLine=false;set('driver-a');await offline.enqueue('/shipments/YYC-A/deliver',{photo,signature:photo,recipient:'Sam',pod:'Delivered'});
 session.clear();set('driver-b');assert.equal((await offline.pending()).length,0);
 let calls=0;globalThis.fetch=async()=>{calls++;return new Response('{}')};navigator.onLine=true;await offline.flush();assert.equal(calls,0);
 navigator.onLine=false;set('driver-a');const rows=await offline.pending();assert.equal(rows.length,1);assert.ok(offline.exportWork(rows[0]).includes('signature'));await offline.discard(rows[0].id);
});

test('conflicts retain evidence and block dependent actions until reviewed',async()=>{
 navigator.onLine=false;set('blocked-driver');await offline.enqueue('/shipments/YYC-B/pickup',{photo});await offline.enqueue('/shipments/YYC-B/deliver',{photo,signature:photo,recipient:'Sam',pod:'Done'});
 let calls=[];globalThis.fetch=async(url)=>{calls.push(url);return new Response(JSON.stringify({error:'Reassigned by broker'}),{status:409})};navigator.onLine=true;await offline.flush();
 let rows=await offline.pending();assert.equal(rows[0].status,'blocked');assert.equal(rows[0].body.photo.dataUrl,photo.dataUrl);assert.equal(calls.length,1);
 globalThis.fetch=async(url)=>new Response(JSON.stringify({id:'YYC-B',status:url.endsWith('/pickup')?'In transit':'Delivered'}));
 await offline.retry(rows[0].id);await offline.flush();assert.equal((await offline.pending()).length,0);
});

test('expired sessions preserve the queue and stop sending further evidence',async()=>{
 navigator.onLine=false;set('expired-driver');await offline.enqueue('/shipments/YYC-E/pickup',{photo});
 globalThis.fetch=async()=>new Response(JSON.stringify({error:'Please log in again'}),{status:401});navigator.onLine=true;await offline.flush();const rows=await offline.pending();assert.equal(rows.length,1);assert.equal(rows[0].status,'pending');assert.match(rows[0].error,/log in/);
 navigator.onLine=false;await offline.discard(rows[0].id);session.clear();
});


test('multiple offline arrival places preserve order and observed times with a dependent pickup',async()=>{
 navigator.onLine=false;set('arrival-driver');
 await offline.enqueue('/shipments/YYC-C/check-in',{place:'pickup'});await offline.enqueue('/shipments/YYC-C/pickup',{photo});await offline.enqueue('/shipments/YYC-C/check-in',{place:'destination'});
 const rows=await offline.pending();assert.equal(rows.length,3);assert.ok(rows.every(r=>r.body.observed_at));
 const snapshot=offline.optimistic({id:'YYC-C',checkins:[],status:'Assigned'},rows,Date.now());assert.equal(snapshot.checkins.length,2);assert.ok(snapshot.checkins[0].departed_at);assert.equal(snapshot.checkins[1].departed_at,null);
 const seen=[];globalThis.fetch=async(url,opts)=>{seen.push([url,JSON.parse(opts.body).place]);return new Response(JSON.stringify(url.endsWith('/check-in')?[]:{id:'YYC-C',status:'In transit'}))};navigator.onLine=true;await offline.flush();assert.equal((await offline.pending()).length,0);assert.deepEqual(seen.map(x=>x[1]),['pickup',undefined,'destination']);
 navigator.onLine=false;session.clear();
});


test('download failures preserve actionable API error messages',async()=>{
 const {reqBlob}=await import('../shared/frontend/js/api/client.js');
 globalThis.fetch=async()=>new Response(JSON.stringify({error:'Narrow the filters before exporting'}),{status:400,statusText:'Bad Request'});
 await assert.rejects(()=>reqBlob('/shipments.csv'),e=>e.status===400&&e.message==='Narrow the filters before exporting');
});

test('concurrent duplicate submissions save evidence exactly once',async()=>{
 navigator.onLine=false;set('concurrent-driver');
 try{
  const results=await Promise.allSettled(Array.from({length:20},()=>offline.enqueue('/shipments/YYC-RACE/deliver',{recipient:'Sam',photo})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  for(const r of results.filter(r=>r.status==='rejected'))assert.match(r.reason.message,/already saved/);
  const rows=await offline.pending();assert.equal(rows.length,1);assert.equal(rows[0].body.recipient,'Sam');
 }finally{for(const r of await offline.pending())await offline.discard(r.id);session.clear()}
});

test('generated concurrent queues preserve uniqueness, strict order, and per-shipment replay dependencies',async()=>{
 navigator.onLine=false;set('generated-driver');
 let seed=0x52a17;
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed};
 try{
  for(let trial=0;trial<12;trial++){
   const count=2+random()%10;
   const paths=Array.from({length:count},(_,i)=>`/shipments/PROP-${trial}-${i}/pickup`);
   const attempts=paths.flatMap(path=>Array.from({length:1+random()%5},()=>path));
   // Deterministic Fisher-Yates shuffle exercises different duplicate interleavings.
   for(let i=attempts.length-1;i>0;i--){const j=random()%(i+1);[attempts[i],attempts[j]]=[attempts[j],attempts[i]]}
   const results=await Promise.allSettled(attempts.map(path=>offline.enqueue(path,{photo})));
   assert.equal(results.filter(r=>r.status==='fulfilled').length,count,`trial ${trial}`);
   const rows=await offline.pending();assert.equal(rows.length,count);
   assert.equal(new Set(rows.map(r=>r.path)).size,count);
   assert.ok(rows.every((r,i)=>i===0||r.created>rows[i-1].created));
   await Promise.all(paths.map(path=>offline.enqueue(path.replace('/pickup','/deliver'),{photo,recipient:'Sam'})));
   const seen=[];
   globalThis.fetch=async url=>{seen.push(url);return new Response(JSON.stringify({id:url.split('/')[3],status:url.endsWith('/pickup')?'In transit':'Delivered'}))};
   navigator.onLine=true;await offline.flush();navigator.onLine=false;
   assert.equal((await offline.pending()).length,0);
   for(const path of paths)assert.ok(seen.indexOf('/api'+path)<seen.indexOf('/api'+path.replace('/pickup','/deliver')));
  }
 }finally{navigator.onLine=false;for(const r of await offline.pending())await offline.discard(r.id);session.clear()}
});

test('switching accounts during enqueue cannot save evidence under the next driver',async()=>{
 navigator.onLine=false;set('enqueue-author');
 const save=offline.enqueue('/shipments/YYC-SWITCH/pickup',{photo});
 set('enqueue-other');
 await assert.rejects(save,/account changed/);
 assert.equal((await offline.pending()).length,0);
 set('enqueue-author');assert.equal((await offline.pending()).length,0);session.clear();
});

test('timeouts and rate limits retain retryable evidence and pause the sync batch',async()=>{
 for(const status of [408,429]){
  navigator.onLine=false;set('transient-'+status);
  try{
   await offline.enqueue('/shipments/TRANSIENT-A/pickup',{photo});
   await offline.enqueue('/shipments/TRANSIENT-B/pickup',{photo});
   let calls=0;
   globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({error:'Try again later'}),{status})};
   navigator.onLine=true;await offline.flush();navigator.onLine=false;
   const rows=await offline.pending();assert.equal(calls,1);
   assert.equal(rows.length,2);assert.ok(rows.every(r=>r.status==='pending'));
   assert.equal(rows[0].error,'Try again later');
   globalThis.fetch=async()=>new Response('{}');
   navigator.onLine=true;await offline.flush();navigator.onLine=false;
   assert.equal((await offline.pending()).length,0);
  }finally{navigator.onLine=false;for(const r of await offline.pending())await offline.discard(r.id);session.clear()}
 }
});

test('a response arriving after an account switch is never shown or cached for the next driver',async()=>{
 const {req}=await import('../shared/frontend/js/api/client.js');
 navigator.onLine=false;set('request-author');
 let respond;
 globalThis.fetch=()=>new Promise(resolve=>{respond=resolve});
 const request=req('/shipments');
 set('request-other');
 respond(new Response(JSON.stringify([{id:'PRIVATE-A',status:'Assigned'}])));
 await assert.rejects(request,/account changed/);
 await assert.rejects(()=>offline.cachedResponse('/shipments'),/not available offline/);
 session.clear();
});

test('a failed request from a previous login cannot fall back to the next driver cache',async()=>{
 const {req}=await import('../shared/frontend/js/api/client.js');
 navigator.onLine=false;set('fallback-other');
 await offline.cacheResponse('/shipments',[{id:'PRIVATE-B'}]);
 set('fallback-author');
 let fail;
 globalThis.fetch=()=>new Promise((resolve,reject)=>{fail=reject});
 const request=req('/shipments');
 set('fallback-other');fail(new TypeError('Connection lost'));
 await assert.rejects(request,/account changed/);session.clear();
});

test('cache writes retain their original owner across asynchronous storage waits',async()=>{
 navigator.onLine=false;set('cache-author');
 const save=offline.cacheResponse('/shipments/CACHE-PRIVATE',{id:'CACHE-PRIVATE'});
 set('cache-other');await save;
 await assert.rejects(()=>offline.cachedResponse('/shipments/CACHE-PRIVATE'),/not available offline/);
 set('cache-author');assert.equal((await offline.cachedResponse('/shipments/CACHE-PRIVATE')).id,'CACHE-PRIVATE');session.clear();
});

test('account changes during JSON decoding cannot expose the previous account response',async()=>{
 const {req}=await import('../shared/frontend/js/api/client.js');
 navigator.onLine=false;set('decoding-author');
 let decode;
 globalThis.fetch=async()=>({ok:true,json:()=>new Promise(resolve=>{decode=resolve})});
 const request=req('/shipments');
 // Let fetch resolve and JSON decoding begin.
 await Promise.resolve();
 assert.equal(typeof decode,'function');
 set('decoding-other');decode([{id:'PRIVATE-JSON'}]);
 await assert.rejects(request,/account changed/);session.clear();
});

test('downloads cannot expose a previous account file after switching during body transfer',async()=>{
 const {reqBlob}=await import('../shared/frontend/js/api/client.js');
 navigator.onLine=false;set('download-author');
 let finish;
 globalThis.fetch=async()=>({ok:true,blob:()=>new Promise(resolve=>{finish=resolve})});
 const request=reqBlob('/shipments/PRIVATE/photos/1');
 await Promise.resolve();assert.equal(typeof finish,'function');
 set('download-other');finish(new Blob(['private evidence']));
 await assert.rejects(request,/account changed/);session.clear();
});

test('discarding evidence while its request fails does not resurrect the removed row',async()=>{
 navigator.onLine=false;set('discard-inflight');
 await offline.enqueue('/shipments/DISCARD/pickup',{photo});
 const [row]=await offline.pending();
 let started,fail;
 const sent=new Promise(resolve=>{started=resolve});
 globalThis.fetch=()=>new Promise((resolve,reject)=>{fail=reject;started()});
 navigator.onLine=true;const sync=offline.flush();await sent;
 await offline.discard(row.id);fail(new TypeError('Connection lost'));
 await sync;navigator.onLine=false;
 assert.equal((await offline.pending()).length,0);session.clear();
});

test('removing a later submission during sync prevents sending its stale snapshot',async()=>{
 navigator.onLine=false;set('discard-later');
 await offline.enqueue('/shipments/FIRST/pickup',{photo});
 await offline.enqueue('/shipments/SECOND/pickup',{photo});
 const rows=await offline.pending();
 let started,ack;
 const sent=new Promise(resolve=>{started=resolve});const calls=[];
 globalThis.fetch=url=>{calls.push(url);return new Promise(resolve=>{ack=resolve;started()})};
 navigator.onLine=true;const sync=offline.flush();await sent;
 await offline.discard(rows[1].id);ack(new Response('{}'));
 await sync;navigator.onLine=false;
 assert.deepEqual(calls,['/api/shipments/FIRST/pickup']);
 assert.equal((await offline.pending()).length,0);session.clear();
});

test('switching accounts during queue dependency checks never sends the old author evidence',async()=>{
 const {IDBObjectStore}=await import('fake-indexeddb');
 navigator.onLine=false;set('dependency-author');
 await offline.enqueue('/shipments/PRIVATE-DEPENDENCY/pickup',{photo});
 const original=IDBObjectStore.prototype.getAll;let reads=0,calls=0;
 try{
  IDBObjectStore.prototype.getAll=function(...args){
   const request=original.apply(this,args);
   if(this.name==='queue'&&++reads===2)request.addEventListener('success',()=>set('dependency-other'));
   return request;
  };
  globalThis.fetch=async()=>{calls++;return new Response('{}')};
  navigator.onLine=true;await offline.flush();navigator.onLine=false;
  assert.equal(reads,2);assert.equal(calls,0);
  assert.equal((await offline.pending()).length,0);
  set('dependency-author');assert.equal((await offline.pending()).length,1);
 }finally{
  navigator.onLine=false;IDBObjectStore.prototype.getAll=original;
  set('dependency-author');for(const row of await offline.pending())await offline.discard(row.id);session.clear();
 }
});

test('acknowledged evidence updates its author cache after sign-out without changing the next driver cache',async()=>{
 navigator.onLine=false;set('ack-other');await offline.cacheResponse('/shipments',[{id:'ACK',status:'Assigned',customer:'Other'}]);
 set('ack-author');await offline.cacheResponse('/shipments',[{id:'ACK',status:'Assigned',customer:'Author'}]);
 await offline.enqueue('/shipments/ACK/pickup',{photo});
 globalThis.fetch=async()=>{set('ack-other');return new Response(JSON.stringify({id:'ACK',status:'In transit'}))};
 navigator.onLine=true;await offline.flush();navigator.onLine=false;
 assert.equal((await offline.cachedResponse('/shipments'))[0].status,'Assigned');
 set('ack-author');assert.equal((await offline.pending()).length,0);
 assert.equal((await offline.cachedResponse('/shipments'))[0].status,'In transit');session.clear();
});

test('custody acknowledgements survive account changes and update only the original manifest',async()=>{
 navigator.onLine=false;set('custody-other');await offline.cacheResponse('/shipments/CARGO/advanced',{manifest:{units:[]},charges:['other']});
 set('custody-author');await offline.cacheResponse('/shipments/CARGO/advanced',{manifest:{units:[]},charges:[]});
 await offline.enqueue('/shipments/CARGO/custody',{code:'C',kind:'pickup'});
 const result={units:[{code:'C',shipment_id:'CARGO',state:'loaded'}],events:[]};
 globalThis.fetch=async()=>{set('custody-other');return new Response(JSON.stringify(result))};
 navigator.onLine=true;await offline.flush();navigator.onLine=false;
 assert.deepEqual((await offline.cachedResponse('/shipments/CARGO/advanced')).manifest,{units:[]});
 set('custody-author');assert.deepEqual(await offline.cachedResponse('/shipments/CARGO/manifest'),result);
 assert.deepEqual((await offline.cachedResponse('/shipments/CARGO/advanced')).manifest,result);
 assert.equal((await offline.pending()).length,0);session.clear();
});

test('a failed acknowledgement cache write rolls back every cache and retains the replay identifier',async()=>{
 const {IDBObjectStore}=await import('fake-indexeddb');
 navigator.onLine=false;set('atomic-author');
 await offline.cacheResponse('/shipments',[{id:'ATOMIC',status:'Assigned'}]);
 await offline.cacheResponse('/shipments/ATOMIC',{id:'ATOMIC',status:'Assigned'});
 await offline.enqueue('/shipments/ATOMIC/pickup',{photo});
 const [queued]=await offline.pending();const original=IDBObjectStore.prototype.put;let writes=0;const keys=[];
 try{
  IDBObjectStore.prototype.put=function(...args){if(this.name==='cache'&&++writes===2)throw new Error('Storage write failed');return original.apply(this,args)};
  globalThis.fetch=async(url,options)=>{keys.push(options.headers['Idempotency-Key']);return new Response(JSON.stringify({id:'ATOMIC',status:'In transit'}))};
  navigator.onLine=true;await offline.flush();navigator.onLine=false;
  assert.equal((await offline.pending())[0].id,queued.id);
  assert.equal((await offline.cachedResponse('/shipments'))[0].status,'Assigned');
  assert.equal((await offline.cachedResponse('/shipments/ATOMIC')).status,'Assigned');
  IDBObjectStore.prototype.put=original;
  navigator.onLine=true;await offline.flush();navigator.onLine=false;
  assert.deepEqual(keys,[queued.id,queued.id]);assert.equal((await offline.pending()).length,0);
  assert.equal((await offline.cachedResponse('/shipments/ATOMIC')).status,'In transit');
 }finally{IDBObjectStore.prototype.put=original;navigator.onLine=false;for(const row of await offline.pending())await offline.discard(row.id);session.clear()}
});
