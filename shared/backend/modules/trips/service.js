import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {getDriver,fitProblem} from '../drivers/service.js';
import {route,ensureShipmentGeo,stopsOf} from '../geo/service.js';
import {localToMs} from '../../time.js';
import {recordEvent} from '../events/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';
export function trips(actor){
 if(!['broker','driver'].includes(actor.role))throw fail(403,'Drivers and brokers only');
 return db.prepare('SELECT t.*,u.name AS driver_name FROM driver_trips t JOIN users u ON u.id=t.driver_id'+(actor.role==='driver'?' WHERE t.driver_id=?':'')+' ORDER BY service_date DESC').all(...(actor.role==='driver'?[actor.id]:[]));
}
export function saveTrip(actor,b={}){
 if(actor.role!=='broker')throw fail(403,'Only brokers arrange trips');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(b.service_date)||Number.isNaN(Date.parse(b.service_date))||new Date(b.service_date).toISOString().slice(0,10)!==b.service_date)throw fail(400,'Choose a valid service date');
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.departure_time||'08:00'))throw fail(400,'Choose a departure time');
 if(!Array.isArray(b.shipment_ids)||!b.shipment_ids.every(id=>typeof id==='string'))throw fail(400,'Choose a list of shipment numbers');
 const ids=[...new Set(b.shipment_ids)];if(!ids.length||ids.length>30)throw fail(400,'Choose between 1 and 30 jobs');
 const driver=getDriver(b.driver_id);if(!driver)throw fail(400,'Choose a driver');
 const existing=db.prepare('SELECT * FROM driver_trips WHERE driver_id=? AND service_date=?').get(b.driver_id,b.service_date),id=existing?.id||nanoid();
 db.transaction(()=>{
  const oldJobs=db.prepare('SELECT DISTINCT s.status FROM trip_stops p JOIN shipments s ON s.id=p.shipment_id WHERE p.trip_id=?').all(id);
  if(oldJobs.some(j=>!['Ready to assign','Offered','Assigned','Cancelled'].includes(j.status)))throw fail(409,'A started trip cannot be rearranged');
  const jobs=ids.map(jobId=>db.prepare('SELECT * FROM shipments WHERE id=?').get(jobId));
  for(const s of jobs){
   if(!s||!['Ready to assign','Offered','Assigned'].includes(s.status)||s.requested_date!==b.service_date)throw fail(409,'Each job must be accepted, not yet picked up, and on the trip date');
   if((s.driver_id&&s.driver_id!==driver.id)||(s.offered_to&&s.offered_to!==driver.id))throw fail(409,'A job belongs to another driver');
   const problem=fitProblem(s,driver,{ignoreSchedule:true});if(problem)throw fail(409,problem);
   if(db.prepare('SELECT 1 FROM trip_stops WHERE shipment_id=? AND trip_id<>?').get(s.id,id))throw fail(409,'A job is already planned on another trip');
  }
  const other=db.prepare("SELECT id,requested_date FROM shipments WHERE (driver_id=? OR offered_to=?) AND status IN ('Offered','Assigned','In transit','Delivery failed','Returning')").all(driver.id,driver.id);
  if(other.some(s=>!ids.includes(s.id)&&(!s.requested_date||s.requested_date===b.service_date)))throw fail(409,'Include all of the driver’s jobs for this day');
  db.prepare('INSERT INTO driver_trips(id,driver_id,service_date,name,created_by,departure_time) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,departure_time=excluded.departure_time').run(id,driver.id,b.service_date,String(b.name||'Daily trip').slice(0,100),actor.id,b.departure_time||'08:00');
  db.prepare('DELETE FROM trip_stops WHERE trip_id=?').run(id);let seq=0;
  for(const s of jobs){
   const insert=(kind,stopId=null)=>db.prepare('INSERT INTO trip_stops(trip_id,seq,shipment_id,kind,stop_id) VALUES(?,?,?,?,?)').run(id,++seq,s.id,kind,stopId);
   insert('pickup');for(const st of stopsOf(s.id))insert('stop',st.id);insert('delivery');recordEvent(s.id,'Planned on trip '+id+' for '+driver.id,actor);
  }
 }).immediate();
 const driverName=db.prepare('SELECT name FROM users WHERE id=?').get(b.driver_id)?.name||'Driver';
 notify([driver.id],{kind:'trip',title:'Trip plan updated',body:`${b.name||'Daily trip'} on ${b.service_date}.`});
 notifyBrokers({kind:'trip',title:`Trip plan saved for ${driverName}`,body:`${ids.length} job(s) on ${b.service_date}.`});
 return {id};
}
export async function tripPlan(actor,id){
 const t=db.prepare('SELECT * FROM driver_trips WHERE id=?').get(id);
 if(!t||!['broker','driver'].includes(actor.role)||(actor.role==='driver'&&actor.id!==t.driver_id))throw fail(404,'Trip not found');
 const rows=db.prepare('SELECT * FROM trip_stops WHERE trip_id=? ORDER BY seq').all(id),items=[];let previous=null,at=localToMs(t.service_date,t.departure_time),distance=0,unknown=false;
 for(const p of rows){
  const raw=db.prepare('SELECT * FROM shipments WHERE id=?').get(p.shipment_id);
  if(actor.role==='driver'&&raw.driver_id!==actor.id&&raw.offered_to!==actor.id)continue;
  if(raw.status==='Cancelled')continue;
  const s=await ensureShipmentGeo(raw),stop=p.stop_id?stopsOf(s.id).find(x=>x.id===p.stop_id):null;
  const point=p.kind==='pickup'?{lat:s.pickup_lat,lng:s.pickup_lng}:p.kind==='stop'?{lat:stop?.lat,lng:stop?.lng}:{lat:s.dest_lat,lng:s.dest_lng};
  const valid=point.lat!=null&&point.lng!=null;let leg=null;
  if(previous&&valid){leg=await route(previous,point,{geometry:false});at+=leg.duration_s*1000;distance+=leg.distance_m}
  else if(items.length||!valid)unknown=true;
  items.push({...p,address:p.kind==='pickup'?s.pickup:p.kind==='stop'?stop?.address:s.destination,status:s.status,travel_minutes:leg?Math.round(leg.duration_s/60):null,estimated_arrival:unknown?null:new Date(at).toISOString(),completed:p.kind==='pickup'?!!s.picked_up_at:p.kind==='stop'?!!stop?.completed_at:s.status==='Delivered'});
  at+=15*60e3;previous=valid?point:null;
 }
 return {...t,items,distance_km:Math.round(distance/1000),estimated_finish:unknown?null:new Date(at).toISOString(),estimate_only:true};
}
