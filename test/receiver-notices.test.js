import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yyc-rcvr-'));
Object.assign(process.env,{NODE_ENV:'test',DB_PATH:path.join(tmp,'db','yyc.db'),UPLOAD_DIR:path.join(tmp,'uploads'),GEO_OFFLINE:'1',SMTP_HOST:'',TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM:'',BACKUP_S3_BUCKET:'',ANTHROPIC_API_KEY:''});
let db,receiverMod;
/** Capture the thrown error so we can assert on its properties. */
function mustThrow(fn){
  try{fn();assert.fail('Expected an error to be thrown')}
  catch(e){if(e instanceof assert.AssertionError)throw e;return e}
}
before(async()=>{
  execFileSync(process.execPath,['shared/scripts/migrate.js'],{env:process.env,stdio:'pipe'});
  ({db}=await import('../shared/backend/db/index.js'));
  receiverMod=await import('../shared/backend/modules/notifications/receiver.js');
});
const drain=()=>new Promise(r=>setImmediate(()=>setImmediate(r)));
after(async()=>{for(let i=0;i<8;i++)await drain();db.close();fs.rmSync(tmp,{recursive:true,force:true})});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
let _sid=0;
function insertShipment({id,status='In transit',receiver_phone=null,receiver_email=null,receiver_name=null,track_token=null}={}){
  id=id||'YYC-R'+String(++_sid);
  const storeId='rs'+_sid;
  try{db.prepare("INSERT OR IGNORE INTO users(id,role,name,email,password_hash) VALUES(?,?,?,?,?)").run(storeId,'store','Store',storeId+'@t.t','x');}catch{}
  try{db.prepare("INSERT OR IGNORE INTO stores(id) VALUES(?)").run(storeId);}catch{}
  db.prepare("INSERT INTO shipments(id,store_id,status,pickup,destination,goods,pallets,kg,type,track_token,receiver_phone,receiver_email,receiver_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
    id,storeId,status,'A','B','G',1,100,'Box truck',track_token||'tok'+id.replace(/\W/g,''),receiver_phone,receiver_email,receiver_name);
  return db.prepare('SELECT * FROM shipments WHERE id=?').get(id);
}

// ---------------------------------------------------------------------------
// receiverFields — validation
// ---------------------------------------------------------------------------

test('receiverFields: empty/missing fields return nulls (receiver is optional)',()=>{
  const {receiverFields}=receiverMod;
  const r=receiverFields({});
  assert.equal(r.receiver_name,null);
  assert.equal(r.receiver_phone,null);
  assert.equal(r.receiver_email,null);
});

test('receiverFields: undefined arg also returns nulls',()=>{
  const {receiverFields}=receiverMod;
  const r=receiverFields();
  assert.equal(r.receiver_name,null);
  assert.equal(r.receiver_phone,null);
  assert.equal(r.receiver_email,null);
});

test('receiverFields: invalid phone format throws 400',()=>{
  const {receiverFields}=receiverMod;
  const err=mustThrow(()=>receiverFields({receiver_phone:'notaphone'}));
  assert.equal(err.status,400);
});

test('receiverFields: valid 10-digit phone is accepted and normalized (returned as-is for storage)',()=>{
  const {receiverFields}=receiverMod;
  const r=receiverFields({receiver_phone:'403-555-0101'});
  assert.equal(r.receiver_phone,'403-555-0101');
  // digits-only also fine
  const r2=receiverFields({receiver_phone:'4035550101'});
  assert.equal(r2.receiver_phone,'4035550101');
});

test('receiverFields: invalid email throws 400',()=>{
  const {receiverFields}=receiverMod;
  const err=mustThrow(()=>receiverFields({receiver_email:'bademail'}));
  assert.equal(err.status,400);
});

test('receiverFields: valid email is lowercased and trimmed',()=>{
  const {receiverFields}=receiverMod;
  const r=receiverFields({receiver_email:'  Alice@Example.COM  '});
  assert.equal(r.receiver_email,'alice@example.com');
});

test('receiverFields: name is trimmed and truncated to 100 chars',()=>{
  const {receiverFields}=receiverMod;
  const long='A'.repeat(150);
  const r=receiverFields({receiver_name:'  Bob  '});
  assert.equal(r.receiver_name,'Bob');
  const r2=receiverFields({receiver_name:long});
  assert.equal(r2.receiver_name.length,100);
});

// ---------------------------------------------------------------------------
// notifyReceiver
// ---------------------------------------------------------------------------

test('notifyReceiver: no track_token → returns empty array (no crash)',()=>{
  const {notifyReceiver}=receiverMod;
  const s={id:'X',store_id:'s',receiver_phone:'4035550101'};
  const ch=notifyReceiver(s,'on-the-way');
  assert.deepEqual(ch,[]);
});

test('notifyReceiver: unknown kind → returns empty array',()=>{
  const {notifyReceiver}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  const ch=notifyReceiver(s,'no-such-kind');
  assert.deepEqual(ch,[]);
});

test('notifyReceiver: phone only → returns [sms], inserts pending notice',()=>{
  const {notifyReceiver}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  const ch=notifyReceiver(s,'on-the-way');
  assert.deepEqual(ch,['sms']);
  const rows=db.prepare('SELECT * FROM receiver_notices WHERE shipment_id=? AND kind=?').all(s.id,'on-the-way');
  assert.equal(rows.length,1);
  assert.ok(rows[0].status==='pending'||rows[0].status==='sending','status should be pending or sending');
  assert.equal(rows[0].channel,'sms');
});

test('notifyReceiver: email only → returns [email], inserts pending notice',()=>{
  const {notifyReceiver}=receiverMod;
  const s=insertShipment({receiver_email:'rcvr@example.com'});
  const ch=notifyReceiver(s,'on-the-way');
  assert.deepEqual(ch,['email']);
  const rows=db.prepare('SELECT * FROM receiver_notices WHERE shipment_id=? AND kind=?').all(s.id,'on-the-way');
  assert.equal(rows.length,1);
  assert.equal(rows[0].channel,'email');
});

test('notifyReceiver: phone and email → returns [sms,email]',()=>{
  const {notifyReceiver}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101',receiver_email:'rcvr2@example.com'});
  const ch=notifyReceiver(s,'on-the-way');
  assert.deepEqual(ch,['sms','email']);
});

test('notifyReceiver: second call with same kind → INSERT OR IGNORE deduplication, returns []',()=>{
  const {notifyReceiver}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  const first=notifyReceiver(s,'on-the-way');
  assert.deepEqual(first,['sms']);
  const second=notifyReceiver(s,'on-the-way');
  assert.deepEqual(second,[]);
  const count=db.prepare('SELECT count(*) AS n FROM receiver_notices WHERE shipment_id=? AND kind=?').get(s.id,'on-the-way').n;
  assert.equal(count,1);
});

test('notifyReceiver: delivered kind works',()=>{
  const {notifyReceiver}=receiverMod;
  const s=insertShipment({receiver_email:'d@example.com',status:'Delivered'});
  const ch=notifyReceiver(s,'delivered');
  assert.deepEqual(ch,['email']);
});

test('notifyReceiver: rejected kind works',()=>{
  const {notifyReceiver}=receiverMod;
  const s=insertShipment({receiver_email:'rej@example.com'});
  const ch=notifyReceiver(s,'rejected',{kind:'quote',reason:'No capacity'});
  assert.deepEqual(ch,['email']);
});

// ---------------------------------------------------------------------------
// processReceiverNotices
// ---------------------------------------------------------------------------

test('processReceiverNotices: pending notice with fake sms/email → status updated to result string',async()=>{
  const {notifyReceiver,processReceiverNotices}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101',receiver_email:'proc@example.com'});
  notifyReceiver(s,'on-the-way');
  await processReceiverNotices({sms:async()=>'sent',email:async()=>'sent'});
  const rows=db.prepare('SELECT * FROM receiver_notices WHERE shipment_id=?').all(s.id);
  for(const r of rows)assert.equal(r.status,'sent');
});

test('processReceiverNotices: send failure → status set to retry, next_attempt_at set',async()=>{
  const {notifyReceiver,processReceiverNotices}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  notifyReceiver(s,'on-the-way');
  await processReceiverNotices({sms:async()=>{throw new Error('twilio down')},email:async()=>'sent'});
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  assert.equal(row.status,'retry');
  assert.ok(row.next_attempt_at,'next_attempt_at should be set');
});

test('processReceiverNotices: after 8 failures → status set to failed:...',async()=>{
  const {notifyReceiver,processReceiverNotices}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  notifyReceiver(s,'arriving');
  // force attempts to 7 so next failure tips it over
  db.prepare("UPDATE receiver_notices SET attempts=7 WHERE shipment_id=? AND channel='sms'").run(s.id);
  // also reset status so the processor picks it up
  db.prepare("UPDATE receiver_notices SET status='retry',lease_until=NULL WHERE shipment_id=? AND channel='sms'").run(s.id);
  await processReceiverNotices({sms:async()=>{throw new Error('timeout')},email:async()=>'sent'});
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  assert.ok(row.status.startsWith('failed:'),`expected failed:..., got ${row.status}`);
});

test('processReceiverNotices: cancelled shipment → notice marked superseded, not sent',async()=>{
  const {notifyReceiver,processReceiverNotices}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  notifyReceiver(s,'on-the-way');
  // cancel the shipment after notice was queued
  db.prepare("UPDATE shipments SET status='Cancelled' WHERE id=?").run(s.id);
  let smsCalled=false;
  await processReceiverNotices({sms:async()=>{smsCalled=true;return 'sent'},email:async()=>'sent'});
  assert.equal(smsCalled,false,'sms should NOT be called for a cancelled shipment');
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  assert.equal(row.status,'superseded');
});

test('processReceiverNotices: null shipment row does NOT crash (shipment deleted after notice created)',async()=>{
  // The receiver_notices table has ON DELETE CASCADE so deleting the shipment also deletes its notices.
  // The regression being tested is that processReceiverNotices doesn't crash when it fetches
  // shipment=null for a notice that was claimed just before the row disappears.
  // We simulate this by inserting a notice directly (without a shipment) using a dangling foreign key
  // bypass, OR we simply verify that the function handles a mid-run shipment deletion gracefully
  // by confirming it completes without error even when notices reference a deleted shipment.
  const {notifyReceiver,processReceiverNotices}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  notifyReceiver(s,'on-the-way');
  // Grab the notice id before deleting the shipment (cascade will delete the notice too)
  const noticeId=db.prepare("SELECT id FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id)?.id;
  assert.ok(noticeId,'notice should have been inserted');
  // Now manually set status=sending and shipment_id to a non-existent shipment by inserting a raw orphan
  // (bypassing FK by temporarily disabling, since we need the row to exist but shipment not to)
  db.prepare('PRAGMA foreign_keys=OFF').run();
  db.prepare("INSERT OR REPLACE INTO receiver_notices(id,shipment_id,kind,channel,sent_to,status,subject,body,attempts) VALUES(?,'DELETED-SHIP','on-the-way','sms','4035550101','pending','subj','body',0)").run(noticeId);
  db.prepare('PRAGMA foreign_keys=ON').run();
  // processReceiverNotices must not throw even though shipment lookup returns null
  await assert.doesNotReject(()=>processReceiverNotices({sms:async()=>'sent',email:async()=>'sent'}));
  // The notice should have been superseded (shipment null → treated as missing)
  const row=db.prepare("SELECT status FROM receiver_notices WHERE id=?").get(noticeId);
  assert.equal(row?.status,'superseded');
});

test('processReceiverNotices: Returned shipment + on-the-way kind → superseded',async()=>{
  const {notifyReceiver,processReceiverNotices}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  notifyReceiver(s,'on-the-way');
  db.prepare("UPDATE shipments SET status='Returned' WHERE id=?").run(s.id);
  let smsCalled=false;
  await processReceiverNotices({sms:async()=>{smsCalled=true;return 'sent'},email:async()=>'sent'});
  assert.equal(smsCalled,false);
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  assert.equal(row.status,'superseded');
});

// ---------------------------------------------------------------------------
// retryReceiverNotice
// ---------------------------------------------------------------------------

test('retryReceiverNotice: unknown notice id → throws 404',()=>{
  const {retryReceiverNotice}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  const broker={id:'broker1',role:'broker',name:'B'};
  const err=mustThrow(()=>retryReceiverNotice(broker,s.id,'no-such-id'));
  assert.equal(err.status,404);
});

test('retryReceiverNotice: already sent → throws 409',()=>{
  const {notifyReceiver,retryReceiverNotice,processReceiverNotices}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  notifyReceiver(s,'on-the-way');
  // mark as sent directly
  db.prepare("UPDATE receiver_notices SET status='sent' WHERE shipment_id=?").run(s.id);
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  const broker={id:'broker2',role:'broker',name:'B'};
  const err=mustThrow(()=>retryReceiverNotice(broker,s.id,row.id));
  assert.equal(err.status,409);
});

test('retryReceiverNotice: currently sending within lease → throws 409',()=>{
  const {notifyReceiver,retryReceiverNotice}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  notifyReceiver(s,'on-the-way');
  const future=new Date(Date.now()+120000).toISOString();
  db.prepare("UPDATE receiver_notices SET status='sending',lease_until=? WHERE shipment_id=?").run(future,s.id);
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  const broker={id:'broker3',role:'broker',name:'B'};
  const err=mustThrow(()=>retryReceiverNotice(broker,s.id,row.id));
  assert.equal(err.status,409);
});

test('retryReceiverNotice: delivered notice on Delivered shipment → allowed (regression)',async()=>{
  const {notifyReceiver,retryReceiverNotice,processReceiverNotices}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101',status:'Delivered'});
  notifyReceiver(s,'delivered');
  // mark notice as retry (simulating a failed first send)
  db.prepare("UPDATE receiver_notices SET status='retry',attempts=1,lease_until=NULL WHERE shipment_id=?").run(s.id);
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  const broker={id:'broker4',role:'broker',name:'B'};
  // must not throw 409 for a 'delivered' kind on a Delivered shipment
  assert.doesNotThrow(()=>retryReceiverNotice(broker,s.id,row.id));
});

test('retryReceiverNotice: on-the-way notice on Delivered shipment → blocked with 409',()=>{
  const {notifyReceiver,retryReceiverNotice}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101',status:'In transit'});
  notifyReceiver(s,'on-the-way');
  db.prepare("UPDATE shipments SET status='Delivered' WHERE id=?").run(s.id);
  db.prepare("UPDATE receiver_notices SET status='retry',attempts=1,lease_until=NULL WHERE shipment_id=?").run(s.id);
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  const broker={id:'broker5',role:'broker',name:'B'};
  const err=mustThrow(()=>retryReceiverNotice(broker,s.id,row.id));
  assert.equal(err.status,409);
});

test('retryReceiverNotice: missing receiver contact → throws 400',()=>{
  const {notifyReceiver,retryReceiverNotice}=receiverMod;
  // create shipment WITH phone so notice inserts, then blank it out
  const s=insertShipment({receiver_phone:'4035550101'});
  notifyReceiver(s,'on-the-way');
  db.prepare("UPDATE receiver_notices SET status='retry',attempts=1,lease_until=NULL WHERE shipment_id=?").run(s.id);
  db.prepare("UPDATE shipments SET receiver_phone=NULL WHERE id=?").run(s.id);
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  const broker={id:'broker6',role:'broker',name:'B'};
  const err=mustThrow(()=>retryReceiverNotice(broker,s.id,row.id));
  assert.equal(err.status,400);
});

test('retryReceiverNotice: valid retry → resets status to pending, calls processReceiverNotices',async()=>{
  const {notifyReceiver,retryReceiverNotice,processReceiverNotices}=receiverMod;
  const s=insertShipment({receiver_phone:'4035550101'});
  notifyReceiver(s,'on-the-way');
  db.prepare("UPDATE receiver_notices SET status='retry',attempts=2,lease_until=NULL WHERE shipment_id=?").run(s.id);
  const row=db.prepare("SELECT * FROM receiver_notices WHERE shipment_id=? AND channel='sms'").get(s.id);
  const broker={id:'broker7',role:'broker',name:'B'};
  // should not throw
  assert.doesNotThrow(()=>retryReceiverNotice(broker,s.id,row.id));
  const updated=db.prepare('SELECT status FROM receiver_notices WHERE id=?').get(row.id);
  assert.equal(updated.status,'pending');
});
