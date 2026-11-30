import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-platform-'));
Object.assign(process.env,{NODE_ENV:'test',DB_PATH:path.join(tmp,'yyc.db'),UPLOAD_DIR:path.join(tmp,'uploads'),GEO_OFFLINE:'1',SMTP_HOST:'',TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM:'',STRIPE_SECRET_KEY:'sk_test_unit',STRIPE_WEBHOOK_SECRET:'whsec_unit',STRIPE_ALLOW_LIVE:'0',BACKUP_S3_BUCKET:''});
let db,auth,accounts,customers,ops,rates,chat,trips,payments,ship,docs,money,once,mail,permissions,n=0;
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',photo={dataUrl:image,lat:51,lng:-114};
before(async()=>{
 execFileSync(process.execPath,['shared/scripts/migrate.js'],{env:process.env,stdio:'pipe'});
 ({db}=await import('../shared/backend/db/index.js'));
 auth=await import('../shared/backend/modules/auth/service.js');accounts=await import('../shared/backend/modules/accounts/service.js');customers=await import('../shared/backend/modules/customers/service.js');ops=await import('../shared/backend/modules/operations/service.js');rates=await import('../shared/backend/modules/agreements/service.js');chat=await import('../shared/backend/modules/conversations/service.js');trips=await import('../shared/backend/modules/trips/service.js');payments=await import('../shared/backend/modules/payments/service.js');ship=await import('../shared/backend/modules/shipments/service.js');docs=await import('../shared/backend/modules/documents/service.js');money=await import('../shared/backend/modules/money/service.js');({once}=await import('../shared/backend/idempotency.js'));mail=await import('../shared/backend/modules/accounts/mail.js');permissions=await import('../shared/backend/modules/accounts/permissions.js');
});
const drain=()=>new Promise(r=>setImmediate(()=>setImmediate(r)));
after(async()=>{for(let i=0;i<8;i++)await drain();db.close();fs.rmSync(tmp,{recursive:true,force:true})});
function fixture(){
 const i=++n,store={id:'s'+i,role:'store',name:'Store '+i,email:'s'+i+'@test.test'},broker={id:'b'+i,role:'broker',name:'Broker '+i,email:'b'+i+'@test.test'},driver={id:'d'+i,role:'driver',name:'Driver '+i,email:'d'+i+'@test.test'};
 for(const a of [store,broker,driver])db.prepare('INSERT INTO users(id,role,email,name,password_hash) VALUES(?,?,?,?,?)').run(a.id,a.role,a.email,a.name,'unused');
 db.prepare('INSERT INTO stores(id) VALUES(?)').run(store.id);db.prepare("INSERT INTO drivers(id,type,kg,pallets,approved,work_days) VALUES(?,'Box truck',5000,10,1,'1,2,3,4,5,6,7')").run(driver.id);
 for(const kind of ['licence','insurance']){const d=docs.uploadDoc(driver,{kind,expires_on:'2099-12-31',file:{dataUrl:image}}).find(d=>d.kind===kind);docs.verifyDoc(broker,d.id)}
 const create=(extra={})=>ship.createShipment(store,{pickup:'Warehouse',destination:'North zone store',goods:'Shelves',kg:100,pallets:2,type:'Box truck',requested_date:'2099-01-05',pickup_lat:51,pickup_lng:-114,dest_lat:51.1,dest_lng:-114.1,...extra});
 const accept=s=>{ship.transition(broker,s.id,'quote',{priceCents:10000,rateCents:7000});return ship.transition(store,s.id,'accept')};
 const assign=s=>{accept(s);ship.transition(broker,s.id,'offer',{driverId:driver.id});return ship.transition(driver,s.id,'accept-job')};
 const deliver=s=>{assign(s);ship.transition(driver,s.id,'pickup',{photo});return ship.transition(driver,s.id,'deliver',{photo,signature:photo,recipient:'Sam',pod:'Received'})};
 return {store,broker,driver,create,accept,assign,deliver};
}
function token(email){const row=db.prepare('SELECT body FROM mail_jobs WHERE recipient=? ORDER BY rowid DESC LIMIT 1').get(email);return /token=([a-f0-9]+)/.exec(row.body)[1]}

test('recovery tokens are single-use, role-bound, expire, and revoke sessions',async()=>{
 const f=fixture();accounts.requestLink('store','reset',f.store.email,'reset-test');const t=token(f.store.email);
 await assert.rejects(()=>accounts.redeem('driver',{purpose:'reset',token:t,password:'newpassword1'}),/correct app/);
 await accounts.redeem('store',{purpose:'reset',token:t,password:'newpassword1'});
 assert.equal(auth.loadActor(f.store.id).auth_version,1);
 assert.equal((await auth.login({role:'store',email:f.store.email,password:'newpassword1',ip:'unit-login'})).id,f.store.id);
 await assert.rejects(()=>accounts.redeem('store',{purpose:'reset',token:t,password:'newpassword2'}),/already used/);
 accounts.makeLink(f.store,'verify');const verify=token(f.store.email);await accounts.redeem('store',{purpose:'verify',token:verify});assert.ok(auth.loadActor(f.store.id).email_verified_at);
 accounts.makeLink(f.store,'reset');const expired=token(f.store.email);db.prepare("UPDATE account_tokens SET expires_at='2000-01-01' WHERE hash=?").run(accounts.hashToken(expired));
 await assert.rejects(()=>accounts.redeem('store',{purpose:'reset',token:expired,password:'newpassword2'}),/expired/);
 assert.deepEqual(accounts.requestLink('store','reset','absent@test.test','missing-test'),{ok:true,message:'If the account is eligible, an email will be sent.'});
});

test('store invitations create scoped staff accounts and removal invalidates access',async()=>{
 const f=fixture(),email='staff-'+n+'@test.test';customers.invite(f.store,{email,permission:'tracking'});
 await accounts.redeem('store',{purpose:'invite',token:token(email),name:'Staff',password:'staffpassword'});
 const member=db.prepare('SELECT id FROM users WHERE email=?').get(email),actor=auth.loadActor(member.id);
 assert.equal(actor.id,f.store.id);assert.equal(actor.user_id,member.id);assert.equal(actor.store_permission,'tracking');
 assert.equal(permissions.storeAccess(actor,'POST','/api/shipments'),false);assert.equal(permissions.storeAccess(actor,'GET','/api/invoices'),false);assert.equal(permissions.storeAccess(actor,'GET','/api/shipments'),true);
 assert.throws(()=>customers.invite(actor,{email:'bad@test.test',permission:'admin'}),/administrator/);
 await auth.changePassword(actor,{current:'staffpassword',next:'changedpassword'});assert.equal(auth.loadActor(member.id).auth_version,1);assert.equal(auth.loadActor(f.store.id).auth_version,0);
 customers.memberAccess(f.store,member.id,{active:false});assert.equal(auth.loadActor(member.id),null);
});

test('locations and references remain tenant scoped and searchable',()=>{
 const f=fixture(),other=fixture();const l=customers.saveLocation(f.store,{name:'North',address:'10 North Road',contact:'Sam'});assert.equal(l.length,1);assert.equal(customers.locations(other.store).length,0);
 assert.throws(()=>customers.saveLocation(other.store,{id:l[0].id,name:'Hijack',address:'Elsewhere'}),/not found/);
 const s=f.create({customer_ref:'ORDER-ABC',po_number:'PO-2026'});assert.equal(ship.searchShipments(f.store,{q:'PO-2026'}).items[0].id,s.id);assert.equal(ship.searchShipments(other.store,{q:'PO-2026'}).total,0);
});

test('attention assignments resolve automatically when the underlying work changes',()=>{
 const f=fixture(),s=f.create(),key='quote:'+s.id;assert.ok(ops.attention(f.broker).items.some(i=>i.key===key));
 ops.assignAttention(f.broker,key,{broker_id:f.broker.id,note:'Call customer'});assert.equal(ops.attention(f.broker).items.find(i=>i.key===key).broker_id,f.broker.id);
 f.accept(s);assert.ok(!ops.attention(f.broker).items.some(i=>i.key===key));assert.throws(()=>ops.assignAttention(f.broker,key,{broker_id:f.broker.id}),/no longer/);assert.throws(()=>ops.attention(f.driver),/Brokers/);
});

test('customer agreement chooses specific zones and enforces minimum price and margin',()=>{
 const f=fixture(),s=f.create();
 rates.saveAgreement(f.broker,{store_id:f.store.id,name:'General',truck_type:'Box truck',zone:'',base_cents:1000,per_km_cents:100,per_pallet_cents:100,per_stop_cents:500,minimum_cents:5000,margin_pct:25});
 const specific={store_id:f.store.id,name:'North zone',truck_type:'Box truck',zone:'North',base_cents:2000,per_km_cents:200,per_pallet_cents:300,per_stop_cents:1000,minimum_cents:10000,margin_pct:30};rates.saveAgreement(f.broker,specific);
 const result=rates.agreementPrice(s,10,1);assert.equal(result.price,100);assert.equal(result.rate,70);assert.match(result.basis,/North zone/);
 assert.equal(rates.agreementPrice({...s,store_id:'unknown'},10,1),null);
 rates.saveAgreement(f.broker,{...specific,name:'Fixed north zone',per_km_cents:0});assert.equal(rates.agreementPrice(s,null,0).price,100);assert.throws(()=>rates.saveAgreement(f.broker,{...specific,margin_pct:200}),/Margin/);
});

test('conversation messages, attachments and unread markers respect shipment access',()=>{
 const f=fixture(),other=fixture(),s=f.create();f.assign(s);
 chat.postMessage(f.store,s.id,{body:'Fragile goods',attachment:photo});const unread=chat.messages(f.driver,s.id);assert.equal(unread.unread,1);assert.ok(unread.items[0].attachment_id);
 chat.readMessages(f.driver,s.id,unread.items[0].seq);assert.equal(chat.messages(f.driver,s.id).unread,0);assert.throws(()=>chat.messages(other.store,s.id),/not found/);
 chat.postMessage(f.driver,s.id,{body:'Acknowledged'});assert.equal(chat.messages(f.store,s.id).unread,1);
});

test('a planned trip enables sequential same-day jobs without allowing multiple loaded jobs',async()=>{
 const f=fixture(),one=f.create(),two=f.create({pickup:'Second warehouse'});f.accept(one);f.accept(two);
 const {id}=trips.saveTrip(f.broker,{driver_id:f.driver.id,service_date:'2099-01-05',name:'North run',shipment_ids:[one.id,two.id]});
 for(const s of [one,two]){ship.transition(f.broker,s.id,'offer',{driverId:f.driver.id});ship.transition(f.driver,s.id,'accept-job')}
 const plan=await trips.tripPlan(f.driver,id);assert.equal(plan.items.length,4);assert.deepEqual(plan.items.map(x=>x.kind),['pickup','delivery','pickup','delivery']);assert.ok(plan.items[2].travel_minutes>0);
 ship.transition(f.driver,one.id,'pickup',{photo});assert.throws(()=>ship.transition(f.driver,two.id,'pickup',{photo}),/current load/);
 assert.throws(()=>trips.saveTrip(f.broker,{driver_id:f.driver.id,service_date:'2099-01-05',shipment_ids:[two.id]}),/started trip/);
});

test('idempotent driver submissions replay acknowledgements and reject changed payloads',()=>{
 const f=fixture(),s=f.create();f.assign(s);const requestKey=crypto.randomUUID(),body={photo};
 const first=once(f.driver,requestKey,s.id+'/pickup',body,()=>ship.transition(f.driver,s.id,'pickup',body));
 const second=once(f.driver,requestKey,s.id+'/pickup',body,()=>{throw new Error('Should not execute twice')});assert.deepEqual(second,first);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM shipment_photos WHERE shipment_id=? AND kind='pickup'").get(s.id).n,1);
 assert.throws(()=>once(f.driver,requestKey,s.id+'/pickup',{photo,extra:'changed'},()=>{}),/different data/);
});

test('checkout uses the outstanding balance, validates signed events and avoids duplicate payments',async()=>{
 const f=fixture(),s=f.create();f.deliver(s);const i=money.listInvoices(f.store)[0];money.payInvoice(f.broker,i.id,{amountCents:2500,method:'Cash'});
 let calls=0;const request=async(resource,body,key)=>{calls++;assert.equal(body['line_items[0][price_data][unit_amount]'],'8000');return {id:'cs_test_'+n,url:'https://checkout.stripe.com/test',expires_at:Math.floor(Date.now()/1000)+3600}};
 await payments.checkout(f.store,i.id,{request});await payments.checkout(f.store,i.id,{request});assert.equal(calls,1);
 const event={id:'evt_'+n,type:'checkout.session.completed',livemode:false,data:{object:{id:'cs_test_'+n,payment_status:'paid',currency:'cad',amount_total:8000,client_reference_id:i.id,metadata:{invoice_id:i.id},payment_intent:'pi_'+n}}};
 const raw=Buffer.from(JSON.stringify(event)),stamp=Math.floor(Date.now()/1000),sig=crypto.createHmac('sha256','whsec_unit').update(stamp+'.').update(raw).digest('hex');
 assert.deepEqual(payments.verifyWebhook(raw,`t=${stamp},v1=${sig}`),event);assert.throws(()=>payments.verifyWebhook(Buffer.from('{}'),`t=${stamp},v1=${sig}`),/signature/);
 payments.processPayment(event);assert.equal(money.getInvoice(f.store,i.id).balance,0);assert.equal(payments.processPayment(event).duplicate,true);
 payments.processPayment({...event,id:'evt_other_'+n});assert.equal(money.getInvoice(f.store,i.id).ledger.filter(e=>e.method==='Credit card').length,1);
});

test('mismatched payments enter reconciliation and invoice reminders are deduplicated',async()=>{
 const f=fixture(),s=f.create();f.deliver(s);const i=money.listInvoices(f.store)[0];
 await payments.checkout(f.store,i.id,{request:async()=>({id:'cs_review_'+n,url:'https://checkout.stripe.com/review',expires_at:Math.floor(Date.now()/1000)+3600})});
 const event={id:'evt_review_'+n,type:'checkout.session.completed',data:{object:{id:'cs_review_'+n,payment_status:'paid',currency:'usd',amount_total:10500,client_reference_id:i.id,metadata:{invoice_id:i.id}}}};
 assert.equal(payments.processPayment(event).review,true);assert.equal(money.getInvoice(f.store,i.id).balance,105);
 const first=payments.remindInvoices(f.broker);assert.ok(first.queued>=1);assert.equal(payments.remindInvoices(f.broker).queued,0);
});

test('mail queue retains failed links for retry and redacts successful messages',async()=>{
 const id=mail.queueMail('mail@test.test','Subject','One-use link');const now=Date.now();
 await mail.drainMail({now,send:async()=>{throw new Error('Temporary')}});assert.equal(db.prepare('SELECT status FROM mail_jobs WHERE id=?').get(id).status,'retry');
 await mail.drainMail({now:now+31000,send:async()=> 'sent'});const job=db.prepare('SELECT status,body FROM mail_jobs WHERE id=?').get(id);assert.equal(job.status,'sent');assert.equal(job.body,null);
});


test('payment reconciliation matches the verified provider reference without recording another payment',async()=>{
 const f=fixture(),s=f.create();f.deliver(s);const i=money.listInvoices(f.store)[0],ref='pi_reconcile_'+n;
 await payments.checkout(f.store,i.id,{request:async()=>({id:'cs_reconcile_'+n,url:'https://checkout.stripe.com/reconcile',expires_at:Math.floor(Date.now()/1000)+3600})});
 const paid=money.payInvoice(f.broker,i.id,{method:'Credit card',ref}),entry=paid.ledger.at(-1);
 const event={id:'evt_reconcile_'+n,type:'checkout.session.completed',data:{object:{id:'cs_reconcile_'+n,payment_intent:ref,payment_status:'paid',currency:'cad',amount_total:10500,client_reference_id:i.id,metadata:{invoice_id:i.id}}}};
 assert.equal(payments.processPayment(event).review,true);
 payments.reconcile(f.broker,event.id,{entry_id:entry.id,reason:'Matched the card receipt recorded by operations'});
 assert.equal(money.getInvoice(f.store,i.id).ledger.filter(e=>e.kind==='payment').length,1);
 assert.equal(db.prepare('SELECT status FROM payment_events WHERE id=?').get(event.id).status,'reconciled');
});

test('financial history does not expose customer prices to drivers or driver pay to stores',async()=>{
 const f=fixture(),s=f.create();f.deliver(s);const i=money.listInvoices(f.store)[0];money.payInvoice(f.broker,i.id,{method:'Cash'});
 const {listEvents}=await import('../shared/backend/modules/events/service.js');
 assert.ok(listEvents(s.id,f.broker).some(e=>e.text.startsWith('Invoice payment:')));
 assert.ok(listEvents(s.id,f.store).some(e=>e.text.startsWith('Invoice payment:')));
 assert.ok(!listEvents(s.id,f.driver).some(e=>e.text.startsWith('Invoice payment:')));
});


test('conversation notifications reach store colleagues without notifying the author',()=>{
 const f=fixture(),s=f.create(),staff={id:'colleague-'+n,role:'store',name:'Colleague',email:'colleague-'+n+'@test.test'};
 db.prepare("INSERT INTO users(id,role,name,email,password_hash) VALUES(?,'store',?,?,?)").run(staff.id,staff.name,staff.email,'unused');
 db.prepare("INSERT INTO store_members(user_id,store_id,permission) VALUES(?,?,'booking')").run(staff.id,f.store.id);
 chat.postMessage(f.store,s.id,{body:'Team update'});
 assert.ok(db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND shipment_id=? AND kind='message'").get(staff.id,s.id));
 assert.ok(!db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND shipment_id=? AND kind='message'").get(f.store.id,s.id));
});


test('CSV previews reject bad records and imports are atomic, tenant scoped and replay safe',async()=>{
 const {previewImport,commitImport}=await import('../shared/backend/modules/productivity/imports.js');
 const f=fixture(),other=fixture();
 const csv='pickup,destination,goods,pallets,kg,type,requested_date,po_number\r\n"Warehouse, north",Store,"Shelves ""fragile""",2,500,Box truck,2099-01-05,BULK-PO';
 const p=previewImport(f.store,{csv});assert.equal(p.valid,true);assert.equal(p.rows[0].fields.goods,'Shelves "fragile"');
 const before=ship.listShipments(f.store).length;
 assert.throws(()=>commitImport(f.store,{csv:csv.replace('500','-1'),preview_hash:p.hash}),/changed/);assert.equal(ship.listShipments(f.store).length,before);
 const first=commitImport(f.store,{csv,preview_hash:p.hash});assert.equal(first.shipment_ids.length,1);assert.equal(ship.listShipments(f.store).length,before+1);
 const replay=commitImport(f.store,{csv,preview_hash:p.hash});assert.equal(replay.replayed,true);assert.deepEqual(replay.shipment_ids,first.shipment_ids);
 assert.equal(previewImport(other.store,{csv}).already_imported,false);
 const bad=previewImport(f.store,{csv:csv+'\r\n"Warehouse, north",Store,Goods,0,500,Box truck,2099-02-31,BAD'});assert.equal(bad.valid,false);assert.ok(bad.rows[1].errors.length>=2);
 assert.throws(()=>commitImport(f.store,{csv:csv+'\r\n"Warehouse, north",Store,Goods,0,500,Box truck,2099-02-31,BAD',preview_hash:bad.hash}),/invalid row/);
 assert.throws(()=>previewImport({...f.store,store_permission:'tracking'},{csv}),/permission/);
});

test('CSV parsing preserves multiline fields and spreadsheet exports neutralize formulas',async()=>{
 const {parseCsv,csvRows}=await import('../shared/backend/modules/productivity/csv.js');
 assert.deepEqual(parseCsv('\uFEFFa,b\r\n"multi\nline","say ""hello"""'),[['a','b'],['multi\nline','say "hello"']]);
 assert.throws(()=>parseCsv('é'.repeat(600000)),/1 MB/);
 assert.throws(()=>parseCsv('a,b\n"not closed'),/Unclosed/);assert.throws(()=>parseCsv('a,b\n"closed"x,y'),/Unexpected/);
 assert.match(csvRows([['=HYPERLINK("bad")','+123','normal']]),/^"'=HYPERLINK/);
});

test('follow-ups track revisions, reject stale edits and issue one due reminder per revision',async()=>{
 const {saveFollowup,followups,checkFollowups}=await import('../shared/backend/modules/productivity/followups.js');
 const f=fixture(),s=f.create(),t=saveFollowup(f.broker,{title:'Confirm site access',shipment_id:s.id,due_at:new Date(Date.now()-1000).toISOString(),priority:'urgent'});
 assert.equal(followups(f.broker,{mine:true}).items.find(x=>x.id===t.id).overdue,true);
 assert.ok(checkFollowups().reminded>=1);assert.equal(checkFollowups().reminded,0);
 assert.throws(()=>saveFollowup(f.broker,{id:t.id,version:0,status:'done'}),/changed/);
 const done=saveFollowup(f.broker,{id:t.id,version:t.version,status:'done'});assert.ok(done.completed_at);assert.equal(followups(f.broker).items.some(x=>x.id===t.id),false);
 const reopened=saveFollowup(f.broker,{id:t.id,version:done.version,status:'open'});assert.equal(checkFollowups().reminded,1);
 assert.equal(followups(f.broker).items.find(x=>x.id===t.id).history.length,3);
 assert.throws(()=>followups(f.store),/Brokers/);assert.throws(()=>saveFollowup(f.broker,{title:'Invalid',due_at:'soon'}),/due date/);
});

test('arrival records are authorized, allow retry visits and close with the observed completion time',async()=>{
 const {arrive}=await import('../shared/backend/modules/checkins/service.js'),{checkinsFor,observedTime}=await import('../shared/backend/modules/checkins/times.js');
 const {recover}=await import('../shared/backend/modules/shipments/recovery.js');
 const f=fixture(),s=f.create();f.assign(s);const start=Date.now()-30*60000;
 arrive(f.driver,s.id,{place:'pickup',observed_at:new Date(start).toISOString(),lat:51,lng:-114});arrive(f.driver,s.id,{place:'pickup'});assert.equal(checkinsFor(s.id).length,1);
 assert.throws(()=>arrive(f.store,s.id,{place:'pickup'}),/assigned driver/);
 ship.transition(f.driver,s.id,'pickup',{photo,observed_at:new Date(start+10*60000).toISOString()});assert.equal(checkinsFor(s.id)[0].minutes,10);
 arrive(f.driver,s.id,{place:'destination',observed_at:new Date(start+15*60000).toISOString()});
 recover(f.driver,s.id,'fail-delivery',{reason:'Receiver unavailable',observed_at:new Date(start+20*60000).toISOString()});
 recover(f.broker,s.id,'retry-delivery',{reason:'Receiver confirmed availability',requested_date:'2099-01-05'});
 arrive(f.driver,s.id,{place:'destination',observed_at:new Date(start+25*60000).toISOString()});
 ship.transition(f.driver,s.id,'deliver',{photo,signature:photo,recipient:'Sam',pod:'Received',observed_at:new Date(start+30*60000).toISOString()});
 const visits=checkinsFor(s.id);assert.equal(visits.length,3);assert.ok(visits.every(v=>v.departed_at));assert.equal(visits[2].minutes,5);
 assert.throws(()=>observedTime(new Date(Date.now()+3600e3).toISOString()),/Device time/);
});

test('saved delivery views are personal and filtered exports preserve tenant and price boundaries',async()=>{
 const {saveView,deliveryViews,deleteView,deliveryCsv}=await import('../shared/backend/modules/productivity/views.js');
 const f=fixture(),other=fixture();f.create({goods:'=HYPERLINK("unsafe")',po_number:'EXPORT-PO'});other.create({po_number:'OTHER-PO'});
 const saved=saveView(f.store,{name:'My pending jobs',filters:{q:'EXPORT-PO',status:'open',from:'2099-01-01',to:'2099-01-31'}});assert.equal(saved.length,1);assert.equal(deliveryViews(other.store).length,0);
 deleteView(other.store,saved[0].id);assert.equal(deliveryViews(f.store).length,1);
 const csv=deliveryCsv(f.store,{q:'EXPORT-PO'});assert.ok(csv.includes('EXPORT-PO'));assert.ok(!csv.includes('OTHER-PO'));assert.ok(!csv.includes('Driver rate CAD'));assert.ok(csv.includes("'=HYPERLINK"));
 assert.ok(!deliveryCsv({...f.store,store_permission:'tracking'},{q:'EXPORT-PO'}).includes('Customer price CAD'));
 assert.throws(()=>saveView(f.store,{name:'Bad',filters:{from:'2099-02-31'}}),/valid date/);
 deleteView(f.store,saved[0].id);assert.equal(deliveryViews(f.store).length,0);
});


test('bulk import rolls back earlier rows and its batch record if storage rejects a later row',async()=>{
 const {previewImport,commitImport}=await import('../shared/backend/modules/productivity/imports.js');const f=fixture();
 const csv='pickup,destination,goods,pallets,kg,type\nWarehouse,Branch,Valid first row,1,100,Box truck\nWarehouse,Branch,Storage failure,1,100,Box truck';
 const preview=previewImport(f.store,{csv});assert.equal(preview.valid,true);
 db.exec("CREATE TRIGGER reject_test_import BEFORE INSERT ON shipments WHEN NEW.goods='Storage failure' BEGIN SELECT RAISE(ABORT,'Simulated storage failure'); END");
 try{assert.throws(()=>commitImport(f.store,{csv,preview_hash:preview.hash}),/Simulated storage failure/);assert.equal(ship.listShipments(f.store).length,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM booking_imports WHERE store_id=?').get(f.store.id).n,0)}finally{db.exec('DROP TRIGGER reject_test_import')}
});

test('intermediate arrival records follow stop order and close with stop completion',async()=>{
 const {arrive}=await import('../shared/backend/modules/checkins/service.js'),{checkinsFor}=await import('../shared/backend/modules/checkins/times.js'),stops=await import('../shared/backend/modules/stops/service.js');
 const f=fixture(),s=f.create({stops:['First store','Second store']});f.assign(s);ship.transition(f.driver,s.id,'pickup',{photo});
 const list=stops.stopsOf(s.id);assert.throws(()=>arrive(f.driver,s.id,{place:'stop:'+list[1].id}),/next unfinished/);
 assert.throws(()=>arrive(f.driver,s.id,{place:'destination'}),/remaining stops/);
 arrive(f.driver,s.id,{place:'stop:'+list[0].id});stops.completeStop(f.driver,ship.findVisible(f.driver,s.id),list[0].id,{recipient:'Sam',photo});
 assert.ok(checkinsFor(s.id)[0].departed_at);arrive(f.driver,s.id,{place:'stop:'+list[1].id});assert.equal(checkinsFor(s.id).length,2);
});
