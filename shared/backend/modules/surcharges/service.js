import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {findVisible} from '../shipments/service.js';
import {recordEvent} from '../events/service.js';
import {checkinsFor} from '../checkins/times.js';
import {applyApprovedCharges} from './billing.js';
import {notify,notifyBrokers} from '../notifications/service.js';
export function charges(a,id){const s=findVisible(a,id);if(a.role==='driver'||a.store_permission==='tracking')throw fail(403,'Billing access required');return db.prepare('SELECT p.*,d.number AS debit_number,d.invoice_id FROM surcharge_proposals p LEFT JOIN invoice_debits d ON d.proposal_id=p.id WHERE p.shipment_id=? ORDER BY p.rowid').all(s.id).map(p=>({...p,detail:JSON.parse(p.detail)}))}
export function proposeCharges(a,id){
 if(a.role!=='broker')throw fail(403,'Only brokers propose charges');
 return db.transaction(()=>{
  const s=findVisible(a,id),cards=db.prepare('SELECT * FROM rate_agreements WHERE store_id=? AND truck_type=? AND active=1 ORDER BY length(zone) DESC,rowid DESC').all(s.store_id,s.type),c=cards.find(c=>!c.zone||s.destination.toLowerCase().includes(c.zone.toLowerCase()));
  if(!c)throw fail(409,'Create a customer rate agreement first');
  const visits=checkinsFor(id).filter(v=>v.departed_at),minutes=visits.reduce((n,v)=>n+Math.max(0,v.minutes-c.waiting_free_minutes),0),attempts=db.prepare("SELECT COUNT(*) n FROM shipment_events WHERE shipment_id=? AND text LIKE 'fail-delivery:%'").get(id).n;
  const parts=[['fuel',Math.round((s.price_cents||0)*c.fuel_pct/100),{base_cents:s.price_cents||0,percent:c.fuel_pct}],['waiting',Math.round(minutes*c.waiting_per_min_cents),{billable_minutes:minutes,free_minutes_per_visit:c.waiting_free_minutes,rate_cents:c.waiting_per_min_cents}],['liftgate',s.unloading?.includes('Liftgate')?c.liftgate_cents:0,{}],['redelivery',attempts*c.redelivery_cents,{attempts}],['return',['Returning','Returned'].includes(s.status)?c.return_cents:0,{}]];
  let newProposals=0;
  for(const [kind,amount,detail] of parts){
   if(amount<=0)continue;
   const billed=db.prepare("SELECT COALESCE(SUM(amount_cents),0) n FROM surcharge_proposals WHERE shipment_id=? AND kind=? AND state IN ('approved','applied')").get(id,kind).n;
   const outstanding=amount-billed;if(outstanding<=0)continue;
   if(db.prepare("SELECT 1 FROM surcharge_proposals WHERE shipment_id=? AND kind=? AND state='proposed'").get(id,kind))continue;
   db.prepare('INSERT INTO surcharge_proposals(id,shipment_id,agreement_id,kind,amount_cents,detail,created_by) VALUES(?,?,?,?,?,?,?)').run(nanoid(),id,c.id,kind,outstanding,JSON.stringify({...detail,agreement:c.name,total_calculated_cents:amount,already_approved_cents:billed}),a.id);
   newProposals++;
  }
  if(newProposals>0){const storeId=s.store_id;setImmediate(()=>{notify([storeId],{kind:'invoice',title:`${id}: surcharge proposed`,body:`${newProposals} new surcharge item(s) submitted for your review.`,shipmentId:id});notifyBrokers({kind:'invoice',title:`${id}: ${newProposals} surcharge${newProposals>1?'s':''} proposed`,body:`Awaiting store approval before applying to invoice.`,shipmentId:id})})}
  return charges(a,id);
 }).immediate();
}
export function decideCharge(a,id,{proposal_id,state,reason}={}){
 if(a.role!=='broker')throw fail(403,'Only brokers approve billing');if(!['approved','rejected'].includes(state)||!String(reason||'').trim())throw fail(400,'Choose a decision and reason');
 return db.transaction(()=>{
  const s=findVisible(a,id),p=db.prepare("SELECT * FROM surcharge_proposals WHERE id=? AND shipment_id=? AND state='proposed'").get(proposal_id,id);if(!p)throw fail(409,'Choose a pending surcharge');
  if(db.prepare("SELECT 1 FROM invoices WHERE shipment_id=? AND status='void'").get(id))throw fail(409,'The invoice is void; resolve billing first');
  db.prepare('UPDATE surcharge_proposals SET state=?,decision=?,decided_by=? WHERE id=?').run(state,reason,a.id,p.id);if(state==='approved')applyApprovedCharges(id);
  recordEvent(id,`Surcharge ${state}: ${p.kind}, ${(p.amount_cents/100).toFixed(2)} CAD — ${reason}`,a,'api','billing');const decideStoreId=s.store_id,decideDriverId=s.driver_id,decideN={kind:'invoice',title:id+': surcharge '+state,body:p.kind+' — '+reason,shipmentId:id},decideDriverN={kind:'invoice',title:`${id}: surcharge ${state}`,body:`${p.kind} (${(p.amount_cents/100).toFixed(2)} CAD) — ${reason}`,shipmentId:id};setImmediate(()=>{notify([decideStoreId],decideN);if(decideDriverId)notify([decideDriverId],decideDriverN)});return charges(a,id);
 }).immediate();
}
