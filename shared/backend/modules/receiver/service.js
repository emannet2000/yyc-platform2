import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {ms,localDate} from '../../time.js';
import {fail} from '../http.js';
import {limit} from '../accounts/service.js';
import {recordEvent} from '../events/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';
import {notifyReceiver} from '../notifications/receiver.js';
import {findVisible} from '../shipments/service.js';
import {recover} from '../shipments/recovery.js';
import {reportIssue} from '../issues/service.js';
import {realDate} from '../fleet/service.js';
export function receiverShipment(token){
 if(!/^[a-f0-9]{24}$/.test(String(token)))throw fail(404,'Tracking link not found');
 const s=db.prepare('SELECT * FROM shipments WHERE track_token=?').get(token);if(!s||s.status==='Cancelled')throw fail(404,'Tracking link not found');
 if(['Delivered','Returned'].includes(s.status)&&Date.now()-ms(s.arrived_at)>7*864e5)throw fail(410,'This receiver link has expired');return s;
}
export function receiverPortal(token){const s=receiverShipment(token);return {id:s.id,status:s.status,date:s.requested_date,window:s.window,receiving_hours:s.receiving_hours,instructions:s.receiver_instructions,confirmed_at:s.receiver_confirmed_at,requests:db.prepare('SELECT id,kind,payload,status,decision,created_at FROM receiver_requests WHERE shipment_id=? ORDER BY rowid DESC LIMIT 30').all(s.id).map(r=>({...r,payload:JSON.parse(r.payload)}))}}
function receiverUpdateInner(token,b={},ip='unknown'){
 const s=receiverShipment(token);limit('receiver-ip:'+ip,30);limit('receiver-token:'+token,12,3600e3);
 const kind=b.kind;if(!['hours','instructions','reschedule','problem'].includes(kind))throw fail(400,'Choose a receiver update');
 if(['Delivered','Returned'].includes(s.status)&&kind!=='problem')throw fail(409,'This delivery is finished');
 const text=String(b.text||'').trim();if(!text||text.length>2000)throw fail(400,'Enter details up to 2000 characters');
 if(kind==='reschedule'&&(!realDate(b.requested_date)||b.requested_date<localDate()))throw fail(400,'Choose a valid requested date');
 const id=nanoid(),payload={text,...(kind==='reschedule'?{requested_date:b.requested_date,window:String(b.window||'').slice(0,100)}:{})},status=['hours','instructions'].includes(kind)?'accepted':'pending';
 db.transaction(()=>{
  db.prepare('INSERT INTO receiver_requests(id,shipment_id,kind,payload,status) VALUES(?,?,?,?,?)').run(id,s.id,kind,JSON.stringify(payload),status);
  if(kind==='hours')db.prepare("UPDATE shipments SET receiving_hours=?,receiver_confirmed_at=datetime('now') WHERE id=?").run(text,s.id);
  if(kind==='instructions')db.prepare('UPDATE shipments SET receiver_instructions=? WHERE id=?').run(text,s.id);
  recordEvent(s.id,'Receiver '+kind+' update recorded',null,'receiver');
 }).immediate();
 const n={kind:'receiver',title:s.id+': receiver '+kind,body:text,shipmentId:s.id};setImmediate(()=>{notifyBrokers(n);notify([s.store_id,s.driver_id].filter(Boolean),n)});return receiverPortal(token);
}
export function receiverRequests(a,id){findVisible(a,id);return db.prepare('SELECT * FROM receiver_requests WHERE shipment_id=? ORDER BY rowid DESC').all(id).map(r=>({...r,payload:JSON.parse(r.payload)}))}
export function decideReceiver(a,id,{request_id,status,reason}={}){
 if(a.role!=='broker')throw fail(403,'Only brokers decide receiver requests');if(!['accepted','rejected'].includes(status)||!String(reason||'').trim())throw fail(400,'Choose a decision and explain it');
 // Phase 1: validate and claim the decision atomically.
 let r,p,s;
 db.transaction(()=>{
  r=db.prepare("SELECT * FROM receiver_requests WHERE id=? AND shipment_id=? AND status='pending'").get(request_id,id);if(!r)throw fail(409,'Choose a pending receiver request');p=JSON.parse(r.payload);s=findVisible(a,id);
  if(status==='accepted'&&r.kind==='reschedule'&&!['Awaiting quote','Quote ready','Ready to assign','Offered','Assigned','Delivery failed'].includes(s.status))throw fail(409,'Arrange a failed-delivery decision before rescheduling a loaded job');
  db.prepare('UPDATE receiver_requests SET status=?,decision=?,decided_by=? WHERE id=?').run(status,String(reason).slice(0,1000),a.id,r.id);recordEvent(id,'Receiver request '+status+': '+reason,a);
 }).immediate();
 // Phase 2: recover and reportIssue each call their own .immediate() — run after phase 1 commits.
 if(status==='accepted'&&r.kind==='reschedule'){
  if(['Awaiting quote','Quote ready','Ready to assign','Offered','Assigned'].includes(s.status))recover(a,id,'edit',{requested_date:p.requested_date,window:p.window||s.window,reason:'Receiver request: '+reason});
  else if(s.status==='Delivery failed')recover(a,id,'retry-delivery',{requested_date:p.requested_date,window:p.window||s.window,reason:'Receiver request: '+reason});
 }
 if(status==='accepted'&&r.kind==='problem')reportIssue(a,s,{reason:'Other',note:'Receiver report: '+p.text});
 if(status==='rejected'){const sSnap={...s};setImmediate(()=>notifyReceiver(sSnap,'rejected',{reason,kind:r.kind}))}
 return receiverRequests(a,id);
}

export function receiverUpdate(...args){return db.transaction(()=>receiverUpdateInner(...args)).immediate()}
