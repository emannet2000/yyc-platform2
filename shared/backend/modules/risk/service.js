import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {trackShipment} from '../tracking/service.js';
import {readiness} from '../fleet/service.js';
import {docProblem} from '../documents/service.js';
import {windowEnd,ms,localDate} from '../../time.js';
export async function exceptionRisks(a,{track=trackShipment,now=Date.now()}={}){
 if(a.role!=='broker')throw fail(403,'Only brokers review operational risk');const out=[];
 for(const s of db.prepare("SELECT * FROM shipments WHERE status NOT IN ('Delivered','Cancelled','Returned') ORDER BY requested_date LIMIT 300").all()){
  const reasons=[],actions=[];let score=0;const add=(points,text,action)=>{score+=points;reasons.push(text);if(action)actions.push(action)};
  const age=(now-ms(s.updated_at||s.created_at))/60000,end=windowEnd(s);
  if(s.status==='Awaiting quote'&&age>120)add(35,'Waiting more than two hours for a quote','Quote or contact the customer');
  if(s.status==='Ready to assign')add(25,'Accepted booking has no driver','Compare dispatch scenarios');
  if(s.status==='Offered'&&age>15)add(20,'Offer has not been answered for 15 minutes','Contact the driver or withdraw the offer');
  if(s.status==='Delivery failed')add(70,'A delivery attempt failed','Arrange retry, return, or a documented handover');
  if(s.cancel_requested||s.release_requested)add(40,'An operational decision is pending','Review the cancellation or release request');
  if(s.driver_id){const ready=readiness(s.driver_id,s.requested_date||localDate());if(!ready.ready)add(50,ready.reasons.join('; '),'Review fleet readiness and arrange a safe alternative');const docs=docProblem(s.driver_id);if(docs)add(40,docs,'Review driver documents')}
  if(end&&end<now&&['Assigned','In transit','Ready to assign','Offered'].includes(s.status))add(50,'The delivery window has elapsed','Contact the receiver and arrange a revised plan');
  if(s.requested_date===localDate(now)&&!s.receiver_confirmed_at)add(10,'Receiving hours have not been confirmed','Ask the receiver to confirm using their secure link');
  if(['Assigned','In transit'].includes(s.status)){
   try{const t=await track(s);if(!t.position?.fresh)add(20,'GPS is missing or stale; arrival estimates are uncertain','Contact the driver for an update');if(end&&t.eta&&!t.eta.stale&&ms(t.eta.arrive_at)>end)add(45,'Current ETA exceeds the delivery window','Contact the receiver and compare recovery options')}catch{add(15,'Tracking estimate is unavailable','Review address pins and contact the driver')}
  }
  if(reasons.length)out.push({shipment_id:s.id,status:s.status,score:Math.min(100,score),severity:score>=60?'high':score>=30?'medium':'low',reasons,actions:[...new Set(actions)]});
 }
 return {method:'Explainable operational rules; scores are priority indicators, not predicted probabilities',items:out.sort((a,b)=>b.score-a.score)};
}
