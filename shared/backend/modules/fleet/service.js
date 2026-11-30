import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {localDate} from '../../time.js';
import {notify,notifyBrokers} from '../notifications/service.js';
export function realDate(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s}
function access(a,id){if(a.role!=='broker'&&(a.role!=='driver'||a.id!==id))throw fail(403,'Fleet access denied')}
export function readiness(id,date=localDate()){
 const latest=db.prepare("SELECT created_at,passed FROM fleet_events WHERE driver_id=? AND kind='inspection' ORDER BY rowid DESC LIMIT 1").get(id);
 const p=db.prepare('SELECT * FROM fleet_profiles WHERE driver_id=?').get(id);const reasons=[];
 if(latest&&latest.passed===0)reasons.push('Latest vehicle inspection failed');
 if(p){
  if(p.state!=='ready')reasons.push('Vehicle is out of service');
  if(p.service_due_km!=null&&p.odometer>=p.service_due_km)reasons.push('Vehicle service mileage is due');
  if(p.service_due_date&&p.service_due_date<=date)reasons.push('Vehicle service date is due');
  if(p.inspection_days>0){if(!latest||!latest.passed||Date.parse(latest.created_at.replace(' ','T')+'Z')<Date.now()-p.inspection_days*864e5)reasons.push('A passing vehicle inspection is required')}
 }
 if(db.prepare("SELECT 1 FROM fleet_events WHERE driver_id=? AND kind='defect' AND blocking=1 AND resolved_at IS NULL").get(id))reasons.push('An unresolved safety defect blocks dispatch');
 if(db.prepare("SELECT 1 FROM maintenance_windows WHERE driver_id=? AND status='scheduled' AND from_date<=? AND to_date>=?").get(id,date,date))reasons.push('Vehicle has scheduled maintenance');
 return {ready:!reasons.length,reasons,profile:p||null};
}
export function fleet(a){if(!['broker','driver'].includes(a.role))throw fail(403,'Fleet access denied');return db.prepare("SELECT d.*,u.name FROM drivers d JOIN users u ON u.id=d.id"+(a.role==='driver'?' WHERE d.id=?':'')+' ORDER BY u.name').all(...(a.role==='driver'?[a.id]:[])).map(d=>({...d,...readiness(d.id),events:db.prepare('SELECT e.*,u.name AS actor_name FROM fleet_events e JOIN users u ON u.id=e.actor_id WHERE driver_id=? ORDER BY e.rowid DESC LIMIT 100').all(d.id),maintenance:db.prepare('SELECT * FROM maintenance_windows WHERE driver_id=? ORDER BY from_date').all(d.id)}))}
function saveFleetInner(a,b={}){
 if(a.role!=='broker')throw fail(403,'Only brokers manage fleet readiness');
 if(!db.prepare('SELECT 1 FROM drivers WHERE id=?').get(b.driver_id))throw fail(404,'Driver vehicle not found');
 const old=db.prepare('SELECT * FROM fleet_profiles WHERE driver_id=?').get(b.driver_id);
 if(old&&Number(b.version)!==old.version)throw fail(409,'Vehicle settings changed. Refresh first');
 const p={state:'ready',shift_start:'08:00',shift_end:'17:00',depot_lat:null,depot_lng:null,hourly_cost_cents:3000,odometer:0,service_due_km:null,service_due_date:null,inspection_days:0,height_m:null,length_m:null,width_m:null,weight_t:null,axle_load_t:null,...old};
 for(const k of Object.keys(p))if(b[k]!==undefined&&!['version','driver_id'].includes(k))p[k]=b[k]===''?null:b[k];
 if(!['ready','out_of_service'].includes(p.state)||![p.shift_start,p.shift_end].every(v=>/^([01]\d|2[0-3]):[0-5]\d$/.test(v))||p.shift_start>=p.shift_end)throw fail(400,'Use a valid daytime shift and vehicle state');
 for(const k of ['hourly_cost_cents','odometer','inspection_days'])if(!Number.isFinite(Number(p[k]))||Number(p[k])<0)throw fail(400,'Fleet values must be nonnegative');
 if(!Number.isSafeInteger(Number(p.inspection_days))||!Number.isSafeInteger(Number(p.hourly_cost_cents)))throw fail(400,'Inspection days and hourly cost cents must be whole numbers');
 if(old&&Number(p.odometer)<old.odometer)throw fail(400,'Odometer cannot go backwards');
 if(p.service_due_km!=null&&(!Number.isFinite(Number(p.service_due_km))||Number(p.service_due_km)<0))throw fail(400,'Invalid service mileage');
 if(p.service_due_date&&!realDate(p.service_due_date))throw fail(400,'Invalid service date');
 if((p.depot_lat!=null||p.depot_lng!=null)&&(p.depot_lat==null||p.depot_lng==null||!Number.isFinite(Number(p.depot_lat))||!Number.isFinite(Number(p.depot_lng))||Math.abs(Number(p.depot_lat))>90||Math.abs(Number(p.depot_lng))>180))throw fail(400,'Set both valid depot coordinates');
 for(const k of ['height_m','length_m','width_m','weight_t','axle_load_t'])if(p[k]!==null&&(!Number.isFinite(Number(p[k]))||Number(p[k])<=0))throw fail(400,'Truck dimensions must be positive numbers');
 const fields=['state','shift_start','shift_end','depot_lat','depot_lng','hourly_cost_cents','odometer','service_due_km','service_due_date','inspection_days','height_m','length_m','width_m','weight_t','axle_load_t'];
 db.prepare(`INSERT INTO fleet_profiles(driver_id,${fields.join(',')},version) VALUES(${Array(fields.length+2).fill('?').join(',')}) ON CONFLICT(driver_id) DO UPDATE SET ${fields.map(k=>k+'=excluded.'+k).join(',')},version=version+1`).run(b.driver_id,...fields.map(k=>p[k]),1);
 if(p.state==='out_of_service'&&old?.state!=='out_of_service')setImmediate(()=>notify([b.driver_id],{kind:'alert',title:'Vehicle marked out of service',body:'YYC has flagged your vehicle as out of service. You will not receive job offers until it is cleared.',sms:true}));
 return readiness(b.driver_id);
}
export function fleetEvent(a,b={}){
 const id=b.driver_id;access(a,id);if(!db.prepare('SELECT 1 FROM drivers WHERE id=?').get(id))throw fail(404,'Driver vehicle not found');
 const note=String(b.note||'').trim();if(!note||note.length>1500)throw fail(400,'Describe the inspection, defect, or service');
 if(!['inspection','defect','service','resolve'].includes(b.kind))throw fail(400,'Invalid fleet event');
 if(['service','resolve'].includes(b.kind)&&a.role!=='broker')throw fail(403,'Brokers close defects and record completed service');
 return db.transaction(()=>{
  if(b.kind==='resolve'){const r=db.prepare("UPDATE fleet_events SET resolved_at=datetime('now'),resolved_by=? WHERE id=? AND driver_id=? AND kind='defect' AND resolved_at IS NULL").run(a.id,b.defect_id,id);if(!r.changes)throw fail(409,'Choose an unresolved defect')}
  if(b.odometer!==undefined&&b.odometer!==''){
   const km=Number(b.odometer),old=db.prepare('SELECT odometer FROM fleet_profiles WHERE driver_id=?').get(id)?.odometer||0;if(!Number.isFinite(km)||km<old)throw fail(400,'Odometer must not decrease');
   db.prepare('INSERT INTO fleet_profiles(driver_id,odometer) VALUES(?,?) ON CONFLICT(driver_id) DO UPDATE SET odometer=excluded.odometer,version=version+1').run(id,km);
  }
  if(b.kind==='inspection'&&typeof b.passed!=='boolean')throw fail(400,'Record pass or fail');
  db.prepare('INSERT INTO fleet_events(id,driver_id,kind,note,odometer,passed,blocking,actor_id) VALUES(?,?,?,?,?,?,?,?)').run(nanoid(),id,b.kind,note,b.odometer===''||b.odometer==null?null:Number(b.odometer),b.kind==='inspection'?(b.passed?1:0):null,b.kind==='defect'&&b.blocking===true?1:0,a.id);
  const r=readiness(id);
  if(b.kind==='inspection'&&b.passed===false)setImmediate(()=>{notify([id],{kind:'alert',title:'Vehicle inspection failed',body:'Your vehicle failed its latest inspection. No new jobs until a passing inspection is recorded.',sms:true});notifyBrokers({kind:'alert',title:`Vehicle inspection failed: ${id}`,body:note})});
  if(b.kind==='defect'&&b.blocking===true)setImmediate(()=>{notify([id],{kind:'alert',title:'Blocking safety defect filed',body:`A blocking defect was recorded for your vehicle: ${note}. No dispatch until resolved.`,sms:true});notifyBrokers({kind:'alert',title:`Blocking defect on vehicle: ${id}`,body:note})});
  if(b.kind==='resolve'&&a.role==='broker')setImmediate(()=>notify([id],{kind:'alert',title:'Safety defect resolved',body:`The defect on your vehicle has been cleared. You may now be dispatched.`}));
  return r;
 }).immediate();
}
export function maintenance(a,b={}){
 if(a.role!=='broker')throw fail(403,'Only brokers schedule maintenance');
 if(b.id){const r=db.prepare("UPDATE maintenance_windows SET status='completed' WHERE id=? AND status='scheduled'").run(b.id);if(!r.changes)throw fail(404,'Scheduled maintenance not found');return {ok:true}}
 if(!realDate(b.from_date)||!realDate(b.to_date)||b.from_date>b.to_date||!String(b.note||'').trim()||!db.prepare('SELECT 1 FROM drivers WHERE id=?').get(b.driver_id))throw fail(400,'Choose a vehicle, dates, and reason');
 const id=nanoid();db.prepare('INSERT INTO maintenance_windows(id,driver_id,from_date,to_date,note,created_by) VALUES(?,?,?,?,?,?)').run(id,b.driver_id,b.from_date,b.to_date,String(b.note).slice(0,1000),a.id);setImmediate(()=>notify([b.driver_id],{kind:'alert',title:'Maintenance window scheduled',body:`Your vehicle is booked for maintenance ${b.from_date===b.to_date?'on '+b.from_date:'from '+b.from_date+' to '+b.to_date}. ${String(b.note).slice(0,200)}`}));return {id};
}

export function saveFleet(...args){return db.transaction(()=>saveFleetInner(...args)).immediate()}
