import {send,fail} from '../http.js';
import {currentActor} from '../auth/service.js';
import {suggestPrice} from '../pricing/service.js';
import {planningRun} from '../planning/service.js';
import {db} from '../../db/index.js';
import {aiQuoteSuggestion,aiDispatchNarrative,aiIssueTriage,aiClaimReview,aiBrokerCopilot,aiAttentionList,aiReassignSuggestion} from './service.js';
import {buildCopilotContext} from './copilot.js';
import {listDrivers} from '../drivers/service.js';

export default async function aiRoutes(app,{prefix=''}){
  if(!process.env.ANTHROPIC_API_KEY)return;  // gracefully absent when key not set

  /** POST /ai/quote-suggestion — body: {shipmentId} */
  app.post(prefix+'/ai/quote-suggestion',{preHandler:[app.auth]},async(req,reply)=>send(reply,async()=>{
    const actor=currentActor(req);if(actor.role!=='broker')throw fail(403,'Brokers only');
    const {shipmentId}=req.body||{};if(!shipmentId)throw fail(400,'shipmentId required');
    const s=db.prepare('SELECT * FROM shipments WHERE id=?').get(shipmentId);if(!s)throw fail(404,'Shipment not found');
    const suggest=await suggestPrice(s);
    const result=await aiQuoteSuggestion(s,suggest);
    return {suggest,ai:result,unavailable:result===null};
  }));

  /** POST /ai/dispatch-narrative — body: {planId} */
  app.post(prefix+'/ai/dispatch-narrative',{preHandler:[app.auth]},async(req,reply)=>send(reply,async()=>{
    const actor=currentActor(req);if(actor.role!=='broker')throw fail(403,'Brokers only');
    const {planId}=req.body||{};if(!planId)throw fail(400,'planId required');
    const plan=planningRun(actor,planId);
    const targetPlan=plan.plans?.find(p=>p.mode==='cost')||plan.plans?.[0];if(!targetPlan)throw fail(404,'No plan found');
    const shipmentIds=[...new Set(targetPlan.routes.flatMap(r=>r.shipment_ids))];
    const jobDetails=shipmentIds.map(id=>db.prepare('SELECT id,pickup,destination,pallets,kg,type FROM shipments WHERE id=?').get(id)).filter(Boolean);
    const narrative=await aiDispatchNarrative(targetPlan,jobDetails);
    return {narrative,unavailable:narrative===null};
  }));

  /** POST /ai/issue-triage — body: {issueId} */
  app.post(prefix+'/ai/issue-triage',{preHandler:[app.auth]},async(req,reply)=>send(reply,async()=>{
    const actor=currentActor(req);if(actor.role!=='broker')throw fail(403,'Brokers only');
    const {issueId}=req.body||{};if(!issueId)throw fail(400,'issueId required');
    const issue=db.prepare('SELECT i.*,(SELECT COUNT(*) FROM shipment_photos WHERE shipment_id=i.shipment_id) AS photo_count FROM shipment_issues i WHERE i.id=?').get(issueId);
    if(!issue)throw fail(404,'Issue not found');
    const shipment=db.prepare('SELECT * FROM shipments WHERE id=?').get(issue.shipment_id);if(!shipment)throw fail(404,'Shipment not found');
    const pastResolutions=db.prepare("SELECT i.reason,i.resolution,e.amount_cents AS credit_cents FROM shipment_issues i LEFT JOIN money_entries e ON e.invoice_id IN (SELECT id FROM invoices WHERE shipment_id=i.shipment_id) AND e.kind='credit' WHERE i.reason=? AND i.resolved=1 ORDER BY i.rowid DESC LIMIT 10").all(issue.reason);
    const result=await aiIssueTriage(issue,shipment,pastResolutions);
    return {ai:result,unavailable:result===null};
  }));

  /** POST /ai/claim-review — body: {claimId} */
  app.post(prefix+'/ai/claim-review',{preHandler:[app.auth]},async(req,reply)=>send(reply,async()=>{
    const actor=currentActor(req);if(actor.role!=='broker')throw fail(403,'Brokers only');
    const {claimId}=req.body||{};if(!claimId)throw fail(400,'claimId required');
    const claim=db.prepare('SELECT c.*,s.store_id FROM shipment_claims c JOIN shipments s ON s.id=c.shipment_id WHERE c.id=?').get(claimId);
    if(!claim)throw fail(404,'Claim not found');
    claim.evidence=db.prepare('SELECT photo_id FROM claim_evidence WHERE claim_id=?').all(claimId).map(x=>x.photo_id);
    const shipment=db.prepare('SELECT * FROM shipments WHERE id=?').get(claim.shipment_id);
    const pastSettlements=db.prepare("SELECT c.title,c.claimed_cents,c.approved_cents,c.status FROM shipment_claims c JOIN shipments s ON s.id=c.shipment_id WHERE s.store_id=? AND c.status IN ('approved','settled','rejected') ORDER BY c.rowid DESC LIMIT 10").all(claim.store_id);
    const result=await aiClaimReview(claim,shipment,pastSettlements);
    return {ai:result,unavailable:result===null};
  }));

  /** POST /ai/copilot — body: {question} */
  app.post(prefix+'/ai/copilot',{preHandler:[app.auth]},async(req,reply)=>send(reply,async()=>{
    const actor=currentActor(req);if(actor.role!=='broker')throw fail(403,'Brokers only');
    const {question}=req.body||{};if(!String(question||'').trim())throw fail(400,'Ask a question');
    if(String(question).length>500)throw fail(400,'Question too long');
    const context=buildCopilotContext(question);
    const answer=await aiBrokerCopilot(question,context);
    return {answer,unavailable:answer===null};
  }));

  /** GET /ai/attention — AI-curated list of items needing broker action */
  app.get(prefix+'/ai/attention',{preHandler:[app.auth]},async(req,reply)=>send(reply,async()=>{
    const actor=currentActor(req);if(actor.role!=='broker')throw fail(403,'Brokers only');
    const items=[];
    // Open alerts
    for(const a of db.prepare("SELECT * FROM alerts WHERE cleared_at IS NULL AND kind!='arriving' ORDER BY created_at DESC LIMIT 20").all())
      items.push({category:'alert',title:a.kind.replace(/-/g,' '),body:a.message,shipmentId:a.shipment_id,driverId:a.driver_id,alertKind:a.kind});
    // Open issues
    for(const i of db.prepare("SELECT i.id,i.reason,i.note,i.shipment_id,i.ai_priority FROM shipment_issues i WHERE i.resolved=0 ORDER BY i.created_at DESC LIMIT 20").all())
      items.push({category:'issue',title:`Issue: ${i.reason}`,body:i.note?.slice(0,120)||'',shipmentId:i.shipment_id,issueId:i.id,knownPriority:i.ai_priority});
    // Overdue invoices
    for(const i of db.prepare("SELECT id,number,balance_cents,due_at,store_id FROM invoices WHERE status='unpaid' AND balance_cents>0 AND due_at < datetime('now') ORDER BY due_at ASC LIMIT 10").all())
      items.push({category:'invoice',title:`Overdue: ${i.number}`,body:`$${(i.balance_cents/100).toFixed(0)} overdue since ${i.due_at?.slice(0,10)}`,invoiceId:i.id});
    // Shipments awaiting quote >1h
    for(const s of db.prepare("SELECT id,pickup,destination,created_at FROM shipments WHERE status='Awaiting quote' AND created_at < datetime('now','-1 hour') ORDER BY created_at ASC LIMIT 5").all())
      items.push({category:'shipment',title:`Quote needed: ${s.id}`,body:`${s.pickup} → ${s.destination}`,shipmentId:s.id});
    // Drivers pending approval
    const pendingDrivers=db.prepare("SELECT u.name FROM drivers d JOIN users u ON u.id=d.id WHERE d.approved=0 AND u.disabled=0").all();
    if(pendingDrivers.length)items.push({category:'driver',title:`${pendingDrivers.length} driver${pendingDrivers.length>1?'s':''} awaiting approval`,body:pendingDrivers.map(d=>d.name).join(', ')});
    if(!items.length)return {items:[],unavailable:false};
    const ranked=await aiAttentionList(items);
    return {items:ranked||items,unavailable:ranked===null};
  }));

  /** POST /ai/reassign — body: {shipmentId} — suggestions after a driver declines */
  app.post(prefix+'/ai/reassign',{preHandler:[app.auth]},async(req,reply)=>send(reply,async()=>{
    const actor=currentActor(req);if(actor.role!=='broker')throw fail(403,'Brokers only');
    const {shipmentId}=req.body||{};if(!shipmentId)throw fail(400,'shipmentId required');
    const s=db.prepare('SELECT * FROM shipments WHERE id=?').get(shipmentId);
    if(!s)throw fail(404,'Shipment not found');
    if(!['Ready to assign','Offered'].includes(s.status))throw fail(409,'Shipment is not waiting for a driver');
    const drivers=listDrivers(s).filter(d=>d.approved&&!d.disabled);
    const suggestions=await aiReassignSuggestion(s,drivers);
    return {suggestions:suggestions||[],unavailable:suggestions===null,drivers:drivers.filter(d=>d.fits).slice(0,5)};
  }));
}
