// Extra stops on one trip: the driver drops part of the load at each stop, then finishes at the destination.
// Each stop is completed with who received it and a photo; the final delivery needs every stop done.
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {stopsOf,isPoint} from '../geo/service.js';
import {savePhoto,decodePhoto} from '../photos/service.js';
import {recordEvent} from '../events/service.js';
import {notify} from '../notifications/service.js';

export const MAX_STOPS=8;
export {stopsOf};

/** Inside createShipment's transaction. stops: ["address", …] or [{address,lat,lng}, …]. */
export function addStops(shipmentId,stops=[]){
  const list=(Array.isArray(stops)?stops:String(stops).split('\n')).map(x=>typeof x==='string'?{address:x}:x)
    .map(x=>({...x,address:String(x.address||'').trim()})).filter(x=>x.address);
  if(list.length>MAX_STOPS)throw fail(400,`At most ${MAX_STOPS} extra stops`);
  const q=db.prepare('INSERT INTO shipment_stops(id,shipment_id,seq,address,lat,lng) VALUES(?,?,?,?,?,?)');
  list.forEach((x,i)=>{const pin=isPoint(x);q.run(nanoid(),shipmentId,i+1,x.address.slice(0,200),pin?Number(x.lat):null,pin?Number(x.lng):null)});
  return list.length;
}

export const openStops=shipmentId=>stopsOf(shipmentId).filter(x=>!x.completed_at);

export function completeStop(actor,s,stopId,{recipient,note,photo}={}){
  if(actor.role!=='driver'||s.driver_id!==actor.id)throw fail(403,'Only the assigned driver completes stops');
  if(s.status!=='In transit')throw fail(409,'Pick up the load before completing stops');
  const stop=db.prepare('SELECT * FROM shipment_stops WHERE id=? AND shipment_id=?').get(stopId,s.id);
  if(!stop)throw fail(404,'Stop not found');
  if(stop.completed_at)throw fail(409,'This stop is already done');
  if(!String(recipient||'').trim())throw fail(400,'Enter who received the goods at this stop');
  if(!photo?.dataUrl)throw fail(400,'Take a photo of the goods left at this stop');
  decodePhoto(photo);
  db.transaction(()=>{
    const r=db.prepare("UPDATE shipment_stops SET completed_at=datetime('now'),recipient=?,note=? WHERE id=? AND completed_at IS NULL")
      .run(String(recipient).trim().slice(0,100),String(note||'').trim().slice(0,300)||null,stop.id);
    if(!r.changes)throw fail(409,'This stop is already done');
    const pid=savePhoto(actor,s,'delivery',{...photo,note:`Stop ${stop.seq}: ${stop.address} · received by ${String(recipient).trim()}`});
    db.prepare('UPDATE shipment_photos SET stop_id=? WHERE id=?').run(stop.id,pid);
    recordEvent(s.id,`Stop ${stop.seq} delivered: ${stop.address}`,actor);
  })();
  notify([s.store_id],{kind:'stop',title:`${s.id}: stop ${stop.seq} delivered`,body:`${stop.address}, received by ${String(recipient).trim()}.`,shipmentId:s.id});
  return stopsOf(s.id);
}
