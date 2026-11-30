// Real GPS from the driver's phone, where each truck is, and ETA.
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {ensureShipmentGeo,route,isPoint,stopsOf} from '../geo/service.js';
import {recordEvent} from '../events/service.js';

export const LIVE_STATUSES=['Assigned','In transit','Returning'];
export const FRESH_SECONDS=120;            // older than this = "signal lost"
const MIN_INTERVAL_S=4;                    // ignore points sent faster than this
const MAX_ACCURACY_M=2000;                 // ignore points that are too vague to be useful

const ageSeconds=t=>Math.max(0,Math.round((Date.now()-Date.parse(t.replace(' ','T')+'Z'))/1000));
const shapePoint=p=>p&&{lat:p.lat,lng:p.lng,accuracy_m:p.accuracy_m,speed_mps:p.speed_mps,heading:p.heading,
  recorded_at:p.recorded_at,age_s:ageSeconds(p.recorded_at),fresh:ageSeconds(p.recorded_at)<=FRESH_SECONDS,simulated:!!p.simulated};

export const latestPosition=driverId=>shapePoint(db.prepare(
  'SELECT * FROM tracking_snapshots WHERE driver_id=? ORDER BY rowid DESC LIMIT 1').get(driverId));

const activeJobs=driverId=>db.prepare("SELECT * FROM shipments WHERE driver_id=? AND status IN ('Assigned','In transit','Returning') ORDER BY active_tracking DESC,updated_at DESC").all(driverId);
const activeJobOf=driverId=>{const jobs=activeJobs(driverId),loads=jobs.filter(s=>['In transit','Returning'].includes(s.status));if(loads.length)return loads.length===1?loads[0]:null;return jobs.find(s=>s.active_tracking)||(jobs.length===1?jobs[0]:null)};
export function selectTrackingJob(actor,id){
 if(actor.role!=='driver')throw fail(403,'Only drivers select a tracking job');
 db.transaction(()=>{
  const jobs=activeJobs(actor.id),job=jobs.find(s=>s.id===id);
  if(!job)throw fail(409,'Choose one of your active jobs');
  if(jobs.some(s=>s.id!==id&&['In transit','Returning'].includes(s.status)))throw fail(409,'Track the load currently in your truck');
  db.prepare('UPDATE shipments SET active_tracking=0 WHERE driver_id=?').run(actor.id);
  db.prepare('UPDATE shipments SET active_tracking=1 WHERE id=?').run(id);
  recordEvent(id, 'Driver selected this job for active tracking', actor);
 }).immediate();return {ok:true};
}

/** A driver's phone sends its position. Only accepted while the driver has an active job (privacy). */
export function reportPosition(actor,b={}){
  if(actor.role!=='driver')throw fail(403,'Only drivers send their location');
  if(!isPoint(b))throw fail(400,'Invalid location');
  if(b.accuracy!=null&&!['number','string'].includes(typeof b.accuracy))throw fail(422,'Location is too inaccurate');
  const lat=Number(b.lat),lng=Number(b.lng),acc=b.accuracy==null?null:Number(b.accuracy);
  if(!isPoint({lat,lng}))throw fail(400,'Invalid location');
  if(acc!=null&&(!['number','string'].includes(typeof b.accuracy)||String(b.accuracy).trim()===''||!Number.isFinite(acc)||acc<0||acc>MAX_ACCURACY_M))throw fail(422,'Location is too inaccurate');
  const job=activeJobOf(actor.id);
  if(!job)throw fail(409,'Location is only shared while you have an active job');
  const last=db.prepare('SELECT recorded_at FROM tracking_snapshots WHERE driver_id=? ORDER BY rowid DESC LIMIT 1').get(actor.id);
  if(last&&ageSeconds(last.recorded_at)<MIN_INTERVAL_S)return {ok:true,skipped:true,shipment:job.id};
  const num=v=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
  db.prepare(`INSERT INTO tracking_snapshots(id,driver_id,shipment_id,lat,lng,accuracy_m,speed_mps,heading,fresh,simulated)
    VALUES(?,?,?,?,?,?,?,?,1,0)`).run(nanoid(),actor.id,job.id,lat,lng,acc,num(b.speed),num(b.heading));
  return {ok:true,shipment:job.id};
}

const pointsFor=s=>db.prepare(
  `SELECT * FROM tracking_snapshots WHERE driver_id=? AND (shipment_id=? OR shipment_id IS NULL)
   ORDER BY rowid DESC LIMIT 500`).all(s.driver_id,s.id).reverse();

/** Everything a map needs for one shipment: both addresses, planned route, driver position, trail and ETA. */
export async function trackShipment(s){
  s=await ensureShipmentGeo(s);
  const pickup=s.pickup_lat!=null?{lat:s.pickup_lat,lng:s.pickup_lng,label:s.pickup}:null;
  const destination=s.dest_lat!=null?{lat:s.dest_lat,lng:s.dest_lng,label:s.destination}:null;
  const stops=stopsOf(s.id).map(x=>({id:x.id,seq:x.seq,address:x.address,lat:x.lat,lng:x.lng,done:!!x.completed_at,recipient:x.recipient}));
  let plan=null;
  if(s.route_geometry)plan={geometry:JSON.parse(s.route_geometry),distance_m:s.route_distance_m,duration_s:s.route_duration_s,method:'road'};
  else if(pickup&&destination)plan=await route(pickup,destination,{via:stops});

  const out={shipment:s.id,status:s.status,pickup,destination,stops,plan,position:null,trail:[],eta:null};
  if(!s.driver_id||!(LIVE_STATUSES.includes(s.status)||s.status==='Delivered'))return out;

  const pts=pointsFor(s);
  out.trail=pts.map(p=>[p.lat,p.lng]);
  out.position=shapePoint(pts.at(-1));
  if(!LIVE_STATUSES.includes(s.status)||!out.position)return out;

  // Before pickup the driver is heading to the pickup address; after pickup, to the destination.
  const target=['Assigned','Returning'].includes(s.status)?pickup:destination;
  if(target){
    // In transit the truck goes through the stops it hasn't done yet, then to the destination.
    const left=s.status==='In transit'?stops.filter(x=>!x.done&&isPoint(x)):[];
    const r=await route(out.position,target,{via:left});
    const from=out.position.fresh?Date.now():Date.parse(out.position.recorded_at.replace(' ','T')+'Z');
    out.eta={to:['Assigned','Returning'].includes(s.status)?'pickup':'destination',distance_m:Math.round(r.distance_m),duration_s:Math.round(r.duration_s),
      arrive_at:new Date(from+r.duration_s*1000).toISOString(),method:r.method,remaining:r.geometry,stale:!out.position.fresh};
    if(left.length){
      const n=await route(out.position,left[0],{geometry:false});
      out.eta.next={seq:left[0].seq,address:left[0].address,distance_m:Math.round(n.distance_m),duration_s:Math.round(n.duration_s),
        arrive_at:new Date(from+n.duration_s*1000).toISOString()};
    }
  }
  return out;
}

/** Broker view: every approved driver's last known position and current job. */
export function fleet(){
  const drivers=db.prepare(`SELECT d.id,u.name,d.truck,d.plate,d.type FROM drivers d JOIN users u ON u.id=d.id WHERE d.approved=1 ORDER BY u.name`).all();
  return drivers.map(d=>{
    const pos=latestPosition(d.id),job=activeJobOf(d.id);
    return {...d,position:pos&&pos.age_s<12*3600?pos:null,
      job:job&&{id:job.id,status:job.status,destination:job.destination,pickup:job.pickup,
        target:job.status==='Assigned'?(job.pickup_lat!=null?{lat:job.pickup_lat,lng:job.pickup_lng}:null)
          :(job.dest_lat!=null?{lat:job.dest_lat,lng:job.dest_lng}:null)}};
  });
}

/** Demo only (broker app): move the driver of a live shipment one step along its route, as if driving. */
export async function simulateMove(shipmentId){
  let s=db.prepare('SELECT * FROM shipments WHERE id=?').get(shipmentId);
  if(!s||!s.driver_id||!LIVE_STATUSES.includes(s.status))throw fail(409,'Only an assigned or in-transit delivery can be simulated');
  s=await ensureShipmentGeo(s);
  if(s.pickup_lat==null||s.dest_lat==null)throw fail(409,'This delivery has no map location yet');
  const line=s.route_geometry?JSON.parse(s.route_geometry):[[s.pickup_lat,s.pickup_lng],[s.dest_lat,s.dest_lng]];
  const last=db.prepare('SELECT * FROM tracking_snapshots WHERE shipment_id=? ORDER BY rowid DESC LIMIT 1').get(s.id);
  let i=0;
  if(last){
    let best=Infinity;
    line.forEach(([la,ln],k)=>{const d=(la-last.lat)**2+(ln-last.lng)**2;if(d<best){best=d;i=k}});
    i=Math.min(line.length-1,i+Math.max(1,Math.ceil(line.length/12)));
  }
  const [lat,lng]=line[i];
  db.prepare(`INSERT INTO tracking_snapshots(id,driver_id,shipment_id,lat,lng,accuracy_m,fresh,simulated) VALUES(?,?,?,?,?,15,1,1)`)
    .run(nanoid(),s.driver_id,s.id,lat,lng);
  return {ok:true,lat,lng,step:i,of:line.length-1};
}
