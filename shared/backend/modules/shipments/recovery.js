import {loadQuantity} from '../../../domain/booking.js';
import {invalidateCharges} from '../surcharges/billing.js';
import {custodyGate,handoverUnits} from '../custody/service.js';
import {closeCheckins,observedTime} from '../checkins/times.js';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {findVisible,serialize} from './service.js';
import {recoveryAllowed} from './policy.js';
import {recordEvent} from '../events/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';
import {getDriver,dispatchProblem} from '../drivers/service.js';
import {addStops} from '../stops/service.js';
import {receiverFields,notifyReceiver} from '../notifications/receiver.js';
import {ensureShipmentGeo} from '../geo/service.js';
import {savePhoto,decodePhoto} from '../photos/service.js';
import {archiveQuote} from '../quotes/service.js';

function validDate(value){return /^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value}
export function recover(actor,id,action,b={}){
 let old,saved;
 if(!b||typeof b!=='object'||Array.isArray(b)||typeof b.reason!=='string')throw fail(400,'Explain the reason for this change');
 const reason=b.reason.trim();
 if(!reason)throw fail(400,'Explain the reason for this change');
 db.transaction(()=>{
  old=findVisible(actor,id);
  if(!recoveryAllowed(actor,old,action))throw fail(409,'This recovery action is not available');
  if(b.expectedUpdatedAt&&b.expectedUpdatedAt!==old.updated_at)throw fail(409,'This shipment changed. Refresh before trying again');
  custodyGate(id,action);
  if(['withdraw','release','approve-cancel'].includes(action)&&db.prepare("SELECT 1 FROM cargo_units WHERE shipment_id=? AND state='loaded'").get(id))throw fail(409,'Reset mistaken pickup scans before releasing or cancelling');
  const patch={updated_at:new Date(Math.max(Date.now(),Date.parse(old.updated_at.includes('T')?old.updated_at:old.updated_at.replace(' ','T')+'Z')+1)).toISOString()};
  if(action==='withdraw'||action==='release')Object.assign(patch,{status:'Ready to assign',offered_to:null,driver_id:null,release_requested:null,active_tracking:0});
  if(action==='request-release')patch.release_requested=reason;
  if(action==='request-cancel')patch.cancel_requested=reason;
  if(action==='reject-request')Object.assign(patch,{cancel_requested:null,release_requested:null});
  if(action==='approve-cancel')Object.assign(patch,{status:'Cancelled',offered_to:null,cancel_requested:null,release_requested:null,active_tracking:0});
  if(action==='handover'){
   if(b.handover!==true&&b.handover!=='on')throw fail(400,'Confirm that custody of the goods has been handed over');
   if(b.driverId===old.driver_id)throw fail(400,'Choose a different driver');
   const d=getDriver(b.driverId),problem=dispatchProblem(old,d,{pickup:true});
   if(problem)throw fail(409,problem);
   handoverUnits(old,d.id,actor,reason,b.handover_codes);
   Object.assign(patch,{driver_id:d.id,release_requested:null,active_tracking:1});
  }
  if(['fail-delivery','confirm-return'].includes(action))observedTime(b.observed_at);
  if(action==='fail-delivery')Object.assign(patch,{status:'Delivery failed',active_tracking:0});
  if(action==='retry-delivery'){
   if(!validDate(b.requested_date))throw fail(400,'Choose a valid retry date');
   const proposed={...old,requested_date:b.requested_date};
   const problem=dispatchProblem(proposed,getDriver(old.driver_id),{pickup:true});if(problem)throw fail(409,problem);
   Object.assign(patch,{status:'In transit',requested_date:b.requested_date,window:String(b.window||old.window||''),active_tracking:1,cancel_requested:null});
  }
  if(action==='return')Object.assign(patch,{status:'Returning',active_tracking:1,cancel_requested:null});
  if(action==='confirm-return'){
   if(!b.photo?.dataUrl||!String(b.recipient||'').trim())throw fail(400,'Return needs a photo and the receiving person');
   decodePhoto(b.photo);savePhoto(actor,old,'other',{...b.photo,note:'Returned to pickup: '+b.recipient+' — '+reason});
   Object.assign(patch,{status:'Returned',recipient:String(b.recipient).trim(),pod:reason,arrived_at:observedTime(b.observed_at),active_tracking:0});
  }
  if(action==='approve-proof'){
   if(!['unattended','refused-signature'].includes(b.proof_mode))throw fail(400,'Choose unattended delivery or refusal to sign');
   Object.assign(patch,{proof_mode:b.proof_mode,proof_reason:reason,proof_approved_by:actor.id});
  }
  if(action==='reroute'){
   if(typeof b.destination!=='string'||!b.destination.trim())throw fail(400,'Enter the corrected destination');
   if(b.requested_date&&!validDate(b.requested_date))throw fail(400,'Choose a valid service date');
   Object.assign(patch,{destination:String(b.destination).trim(),dest_lat:null,dest_lng:null,route_geometry:null,route_distance_m:null,route_duration_s:null,proof_mode:null,proof_reason:null,proof_approved_by:null});
   if(b.requested_date)patch.requested_date=b.requested_date;
   if(b.window!==undefined)patch.window=String(b.window);
   Object.assign(patch,receiverFields({...old,...b}));
   const problem=dispatchProblem({...old,...patch},getDriver(old.driver_id),{pickup:true});if(problem)throw fail(409,problem);
  }
  if(action==='edit'){
   if(b.requested_date&&!validDate(b.requested_date))throw fail(400,'Choose a valid service date');
   const fields=['customer_ref','po_number','pickup','destination','goods','pallets','kg','type','requested_date','window','unloading','notes'];
   for(const k of fields)if(b[k]!==undefined){
    if(['kg','pallets'].includes(k)){const quantity=loadQuantity(b[k]);if(quantity==null)throw fail(400,'Weight and pallets must be finite positive numbers within the supported range');patch[k]=quantity}
    else {if(b[k]!=null&&typeof b[k]!=='string')throw fail(400,k+' must be text');patch[k]=b[k]==null?null:b[k].trim();if(['pickup','destination','goods','type'].includes(k)&&!patch[k])throw fail(400,k+' is required')}
   }
   Object.assign(patch,receiverFields({...old,...b}));
   const changedStops=b.stops!==undefined&&String(b.stops).trim()!==db.prepare('SELECT address FROM shipment_stops WHERE shipment_id=? ORDER BY seq').all(id).map(x=>x.address).join('\n');
   if(changedStops&&db.prepare('SELECT 1 FROM cargo_units WHERE shipment_id=? AND stop_id IS NOT NULL').get(id))throw fail(409,'Remove pending stop-labelled units before changing stops');
   if(changedStops){db.prepare('DELETE FROM shipment_stops WHERE shipment_id=?').run(id);addStops(id,b.stops)}
   const material=changedStops||fields.some(k=>!['notes','customer_ref','po_number'].includes(k)&&b[k]!==undefined&&String(patch[k])!==String(old[k]??''));
   if(material){
    if(db.prepare("SELECT 1 FROM cargo_units WHERE shipment_id=? AND state='loaded'").get(id))throw fail(409,'Reset mistaken pickup scans before amending dispatch');
    invalidateCharges(id,actor,'Booking amended; calculate and approve charges again');
    if(old.price_cents!=null)archiveQuote(old,'Booking amended: '+reason);
    Object.assign(patch,{status:'Awaiting quote',driver_id:null,offered_to:null,price_cents:null,rate_cents:null,quote_version:old.quote_version+1,active_tracking:0,release_requested:null,cancel_requested:null,proof_mode:null,proof_reason:null,proof_approved_by:null});
    if(patch.pickup!==undefined&&patch.pickup!==old.pickup)Object.assign(patch,{pickup_lat:null,pickup_lng:null});
    if(patch.destination!==undefined&&patch.destination!==old.destination)Object.assign(patch,{dest_lat:null,dest_lng:null});
    Object.assign(patch,{route_geometry:null,route_distance_m:null,route_duration_s:null});
   }
  }
  if(['withdraw','release','handover','approve-cancel','fail-delivery','return','confirm-return'].includes(action)||patch.status==='Awaiting quote')closeCheckins(id,null,['fail-delivery','confirm-return'].includes(action)?observedTime(b.observed_at):new Date().toISOString());
  if(['withdraw','release','handover','approve-cancel'].includes(action)||patch.status==='Awaiting quote')db.prepare('DELETE FROM trip_stops WHERE shipment_id=?').run(id);
  if(patch.active_tracking===1)db.prepare('UPDATE shipments SET active_tracking=0 WHERE driver_id=?').run(patch.driver_id||old.driver_id);
  db.prepare(`UPDATE shipments SET ${Object.keys(patch).map(k=>k+'=?').join(',')} WHERE id=?`).run(...Object.values(patch),id);
  const changes=Object.keys(patch).filter(k=>!['updated_at','rate_cents','price_cents'].includes(k)&&old[k]!==patch[k]).map(k=>`${k}: ${old[k]??'none'} → ${patch[k]??'none'}`).join('; ');
  if(['receiver_phone','receiver_email','destination'].some(k=>patch[k]!==undefined&&patch[k]!==old[k]))db.prepare("UPDATE receiver_notices SET status='superseded',lease_until=NULL WHERE shipment_id=? AND status<>'sent' AND status<>'sending'").run(id);
  recordEvent(id,`${action}: ${reason}${changes?' — '+changes:''}${action==='handover'?` (from ${old.driver_id} to ${patch.driver_id}; custody confirmed)`:''}`,actor);
  saved=db.prepare('SELECT s.*,u.name AS store_name FROM shipments s JOIN users u ON u.id=s.store_id WHERE s.id=?').get(id);
 }).immediate();
 const text=`${id}: ${action}. ${reason}`;
 notify([old.store_id,old.driver_id,old.offered_to,saved.driver_id].filter(Boolean),{kind:'workflow',title:text,body:`Current status: ${saved.status}`,shipmentId:id,sms:true});
 notifyBrokers({kind:'workflow',title:text,body:`Current status: ${saved.status}`,shipmentId:id});
 if(action==='reroute'&&saved.status==='In transit')notifyReceiver(saved,'on-the-way');
 if(['edit','reroute'].includes(action))ensureShipmentGeo(saved);
 return serialize(saved,actor);
}
