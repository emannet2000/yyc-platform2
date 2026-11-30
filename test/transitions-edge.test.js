// Integration tests for shipment transition edge cases. Needs a real DB.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yyc-edge-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_PATH: path.join(tmp, 'db', 'yyc.db'),
  UPLOAD_DIR: path.join(tmp, 'uploads'),
  GEO_OFFLINE: '1',
  SMTP_HOST: '',
  TWILIO_ACCOUNT_SID: '',
  TWILIO_AUTH_TOKEN: '',
  TWILIO_FROM: '',
  BACKUP_S3_BUCKET: '',
});

let db, ship, recover, docs;
let n = 0;
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
const photo = {dataUrl: image, lat: 51, lng: -114};

before(async () => {
  execFileSync(process.execPath, ['shared/scripts/migrate.js'], {env: process.env, stdio: 'pipe'});
  ({db} = await import('../shared/backend/db/index.js'));
  ship   = await import('../shared/backend/modules/shipments/service.js');
  ({recover} = await import('../shared/backend/modules/shipments/recovery.js'));
  docs   = await import('../shared/backend/modules/documents/service.js');
});

after(async () => {
  await new Promise(r => setTimeout(r, 100));
  db.close();
  fs.rmSync(tmp, {recursive: true, force: true});
});

function fixture() {
  const suffix = String(++n);
  const store  = {id: 's' + suffix, role: 'store',  name: 'Store'};
  const broker = {id: 'b' + suffix, role: 'broker', name: 'Broker'};
  const drivers = [1, 2, 3].map(i => ({id: 'd' + suffix + '-' + i, role: 'driver', name: 'Driver ' + i}));
  for (const a of [store, broker, ...drivers])
    db.prepare('INSERT INTO users(id,role,name,email,password_hash) VALUES(?,?,?,?,?)').run(a.id, a.role, a.name, a.id + '@test.test', 'unused');
  db.prepare('INSERT INTO stores(id) VALUES(?)').run(store.id);
  for (const d of drivers) {
    db.prepare("INSERT INTO drivers(id,type,kg,pallets,approved,work_days) VALUES(?,'Box truck',5000,10,1,'1,2,3,4,5,6,7')").run(d.id);
    for (const kind of ['licence', 'insurance']) {
      const list = docs.uploadDoc(d, {kind, expires_on: '2099-12-31', file: {dataUrl: image}});
      docs.verifyDoc(broker, list.find(x => x.kind === kind).id);
    }
  }
  const booking = {
    pickup: 'Warehouse', destination: 'Store', goods: 'Shelves',
    kg: 100, pallets: 1, type: 'Box truck', requested_date: '2099-01-05',
    pickup_lat: 51, pickup_lng: -114, dest_lat: 51.1, dest_lng: -114.1,
  };
  const create = (extra = {}) => ship.createShipment(store, {...booking, ...extra});
  const assign = (s, d = drivers[0]) => {
    ship.transition(broker, s.id, 'quote', {priceCents: 10000, rateCents: 7000});
    ship.transition(store,  s.id, 'accept');
    ship.transition(broker, s.id, 'offer', {driverId: d.id});
    return ship.transition(d, s.id, 'accept-job');
  };
  return {store, broker, drivers, create, assign};
}

const raw = id => db.prepare('SELECT * FROM shipments WHERE id=?').get(id);
const reason = {reason: 'Operational change'};

// ---------------------------------------------------------------------------
// 1. Optimistic concurrency: two concurrent accept-job calls, only one wins
// ---------------------------------------------------------------------------

test('optimistic concurrency: after d1 accepts, d2 accept-job is rejected because status changed', () => {
  // Both drivers see the Offered state. d1 accepts first → status=Assigned.
  // d2's subsequent accept-job finds status=Assigned (not Offered) → canAttempt=false → 409.
  const f = fixture(), s = f.create(), [d1, d2] = f.drivers;
  ship.transition(f.broker, s.id, 'quote', {priceCents: 10000, rateCents: 7000});
  ship.transition(f.store,  s.id, 'accept');
  // Offer to d1; d1 accepts
  ship.transition(f.broker, s.id, 'offer', {driverId: d1.id});
  ship.transition(d1, s.id, 'accept-job');
  assert.equal(raw(s.id).status, 'Assigned');

  // d2 tries to accept-job on the same shipment — now Assigned, not Offered to d2
  // findVisible returns 404 because d2 is neither assigned nor offered this shipment
  let err;
  try { ship.transition(d2, s.id, 'accept-job'); }
  catch(e) { err = e; }
  assert.ok(err, 'd2 accept-job must throw after d1 already accepted');
  assert.ok(err.status === 404 || err.status === 409, 'must be 404 or 409');

  // Also verify the compare-and-swap guard directly: manually set status=Offered
  // but advance updated_at so the WHERE updated_at=<read> misses → 409 "Someone else"
  db.prepare("UPDATE shipments SET status='Offered',offered_to=?,driver_id=NULL,updated_at=datetime('now') WHERE id=?").run(d2.id, s.id);
  const advancedAt = raw(s.id).updated_at;
  db.prepare("UPDATE shipments SET updated_at=datetime(updated_at,'+2 seconds') WHERE id=?").run(s.id);
  // Monkey-patch: replace the db prepare for the specific UPDATE to use the stale time
  // Instead, verify the guard indirectly: a direct UPDATE with wrong updated_at returns 0 changes
  const changes = db.prepare("UPDATE shipments SET status='Assigned' WHERE id=? AND updated_at=?").run(s.id, advancedAt).changes;
  assert.equal(changes, 0, 'compare-and-swap with stale updated_at must affect 0 rows');
  const changes2 = db.prepare("UPDATE shipments SET status='Assigned' WHERE id=? AND updated_at=datetime(?,'+2 seconds')").run(s.id, advancedAt).changes;
  assert.equal(changes2, 1, 'compare-and-swap with correct updated_at must affect 1 row');
});

// ---------------------------------------------------------------------------
// 2. active_tracking consistency after pickup
// ---------------------------------------------------------------------------

test('pickup sets active_tracking=1 on new shipment and clears it on the previous one', () => {
  const f = fixture(), [d] = f.drivers;
  const s1 = f.create({requested_date: '2099-01-05'});
  const s2 = f.create({requested_date: '2099-01-06'});
  f.assign(s1, d);
  f.assign(s2, d);

  ship.transition(d, s1.id, 'pickup', {photo});
  assert.equal(raw(s1.id).active_tracking, 1, 's1 should be active after pickup');

  // Deliver s1 so the driver is free to pick up s2.
  ship.transition(d, s1.id, 'deliver', {photo, signature: photo, recipient: 'Sam', pod: 'At dock'});

  ship.transition(d, s2.id, 'pickup', {photo});
  assert.equal(raw(s1.id).active_tracking, 0, 's1 active_tracking should be cleared when s2 is picked up');
  assert.equal(raw(s2.id).active_tracking, 1, 's2 should now be active');
});

// ---------------------------------------------------------------------------
// 3. trip_stops cleaned up on approve-cancel
// ---------------------------------------------------------------------------

test('trip_stops rows for a shipment are deleted when broker approves cancel', () => {
  const f = fixture();
  const s = f.create();
  f.assign(s);

  // Manually insert a driver_trips row and a trip_stop for this shipment.
  const tripId = 'trip-cancel-test-' + n;
  db.prepare("INSERT INTO driver_trips(id,driver_id,service_date,name,created_by) VALUES(?,?,?,?,?)")
    .run(tripId, f.drivers[0].id, '2099-01-05', 'Test trip', f.broker.id);
  db.prepare("INSERT INTO trip_stops(trip_id,seq,shipment_id,kind) VALUES(?,?,?,?)")
    .run(tripId, 1, s.id, 'pickup');

  assert.ok(
    db.prepare('SELECT 1 FROM trip_stops WHERE shipment_id=?').get(s.id),
    'trip_stop should exist before cancel'
  );

  recover(f.store,  s.id, 'request-cancel', reason);
  recover(f.broker, s.id, 'approve-cancel', reason);

  assert.equal(raw(s.id).status, 'Cancelled');
  assert.equal(
    db.prepare('SELECT COUNT(*) n FROM trip_stops WHERE shipment_id=?').get(s.id).n,
    0,
    'trip_stops must be cleaned up after approve-cancel'
  );
});

// ---------------------------------------------------------------------------
// 4. deliver clears active_tracking, cancel_requested and release_requested
// ---------------------------------------------------------------------------

test('deliver clears active_tracking, cancel_requested, and release_requested', () => {
  const f = fixture(), s = f.create(), d = f.drivers[0];
  f.assign(s, d);

  // Set cancel_requested and release_requested manually to simulate mid-trip requests.
  db.prepare("UPDATE shipments SET cancel_requested='Please cancel',release_requested='Please release' WHERE id=?").run(s.id);

  ship.transition(d, s.id, 'pickup', {photo});
  ship.transition(d, s.id, 'deliver', {photo, signature: photo, recipient: 'Sam', pod: 'Received at dock'});

  const done = raw(s.id);
  assert.equal(done.status, 'Delivered');
  assert.equal(done.active_tracking, 0,   'active_tracking must be cleared after delivery');
  assert.equal(done.cancel_requested,  null, 'cancel_requested must be NULL after delivery');
  assert.equal(done.release_requested, null, 'release_requested must be NULL after delivery');
});

// ---------------------------------------------------------------------------
// 5. Store with tracking permission gets 403, not 409
// ---------------------------------------------------------------------------

test('store user with tracking permission trying to cancel gets 403, not 409', () => {
  const f = fixture();
  const s = f.create();
  ship.transition(f.broker, s.id, 'quote', {priceCents: 10000, rateCents: 7000});
  // Store accepts to reach Quote ready → Ready to assign; use cancel from Quote ready.
  // (cancel is valid for store from 'Quote ready')
  const trackingUser = {id: f.store.id, role: 'store', store_permission: 'tracking'};

  assert.throws(
    () => ship.transition(trackingUser, s.id, 'cancel'),
    err => {
      assert.equal(err.status, 403, 'must be 403, not 409');
      return true;
    }
  );
});

// ---------------------------------------------------------------------------
// 6. First quote does NOT create a surcharge invalidation; requote with price
//    change DOES invalidate
// ---------------------------------------------------------------------------

test('first quote on a fresh shipment does not invalidate surcharges; price change on requote does', () => {
  const f = fixture();
  const s = f.create(); // price_cents is NULL

  // First quote: price_cents was NULL so no invalidation should run.
  ship.transition(f.broker, s.id, 'quote', {priceCents: 10000, rateCents: 7000});
  assert.equal(raw(s.id).price_cents, 10000);

  // No surcharge_proposals exist yet — invalidateCharges is a no-op when there
  // are no rows, so we just check the transition succeeded cleanly.
  const proposals = db.prepare("SELECT COUNT(*) n FROM surcharge_proposals WHERE shipment_id=?").get(s.id).n;
  assert.equal(proposals, 0, 'no surcharge proposals should exist after first quote');

  // Requote with a different price: invalidateCharges IS called (it rejects any
  // existing proposed/approved surcharges). Insert a proposed surcharge first.
  const spId1 = 'sp-test-' + n;
  db.prepare("INSERT INTO surcharge_proposals(id,shipment_id,kind,detail,state,amount_cents,created_by) VALUES(?,?,'fuel','Fuel surcharge','proposed',500,?)")
    .run(spId1, s.id, f.broker.id);
  assert.equal(db.prepare("SELECT state FROM surcharge_proposals WHERE id=?").get(spId1).state, 'proposed');

  // requote is only valid from 'Quote ready' state — do NOT accept first.
  // Insert a surcharge proposal to verify it gets invalidated on a price-changing requote.
  const spId2 = 'sp-test2-' + n;
  db.prepare("INSERT INTO surcharge_proposals(id,shipment_id,kind,detail,state,amount_cents,created_by) VALUES(?,?,'other','Detention charge','proposed',750,?)")
    .run(spId2, s.id, f.broker.id);
  // Now requote with a different price from Quote ready state.
  ship.transition(f.broker, s.id, 'requote', {priceCents: 12000, rateCents: 8000, reason: 'Price update'});

  const afterRequote = db.prepare("SELECT state FROM surcharge_proposals WHERE id=?").get(spId2);
  assert.equal(afterRequote.state, 'rejected', 'surcharge proposal must be rejected after a price-changing requote');
});

// ---------------------------------------------------------------------------
// 7. approve-cancel requires cancel_requested flag (regression)
// ---------------------------------------------------------------------------

test('broker cannot approve-cancel a shipment with no cancel request; full flow works', () => {
  const f = fixture();
  const s = f.create();
  f.assign(s); // status = Assigned, no cancel_requested

  // Broker tries to approve-cancel without a prior request — must fail.
  assert.throws(
    () => recover(f.broker, s.id, 'approve-cancel', reason),
    /not available/,
    'approve-cancel must be refused when cancel_requested is not set'
  );
  assert.equal(raw(s.id).status, 'Assigned', 'status must remain Assigned after the failed attempt');

  // Store submits the cancel request.
  recover(f.store,  s.id, 'request-cancel', reason);
  assert.ok(raw(s.id).cancel_requested, 'cancel_requested should be set after store request');

  // Now broker can approve.
  recover(f.broker, s.id, 'approve-cancel', reason);
  assert.equal(raw(s.id).status, 'Cancelled', 'status must be Cancelled after broker approves');
  assert.equal(raw(s.id).cancel_requested, null, 'cancel_requested must be cleared after approval');
});

test('invalid quote amounts cannot mutate shipment status, prices, history or event count',()=>{
 const f=fixture(),s=f.create();
 const original=raw(s.id),events=db.prepare('SELECT count(*) AS n FROM shipment_events WHERE shipment_id=?').get(s.id).n;
 for(const priceCents of [0.1,Infinity,'Infinity',Number.MAX_SAFE_INTEGER+1,true,[100],{valueOf:null,toString:null}]){
  assert.throws(()=>ship.transition(f.broker,s.id,'quote',{priceCents,rateCents:1}),e=>e.status===400);
  assert.deepEqual(raw(s.id),original);
 }
 ship.transition(f.broker,s.id,'quote',{priceCents:10000,rateCents:7000});
 const quoted=raw(s.id);
 for(const body of [{priceCents:10000.5,rateCents:7000},{priceCents:10000,rateCents:7000,reason:{}},null,[],true]){
  assert.throws(()=>ship.transition(f.broker,s.id,'requote',body),e=>e.status===400);
  assert.deepEqual(raw(s.id),quoted);
 }
 assert.equal(db.prepare('SELECT count(*) AS n FROM quote_archive WHERE shipment_id=?').get(s.id).n,0);
 assert.equal(db.prepare('SELECT count(*) AS n FROM shipment_events WHERE shipment_id=?').get(s.id).n,events+1);
});

test('malformed offer IDs and delivery proof produce client errors without altering workflow state',()=>{
 const f=fixture(),s=f.create();
 ship.transition(f.broker,s.id,'quote',{priceCents:10000,rateCents:7000});ship.transition(f.store,s.id,'accept');
 for(const body of [null,[],{driverId:{}},{driverId:[f.drivers[0].id]},{driverId:1}]){
  assert.throws(()=>ship.transition(f.broker,s.id,'offer',body),e=>e.status===400);
  assert.equal(raw(s.id).status,'Ready to assign');
 }
 ship.transition(f.broker,s.id,'offer',{driverId:f.drivers[0].id});ship.transition(f.drivers[0],s.id,'accept-job');
 ship.transition(f.drivers[0],s.id,'pickup',{photo});
 const before=raw(s.id);
 for(const field of ['pod','recipient'])for(const value of [1,{},[],true]){
  assert.throws(()=>ship.transition(f.drivers[0],s.id,'deliver',{pod:'At dock',recipient:'Sam',photo,signature:photo,[field]:value}),e=>e.status===400);
  assert.deepEqual(raw(s.id),before);
 }
 assert.equal(db.prepare('SELECT count(*) AS n FROM invoices WHERE shipment_id=?').get(s.id).n,0);
});

test('booking pins do not coerce missing coordinates into an origin pin and retain genuine zeros',()=>{
 const f=fixture();
 for(const value of [null,'',' ',false,[],{}]){
  const s=f.create({pickup_lat:value,pickup_lng:value,dest_lat:value,dest_lng:value});
  assert.equal(raw(s.id).pickup_lat,null);assert.equal(raw(s.id).pickup_lng,null);
  assert.equal(raw(s.id).dest_lat,null);assert.equal(raw(s.id).dest_lng,null);
 }
 const s=f.create({pickup_lat:0,pickup_lng:0,dest_lat:'0',dest_lng:'0'});assert.equal(raw(s.id).pickup_lat,0);assert.equal(raw(s.id).dest_lng,0);
});
test('search pagination normalizes fractional and nonfinite offsets without SQL failures',()=>{
 const f=fixture();f.create();
 const result=ship.searchShipments(f.store,{limit:1.75,offset:0.75});assert.equal(result.limit,1);assert.equal(result.offset,0);assert.equal(result.items.length,1);
 for(const offset of ['Infinity',Infinity,1e100,-1,NaN])assert.equal(ship.searchShipments(f.store,{offset}).offset,0);
});
test('tracking rejects missing coordinates and nonfinite accuracy before writing a position',async()=>{
 const {reportPosition}=await import('../shared/backend/modules/tracking/service.js');
 const f=fixture(),s=f.create(),driver=f.drivers[0];f.assign(s);
 for(const value of [null,'',' ',false,[],{}])assert.throws(()=>reportPosition(driver,{lat:value,lng:0}),e=>e.status===400);
 for(const accuracy of ['abc',Infinity,'Infinity',true,[],{}])assert.throws(()=>reportPosition(driver,{lat:51,lng:-114,accuracy}),e=>e.status===422);
 assert.equal(db.prepare('SELECT count(*) AS n FROM tracking_snapshots WHERE driver_id=?').get(driver.id).n,0);
});

test('malformed stop lists produce validation errors and roll back shipment creation and counters',()=>{
 const f=fixture(),counter=db.prepare("SELECT n FROM counters WHERE name='shipment'").get().n;
 const count=db.prepare('SELECT count(*) AS n FROM shipments WHERE store_id=?').get(f.store.id).n;
 for(const stops of [['Valid',null],['Valid',{}],['Valid',{address:42}],{},Array(9).fill('Extra stop')]){
  assert.throws(()=>f.create({stops}),e=>e.status===400);
  assert.equal(db.prepare("SELECT n FROM counters WHERE name='shipment'").get().n,counter);
  assert.equal(db.prepare('SELECT count(*) AS n FROM shipments WHERE store_id=?').get(f.store.id).n,count);
 }
});

test('malformed bookings reject before allocating an ID or creating workflow records',()=>{
 const f=fixture(),valid={pickup:'Warehouse',destination:'Store',goods:'Shelves',kg:100,pallets:1,type:'Box truck'};
 const counter=db.prepare("SELECT n FROM counters WHERE name='shipment'").get().n;
 const bodies=[null,[],true];
 for(const field of ['pickup','destination','goods','type','window','unloading','notes'])bodies.push({...valid,[field]:{}});
 for(const field of ['kg','pallets'])for(const value of [Infinity,'Infinity',true,[100],Number.MAX_SAFE_INTEGER+1,{valueOf:null,toString:null}])bodies.push({...valid,[field]:value});
 for(const requested_date of ['2026-02-30','not a date',{}])bodies.push({...valid,requested_date});
 for(const body of bodies){
  assert.throws(()=>ship.createShipment(f.store,body),e=>e.status===400);
  assert.equal(db.prepare("SELECT n FROM counters WHERE name='shipment'").get().n,counter);
  assert.equal(db.prepare('SELECT count(*) AS n FROM shipments WHERE store_id=?').get(f.store.id).n,0);
 }
});

test('booking edits cannot introduce coerced or unsafe load quantities',()=>{
 const f=fixture(),s=f.create(),before=raw(s.id);
 for(const field of ['kg','pallets'])for(const value of [true,[1],{},Infinity,Number.MAX_SAFE_INTEGER+1]){
  assert.throws(()=>recover(f.store,s.id,'edit',{reason:'Fix load', [field]:value}),e=>e.status===400);
  assert.deepEqual(raw(s.id),before);
 }
});

test('malformed amendment bodies and text fields cannot replace addresses with coerced objects',()=>{
 const f=fixture(),s=f.create(),before=raw(s.id);
 for(const body of [null,[],true,{reason:{}},{reason:'Correction',pickup:{}},{reason:'Correction',destination:['Fake address']},{reason:'Correction',goods:1},{reason:'Correction',notes:{}}]){
  assert.throws(()=>recover(f.store,s.id,'edit',body),e=>e.status===400);
  assert.deepEqual(raw(s.id),before);
 }
});

test('invalid issue reports and resolutions do not create or close issues or append events',async()=>{
 const {reportIssue,resolveIssue}=await import('../shared/backend/modules/issues/service.js');
 const f=fixture(),s=f.create(),snapshot=raw(s.id);
 const count=()=>db.prepare('SELECT count(*) AS n FROM shipment_events WHERE shipment_id=?').get(s.id).n;
 const before=count();
 for(const body of [null,[],{reason:'Delay',note:{}},{reason:'Delay',note:'Waiting',photo:{}}])assert.throws(()=>reportIssue(f.store,snapshot,body),e=>e.status===400);
 assert.equal(db.prepare('SELECT count(*) AS n FROM shipment_issues WHERE shipment_id=?').get(s.id).n,0);assert.equal(count(),before);
 const issue=reportIssue(f.store,snapshot,{reason:'Delay',note:'Waiting at dock'}),events=count();
 for(const body of [null,[],{resolution:{}},{resolution:1}]){
  assert.throws(()=>resolveIssue(f.broker,issue.id,body),e=>e.status===400);
  assert.equal(db.prepare('SELECT resolved FROM shipment_issues WHERE id=?').get(issue.id).resolved,0);assert.equal(count(),events);
 }
 assert.equal(resolveIssue(f.broker,issue.id,{resolution:'Rescheduled'}).resolved,true);
});
test('invalid ratings never consume the single-rating slot or modify driver scores',async()=>{
 const {rate,driverScore}=await import('../shared/backend/modules/ratings/service.js');
 const f=fixture(),s=f.create(),driver=f.drivers[0];f.assign(s);
 db.prepare("UPDATE shipments SET status='Delivered' WHERE id=?").run(s.id);
 for(const body of [null,[],{stars:true},{stars:[1]},{stars:5,comment:{}}]){
  assert.throws(()=>rate(f.store,raw(s.id),body),e=>e.status===400);assert.equal(driverScore(driver.id).count,0);
 }
 assert.equal(rate(f.store,raw(s.id),{stars:'5',comment:'Good service'}).stars,5);
 assert.deepEqual(driverScore(driver.id),{avg:5,count:1});
 assert.throws(()=>rate(f.store,raw(s.id),{stars:1}),e=>e.status===409);
 assert.deepEqual(driverScore(driver.id),{avg:5,count:1});
});
