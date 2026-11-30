import {localDate,ms} from '../../time.js';
import crypto from 'node:crypto';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {fitProblem} from '../drivers/service.js';
import {realDate,readiness} from '../fleet/service.js';
import {haversine} from '../geo/service.js';
import {localToMs,windowStart,windowEnd} from '../../time.js';
import {saveTrip} from '../trips/service.js';
import {transition} from '../shipments/service.js';
const broker=a=>{if(a.role!=='broker')throw fail(403,'Only brokers plan dispatch')};
function snapshot(date){return crypto.createHash('sha256').update(JSON.stringify([
 db.prepare("SELECT * FROM shipments WHERE requested_date=? OR status IN ('In transit','Returning','Delivery failed') ORDER BY id").all(date),
 ...['drivers','driver_documents','driver_availability','fleet_profiles','fleet_events','maintenance_windows','trip_stops','driver_trips'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())
])).digest('hex')}
function point(lat,lng){return lat!=null&&lng!=null&&Number.isFinite(Number(lat))&&Number.isFinite(Number(lng))?{lat:Number(lat),lng:Number(lng)}:null}
function serviceMinutes(){const rows=db.prepare("SELECT arrived_at,departed_at FROM shipment_checkins WHERE departed_at IS NOT NULL ORDER BY rowid DESC LIMIT 100").all().map(r=>(Date.parse(r.departed_at)-Date.parse(r.arrived_at))/60000).filter(n=>Number.isFinite(n)&&n>=0).sort((a,b)=>a-b);return rows.length>=3?Math.min(120,Math.max(5,rows[Math.floor(rows.length/2)])):15}
function evaluate(jobs,d,date,minutes){
 const profile=readiness(d.id,date).profile,start=Math.max(localToMs(date,profile?.shift_start||'08:00'),date===localDate()?Date.now():0),end=localToMs(date,profile?.shift_end||'17:00');let at=date===localDate()?Math.max(start,Date.now()):start,km=0,previous=point(profile?.depot_lat,profile?.depot_lng),visits=[];
 for(const s of jobs){
  const stops=db.prepare('SELECT * FROM shipment_stops WHERE shipment_id=? ORDER BY seq').all(s.id),points=[{...point(s.pickup_lat,s.pickup_lng),label:s.pickup,kind:'pickup'},...stops.map(st=>({...point(st.lat,st.lng),label:st.address,kind:'stop'})),{...point(s.dest_lat,s.dest_lng),label:s.destination,kind:'delivery'}];
  if(points.some(p=>p.lat==null||p.lng==null))return {feasible:false,reason:'Missing address pins'};
  for(const p of points){if(previous){const leg=haversine(previous,p)*1.3/1000;km+=leg;at+=leg/50*3600e3}if(p.kind==='delivery'){const earliest=windowStart(s),latest=windowEnd(s);if(earliest&&at<earliest)at=earliest;if(latest&&at>latest)return {feasible:false,reason:'Delivery window cannot be met'}}visits.push({shipment_id:s.id,kind:p.kind,address:p.label,estimated_arrival:new Date(at).toISOString()});at+=minutes*60000;if(at>end)return {feasible:false,reason:'Driver shift would be exceeded'};previous=p}
 }
 const duration=(at-start)/60000,cost=jobs.reduce((n,s)=>n+(s.rate_cents||0)/100,0)+duration/60*(profile?.hourly_cost_cents??3000)/100;
 return {feasible:true,driver_id:d.id,driver_name:d.name,shipment_ids:jobs.map(s=>s.id),visits,distance_km:Math.round(km*10)/10,minutes:Math.round(duration),estimated_cost:Math.round(cost*100)/100,start:new Date(start).toISOString(),finish:new Date(at).toISOString(),assumed_start_at_pickup:!point(profile?.depot_lat,profile?.depot_lng)};
}
export function planDispatch(a,b={}){
 broker(a);const date=b.service_date;if(!realDate(date)||date<localDate())throw fail(400,'Choose a valid service date');if(!Array.isArray(b.excluded_driver_ids||[]))throw fail(400,'Choose excluded drivers');const excluded=[...new Set(b.excluded_driver_ids||[])];if(excluded.some(id=>typeof id!=='string'))throw fail(400,'Choose excluded drivers');
 return db.transaction(()=>{
  const jobs=db.prepare("SELECT s.* FROM shipments s WHERE requested_date=? AND status='Ready to assign' AND NOT EXISTS(SELECT 1 FROM trip_stops p WHERE p.shipment_id=s.id) ORDER BY s.id").all(date);if(jobs.length>30)throw fail(400,'Plan at most 30 unplanned jobs for one date');
  const drivers=db.prepare('SELECT d.*,u.name FROM drivers d JOIN users u ON u.id=d.id WHERE d.approved=1 AND u.disabled=0 ORDER BY d.id').all();if(drivers.length>30)throw fail(400,'Plan with at most 30 approved drivers');
  const locked=db.prepare("SELECT id,status,driver_id,offered_to,pickup,destination FROM shipments WHERE (requested_date=? OR status IN ('In transit','Returning','Delivery failed')) AND status IN ('Offered','Assigned','In transit','Returning','Delivery failed')").all(date);
  const eligible=drivers.filter(d=>!excluded.includes(d.id)&&!locked.some(s=>s.driver_id===d.id||s.offered_to===d.id)&&readiness(d.id,date).ready),minutes=serviceMinutes(),plans=[];
  for(const mode of ['cost','balanced']){
   const byDriver=new Map(eligible.map(d=>[d.id,[]])),unassigned=[];
   const ordered=[...jobs].sort((x,y)=>(windowEnd(x)||Infinity)-(windowEnd(y)||Infinity)||y.kg-x.kg);
   for(const job of ordered){let best=null;const reasons=[];
    for(const d of eligible){const problem=fitProblem(job,d,{ignoreSchedule:true});if(problem){reasons.push(d.name+': '+problem);continue}const current=byDriver.get(d.id),before=evaluate(current,d,date,minutes);
     for(let position=0;position<=current.length;position++){const candidate=[...current];candidate.splice(position,0,job);const score=evaluate(candidate,d,date,minutes);if(!score.feasible){reasons.push(d.name+': '+score.reason);continue}const objective=score.estimated_cost-before.estimated_cost+(mode==='balanced'?score.minutes*.25:0);if(!best||objective<best.objective)best={d,candidate,objective};}
    }
    if(best)byDriver.set(best.d.id,best.candidate);else unassigned.push({shipment_id:job.id,reasons:[...new Set(reasons)].slice(0,8).length?[...new Set(reasons)].slice(0,8):['No unused, ready driver is available in this scenario']});
   }
   const routes=eligible.filter(d=>byDriver.get(d.id).length).map(d=>evaluate(byDriver.get(d.id),d,date,minutes));plans.push({mode,routes,unassigned,total_km:Math.round(routes.reduce((n,r)=>n+r.distance_km,0)*10)/10,total_cost:Math.round(routes.reduce((n,r)=>n+r.estimated_cost,0)*100)/100,max_minutes:Math.max(0,...routes.map(r=>r.minutes))});
  }
  const result={plans,locked,excluded_driver_ids:excluded,handling_minutes:minutes,method:'Geographic insertion heuristic with window, shift, truck and readiness constraints',estimate_notice:'Distances use straight-line distance × 1.3 at 50 km/h; traffic is not included. Existing offers, assignments, and loaded jobs are held fixed.'},id=nanoid();
  db.prepare('INSERT INTO planning_runs(id,created_by,service_date,input,snapshot,result) VALUES(?,?,?,?,?,?)').run(id,a.id,date,JSON.stringify(b),snapshot(date),JSON.stringify(result));return {id,service_date:date,...result};
 }).immediate();
}
export function planningRuns(a){broker(a);return db.prepare('SELECT id,service_date,created_at,applied_plan FROM planning_runs ORDER BY rowid DESC LIMIT 30').all()}
export function planningRun(a,id){broker(a);const r=db.prepare('SELECT * FROM planning_runs WHERE id=?').get(id);if(!r)throw fail(404,'Plan not found');return {id:r.id,service_date:r.service_date,applied_plan:r.applied_plan,...JSON.parse(r.result)}}
export function applyPlan(a,id,index){
 broker(a);
 // Phase 1: validate atomically and claim the plan slot.
 let plan,serviceDate;
 db.transaction(()=>{
  const r=db.prepare('SELECT * FROM planning_runs WHERE id=?').get(id);if(!r)throw fail(404,'Plan not found');if(Date.now()-ms(r.created_at)>15*60000)throw fail(409,'Plan expired. Generate a fresh scenario');if(r.applied_plan!=null)throw fail(409,'This run was already applied');if(r.snapshot!==snapshot(r.service_date))throw fail(409,'Fleet or shipment data changed. Generate a fresh scenario');
  const p=JSON.parse(r.result).plans[Number(index)];if(!p||!Number.isInteger(Number(index)))throw fail(400,'Choose a plan');if(!p.routes.length)throw fail(409,'No feasible assignments to apply');
  db.prepare('UPDATE planning_runs SET applied_plan=? WHERE id=?').run(Number(index),id);
  plan=p;serviceDate=r.service_date;
 }).immediate();
 // Phase 2: saveTrip and transition each call their own .immediate() — run after phase 1 commits.
 // If Phase 2 fails partway through, reset applied_plan so the broker can retry.
 const tripIds=[];
 try{
  for(const route of plan.routes){
   tripIds.push(saveTrip(a,{driver_id:route.driver_id,service_date:serviceDate,name:'Approved '+plan.mode+' plan',departure_time:readiness(route.driver_id,serviceDate).profile?.shift_start||'08:00',shipment_ids:route.shipment_ids}).id);
   for(const shipment of route.shipment_ids)transition(a,shipment,'offer',{driverId:route.driver_id});
  }
 }catch(e){db.prepare('UPDATE planning_runs SET applied_plan=NULL WHERE id=?').run(id);throw e}
 return {trip_ids:tripIds};
}
