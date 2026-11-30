import {bookingError} from '../../../domain/booking.js';
import {invalidateCharges} from '../surcharges/billing.js';
import {custodyGate} from '../custody/service.js';
import {closeCheckins,observedTime} from '../checkins/times.js';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {TRANSITIONS,ACTIONS,RECOVERY_ACTIONS,canView,canAttempt,payloadError} from './policy.js';
import {getDriver,dispatchProblem} from '../drivers/service.js';
import {recordEvent} from '../events/service.js';
import {archiveQuote} from '../quotes/service.js';
import {savePhoto,decodePhoto} from '../photos/service.js';
import {ensureShipmentGeo,isPoint} from '../geo/service.js';
import {onShipmentAction,trackUrl} from '../notifications/service.js';
import {billDelivery} from '../money/service.js';
import {addStops,openStops} from '../stops/service.js';
import {docProblem} from '../documents/service.js';
import {receiverFields,notifyReceiver} from '../notifications/receiver.js';
import crypto from 'node:crypto';

const SELECT=`SELECT s.*,u.name AS store_name FROM shipments s JOIN users u ON u.id=s.store_id`;
const EVENT_TEXT={quote:'Quotation sent',requote:'Quotation revised',accept:'Customer accepted quote',
  offer:'Job offered to driver','accept-job':'Driver accepted job',decline:'Driver declined offer',
  pickup:'Pickup confirmed',deliver:'Delivery receipt recorded',cancel:'Request cancelled'};

const ownDriverOf=actor=>actor.role==='driver'?getDriver(actor.id):null;
const getRaw=id=>db.prepare(SELECT+' WHERE s.id=?').get(id);

/** The shipment if this actor may see it; otherwise a 404 (never reveal that it exists). */
export function findVisible(actor,id){
  const s=getRaw(id);
  if(!s||!canView(actor,s))throw fail(404,'Shipment not found');
  return s;
}

/** Shape a shipment for the client: money in dollars, hidden by role, plus the actions available. */
export function serialize(s,actor,ownDriver=ownDriverOf(actor)){
  const {price_cents,rate_cents,route_geometry,track_token,...rest}=s; // the route line is sent by /tracking, not with every list row
  return {...rest,
    price:actor.role==='driver'||actor.store_permission==='tracking'||price_cents==null?null:price_cents/100,
    rate:actor.role==='store'||rate_cents==null?null:rate_cents/100,
    customer:s.store_name,
    track_url:actor.role==='driver'||!track_token?null:trackUrl(s),   // public link for the person receiving the goods
    allowedActions:[...ACTIONS,...RECOVERY_ACTIONS].filter(a=>canAttempt(actor,s,a,ownDriver))};
}

export function listShipments(actor){
  let rows;
  if(actor.role==='broker')rows=db.prepare(SELECT+' ORDER BY s.created_at DESC').all();
  else if(actor.role==='store')rows=db.prepare(SELECT+' WHERE s.store_id=? ORDER BY s.created_at DESC').all(actor.id);
  else rows=db.prepare(SELECT+` WHERE s.driver_id=? OR (s.status='Offered' AND s.offered_to=?) ORDER BY s.created_at DESC`).all(actor.id,actor.id);
  const own=ownDriverOf(actor);
  return rows.map(s=>serialize(s,actor,own));
}

/**
 * Search with filters and paging, for long lists.
 * q: matches the YYC number, addresses, goods, store or driver name. status: a status, "open" or "done".
 * from/to: requested date range. Returns {items,total}.
 */
export function searchShipments(actor,{q,status,from,to,limit=50,offset=0}={}){
  const where=[],args=[];
  if(actor.role==='store'){where.push('s.store_id=?');args.push(actor.id)}
  if(actor.role==='driver'){where.push("(s.driver_id=? OR (s.status='Offered' AND s.offered_to=?))");args.push(actor.id,actor.id)}
  if(q&&String(q).trim()){
    const like='%'+String(q).trim().toLowerCase().replace(/[%_]/g,'')+'%';
    where.push(`(lower(s.id) LIKE ? OR lower(s.pickup) LIKE ? OR lower(s.destination) LIKE ? OR lower(s.goods) LIKE ? OR lower(u.name) LIKE ? OR lower(s.customer_ref) LIKE ? OR lower(s.po_number) LIKE ?
      OR s.driver_id IN (SELECT id FROM users WHERE lower(name) LIKE ?))`);
    args.push(like,like,like,like,like,like,like,like);
  }
  if(status==='open')where.push("s.status NOT IN ('Delivered','Cancelled','Returned')");
  else if(status==='done')where.push("s.status IN ('Delivered','Cancelled','Returned')");
  else if(status){where.push('s.status=?');args.push(status)}
  if(from){where.push('s.requested_date>=?');args.push(from)}
  if(to){where.push('s.requested_date<=?');args.push(to)}
  const w=where.length?' WHERE '+where.join(' AND '):'';
  const total=db.prepare(`SELECT COUNT(*) n FROM shipments s JOIN users u ON u.id=s.store_id${w}`).get(...args).n;
  const lim=Math.min(200,Math.max(1,Math.trunc(Number(limit))||50)),off=Math.max(0,Math.trunc(Number(offset))||0);
  const own=ownDriverOf(actor);
  const safeOffset=Number.isSafeInteger(off)?off:0;
  const items=db.prepare(SELECT+w+' ORDER BY s.created_at DESC,s.id DESC LIMIT ? OFFSET ?').all(...args,lim,safeOffset).map(s=>serialize(s,actor,own));
  return {items,total,limit:lim,offset:safeOffset};
}

/** Next YYC number. The counter row is updated atomically, so the three apps never hand out the same one. */
// (MAX with the highest existing number keeps it right even if deliveries were added another way, e.g. seed data.)
const nextId=()=>'YYC-'+db.prepare(`UPDATE counters SET n=MAX(n,(SELECT COALESCE(MAX(CAST(SUBSTR(id,5) AS INTEGER)),1000)
  FROM shipments WHERE id LIKE 'YYC-%'))+1 WHERE name='shipment' RETURNING n`).get().n;

export function createShipment(actor,b={},options={}){
  if(actor.role!=='store')throw fail(403,'Only stores can request deliveries');
  const error=bookingError(b);if(error)throw fail(400,error);
  const pallets=Number(b.pallets),kg=Number(b.kg);
  // Pins the store placed on the map win over looking the address up.
  const pin=(lat,lng)=>isPoint({lat,lng})?[Number(lat),Number(lng)]:[null,null];
  const [plat,plng]=pin(b.pickup_lat,b.pickup_lng),[dlat,dlng]=pin(b.dest_lat,b.dest_lng);
  const rc=receiverFields(b);
  let id;
  db.transaction(()=>{
    id=nextId();
    db.prepare(`INSERT INTO shipments(id,store_id,status,pickup,destination,goods,pallets,kg,type,requested_date,window,unloading,notes,
        pickup_lat,pickup_lng,dest_lat,dest_lng,receiver_name,receiver_phone,receiver_email)
      VALUES(?,?,'Awaiting quote',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id,actor.id,b.pickup.trim(),b.destination.trim(),b.goods.trim(),pallets,kg,b.type||'Box truck',
        b.requested_date||null,b.window||null,b.unloading||null,b.notes||null,plat,plng,dlat,dlng,
        rc.receiver_name,rc.receiver_phone,rc.receiver_email);
    db.prepare('UPDATE shipments SET track_token=?,customer_ref=?,po_number=? WHERE id=?').run(crypto.randomBytes(12).toString('hex'),String(b.customer_ref||'').trim().slice(0,120),String(b.po_number||'').trim().slice(0,120),id);
    if(b.stops)addStops(id,b.stops);
    recordEvent(id,'Delivery request received',actor,options.source||'api');
  })();
  ensureShipmentGeo(getRaw(id)); // look up the addresses and road route in the background
  if(options.notify!==false)onShipmentAction('created',getRaw(id),actor);
  return serialize(getRaw(id),actor);
}

function apply(s,action,actor,payload){
  const next={...s,status:TRANSITIONS[s.status][action],updated_at:new Date().toISOString()};
  if(action==='quote'||action==='requote'){
    next.price_cents=Math.round(Number(payload.priceCents));next.rate_cents=Math.round(Number(payload.rateCents));
    if(action==='requote')next.quote_version=s.quote_version+1;
  }
  if(action==='offer')next.offered_to=payload.driverId;
  if(action==='accept-job'){next.driver_id=actor.id;next.offered_to=null}
  if(action==='decline')next.offered_to=null;
  if(action==='pickup')next.picked_up_at=observedTime(payload.observed_at);
  if(action==='deliver'){next.pod=payload.pod.trim();next.recipient=payload.recipient.trim();next.arrived_at=observedTime(payload.observed_at)}
  return next;
}

function transitionInner(actor,id,action,payload={}){
  const s=findVisible(actor,id);
  if(actor.role==='store'&&actor.store_permission&&!['owner','admin','booking'].includes(actor.store_permission))throw fail(403,'Booking permission required');
  if(!canAttempt(actor,s,action,ownDriverOf(actor)))throw fail(409,`Cannot "${action}" a shipment that is "${s.status}"`);
  const err=payloadError(action,s,payload,action==='offer'&&typeof payload?.driverId==='string'?getDriver(payload.driverId):null);
  if(err)throw fail(400,err);
  // An expired licence or insurance means no new jobs.
  if(action==='offer'||action==='accept-job'){const p=docProblem(action==='offer'?payload.driverId:actor.id);if(p)throw fail(409,p)}
  custodyGate(s.id,action);
  if(action==='deliver'&&openStops(s.id).length)throw fail(409,`Complete the ${openStops(s.id).length} remaining stop(s) first`);
  if(['offer','accept-job','pickup'].includes(action)){
    const problem=dispatchProblem(s,getDriver(action==='offer'?payload.driverId:actor.id),{pickup:action==='pickup'});
    if(problem)throw fail(409,problem);
  }
  if(payload.photo)decodePhoto(payload.photo); // reject a bad image before changing anything
  if(payload.signature)decodePhoto(payload.signature);
  let invoice=null;
  const next=apply(s,action,actor,payload);
  db.transaction(()=>{
    if(action==='requote')archiveQuote(s,payload.reason?.trim()||'Revised by broker');
    if(action==='cancel')archiveQuote(s,'Request cancelled');
    // Only change the row if nobody else changed it since we read it (e.g. two drivers accepting at once).
    const r=db.prepare(`UPDATE shipments SET status=?,driver_id=?,offered_to=?,price_cents=?,rate_cents=?,quote_version=?,
      pod=?,recipient=?,arrived_at=?,picked_up_at=?,updated_at=? WHERE id=? AND status=? AND updated_at=?`)
      .run(next.status,next.driver_id,next.offered_to,next.price_cents,next.rate_cents,next.quote_version,
        next.pod,next.recipient,next.arrived_at,next.picked_up_at,next.updated_at,s.id,s.status,s.updated_at);
    if(!r.changes)throw fail(409,'Someone else just changed this delivery. Refresh and try again.');
    if(['quote','requote'].includes(action)&&s.price_cents!=null&&Number(payload.priceCents)!==s.price_cents)invalidateCharges(s.id,actor,'Quote changed; calculate and approve charges again');
    if(action==='pickup'||action==='deliver')
      savePhoto(actor,s,action==='pickup'?'pickup':'delivery',{...payload.photo,note:action==='pickup'?payload.pickup_note:payload.pod});
    if(action==='deliver'){
      if(payload.signature)savePhoto(actor,s,'signature',{...payload.signature,lat:payload.photo?.lat,lng:payload.photo?.lng,note:'Signed by '+next.recipient});
      if(s.proof_approved_by)recordEvent(s.id,`Alternative proof: ${s.proof_mode} — ${s.proof_reason}`,actor);
      invoice=billDelivery({...s,...next});
    }
    if(action==='pickup'){db.prepare('UPDATE shipments SET active_tracking=0 WHERE driver_id=?').run(actor.id);db.prepare('UPDATE shipments SET active_tracking=1 WHERE id=?').run(s.id)}
    if(['decline','cancel'].includes(action))db.prepare('DELETE FROM trip_stops WHERE shipment_id=?').run(s.id);
    if(action==='deliver')db.prepare('UPDATE shipments SET active_tracking=0,cancel_requested=NULL,release_requested=NULL WHERE id=?').run(s.id);
    if(action==='pickup')closeCheckins(s.id,'pickup',next.picked_up_at,actor.id);
    if(action==='deliver')closeCheckins(s.id,'destination',next.arrived_at,actor.id);
    recordEvent(s.id,EVENT_TEXT[action]||action,actor);
  })();
  const saved=getRaw(s.id);
  onShipmentAction(action,saved,actor,{invoice});   // emails/texts/inbox
  if(action==='pickup')notifyReceiver(saved,'on-the-way');
  if(action==='deliver')notifyReceiver(saved,'delivered');           // final confirmation to the recipient
  return serialize(saved,actor);
}

export function transition(actor,id,action,payload={}){return db.transaction(()=>transitionInner(actor,id,action,payload)).immediate()}
