import {checkinsFor} from '../checkins/times.js';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {localDate,ms} from '../../time.js';
import {notify} from '../notifications/service.js';
export function brokerOnly(a){if(a.role!=='broker')throw fail(403,'Brokers only')}
export function attention(actor){
 brokerOnly(actor);const items=[];
 for(const s of db.prepare("SELECT s.*,u.name AS store_name FROM shipments s JOIN users u ON u.id=s.store_id WHERE s.status NOT IN ('Delivered','Cancelled','Returned')").all()){
  const add=(kind,label,priority)=>items.push({key:`${kind}:${s.id}`,kind,label,priority,shipment_id:s.id,store:s.store_name,created_at:s.created_at,age_minutes:Math.floor((Date.now()-ms(s.updated_at))/60000)});
  if(s.status==='Awaiting quote')add('quote','Needs a quote',2);
  if(s.status==='Ready to assign')add('dispatch','Needs a driver',2);
  if(s.status==='Offered')add('offer','Offer awaiting reply',3);
  if(s.status==='Delivery failed')add('failed','Failed delivery: arrange retry or return',0);
  if(s.cancel_requested)add('cancel','Cancellation: '+s.cancel_requested,0);
  if(s.release_requested)add('release','Driver release: '+s.release_requested,0);
 }
 for(const d of db.prepare("SELECT d.*,u.name FROM driver_documents d JOIN users u ON u.id=d.driver_id WHERE d.verified_at IS NULL AND NOT EXISTS(SELECT 1 FROM driver_documents n WHERE n.driver_id=d.driver_id AND n.kind=d.kind AND n.rowid>d.rowid)").all())items.push({key:'document:'+d.id,kind:'document',label:d.name+': review '+d.kind,driver_id:d.driver_id,document_id:d.id,priority:1,created_at:d.uploaded_at});
 for(const i of db.prepare('SELECT * FROM shipment_issues WHERE resolved=0').all())items.push({key:'issue:'+i.id,kind:'issue',label:i.reason+': '+i.note,shipment_id:i.shipment_id,priority:1,created_at:i.created_at});
 const assignments=new Map(db.prepare('SELECT a.*,u.name AS broker_name FROM attention_assignments a LEFT JOIN users u ON u.id=a.broker_id').all().map(a=>[a.item_key,a]));
 return {items:items.map(i=>({...i,...assignments.get(i.key)})).sort((a,b)=>a.priority-b.priority||String(a.created_at).localeCompare(String(b.created_at))),brokers:db.prepare("SELECT id,name FROM users WHERE role='broker' AND disabled=0").all()};
}
export function assignAttention(actor,key,{broker_id,note}={}){
 brokerOnly(actor);if(!attention(actor).items.some(i=>i.key===key))throw fail(409,'This item no longer needs attention');
 if(broker_id&&!db.prepare("SELECT 1 FROM users WHERE id=? AND role='broker' AND disabled=0").get(broker_id))throw fail(400,'Choose an active broker');
 db.prepare("INSERT INTO attention_assignments(item_key,broker_id,note,updated_by) VALUES(?,?,?,?) ON CONFLICT(item_key) DO UPDATE SET broker_id=excluded.broker_id,note=excluded.note,updated_by=excluded.updated_by,updated_at=datetime('now')").run(key,broker_id||null,String(note||'').slice(0,500),actor.id);
 if(broker_id&&broker_id!==actor.id)setImmediate(()=>notify([broker_id],{kind:'attention',title:'Item assigned to you',body:`${actor.name||'A broker'} assigned you: ${key}${note?' — '+String(note).slice(0,120):''}`}));
 return {ok:true};
}
export function operationalReport(actor,{from,to}={}){
 brokerOnly(actor);from=from||localDate().slice(0,8)+'01';to=to||localDate();
 if(![from,to].every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d)))||from>to)throw fail(400,'Choose a valid date range');
 const jobs=db.prepare("SELECT * FROM shipments WHERE date(created_at)>=? AND date(created_at)<=?").all(from,to);
 let siteMinutes=0,siteVisits=0,quoteMinutes=0,quoted=0,offers=0,accepted=0,failed=0,returns=0,returnCost=0;const stores=new Map(),routes=new Map();
 for(const s of jobs){
  for(const visit of checkinsFor(s.id).filter(v=>v.departed_at)){siteVisits++;siteMinutes+=visit.minutes}
  const events=db.prepare('SELECT text,recorded_at FROM shipment_events WHERE shipment_id=? ORDER BY rowid').all(s.id);
  const quote=events.find(e=>e.text==='Quotation sent');if(quote){quoted++;quoteMinutes+=Math.max(0,(ms(quote.recorded_at)-ms(s.created_at))/60000)}
  offers+=events.filter(e=>e.text==='Job offered to driver').length;accepted+=events.filter(e=>e.text==='Driver accepted job').length;
  failed+=events.filter(e=>e.text.startsWith('fail-delivery:')).length;
  if(s.status==='Returned'){returns++;const p=db.prepare('SELECT amount_cents FROM payouts WHERE shipment_id=? AND voided_at IS NULL').get(s.id);returnCost+=(p?.amount_cents||0)/100}
  stores.set(s.store_id,(stores.get(s.store_id)||0)+1);
  const key=s.pickup+' → '+s.destination;const r=routes.get(key)||{route:key,jobs:0};r.jobs++;routes.set(key,r);
 }
 const repeatCustomers=[...stores].filter(([,n])=>n>1).length;
 return {from,to,requests:jobs.length,site_minutes:siteMinutes,site_visits:siteVisits,average_site_minutes:siteVisits?Math.round(siteMinutes/siteVisits):null,average_quote_minutes:quoted?Math.round(quoteMinutes/quoted):null,offers,accepted_offers:accepted,offer_acceptance_pct:offers?Math.round(accepted/offers*100):null,failed_attempts:failed,returns,return_cost:returnCost,repeat_customers:repeatCustomers,routes:[...routes.values()].sort((a,b)=>b.jobs-a.jobs)};
}
