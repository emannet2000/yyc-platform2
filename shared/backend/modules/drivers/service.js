import {readiness} from '../fleet/service.js';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {notify} from '../notifications/service.js';
import {driverScore} from '../ratings/service.js';
import {docProblem,missingDocs} from '../documents/service.js';
import {localDate} from '../../time.js';

const weekday=date=>((new Date(date+'T12:00:00Z').getUTCDay()+6)%7)+1;   // 1=Mon … 7=Sun
/** Is the driver working on this date? A one-off day on/off wins over their usual weekdays. */
export function isAvailable(d,date){
  if(!date)return true;
  const x=db.prepare('SELECT available FROM driver_availability WHERE driver_id=? AND date=?').get(d.id,date);
  if(x)return !!x.available;
  return String(d.work_days??'1,2,3,4,5').split(',').map(Number).includes(weekday(date));
}
export function getAvailability(driverId){
  const d=getDriver(driverId);
  const days=[...Array(21)].map((_,i)=>localDate(Date.now()+i*864e5));
  const set=Object.fromEntries(db.prepare('SELECT date,available FROM driver_availability WHERE driver_id=? AND date>=?').all(driverId,days[0]).map(r=>[r.date,!!r.available]));
  return {work_days:String(d.work_days||'').split(',').filter(Boolean).map(Number),
    days:days.map(date=>({date,weekday:weekday(date),override:set[date]??null,available:isAvailable(d,date)}))};
}
export function setAvailability(driverId,{work_days,date,available}={}){
  if(work_days!=null){
    const w=[...new Set([].concat(work_days).map(Number).filter(n=>n>=1&&n<=7))].sort().join(',');
    db.prepare('UPDATE drivers SET work_days=? WHERE id=?').run(w,driverId);
  }
  if(date){
    if(!/^\d{4}-\d\d-\d\d$/.test(date))throw fail(400,'Invalid date');
    if(available==null)db.prepare('DELETE FROM driver_availability WHERE driver_id=? AND date=?').run(driverId,date);   // back to usual
    else db.prepare('INSERT OR REPLACE INTO driver_availability(driver_id,date,available) VALUES(?,?,?)').run(driverId,date,available?1:0);
  }
  return getAvailability(driverId);
}

export const getDriver=id=>id?db.prepare('SELECT * FROM drivers WHERE id=?').get(id)??null:null;

/** Why this driver can't take this load, or null if they can. Mirrors shipments/policy.js canFit(). */
export function fitProblem(s,d,{ignoreSchedule=false}={}){
  if(!d||!d.approved)return 'Not approved yet';
  if(db.prepare('SELECT disabled FROM users WHERE id=?').get(d.id)?.disabled)return 'Account disabled';
  if(s.type!==d.type)return `Needs ${s.type}, has ${d.type||'no truck type'}`;
  if(Number(d.kg)<Number(s.kg))return `Payload ${d.kg} kg < ${s.kg} kg`;
  if(Number(d.pallets)<Number(s.pallets))return `${d.pallets} pallets < ${s.pallets}`;
  if(s.unloading?.includes('Liftgate')&&!d.liftgate)return 'No liftgate';
  if(!isAvailable(d,s.requested_date))return `Not working on ${s.requested_date}`;
  const doc=docProblem(d.id);if(doc)return doc;
  const vehicle=readiness(d.id,s.requested_date);if(!vehicle.ready)return vehicle.reasons.join('; ');
  if(!ignoreSchedule){const conflict=scheduleConflict(s,d.id);if(conflict)return conflict;}
  return null;
}

/** All drivers. With a shipment, each gets fits/fitProblem and the ones that fit come first. */
export function listDrivers(shipment=null){
  const rows=db.prepare('SELECT u.id,u.name,u.email,u.phone,d.* FROM users u JOIN drivers d ON d.id=u.id ORDER BY d.approved DESC,u.name').all();
  const scored=rows.map(d=>({...d,score:driverScore(d.id),missingDocs:missingDocs(d.id),docProblem:docProblem(d.id)}));
  if(!shipment)return scored;
  return scored.map(d=>{const problem=dispatchProblem(shipment,d,{pickup:['In transit','Delivery failed','Returning'].includes(shipment.status)});return {...d,fits:!problem,fitProblem:problem}})
    .sort((a,b)=>b.fits-a.fits);
}

export function approveDriver(id){
  const r=db.prepare("UPDATE drivers SET approved=1,approved_at=datetime('now') WHERE id=?").run(id);
  if(!r.changes)throw fail(404,'Driver not found');
  notify([id],{kind:'approved',title:'You are approved',body:'YYC approved your truck. You can now receive job offers.',sms:true});
  return getDriver(id);
}

export function rejectDriver(id,{reason}={}){
  if(!String(reason||'').trim())throw fail(400,'Provide a reason for rejection');
  const r=db.prepare("UPDATE drivers SET approved=0 WHERE id=?").run(id);
  if(!r.changes)throw fail(404,'Driver not found');
  notify([id],{kind:'document',title:'Application not approved',body:String(reason).trim(),sms:true});
  return getDriver(id);
}

// Date-only bookings reserve the day; a missing date cannot safely be scheduled alongside another job.
export function scheduleConflict(s,driverId){
  const jobs=db.prepare("SELECT id,requested_date FROM shipments WHERE id<>? AND (driver_id=? OR offered_to=?) AND status IN ('Offered','Assigned','In transit','Delivery failed','Returning')").all(s.id,driverId,driverId);
  return jobs.some(j=>(!s.requested_date||!j.requested_date||j.requested_date===s.requested_date)&&!db.prepare('SELECT 1 FROM trip_stops a JOIN trip_stops b ON a.trip_id=b.trip_id JOIN driver_trips t ON t.id=a.trip_id WHERE a.shipment_id=? AND b.shipment_id=? AND t.driver_id=? AND t.service_date=?').get(s.id,j.id,driverId,s.requested_date))?'Driver already has a booking on this date (or an undated job)':null;
}
export function dispatchProblem(s,d,{pickup=false}={}){
  const problem=fitProblem(s,d);if(problem)return problem;
  if(pickup&&db.prepare("SELECT 1 FROM shipments WHERE driver_id=? AND id<>? AND status IN ('In transit','Delivery failed','Returning')").get(d.id,s.id))return 'Finish the current load before picking up another';
  return null;
}
