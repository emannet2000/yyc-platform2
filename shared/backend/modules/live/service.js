// Live updates pushed to open screens (Server-Sent Events).
// The three apps are separate processes that only share the database, so each process watches the database
// for new GPS points and new history events, and forwards the ones each connected user may see.
import {canReadEvent} from '../events/service.js';
import {db} from '../../db/index.js';
import {canView} from '../shipments/policy.js';
import {FRESH_SECONDS} from '../tracking/service.js';

const POLL_MS=1500,PING_MS=20000;
const clients=new Set();
let timer=null,lastTrack=0,lastEvent=0,lastNote=0;

const maxRow=t=>db.prepare(`SELECT COALESCE(MAX(rowid),0) AS n FROM ${t}`).get().n;
const write=(c,type,data)=>{try{c.res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)}catch{clients.delete(c)}};

function poll(){
  const pts=db.prepare('SELECT rowid AS rid,* FROM tracking_snapshots WHERE rowid>? ORDER BY rowid LIMIT 500').all(lastTrack);
  const evs=db.prepare(`SELECT e.rowid AS rid,e.shipment_id,e.text,e.audience,e.actor_id,e.actor_label,e.recorded_at,
      s.status,s.store_id,s.driver_id,s.offered_to FROM shipment_events e JOIN shipments s ON s.id=e.shipment_id
      WHERE e.rowid>? ORDER BY e.rowid LIMIT 500`).all(lastEvent);
  const notes=db.prepare('SELECT rowid AS rid,id,user_id,shipment_id,kind,title,body,created_at FROM notifications WHERE rowid>? ORDER BY rowid LIMIT 500').all(lastNote);
  if(notes.length)lastNote=notes.at(-1).rid;
  for(const n of notes)for(const c of clients)if((c.actor.user_id||c.actor.id)===n.user_id)
    write(c,'notification',{id:n.id,shipmentId:n.shipment_id,kind:n.kind,title:n.title,body:n.body,at:n.created_at});
  if(pts.length)lastTrack=pts.at(-1).rid;
  if(evs.length)lastEvent=evs.at(-1).rid;
  for(const p of pts){
    const jobs=db.prepare(`SELECT id,status,store_id,driver_id,offered_to FROM shipments WHERE id=? AND driver_id=? AND status IN ('Assigned','In transit','Returning')`).all(p.shipment_id,p.driver_id);
    const msg={driverId:p.driver_id,lat:p.lat,lng:p.lng,accuracy_m:p.accuracy_m,heading:p.heading,recorded_at:p.recorded_at,fresh_s:FRESH_SECONDS};
    for(const c of clients){
      const mine=jobs.filter(s=>canView(c.actor,s)).map(s=>s.id);
      if(c.actor.store_permission!=='billing'&&(c.actor.role==='broker'||mine.length))write(c,'position',{...msg,shipments:mine});
    }
  }
  for(const e of evs){
    const s={id:e.shipment_id,status:e.status,store_id:e.store_id,driver_id:e.driver_id,offered_to:e.offered_to};
    for(const c of clients)if(canView(c.actor,s)&&canReadEvent(c.actor,e))
      write(c,'shipment',{id:e.shipment_id,status:e.status,text:e.text,actorId:e.actor_id,actor:e.actor_label,at:e.recorded_at});
  }
}

let pinger=null;
function start(){
  if(timer)return;
  lastTrack=maxRow('tracking_snapshots');lastEvent=maxRow('shipment_events');lastNote=maxRow('notifications');
  timer=setInterval(()=>{try{poll()}catch(e){console.error('live poll',e)}},POLL_MS);
  pinger=setInterval(()=>{for(const c of clients)try{c.res.write(': ping\n\n')}catch{clients.delete(c)}},PING_MS);
}
function stopIfIdle(){if(!clients.size&&timer){clearInterval(timer);clearInterval(pinger);timer=pinger=null}}

/** Keep an HTTP response open and send this user the updates they're allowed to see. */
export function subscribe(actor,res,onClose){
  const c={actor,res};
  clients.add(c);start();
  res.write(`event: hello\ndata: {}\n\n`);
  onClose(()=>{clients.delete(c);stopIfIdle()});
}
