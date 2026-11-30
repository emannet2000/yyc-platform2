import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-advanced-'));
Object.assign(process.env,{NODE_ENV:'test',DB_PATH:path.join(tmp,'yyc.db'),UPLOAD_DIR:path.join(tmp,'uploads'),GEO_OFFLINE:'1',SMTP_HOST:'',TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM:'',STRIPE_SECRET_KEY:'sk_test_unit',STRIPE_WEBHOOK_SECRET:'whsec_unit',STRIPE_ALLOW_LIVE:'0',BACKUP_S3_BUCKET:'',WEBHOOK_DELIVERY_ENABLED:'0',QBO_SYNC_ENABLED:'0',INTEGRATION_MASTER_KEY:'ab'.repeat(32),QBO_CLIENT_ID:'test',QBO_CLIENT_SECRET:'test-secret',QBO_REDIRECT_URI:'http://localhost/api/accounting/callback',QBO_ENV:'sandbox',REQUIRE_VERIFIED_EMAIL:'0',QBO_SERVICE_ITEM_ID:'1',QBO_TAX_CODE_ID:'2'});
let custody,fleet,receiver,surcharges,claims,planning,integrations,accounting,risk,recovery,db,auth,accounts,customers,ops,rates,chat,trips,payments,ship,docs,money,once,mail,permissions,n=0;
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',photo={dataUrl:image,lat:51,lng:-114};
before(async()=>{
 execFileSync(process.execPath,['shared/scripts/migrate.js'],{env:process.env,stdio:'pipe'});
 ({db}=await import('../shared/backend/db/index.js'));
 auth=await import('../shared/backend/modules/auth/service.js');accounts=await import('../shared/backend/modules/accounts/service.js');customers=await import('../shared/backend/modules/customers/service.js');ops=await import('../shared/backend/modules/operations/service.js');rates=await import('../shared/backend/modules/agreements/service.js');chat=await import('../shared/backend/modules/conversations/service.js');trips=await import('../shared/backend/modules/trips/service.js');payments=await import('../shared/backend/modules/payments/service.js');ship=await import('../shared/backend/modules/shipments/service.js');docs=await import('../shared/backend/modules/documents/service.js');money=await import('../shared/backend/modules/money/service.js');({once}=await import('../shared/backend/idempotency.js'));mail=await import('../shared/backend/modules/accounts/mail.js');permissions=await import('../shared/backend/modules/accounts/permissions.js');
 custody=await import('../shared/backend/modules/custody/service.js');fleet=await import('../shared/backend/modules/fleet/service.js');receiver=await import('../shared/backend/modules/receiver/service.js');surcharges=await import('../shared/backend/modules/surcharges/service.js');claims=await import('../shared/backend/modules/claims/service.js');planning=await import('../shared/backend/modules/planning/service.js');integrations=await import('../shared/backend/modules/integrations/service.js');accounting=await import('../shared/backend/modules/accounting/service.js');risk=await import('../shared/backend/modules/risk/service.js');recovery=await import('../shared/backend/modules/shipments/recovery.js');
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

test('fleet safety defects, inspections, service dates and maintenance block assignment',()=>{
 const f=fixture(),s=f.create();f.accept(s);
 fleet.saveFleet(f.broker,{driver_id:f.driver.id,inspection_days:1});assert.throws(()=>ship.transition(f.broker,s.id,'offer',{driverId:f.driver.id}),/inspection/);
 fleet.fleetEvent(f.driver,{driver_id:f.driver.id,kind:'inspection',passed:true,note:'Daily checks passed'});
 fleet.fleetEvent(f.driver,{driver_id:f.driver.id,kind:'defect',blocking:true,note:'Brake fault'});assert.equal(fleet.readiness(f.driver.id).ready,false);
 const defect=fleet.fleet(f.driver)[0].events.find(e=>e.kind==='defect');fleet.fleetEvent(f.broker,{driver_id:f.driver.id,kind:'resolve',defect_id:defect.id,note:'Repaired and verified'});
 fleet.maintenance(f.broker,{driver_id:f.driver.id,from_date:'2099-01-05',to_date:'2099-01-06',note:'Scheduled inspection'});assert.throws(()=>ship.transition(f.broker,s.id,'offer',{driverId:f.driver.id}),/maintenance/);
 assert.throws(()=>fleet.fleetEvent(f.store,{driver_id:f.driver.id,kind:'inspection',passed:true,note:'Unauthorised'}),/denied/);
});
test('manifest scans enforce pickup, delivery, duplicate protection and tenant access',()=>{
 const f=fixture(),other=fixture(),s=f.create();const m=custody.addUnit(f.store,s.id,{label:'Pallet 1',code:'PALLET-1'});f.assign(s);
 assert.throws(()=>ship.transition(f.driver,s.id,'pickup',{photo}),/Scan every/);assert.throws(()=>custody.manifest(other.store,s.id),/not found/);
 assert.throws(()=>custody.normalizeCode('123456789012345678'),/check digit/);
 custody.scan(f.driver,s.id,{code:'PALLET-1',kind:'pickup'});assert.throws(()=>custody.scan(f.driver,s.id,{code:'PALLET-1',kind:'pickup'}),/Duplicate/);
 assert.throws(()=>recovery.recover(f.broker,s.id,'release',{reason:'Wrong driver'}),/Reset mistaken/);
 custody.resetScan(f.broker,s.id,{code:'PALLET-1',reason:'Scanner test'});custody.scan(f.driver,s.id,{code:'PALLET-1',kind:'pickup'});
 ship.transition(f.driver,s.id,'pickup',{photo});assert.throws(()=>ship.transition(f.driver,s.id,'deliver',{photo,signature:photo,recipient:'Sam',pod:'Here'}),/Scan delivery/);
 custody.scan(f.driver,s.id,{code:'PALLET-1',kind:'delivery'});ship.transition(f.driver,s.id,'deliver',{photo,signature:photo,recipient:'Sam',pod:'Here'});assert.equal(custody.manifest(f.store,s.id).units[0].state,'delivered');assert.match(custody.labelSvg(f.store,s.id,m.units[0].id),/<svg/);
});
test('handover requires every loaded barcode and preserves custody history',()=>{
 const f=fixture(),replacement=fixture(),s=f.create();custody.addUnit(f.store,s.id,{label:'Carton',code:'HANDOVER-1'});f.assign(s);custody.scan(f.driver,s.id,{code:'HANDOVER-1',kind:'pickup'});ship.transition(f.driver,s.id,'pickup',{photo});
 const b={driverId:replacement.driver.id,handover:true,reason:'Vehicle replacement'};assert.throws(()=>recovery.recover(f.broker,s.id,'handover',b),/every loaded/);recovery.recover(f.broker,s.id,'handover',{...b,handover_codes:'HANDOVER-1'});const m=custody.manifest(f.store,s.id);assert.equal(m.units[0].custodian,replacement.driver.id);assert.equal(m.events.at(-1).kind,'handover');
});
test('receiver updates are capability scoped and rescheduling reopens commercial approval',()=>{
 const f=fixture(),s=f.create();f.assign(s);const token=db.prepare('SELECT track_token FROM shipments WHERE id=?').get(s.id).track_token;
 receiver.receiverUpdate(token,{kind:'hours',text:'Weekdays 09:00–16:00'},'unit');const p=receiver.receiverUpdate(token,{kind:'reschedule',requested_date:'2099-01-06',text:'Receiving team away'},'unit');assert.equal(ship.findVisible(f.broker,s.id).requested_date,'2099-01-05');
 receiver.decideReceiver(f.broker,s.id,{request_id:p.requests.find(r=>r.kind==='reschedule').id,status:'accepted',reason:'Customer contacted'});assert.equal(ship.findVisible(f.store,s.id).status,'Awaiting quote');assert.equal(ship.findVisible(f.store,s.id).driver_id,null);
 assert.throws(()=>receiver.receiverPortal('invalid'),/not found/);db.prepare("UPDATE shipments SET status='Delivered',arrived_at='2000-01-01' WHERE id=?").run(s.id);assert.throws(()=>receiver.receiverPortal(token),/expired/);
});
test('approved surcharges create additive debit notes and preserve payments and base invoice',()=>{
 const f=fixture(),s=f.create();rates.saveAgreement(f.broker,{store_id:f.store.id,name:'Contract',truck_type:'Box truck',base_cents:10000,per_km_cents:0,per_pallet_cents:0,per_stop_cents:0,minimum_cents:0,margin_pct:30,fuel_pct:10});f.deliver(s);
 const i=money.listInvoices(f.store)[0];money.invoiceEntry(f.broker,i.id,{kind:'payment',amountCents:5000,method:'Cash'});
 const proposals=surcharges.proposeCharges(f.broker,s.id);assert.equal(proposals[0].amount_cents,1000);assert.equal(money.getInvoice(f.store,i.id).total_cents,10500);
 surcharges.decideCharge(f.broker,s.id,{proposal_id:proposals[0].id,state:'approved',reason:'Contract fuel surcharge'});const updated=money.getInvoice(f.store,i.id);assert.equal(updated.original_total_cents,10500);assert.equal(updated.total_cents,11550);assert.equal(updated.balance_cents,6550);assert.equal(updated.debits.length,1);assert.equal(surcharges.proposeCharges(f.broker,s.id).length,1);
 money.invoiceEntry(f.broker,i.id,{kind:'payment',amountCents:6550,method:'Cash'});assert.equal(money.getInvoice(f.store,i.id).balance_cents,0);
});
test('claims hide private notes, reject stale decisions, and settle exactly once',()=>{
 const f=fixture(),s=f.create();f.deliver(s);let c=claims.openClaim(f.store,{shipment_id:s.id,title:'Damaged carton',description:'Crushed corner',claimed_cents:1000});c=claims.updateClaim(f.broker,c.id,{version:c.version,status:'review',reason:'Evidence received',note:'Internal assessment',private:true});assert.equal(claims.claimDetail(f.store,c.id).notes.length,0);
 assert.throws(()=>claims.updateClaim(f.broker,c.id,{version:1,status:'approved',reason:'Okay',approved_cents:1000}),/changed/);c=claims.updateClaim(f.broker,c.id,{version:c.version,status:'approved',reason:'Carrier responsibility',approved_cents:1000});c=claims.settleClaim(f.broker,c.id,{version:c.version,type:'credit',reason:'Damage settlement'});claims.settleClaim(f.broker,c.id,{version:c.version,type:'credit',reason:'Retry'});assert.equal(money.listInvoices(f.store)[0].credit_cents,1000);
});
test('dispatch scenarios hold assignments fixed, apply offers only, and reject stale snapshots',()=>{
 const f=fixture(),s=f.create({requested_date:'2098-01-07'});f.accept(s);let run=planning.planDispatch(f.broker,{service_date:'2098-01-07'});assert.ok(run.plans[0].routes.length);assert.equal(ship.findVisible(f.broker,s.id).status,'Ready to assign');
 db.prepare('UPDATE shipments SET notes=? WHERE id=?').run('Changed',s.id);assert.throws(()=>planning.applyPlan(f.broker,run.id,0),/changed/);run=planning.planDispatch(f.broker,{service_date:'2098-01-07'});planning.applyPlan(f.broker,run.id,0);assert.equal(ship.findVisible(f.broker,s.id).status,'Offered');assert.throws(()=>planning.applyPlan(f.broker,run.id,0),/already/);
 assert.throws(()=>planning.planDispatch(f.broker,{service_date:'2098-01-07',excluded_driver_ids:{}}),/Choose excluded/);
});
test('API keys enforce scope, tenant, expiry, revocation and booking idempotency',()=>{
 const f=fixture(),other=fixture(),key=integrations.createClient(f.store,{name:'ERP',scopes:['bookings:write','shipments:read']});const a=integrations.apiActor('Bearer '+key.token,'bookings:write'),body={pickup:'A',destination:'B',goods:'Cartons',kg:10,pallets:1,type:'Box truck',requested_date:'2099-01-05'};
 const s=integrations.apiBook(a,'booking-unique-0001',body);assert.equal(integrations.apiBook(a,'booking-unique-0001',body).id,s.id);assert.throws(()=>integrations.apiBook(a,'booking-unique-0001',{...body,kg:20}),/different/);assert.throws(()=>integrations.apiShipment({...a,id:other.store.id},s.id),/not found/);
 const read=integrations.createClient(f.store,{name:'Read only',scopes:['shipments:read']});assert.throws(()=>integrations.apiActor('Bearer '+read.token,'bookings:write'),/scope/);integrations.revokeClient(f.store,key.id);assert.throws(()=>integrations.apiActor('Bearer '+key.token,'shipments:read'),/revoked/);
 db.prepare("UPDATE api_clients SET expires_at='2000-01-01' WHERE id=?").run(read.id);assert.throws(()=>integrations.apiActor('Bearer '+read.token,'shipments:read'),/expired/);
});
test('webhooks sign immutable events, retry with stable event IDs, and reject private DNS',async()=>{
 const f=fixture(),e=integrations.createEndpoint(f.store,{url:'https://receiver.example/webhooks'}),s=f.create();let sent;
 const failure=await integrations.drainWebhooks({enabled:true,send:async(url,body,headers)=>{sent={body,headers};throw new Error('Offline')}});assert.equal(failure.sent,0);const row=db.prepare('SELECT * FROM webhook_deliveries WHERE endpoint_id=?').get(e.id);assert.equal(row.status,'retry');
 const stamp=sent.headers['YYC-Signature'].split(',')[0].slice(2);assert.equal(sent.headers['YYC-Signature'].split('v1=')[1],crypto.createHmac('sha256',e.secret).update(stamp+'.'+sent.body).digest('hex'));
 integrations.retryWebhook(f.store,row.id);await integrations.drainWebhooks({enabled:true,send:async(url,body,headers)=>{assert.equal(headers['YYC-Event-Id'],row.event_id);assert.equal(body,row.payload)}});assert.equal(db.prepare('SELECT status FROM webhook_deliveries WHERE id=?').get(row.id).status,'sent');
 for(const url of ['https://127.0.0.1/x','https://[::1]/x','http://example.com/x','https://user:pass@example.com/x'])assert.throws(()=>integrations.endpointUrl(url));
 await assert.rejects(()=>integrations.sendWebhook('https://receiver.example','{}',{}, {resolve:async()=>[{address:'192.168.1.1',family:4}]}),/private/);
 assert.equal(integrations.publicAddress('::ffff:127.0.0.1'),false);assert.equal(JSON.parse(row.payload).data.id,s.id);
});
test('exception watch explains scores and respects broker authorization',async()=>{
 const f=fixture(),s=f.create();db.prepare("UPDATE shipments SET updated_at='2000-01-01' WHERE id=?").run(s.id);const r=await risk.exceptionRisks(f.broker,{track:async()=>({}),now:Date.now()});assert.ok(r.items.find(x=>x.shipment_id===s.id).reasons.some(x=>x.includes('quote')));assert.match(r.method,/not predicted/);await assert.rejects(()=>risk.exceptionRisks(f.store),/Only brokers/);
});
test('QuickBooks OAuth is single use, tokens encrypted, export retries stable and totals reviewed',async()=>{
 const f=fixture(),authUrl=new URL(accounting.authorizeAccounting(f.broker).url),state=authUrl.searchParams.get('state');const request=async()=>({ok:true,json:async()=>({access_token:'access-test',refresh_token:'refresh-test',expires_in:3600})});await accounting.connectAccounting({state,code:'code',realmId:'12345'},request);assert.doesNotMatch(db.prepare('SELECT access_secret FROM accounting_connection').get().access_secret,/access-test/);await assert.rejects(()=>accounting.connectAccounting({state,code:'code',realmId:'12345'},request),/state/);
 const s=f.create();f.deliver(s);accounting.queueAccounting(f.broker);const requests=new Map();const send=async(kind,payload,j)=>{const prior=requests.get(j.id);if(prior)assert.deepEqual(payload,prior);requests.set(j.id,payload);if(kind==='Customer')return {Id:'C-'+j.id};if(kind==='Invoice')return {Id:'I-'+j.id,TotalAmt:105};return {Id:'P-'+j.id}};
 await accounting.drainAccounting({enabled:true,send});const inv=db.prepare("SELECT * FROM accounting_jobs WHERE local_key=?").get('12345:invoice:'+money.listInvoices(f.store)[0].id);assert.equal(inv.status,'sent');const count=requests.size;accounting.queueAccounting(f.broker);await accounting.drainAccounting({enabled:true,send});assert.equal(requests.size,count);
 db.prepare('UPDATE invoices SET subtotal_cents=subtotal_cents+1 WHERE shipment_id=?').run(s.id);accounting.queueAccounting(f.broker);assert.equal(db.prepare('SELECT status FROM accounting_jobs WHERE id=?').get(inv.id).status,'review');assert.throws(()=>accounting.resolveAccounting(f.broker,inv.id,{action:'retry'}),/Reconcile/);
});

test('QuickBooks preserves the outbound body and request ID after a lost acknowledgement',async()=>{
 const f=fixture(),s=f.create();f.deliver(s);accounting.queueAccounting(f.broker);const i=money.listInvoices(f.store)[0],job=db.prepare('SELECT * FROM accounting_jobs WHERE local_key=?').get('12345:invoice:'+i.id);let lost=true;const remote=new Map(),bodies=[];
 const request=async(url,opts)=>{const u=new URL(url);assert.equal(u.origin,'https://sandbox-quickbooks.api.intuit.com');assert.equal(u.searchParams.get('requestid'),job.id);bodies.push(opts.body);if(!remote.has(job.id))remote.set(job.id,{Id:'remote-unique-invoice',TotalAmt:105});if(lost){lost=false;throw new Error('Acknowledgement lost')}return {ok:true,json:async()=>({Invoice:remote.get(job.id)})}};
 const send=async(kind,payload,j)=>{if(j.id!==job.id)return {Id:'other-'+j.id,TotalAmt:kind==='Invoice'?JSON.parse(j.payload).total_cents/100:JSON.parse(j.payload).amount_cents/100};return accounting.qboRequest(kind,payload,j,{request})};
 await accounting.drainAccounting({enabled:true,send});assert.equal(db.prepare('SELECT status FROM accounting_jobs WHERE id=?').get(job.id).status,'retry');
 accounting.resolveAccounting(f.broker,job.id,{action:'retry'});const prior=process.env.QBO_SERVICE_ITEM_ID;process.env.QBO_SERVICE_ITEM_ID='changed-mapping';await accounting.drainAccounting({enabled:true,send});process.env.QBO_SERVICE_ITEM_ID=prior;
 assert.equal(remote.size,1);assert.equal(bodies.length,2);assert.equal(bodies[0],bodies[1]);assert.equal(db.prepare('SELECT status FROM accounting_jobs WHERE id=?').get(job.id).status,'sent');
 db.prepare('UPDATE invoices SET total_cents=total_cents+1 WHERE id=?').run(i.id);accounting.queueAccounting(f.broker);accounting.resolveAccounting(f.broker,job.id,{action:'reconciled',remote_id:'remote-unique-invoice',reason:'Verified the corrected total in QuickBooks'});accounting.queueAccounting(f.broker);assert.equal(db.prepare('SELECT status FROM accounting_jobs WHERE id=?').get(job.id).status,'sent');
});
test('intermediate and return scans enforce the correct location and retain removed-unit audit',()=>{
 const f=fixture(),s=f.create({stops:['Intermediate store']});const stop=db.prepare('SELECT id FROM shipment_stops WHERE shipment_id=?').get(s.id).id;
 custody.addUnit(f.store,s.id,{label:'Stop carton',code:'STOP-UNIT',stop_id:stop});custody.addUnit(f.store,s.id,{label:'Final carton',code:'FINAL-UNIT'});f.assign(s);
 for(const code of ['STOP-UNIT','FINAL-UNIT'])custody.scan(f.driver,s.id,{code,kind:'pickup'});ship.transition(f.driver,s.id,'pickup',{photo});
 assert.throws(()=>custody.scan(f.driver,s.id,{code:'STOP-UNIT',kind:'delivery'}),/different stop/);assert.throws(()=>custody.custodyGate(s.id,'stop',stop),/units for this stop/);custody.scan(f.driver,s.id,{code:'STOP-UNIT',kind:'delivery',stop_id:stop});custody.custodyGate(s.id,'stop',stop);
 recovery.recover(f.driver,s.id,'fail-delivery',{reason:'Final site closed'});recovery.recover(f.broker,s.id,'return',{reason:'Return final carton'});assert.throws(()=>recovery.recover(f.driver,s.id,'confirm-return',{reason:'Back',recipient:'Warehouse',photo}),/Scan all remaining/);custody.scan(f.driver,s.id,{code:'FINAL-UNIT',kind:'return'});recovery.recover(f.driver,s.id,'confirm-return',{reason:'Back',recipient:'Warehouse',photo});assert.equal(custody.manifest(f.store,s.id).units.find(u=>u.code==='FINAL-UNIT').state,'returned');
 const another=f.create({requested_date:'2099-02-01'}),m=custody.addUnit(f.store,another.id,{label:'Mistaken unit',code:'REMOVABLE-UNIT'});f.assign(another);custody.scan(f.driver,another.id,{code:'REMOVABLE-UNIT',kind:'pickup'});custody.resetScan(f.broker,another.id,{code:'REMOVABLE-UNIT',reason:'Wrong manifest'});custody.removeUnit(f.store,another.id,m.units[0].id);const history=custody.manifest(f.store,another.id);assert.equal(history.units.length,0);assert.equal(history.events.length,2);
});
test('a failed inspection blocks dispatch even when inspection intervals are disabled',()=>{
 const f=fixture(),s=f.create();f.accept(s);fleet.fleetEvent(f.driver,{driver_id:f.driver.id,kind:'inspection',passed:false,note:'Unsafe tyres'});assert.throws(()=>ship.transition(f.broker,s.id,'offer',{driverId:f.driver.id}),/inspection failed/);fleet.fleetEvent(f.driver,{driver_id:f.driver.id,kind:'inspection',passed:true,note:'New tyres checked'});ship.transition(f.broker,s.id,'offer',{driverId:f.driver.id});
});

test('booking changes revoke old surcharge approvals and debit notes respect overpayments',()=>{
 const f=fixture();rates.saveAgreement(f.broker,{store_id:f.store.id,name:'Fuel contract',truck_type:'Box truck',base_cents:10000,per_km_cents:0,per_pallet_cents:0,per_stop_cents:0,minimum_cents:0,margin_pct:30,fuel_pct:10});const pending=f.create();f.accept(pending);let proposal=surcharges.proposeCharges(f.broker,pending.id)[0];surcharges.decideCharge(f.broker,pending.id,{proposal_id:proposal.id,state:'approved',reason:'Contract confirmed'});recovery.recover(f.store,pending.id,'edit',{requested_date:'2099-01-06',reason:'Different service date'});assert.equal(surcharges.charges(f.store,pending.id)[0].state,'rejected');
 const s=f.create({requested_date:'2099-02-05'});f.deliver(s);const i=money.listInvoices(f.store).find(i=>i.shipment_id===s.id);money.invoiceEntry(f.broker,i.id,{kind:'payment',method:'Cash',amountCents:10500});money.invoiceEntry(f.broker,i.id,{kind:'credit',amountCents:2000,reason:'Service credit'});proposal=surcharges.proposeCharges(f.broker,s.id)[0];surcharges.decideCharge(f.broker,s.id,{proposal_id:proposal.id,state:'approved',reason:'Fuel agreed separately'});const updated=money.getInvoice(f.store,i.id);assert.equal(updated.balance_cents,-950);assert.equal(updated.status,'paid');
});
test('claim selectors and evidence remain scoped to the customer and API verification policy applies',()=>{
 const f=fixture(),other=fixture(),s=f.create();assert.ok(claims.claimOptions(f.store).shipments.some(x=>x.id===s.id));assert.ok(!claims.claimOptions(other.store).shipments.some(x=>x.id===s.id));assert.throws(()=>claims.claimPhotos(other.store,s.id),/not found/);assert.throws(()=>claims.claimOptions({...f.store,store_permission:'tracking'}),/billing/);
 const key=integrations.createClient(f.store,{name:'Verified owner API',scopes:['shipments:read']});process.env.REQUIRE_VERIFIED_EMAIL='1';try{assert.throws(()=>integrations.apiActor('Bearer '+key.token,'shipments:read'),/Verify/)}finally{process.env.REQUIRE_VERIFIED_EMAIL='0'}
});
