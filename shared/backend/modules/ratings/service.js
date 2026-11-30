import {ratingInput} from './policy.js';
// Store rates a delivered job (1–5 stars, once). Each driver's score is the average.
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {notify,notifyBrokers} from '../notifications/service.js';

export const ratingFor=shipmentId=>db.prepare('SELECT stars,comment,created_at FROM ratings WHERE shipment_id=?').get(shipmentId)??null;
export const driverScore=driverId=>{
  const r=db.prepare('SELECT ROUND(AVG(stars),1) AS avg,COUNT(*) AS count FROM ratings WHERE driver_id=?').get(driverId);
  return {avg:r.avg,count:r.count};
};
export function rate(actor,s,body={}){
  if(actor.role!=='store'||s.store_id!==actor.id)throw fail(403,'Only the store that booked it can rate a delivery');
  if(s.status!=='Delivered'||!s.driver_id)throw fail(409,'You can rate a delivery once it is delivered');
  const {stars:n,comment}=ratingInput(body);
  const r=db.prepare('INSERT OR IGNORE INTO ratings(shipment_id,store_id,driver_id,stars,comment) VALUES(?,?,?,?,?)')
    .run(s.id,actor.id,s.driver_id,n,String(comment||'').trim().slice(0,500)||null);
  if(!r.changes)throw fail(409,'This delivery is already rated');
  notify([s.driver_id],{kind:'rating',title:`${'★'.repeat(n)} for ${s.id}`,body:comment?`"${String(comment).trim().slice(0,200)}"`:`${actor.name} rated your delivery.`,shipmentId:s.id});
  if(n<=2)notifyBrokers({kind:'rating',title:`Low rating on ${s.id}: ${n} star${n===1?'':'s'}`,body:comment?`"${String(comment).trim().slice(0,200)}"`:`${actor.name} rated this delivery.`,shipmentId:s.id});
  return ratingFor(s.id);
}
