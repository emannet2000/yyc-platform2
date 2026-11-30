import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {findVisible} from '../shipments/service.js';
import {recordEvent} from '../events/service.js';
import {observedTime,checkinsFor} from './times.js';
export function arrive(actor,id,{place,observed_at,lat,lng}={}){
 return db.transaction(()=>{
  const s=findVisible(actor,id);if(actor.role!=='driver'||s.driver_id!==actor.id)throw fail(403,'Only the assigned driver records arrival');
  let expected=s.status==='Assigned'?'pickup':s.status==='Returning'?'return':s.status==='In transit'?'destination':null;
  if(s.status==='In transit'&&String(place).startsWith('stop:')){
   const stop=db.prepare('SELECT * FROM shipment_stops WHERE id=? AND shipment_id=? AND completed_at IS NULL').get(place.slice(5),id);if(!stop)throw fail(409,'Choose an unfinished stop on this delivery');
   if(db.prepare('SELECT id FROM shipment_stops WHERE shipment_id=? AND completed_at IS NULL ORDER BY seq LIMIT 1').get(id)?.id!==stop.id)throw fail(409,'Arrive at the next unfinished stop first');expected=place;
  }
  if(!expected||place!==expected)throw fail(409,'Arrival does not match the current delivery step');
  if(place==='destination'&&db.prepare('SELECT 1 FROM shipment_stops WHERE shipment_id=? AND completed_at IS NULL').get(id))throw fail(409,'Complete the remaining stops before arriving at the destination');
  const at=observedTime(observed_at),old=db.prepare('SELECT * FROM shipment_checkins WHERE shipment_id=? AND place_key=? AND driver_id=? AND departed_at IS NULL').get(id,place,actor.id);
  if(old)return checkinsFor(id);
  if(db.prepare('SELECT 1 FROM shipment_checkins WHERE shipment_id=? AND departed_at IS NULL').get(id))throw fail(409,'The previous arrival is still open');
  const point=lat!=null||lng!=null;if(point&&(!Number.isFinite(Number(lat))||!Number.isFinite(Number(lng))||Math.abs(Number(lat))>90||Math.abs(Number(lng))>180))throw fail(400,'Invalid arrival coordinates');
  db.prepare('INSERT INTO shipment_checkins(id,shipment_id,place_key,driver_id,arrived_at,lat,lng) VALUES(?,?,?,?,?,?,?)').run(nanoid(),id,place,actor.id,at,point?Number(lat):null,point?Number(lng):null);
  const label=place.startsWith('stop:')?'stop '+db.prepare('SELECT seq FROM shipment_stops WHERE id=?').get(place.slice(5)).seq:place==='return'?'return pickup':place;
  recordEvent(id,'Driver arrived at '+label+' (device time '+at+')',actor);
  return checkinsFor(id);
 }).immediate();
}
