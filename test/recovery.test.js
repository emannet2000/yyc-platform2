import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-recovery-'));
Object.assign(process.env,{NODE_ENV:'test',DB_PATH:path.join(tmp,'db','yyc.db'),UPLOAD_DIR:path.join(tmp,'uploads'),GEO_OFFLINE:'1',SMTP_HOST:'',TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM:'',BACKUP_S3_BUCKET:''});
let db,ship,recover,docs,money,tracking,templates,receiver,alerts,n=0;
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
const photo={dataUrl:image,lat:51,lng:-114};
before(async()=>{
 execFileSync(process.execPath,['shared/scripts/migrate.js'],{env:process.env,stdio:'pipe'});
 ({db}=await import('../shared/backend/db/index.js'));
 ship=await import('../shared/backend/modules/shipments/service.js');
 ({recover}=await import('../shared/backend/modules/shipments/recovery.js'));
 docs=await import('../shared/backend/modules/documents/service.js');
 money=await import('../shared/backend/modules/money/service.js');
 tracking=await import('../shared/backend/modules/tracking/service.js');
 templates=await import('../shared/backend/modules/templates/service.js');
 receiver=await import('../shared/backend/modules/notifications/receiver.js');
 alerts=await import('../shared/backend/modules/alerts/service.js');
});
const drain=()=>new Promise(r=>setImmediate(()=>setImmediate(r)));
after(async()=>{for(let i=0;i<8;i++)await drain();db.close();fs.rmSync(tmp,{recursive:true,force:true})});
function fixture(){
 const suffix=String(++n),store={id:'s'+suffix,role:'store',name:'Store'},broker={id:'b'+suffix,role:'broker',name:'Broker'};
 const drivers=[1,2,3].map(i=>({id:'d'+suffix+'-'+i,role:'driver',name:'Driver '+i}));
 for(const a of [store,broker,...drivers])db.prepare('INSERT INTO users(id,role,name,email,password_hash) VALUES(?,?,?,?,?)').run(a.id,a.role,a.name,a.id+'@test.test','unused');
 db.prepare('INSERT INTO stores(id) VALUES(?)').run(store.id);
 for(const d of drivers){
  db.prepare("INSERT INTO drivers(id,type,kg,pallets,approved,work_days) VALUES(?,'Box truck',5000,10,1,'1,2,3,4,5,6,7')").run(d.id);
  for(const kind of ['licence','insurance']){
   const list=docs.uploadDoc(d,{kind,expires_on:'2099-12-31',file:{dataUrl:image}});
   docs.verifyDoc(broker,list.find(x=>x.kind===kind).id);
  }
 }
 const booking={pickup:'Warehouse',destination:'Store',goods:'Shelves',kg:100,pallets:1,type:'Box truck',requested_date:'2099-01-05',pickup_lat:51,pickup_lng:-114,dest_lat:51.1,dest_lng:-114.1};
 const create=(extra={})=>ship.createShipment(store,{...booking,...extra});
 const assign=(s,d=drivers[0])=>{
  ship.transition(broker,s.id,'quote',{priceCents:10000,rateCents:7000});ship.transition(store,s.id,'accept');
  ship.transition(broker,s.id,'offer',{driverId:d.id});return ship.transition(d,s.id,'accept-job');
 };
 return {store,broker,drivers,create,assign};
}
const reason={reason:'Operational change'};
const raw=id=>db.prepare('SELECT * FROM shipments WHERE id=?').get(id);

test('dispatch can expire, withdraw, release, and reassign without stranding a job',async()=>{
 const f=fixture(),s=f.create(),[d1,d2]=f.drivers;
 f.assign(s);
 recover(d1,s.id,'request-release',reason);
 assert.ok(raw(s.id).release_requested);
 recover(f.broker,s.id,'release',reason);
 assert.equal(raw(s.id).driver_id,null);
 ship.transition(f.broker,s.id,'offer',{driverId:d2.id});
 db.prepare("UPDATE shipments SET updated_at=datetime('now','-40 minutes') WHERE id=?").run(s.id);
 await alerts.checkAll();assert.equal(raw(s.id).status,'Ready to assign');
 ship.transition(f.broker,s.id,'offer',{driverId:d2.id});
 ship.transition(d2,s.id,'accept-job');assert.equal(raw(s.id).driver_id,d2.id);
 assert.throws(()=>recover(d1,s.id,'release',reason),/not found|not available/);
});

test('booking amendments revoke dispatch and require a fresh accepted quote',()=>{
 const f=fixture(),s=f.create();f.assign(s);
 recover(f.store,s.id,'edit',{...reason,destination:'New destination',kg:200});
 const changed=raw(s.id);assert.equal(changed.status,'Awaiting quote');assert.equal(changed.driver_id,null);assert.equal(changed.price_cents,null);assert.equal(changed.dest_lat,null);
 assert.throws(()=>ship.transition(f.drivers[0],s.id,'pickup',{photo}));
 f.assign(s,f.drivers[1]);assert.equal(raw(s.id).status,'Assigned');
 recover(f.store,s.id,'request-cancel',reason);recover(f.broker,s.id,'reject-request',reason);assert.equal(raw(s.id).cancel_requested,null);
 recover(f.store,s.id,'request-cancel',reason);recover(f.broker,s.id,'approve-cancel',reason);assert.equal(raw(s.id).status,'Cancelled');
});

test('failed attempts support retry, documented handover, and return with proof',()=>{
 const f=fixture(),s=f.create(),[d1,d2]=f.drivers;f.assign(s);
 ship.transition(d1,s.id,'pickup',{photo});
 recover(f.store,s.id,'request-cancel',reason);
 assert.throws(()=>recover(f.broker,s.id,'approve-cancel',reason),/not available/);
 recover(d1,s.id,'fail-delivery',{reason:'Receiver unavailable'});assert.equal(raw(s.id).status,'Delivery failed');
 assert.throws(()=>recover(f.broker,s.id,'retry-delivery',{...reason,requested_date:'2099-02-31'}),/valid retry date/);
 recover(f.broker,s.id,'retry-delivery',{...reason,requested_date:'2099-01-06'});
 assert.throws(()=>recover(f.broker,s.id,'handover',{...reason,driverId:d2.id}),/custody/);
 recover(f.broker,s.id,'handover',{...reason,driverId:d2.id,handover:true});assert.equal(raw(s.id).driver_id,d2.id);
 assert.throws(()=>ship.transition(d1,s.id,'deliver',{photo}));
 recover(f.broker,s.id,'return',reason);assert.equal(raw(s.id).status,'Returning');
 assert.throws(()=>recover(d2,s.id,'confirm-return',reason),/photo/);
 recover(d2,s.id,'confirm-return',{...reason,photo,recipient:'Warehouse manager'});assert.equal(raw(s.id).status,'Returned');
 assert.equal(money.listInvoices(f.store).length,0,'returns do not automatically bill a completed delivery');
 money.settleException(f.broker,s.id,{priceCents:3000,rateCents:2000,reason:'Agreed return charge'});
 assert.equal(money.listInvoices(f.store)[0].subtotal,30);
 assert.throws(()=>money.settleException(f.broker,s.id,{priceCents:3000,rateCents:2000,...reason}),/existing settlement/);
});

test('alternative proof requires broker approval and remains documented',()=>{
 const f=fixture(),s=f.create(),d=f.drivers[0];f.assign(s);ship.transition(d,s.id,'pickup',{photo});
 const delivery={photo,recipient:'Authorized dock',pod:'Left securely'};
 assert.throws(()=>ship.transition(d,s.id,'deliver',delivery),/sign/);
 assert.throws(()=>recover(d,s.id,'approve-proof',{...reason,proof_mode:'unattended'}),/not available/);
 recover(f.broker,s.id,'approve-proof',{reason:'Customer authorized unattended drop',proof_mode:'unattended'});
 ship.transition(d,s.id,'deliver',delivery);assert.equal(raw(s.id).status,'Delivered');
 assert.ok(db.prepare("SELECT 1 FROM shipment_events WHERE shipment_id=? AND text LIKE 'Alternative proof:%'").get(s.id));
});

test('dispatch rejects missing, unverified, expired, and disabled driver credentials',()=>{
 const f=fixture(),s=f.create(),d=f.drivers[0];
 ship.transition(f.broker,s.id,'quote',{priceCents:10000,rateCents:7000});ship.transition(f.store,s.id,'accept');
 db.prepare('DELETE FROM driver_documents WHERE driver_id=? AND kind=?').run(d.id,'licence');
 assert.throws(()=>ship.transition(f.broker,s.id,'offer',{driverId:d.id}),/required/);
 const list=docs.uploadDoc(d,{kind:'licence',expires_on:'2099-12-31',file:{dataUrl:image}}),doc=list.find(x=>x.kind==='licence');
 assert.throws(()=>ship.transition(f.broker,s.id,'offer',{driverId:d.id}),/verification/);
 docs.verifyDoc(f.broker,doc.id);db.prepare("UPDATE driver_documents SET expires_on='2000-01-01' WHERE id=?").run(doc.id);
 assert.throws(()=>ship.transition(f.broker,s.id,'offer',{driverId:d.id}),/expired/);
 db.prepare("UPDATE driver_documents SET expires_on='2099-12-31' WHERE id=?").run(doc.id);db.prepare('UPDATE users SET disabled=1 WHERE id=?').run(d.id);
 assert.throws(()=>ship.transition(f.broker,s.id,'offer',{driverId:d.id}),/disabled/);
});

test('schedule conflicts are enforced and GPS requires an unambiguous selected job',()=>{
 const f=fixture(),first=f.create(),d=f.drivers[0];f.assign(first);
 const second=f.create();ship.transition(f.broker,second.id,'quote',{priceCents:10000,rateCents:7000});ship.transition(f.store,second.id,'accept');
 assert.throws(()=>ship.transition(f.broker,second.id,'offer',{driverId:d.id}),/already has a booking/);
 recover(f.store,second.id,'edit',{...reason,requested_date:'2099-01-06'});f.assign(second);
 assert.throws(()=>tracking.reportPosition(d,{lat:51,lng:-114}),/active job/);
 tracking.selectTrackingJob(d,first.id);assert.equal(tracking.reportPosition(d,{lat:51,lng:-114}).shipment,first.id);
 ship.transition(d,first.id,'pickup',{photo});
 assert.throws(()=>ship.transition(d,second.id,'pickup',{photo}),/current load/);
 assert.throws(()=>tracking.selectTrackingJob(d,second.id),/currently in your truck/);
});

test('credits, partial payments, refunds, reversals and payout decisions preserve history',()=>{
 const f=fixture(),s=f.create(),d=f.drivers[0];f.assign(s);ship.transition(d,s.id,'pickup',{photo});ship.transition(d,s.id,'deliver',{photo,signature:photo,recipient:'Sam',pod:'Received'});
 let i=money.listInvoices(f.store)[0];assert.equal(i.balance,105);
 i=money.payInvoice(f.broker,i.id,{amountCents:4000,method:'Cash'});assert.equal(i.status,'unpaid');assert.equal(i.balance,65);
 assert.throws(()=>money.payInvoice(f.store,i.id,{method:'Cash'}),/Only YYC/);
 i=money.invoiceEntry(f.broker,i.id,{kind:'credit',amountCents:2000,reason:'Damage allowance'});assert.equal(i.balance,45);
 i=money.payInvoice(f.broker,i.id,{method:'Cash'});assert.equal(i.status,'paid');
 i=money.invoiceEntry(f.broker,i.id,{kind:'refund',amountCents:1000,method:'Cash',reason:'Agreed refund'});assert.equal(i.balance,10);
 const refund=i.ledger.find(e=>e.kind==='refund');i=money.invoiceEntry(f.broker,i.id,{kind:'reversal',entryId:refund.id,reason:'Entry made in error'});assert.equal(i.balance,0);
 assert.throws(()=>money.invoiceEntry(f.broker,i.id,{kind:'reversal',entryId:refund.id,...reason}),/unreversed/);
 i=money.invoiceEntry(f.broker,i.id,{kind:'refund',amountCents:8500,method:'Cash',reason:'Refund all payments'});
 const payout=money.listPayouts(f.broker).find(p=>p.shipment_id===s.id);
 money.payPayouts(f.broker,{ids:[payout.id],method:'Cash'});
 assert.throws(()=>money.voidInvoice(f.broker,i.id,{...reason,payoutDisposition:'void-unpaid'}),/Reverse the driver/);
 money.reversePayout(f.broker,payout.id,reason);
 money.voidInvoice(f.broker,i.id,{...reason,payoutDisposition:'void-unpaid'});
 assert.equal(money.getInvoice(f.store,i.id).status,'void');assert.equal(money.listPayouts(d)[0].status,'void');
 assert.equal(money.payPayouts(f.broker,{ids:[payout.id],method:'Cash'}).paid,0);
});

test('receiver queue retries failures, reclaims interrupted sends, and restricts manual resend',async()=>{
 const f=fixture(),s=f.create();
 db.prepare("INSERT INTO receiver_notices(id,shipment_id,kind,channel,sent_to,status,subject,body) VALUES(?,?,'late','email','test@test.test','pending','Late','Persisted ETA')").run('retry-test',s.id);
 let sent=0;const now=Date.now();
 await receiver.processReceiverNotices({now,email:async()=>{throw new Error('Temporary failure')}});
 assert.equal(db.prepare('SELECT status FROM receiver_notices WHERE id=?').get('retry-test').status,'retry');
 await receiver.processReceiverNotices({now:now+31000,email:async(to,subject,body)=>{assert.equal(body,'Persisted ETA');sent++;return 'sent'}});
 assert.equal(sent,1);
 await receiver.processReceiverNotices({now:now+62000,email:async()=>{sent++;return 'sent'}});assert.equal(sent,1);
 assert.throws(()=>receiver.retryReceiverNotice(f.store,s.id,'retry-test'),/Only brokers/);
 assert.throws(()=>receiver.retryReceiverNotice(f.broker,s.id,'retry-test'),/already sent/);
 db.prepare("UPDATE receiver_notices SET status='sending',lease_until=?,attempts=1 WHERE id='retry-test'").run(new Date(now-1000).toISOString());
 await receiver.processReceiverNotices({now,email:async()=>{sent++;return 'sent'}});assert.equal(sent,2);
});

test('repeat bookings retain receiver details, retry failures and catch up after downtime once',()=>{
 const f=fixture(),now=Date.parse('2099-01-10T18:00:00Z');
 const t=templates.saveTemplate(f.store,{name:'Daily delivery',fields:{pickup:'Warehouse',destination:'Store',goods:'Shelves',kg:100,pallets:1,type:'Box truck',receiver_name:'Sam',receiver_email:'sam@test.test'},repeat_days:[1,2,3,4,5,6,7]});
 // Simulate a legacy invalid template so the worker's failure/recovery path remains covered.
 db.prepare("UPDATE booking_templates SET repeat_started_on='2099-01-09',fields=? WHERE id=?").run(JSON.stringify({...t.fields,kg:-1}),t.id);
 assert.equal(templates.createRepeatBookings(now).length,0);
 assert.ok(templates.listTemplates(f.store)[0].failures.length>=3);
 const fields={...t.fields,kg:100};templates.updateTemplate(f.store,t.id,{fields});
 const made=templates.createRepeatBookings(now);assert.equal(made.length,3,'today and two days ahead caught up');
 assert.equal(templates.createRepeatBookings(now).length,0,'no duplicates');
 assert.equal(raw(made[0]).receiver_email,'sam@test.test');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM repeat_booking_runs WHERE template_id=? AND shipment_id IS NOT NULL').get(t.id).n,3);
});


test('stale corrections are refused and route changes reset alternative proof approval',()=>{
 const f=fixture(),s=f.create(),d=f.drivers[0];f.assign(s);
 const version=raw(s.id).updated_at;
 recover(f.store,s.id,'edit',{...reason,notes:'New note',expectedUpdatedAt:version});
 assert.throws(()=>recover(f.store,s.id,'edit',{...reason,notes:'Stale note',expectedUpdatedAt:version}),/shipment changed/);
 ship.transition(d,s.id,'pickup',{photo});
 recover(f.broker,s.id,'approve-proof',{...reason,proof_mode:'unattended'});
 recover(f.broker,s.id,'reroute',{reason:'Customer confirmed the corrected address',destination:'Corrected receiving dock'});
 assert.equal(raw(s.id).proof_approved_by,null);assert.equal(raw(s.id).destination,'Corrected receiving dock');
 assert.throws(()=>recover(f.store,s.id,'reroute',{...reason,destination:'Unauthorized'}),/not available/);
});

test('concurrent receiver workers do not claim messages already sent by another worker',async()=>{
 const f=fixture(),s=f.create();
 for(const [id,kind] of [['race-one','late'],['race-two','arriving']])db.prepare("INSERT INTO receiver_notices(id,shipment_id,kind,channel,sent_to,status,body) VALUES(?,?,?,'email','race@test.test','pending','Queue race')").run(id,s.id,kind);
 let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r),sent=[];
 const first=receiver.processReceiverNotices({email:async(to,subject,body)=>{sent.push(body);entered();await gate;return 'sent'}});
 await started;
 await receiver.processReceiverNotices({email:async(to,subject,body)=>{sent.push(body);return 'sent'}});
 release();await first;
 assert.equal(sent.length,2,'one delivery per queued notice despite overlapping snapshots');
});

test('a waived customer charge can still pay the driver and reports reflect credits',async()=>{
 const f=fixture(),s=f.create(),d=f.drivers[0];f.assign(s);recover(f.store,s.id,'request-cancel',reason);recover(f.broker,s.id,'approve-cancel',reason);
 money.settleException(f.broker,s.id,{priceCents:0,rateCents:1500,reason:'Waive customer charge, pay driver callout'});
 const i=money.listInvoices(f.store)[0];assert.equal(i.balance,0);assert.equal(i.status,'paid');assert.equal(money.listPayouts(d)[0].amount,15);
 const report=await import('../shared/backend/modules/reports/service.js');
 const today=new Date().toISOString().slice(0,10);const result=report.report({from:today,to:today,group:'store'});
 assert.ok(Number.isFinite(result.totals.margin));
 const row=result.rows.find(r=>r.key===f.store.name);assert.ok(row);
});

test('upgrading an existing database preserves legacy payments and repeated migrations are safe',async()=>{
 const {default:Database}=await import('better-sqlite3');
 const file=path.join(tmp,'upgrade.db'),legacy=new Database(file);
 legacy.pragma('foreign_keys=ON');legacy.exec('CREATE TABLE _migrations(name TEXT PRIMARY KEY)');
 const dir=path.resolve('shared/backend/migrations');
 for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.sql')&&n<'008').sort()){
  legacy.exec(fs.readFileSync(path.join(dir,name),'utf8'));legacy.prepare('INSERT INTO _migrations(name) VALUES(?)').run(name);
 }
 legacy.exec(`INSERT INTO users(id,role,email,password_hash,name) VALUES('legacy-store','store','legacy@test.test','unused','Legacy');
 INSERT INTO stores(id) VALUES('legacy-store');
 INSERT INTO shipments(id,store_id,status,pickup,destination,goods,pallets,kg,type) VALUES('legacy-job','legacy-store','Delivered','A','B','Goods',1,100,'Box truck');
 INSERT INTO invoices(id,number,shipment_id,store_id,subtotal_cents,gst_cents,total_cents,due_at,status,paid_at) VALUES('legacy-invoice','LEGACY-1','legacy-job','legacy-store',10000,500,10500,datetime('now'),'paid',datetime('now'));`);
 legacy.close();
 const env={...process.env,DB_PATH:file};
 for(let i=0;i<2;i++)execFileSync(process.execPath,['shared/scripts/migrate.js'],{env,stdio:'pipe'});
 const upgraded=new Database(file);
 assert.equal(upgraded.prepare("SELECT SUM(amount_cents) AS paid FROM money_entries WHERE invoice_id='legacy-invoice' AND kind='payment'").get().paid,10500);
 assert.deepEqual(upgraded.pragma('foreign_key_check'),[]);upgraded.close();
});


test('queued arrival messages are superseded when a delivery is cancelled',async()=>{
 const f=fixture(),s=f.create({receiver_email:'old@test.test'});
 db.prepare("INSERT INTO receiver_notices(id,shipment_id,kind,channel,sent_to,status,body) VALUES('cancelled-notice',?,'arriving','email','old@test.test','pending','Arriving')").run(s.id);
 ship.transition(f.store,s.id,'cancel');
 let sends=0;await receiver.processReceiverNotices({email:async()=>{sends++;return 'sent'}});
 assert.equal(sends,0);
 assert.equal(db.prepare("SELECT status FROM receiver_notices WHERE id='cancelled-notice'").get().status,'superseded');
 assert.throws(()=>receiver.retryReceiverNotice(f.broker,s.id,'cancelled-notice'),/finished/);
});

test('saved bookings reject unusable schedules and failed updates leave every field unchanged',()=>{
 const f=fixture(),fields={pickup:'Warehouse',destination:'Store',goods:'Shelves',kg:100,pallets:1,type:'Box truck'};
 for(const body of [null,[],{name:'Bad load',fields:{...fields,kg:-1}},{name:'Bad days',fields,repeat_days:[1.5]}])assert.throws(()=>templates.saveTemplate(f.store,body),e=>e.status===400);
 assert.equal(templates.listTemplates(f.store).length,0);
 const saved=templates.saveTemplate(f.store,{name:'Original',fields,repeat_days:[1,3]});
 const snapshot=db.prepare('SELECT * FROM booking_templates WHERE id=?').get(saved.id);
 for(const patch of [{name:{},fields:{goods:'Changed'}},{repeat_days:[2.5],fields:{goods:'Changed'}},{fields:{kg:true}},{fields:[]},null]){
  assert.throws(()=>templates.updateTemplate(f.store,saved.id,patch),e=>e.status===400);
  assert.deepEqual(db.prepare('SELECT * FROM booking_templates WHERE id=?').get(saved.id),snapshot);
 }
 const updated=templates.updateTemplate(f.store,saved.id,{name:'Renamed',fields:{kg:125},repeat_days:[]});
 assert.equal(updated.name,'Renamed');assert.equal(updated.fields.kg,125);assert.deepEqual(updated.repeat_days,[]);
});

test('saved booking updates roll back earlier writes when persistence fails midway',()=>{
 const f=fixture(),saved=templates.saveTemplate(f.store,{name:'Original',fields:{pickup:'Warehouse',destination:'Store',goods:'Shelves',kg:100,pallets:1}});
 const before=db.prepare('SELECT * FROM booking_templates WHERE id=?').get(saved.id);
 db.exec("CREATE TEMP TRIGGER reject_template_name BEFORE UPDATE OF name ON booking_templates WHEN NEW.name='Rejected name' BEGIN SELECT RAISE(ABORT,'Injected template write failure'); END");
 try{
  assert.throws(()=>templates.updateTemplate(f.store,saved.id,{name:'Rejected name',fields:{goods:'Changed goods'},repeat_days:[2]}),/Injected template write failure/);
  assert.deepEqual(db.prepare('SELECT * FROM booking_templates WHERE id=?').get(saved.id),before);
 }finally{db.exec('DROP TRIGGER reject_template_name')}
});

test('server-error monitoring groups repeated failures, applies its window, and reopens resolved alerts',async()=>{
 const {trackServerError,resolveErrorAlert}=await import('../shared/backend/modules/errors/service.js');
 fixture();const now=Date.parse('2099-01-05T12:00:00Z'),route='/api/production-smoke';
 const get=()=>db.prepare('SELECT * FROM error_alerts WHERE route=?').get(route);
 trackServerError(route,500,'store',now);trackServerError(route,500,'store',now+1000);assert.equal(get().notified_at,null);
 trackServerError(route,500,'store',now+2000);assert.ok(get().notified_at);
 const sent=db.prepare("SELECT count(*) AS n FROM mail_jobs WHERE subject LIKE 'YYC server error: /api/production-smoke%'").get().n;
 trackServerError(route,500,'store',now+3000);assert.equal(db.prepare("SELECT count(*) AS n FROM mail_jobs WHERE subject LIKE 'YYC server error: /api/production-smoke%'").get().n,sent);
 trackServerError(route,500,'store',now+3600e3+1);assert.equal(get().count,1);
 resolveErrorAlert(get().id);trackServerError(route,500,'store',now+3600e3+2);assert.equal(get().resolved,0);assert.equal(get().count,1);assert.equal(get().notified_at,null);
});
