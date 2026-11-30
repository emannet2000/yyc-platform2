// Automatic alerts, checked every minute by ONE app (the broker app) so they aren't raised three times.
//   late           ETA is after the end of the delivery window
//   signal-lost    in transit and no GPS from the driver for 5 minutes
//   quote-waiting  request without a quote for 2 hours
//   needs-driver   accepted quote not dispatched for 2 hours
//   offer-no-reply driver hasn't answered an offer for 30 minutes
//   arriving       ETA within 15 minutes → the store is told once
//   doc-expiring / doc-expired  driver licence/insurance (see drivers module)
// An alert clears itself when the problem goes away. New alerts notify the YYC team.
import {recover} from '../shipments/recovery.js';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {trackShipment} from '../tracking/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';
import {notifyReceiver} from '../notifications/receiver.js';
import {ms,windowEnd} from '../../time.js';

const MIN=60e3;
export const LIMITS={quoteWaitingMin:120,needsDriverMin:120,offerNoReplyMin:30,signalLostMin:5,arrivingMin:15};
const KIND_TITLE={late:'Running late','signal-lost':'GPS signal lost','quote-waiting':'Quote waiting','needs-driver':'Needs a driver',
  'offer-no-reply':'Offer not answered',arriving:'Arriving soon','doc-expiring':'Document expiring','doc-expired':'Document expired'};

const openAlert=(shipmentId,driverId,kind)=>db.prepare(
  "SELECT * FROM alerts WHERE COALESCE(shipment_id,'')=COALESCE(?,'') AND COALESCE(driver_id,'')=COALESCE(?,'') AND kind=? AND cleared_at IS NULL").get(shipmentId,driverId,kind);

/** Raise an alert if it isn't already open. Returns true when it is new. */
export function raise({shipmentId=null,driverId=null,kind,message,notifyTeam=true}){
  const open=openAlert(shipmentId,driverId,kind);
  if(open){if(open.message!==message)db.prepare('UPDATE alerts SET message=? WHERE id=?').run(message,open.id);return false}
  db.prepare('INSERT INTO alerts(id,shipment_id,driver_id,kind,message) VALUES(?,?,?,?,?)').run(nanoid(),shipmentId,driverId,kind,message);
  if(notifyTeam)notifyBrokers({kind:'alert',title:`${KIND_TITLE[kind]||kind}${shipmentId?': '+shipmentId:''}`,body:message,shipmentId,sms:kind==='late'||kind==='signal-lost'});
  return true;
}
export function clear(shipmentId,driverId,kind){
  db.prepare("UPDATE alerts SET cleared_at=datetime('now') WHERE COALESCE(shipment_id,'')=COALESCE(?,'') AND COALESCE(driver_id,'')=COALESCE(?,'') AND kind=? AND cleared_at IS NULL")
    .run(shipmentId,driverId,kind);
}
const set=(cond,a)=>cond?raise(a):clear(a.shipmentId??null,a.driverId??null,a.kind);
const TZ=process.env.TIMEZONE||'America/Edmonton';
const clock=t=>{const sameDay=new Date(t).toLocaleDateString('en-CA',{timeZone:TZ})===new Date().toLocaleDateString('en-CA',{timeZone:TZ});
  return new Date(t).toLocaleString('en-CA',{...(sameDay?{}:{month:'short',day:'numeric'}),hour:'numeric',minute:'2-digit',timeZone:TZ})};
const age=t=>(Date.now()-ms(t))/MIN;

export async function checkAll(){
  const ttl=Number(process.env.OFFER_TTL_MIN||30);
  if(ttl>0)for(const s of db.prepare("SELECT * FROM shipments WHERE status='Offered'").all())if(age(s.updated_at)>ttl){try{recover({role:'broker',name:'Offer expiry'},s.id,'withdraw',{reason:'Offer expired without acceptance',expectedUpdatedAt:s.updated_at})}catch(e){console.error('offer expiry',e.message)}}
  const ships=db.prepare("SELECT * FROM shipments WHERE status NOT IN ('Delivered','Cancelled','Returned')").all();
  for(const s of ships){
    set(s.status==='Awaiting quote'&&age(s.created_at)>LIMITS.quoteWaitingMin,{shipmentId:s.id,kind:'quote-waiting',
      message:`${s.id} has waited ${Math.round(age(s.created_at)/60*10)/10} h for a quote.`});
    set(s.status==='Ready to assign'&&age(s.updated_at)>LIMITS.needsDriverMin,{shipmentId:s.id,kind:'needs-driver',
      message:`${s.id} was accepted ${Math.round(age(s.updated_at))} min ago and has no driver.`});
    set(s.status==='Offered'&&age(s.updated_at)>LIMITS.offerNoReplyMin,{shipmentId:s.id,kind:'offer-no-reply',
      message:`The driver hasn't answered the offer for ${s.id} in ${Math.round(age(s.updated_at))} min.`});
    if(!['Assigned','In transit'].includes(s.status)){
      for(const kind of ['late','signal-lost','arriving'])clear(s.id,null,kind);
      continue;
    }
    let t;try{t=await trackShipment(s)}catch{continue}
    const pos=t.position,end=windowEnd(s);
    set(s.status==='In transit'&&(!pos||age(pos.recorded_at)>LIMITS.signalLostMin)&&age(s.picked_up_at||s.updated_at)>LIMITS.signalLostMin,
      {shipmentId:s.id,kind:'signal-lost',message:`No GPS from the driver of ${s.id} since ${pos?clock(ms(pos.recorded_at)):'pickup'}.`});
    // Arrival estimate at the destination: ETA directly when in transit; before pickup, ETA to pickup + the planned drive.
    let arrive=null;
    if(t.eta)arrive=ms(t.eta.arrive_at)+(t.eta.to==='pickup'&&t.plan?t.plan.duration_s*1000:0);
    if(end&&arrive){
      const late=arrive>end;
      if(late&&raise({shipmentId:s.id,kind:'late',message:`${s.id} is expected at ${clock(arrive)}, after its window ends at ${clock(end)}.`})){
        notify([s.store_id],{kind:'late',title:`${s.id} may arrive late`,body:`New estimate ${clock(arrive)} (window ends ${clock(end)}). YYC is on it.`,shipmentId:s.id,sms:true});
        if(s.driver_id)notify([s.driver_id],{kind:'late',title:`${s.id}: delivery window closing`,body:`You are expected by ${clock(end)} but ETA is ${clock(arrive)}. Drive safely — the team is aware.`,shipmentId:s.id,sms:true});
        if(s.status==='In transit')notifyReceiver(s,'late',{eta:clock(arrive),windowEnd:clock(end)});
      }
      if(!late)clear(s.id,null,'late');
    }
    // Tell the store once when the truck is about 15 minutes away (kept as a cleared-on-delivery marker).
    if(s.status==='In transit'&&t.eta&&!t.eta.stale&&t.eta.to==='destination'&&t.eta.duration_s<=LIMITS.arrivingMin*60&&!openAlert(s.id,null,'arriving')){
      raise({shipmentId:s.id,kind:'arriving',message:`${s.id} is about ${Math.max(1,Math.round(t.eta.duration_s/60))} min away.`,notifyTeam:false});
      notify([s.store_id],{kind:'arriving',title:`${s.id} arrives in about ${Math.max(1,Math.round(t.eta.duration_s/60))} min`,
        body:`Your delivery to ${s.destination} is nearly there (around ${clock(ms(t.eta.arrive_at))}). Please have someone ready to receive it.`,shipmentId:s.id,sms:true});
      notifyReceiver(s,'arriving',{minutes:Math.max(1,Math.round(t.eta.duration_s/60))});
    }
  }
  // Finished or cancelled deliveries have nothing left to alert about.
  db.prepare(`UPDATE alerts SET cleared_at=datetime('now') WHERE cleared_at IS NULL AND shipment_id IN
    (SELECT id FROM shipments WHERE status IN ('Delivered','Cancelled','Returned'))`).run();
  for(const hook of extraChecks)try{await hook()}catch(e){console.error('alert check',e)}
}
/** Other modules (driver documents) add their own checks here. */
export const extraChecks=[];

export function listAlerts({open=true}={}){
  return db.prepare(`SELECT a.*,u.name AS driver_name FROM alerts a LEFT JOIN users u ON u.id=a.driver_id
    WHERE ${open?'a.cleared_at IS NULL':"a.cleared_at > datetime('now','-2 days')"} AND a.kind!='arriving' ORDER BY a.created_at DESC`).all()
    .map(a=>({...a,title:KIND_TITLE[a.kind]||a.kind}));
}

let timer=null;
export function startAlertWorker(everyMs=60e3){
  if(timer)return;
  const run=()=>checkAll().catch(e=>console.error('alerts',e));
  setTimeout(run,5000);timer=setInterval(run,everyMs);
}
