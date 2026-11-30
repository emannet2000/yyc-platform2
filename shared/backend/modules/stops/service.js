import {custodyGate} from '../custody/service.js';
// Extra stops on one trip: the driver drops part of the load at each stop, then finishes at the destination.
// Each stop is completed with who received it and a photo; the final delivery needs every stop done.
import {closeCheckins,observedTime} from '../checkins/times.js';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {stopsOf} from '../geo/service.js';
import {normalizeStops} from './policy.js';
export {MAX_STOPS} from './policy.js';
import {savePhoto,decodePhoto} from '../photos/service.js';
import {recordEvent} from '../events/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';

export {stopsOf};

/** Inside createShipment's transaction. stops: ["address", …] or [{address,lat,lng}, …]. */
export function addStops(shipmentId,stops=[]){
  const list=normalizeStops(stops);
  const q=db.prepare('INSERT INTO shipment_stops(id,shipment_id,seq,address,lat,lng) VALUES(?,?,?,?,?,?)');
  list.forEach((x,i)=>q.run(nanoid(),shipmentId,i+1,x.address,x.lat,x.lng));
  return list.length;
}

export const openStops=shipmentId=>stopsOf(shipmentId).filter(x=>!x.completed_at);

export function completeStop(actor,s,stopId,{recipient,note,photo,observed_at}={}){
  if(actor.role!=='driver'||s.driver_id!==actor.id)throw fail(403,'Only the assigned driver completes stops');
  if(s.status!=='In transit')throw fail(409,'Pick up the load before completing stops');
  const stop=db.prepare('SELECT * FROM shipment_stops WHERE id=? AND shipment_id=?').get(stopId,s.id);
  if(!stop)throw fail(404,'Stop not found');
  if(stop.completed_at)throw fail(409,'This stop is already done');
  if(db.prepare('SELECT 1 FROM shipment_stops WHERE shipment_id=? AND seq<? AND completed_at IS NULL').get(s.id,stop.seq))throw fail(409,'Complete stops in order');
  if(!String(recipient||'').trim())throw fail(400,'Enter who received the goods at this stop');
  if(!photo?.dataUrl)throw fail(400,'Take a photo of the goods left at this stop');
  decodePhoto(photo);const completed=observedTime(observed_at);
  db.transaction(()=>{
    custodyGate(s.id,'stop',stopId);
    const r=db.prepare("UPDATE shipment_stops SET completed_at=?,recipient=?,note=? WHERE id=? AND completed_at IS NULL")
      .run(completed,String(recipient).trim().slice(0,100),String(note||'').trim().slice(0,300)||null,stop.id);
    if(!r.changes)throw fail(409,'This stop is already done');
    const pid=savePhoto(actor,s,'delivery',{...photo,note:`Stop ${stop.seq}: ${stop.address} · received by ${String(recipient).trim()}`});
    db.prepare('UPDATE shipment_photos SET stop_id=? WHERE id=?').run(stop.id,pid);
    closeCheckins(s.id,'stop:'+stop.id,completed,actor.id);
    recordEvent(s.id,`Stop ${stop.seq} delivered: ${stop.address}`,actor);
  })();
  const n={kind:'stop',title:`${s.id}: stop ${stop.seq} delivered`,body:`${stop.address}, received by ${String(recipient).trim()}.`,shipmentId:s.id};
  notify([s.store_id],n);
  notifyBrokers(n);
  return stopsOf(s.id);
}
