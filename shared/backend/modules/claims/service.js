import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {findVisible} from '../shipments/service.js';
import {listEvents,recordEvent} from '../events/service.js';
import {listPhotos} from '../photos/service.js';
import {invoiceEntryInner} from '../money/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';
const uid=a=>a.user_id||a.id;
function access(a){if(a.role!=='broker'&&(a.role!=='store'||!['owner','admin','billing'].includes(a.store_permission||'owner')))throw fail(403,'Claims require billing access')}
export function claims(a,{shipment_id}={}){access(a);const where=[],args=[];if(a.role==='store'){where.push('s.store_id=?');args.push(a.id)}if(shipment_id){where.push('c.shipment_id=?');args.push(shipment_id)}return db.prepare('SELECT c.*,s.store_id,u.name AS assigned_name FROM shipment_claims c JOIN shipments s ON s.id=c.shipment_id LEFT JOIN users u ON u.id=c.assigned_to'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY c.created_at DESC').all(...args).map(c=>({...c,notes:db.prepare('SELECT n.*,u.name AS author FROM claim_notes n JOIN users u ON u.id=n.actor_id WHERE claim_id=?'+(a.role==='broker'?'':' AND n.private=0')+' ORDER BY n.rowid').all(c.id),evidence:db.prepare('SELECT photo_id FROM claim_evidence WHERE claim_id=?').all(c.id).map(x=>x.photo_id)}))}
export function claimDetail(a,id){const c=claims(a).find(c=>c.id===id);if(!c)throw fail(404,'Claim not found');return {...c,photos:listPhotos(c.shipment_id),events:listEvents(c.shipment_id,a),custody:db.prepare('SELECT e.*,u.code FROM custody_events e JOIN cargo_units u ON u.id=e.unit_id WHERE u.shipment_id=? ORDER BY e.rowid').all(c.shipment_id)}}
export function openClaim(a,b={}){
 access(a);const s=findVisible(a,b.shipment_id),amount=Number(b.claimed_cents);if(!String(b.title||'').trim()||String(b.title).length>160||!String(b.description||'').trim()||String(b.description).length>4000||!Number.isSafeInteger(amount)||amount<=0)throw fail(400,'Enter a title, description, and positive claim amount in cents');
 if(!Array.isArray(b.photo_ids||[]))throw fail(400,'Choose evidence photo IDs');
 const id=nanoid();db.transaction(()=>{
  db.prepare('INSERT INTO shipment_claims(id,shipment_id,title,description,claimed_cents,created_by) VALUES(?,?,?,?,?,?)').run(id,s.id,b.title,b.description,amount,uid(a));
  for(const photo of [...new Set(b.photo_ids||[])]){if(!db.prepare('SELECT 1 FROM shipment_photos WHERE id=? AND shipment_id=?').get(photo,s.id))throw fail(400,'Evidence must belong to this delivery');db.prepare('INSERT INTO claim_evidence(claim_id,photo_id) VALUES(?,?)').run(id,photo)}
  recordEvent(s.id,'Claim opened: '+b.title,a,'api','billing');
 }).immediate();setImmediate(()=>{notifyBrokers({kind:'claim',title:'Claim opened on '+s.id,body:b.title,shipmentId:s.id});if(s.driver_id)notify([s.driver_id],{kind:'claim',title:'Claim filed on your delivery '+s.id,body:b.title,shipmentId:s.id})});return claimDetail(a,id);
}
export function updateClaim(a,id,b={}){
 access(a);return db.transaction(()=>{
  const c=claimDetail(a,id);if(Number(b.version)!==c.version)throw fail(409,'This claim changed. Refresh first');
  if(b.note){if(String(b.note).length>4000)throw fail(400,'Note is too long');if(b.private&&a.role!=='broker')throw fail(403,'Only brokers add private notes');db.prepare('INSERT INTO claim_notes(id,claim_id,actor_id,body,private) VALUES(?,?,?,?,?)').run(nanoid(),id,uid(a),String(b.note),b.private===true?1:0)}
  if(b.status||b.assigned_to!==undefined){
   if(a.role!=='broker')throw fail(403,'Only brokers decide claims');
   if(b.assigned_to&&!db.prepare("SELECT 1 FROM users WHERE id=? AND role='broker' AND disabled=0").get(b.assigned_to))throw fail(400,'Choose an active broker');
   const allowed={open:['review','rejected'],review:['approved','rejected'],rejected:['review'],approved:[],settled:[]};
   if(b.status&&b.status!==c.status&&!allowed[c.status]?.includes(b.status))throw fail(409,'Invalid claim transition');
   if(b.status&&b.status!==c.status&&!String(b.reason||'').trim())throw fail(400,'Explain the claim decision');
   const approved=b.status==='approved'?Number(b.approved_cents):c.approved_cents;
   if(b.status==='approved'&&(!Number.isSafeInteger(approved)||approved<=0||approved>c.claimed_cents))throw fail(400,'Approved amount must be positive and no greater than the claim');
   db.prepare('UPDATE shipment_claims SET status=?,assigned_to=?,approved_cents=?,decision=? WHERE id=?').run(b.status||c.status,b.assigned_to!==undefined?(b.assigned_to||null):c.assigned_to,approved??null,b.reason||c.decision,id);
   if(b.status&&b.status!==c.status){recordEvent(c.shipment_id,'Claim '+b.status+': '+(b.reason||''),a,'api','billing');const claimRecipients=[c.store_id];const shipDriver=db.prepare('SELECT driver_id FROM shipments WHERE id=?').get(c.shipment_id)?.driver_id;if(shipDriver)claimRecipients.push(shipDriver);const claimN={kind:'invoice',title:'Claim '+b.status,body:b.reason||'',shipmentId:c.shipment_id};setImmediate(()=>notify(claimRecipients,claimN))}
  }
  db.prepare('UPDATE shipment_claims SET version=version+1 WHERE id=?').run(id);return claimDetail(a,id);
 }).immediate();
}
export function settleClaim(a,id,{version,type,ref,reason}={}){
 if(a.role!=='broker')throw fail(403,'Only brokers settle claims');return db.transaction(()=>{
  const c=claimDetail(a,id);if(Number(version)!==c.version)throw fail(409,'This claim changed. Refresh first');
  if(c.status==='settled')return c;
  if(c.status!=='approved')throw fail(409,'Refresh an approved claim before settlement');
  if(!['credit','external'].includes(type)||!String(reason||'').trim())throw fail(400,'Choose credit or external settlement and give a reason');
  let entry=null;
  if(type==='credit'){const i=db.prepare("SELECT id FROM invoices WHERE shipment_id=? AND status<>'void'").get(c.shipment_id);if(!i)throw fail(409,'Issue the delivery invoice before applying a credit');entry=invoiceEntryInner(a,i.id,{kind:'credit',amountCents:c.approved_cents,reason:'Claim '+id+': '+reason})._entryId}
  else if(!String(ref||'').trim())throw fail(400,'Enter the external settlement reference');
  db.prepare("UPDATE shipment_claims SET status='settled',settlement_type=?,settlement_ref=?,credit_entry_id=?,version=version+1 WHERE id=?").run(type,ref||reason,entry,id);recordEvent(c.shipment_id,'Claim settlement recorded: '+type,a,'api','billing');const settleDesc=type==='credit'?'account credit':'external payment';const settleDriver=db.prepare('SELECT driver_id FROM shipments WHERE id=?').get(c.shipment_id)?.driver_id;setImmediate(()=>{notify([c.store_id],{kind:'invoice',title:'Claim settled',body:`Your claim "${c.title}" has been settled (${settleDesc}). ${reason}`,shipmentId:c.shipment_id});if(settleDriver)notify([settleDriver],{kind:'invoice',title:'Claim settled on your delivery '+c.shipment_id,body:`"${c.title}" settled as ${settleDesc}. ${reason}`,shipmentId:c.shipment_id})});return claimDetail(a,id);
 }).immediate();
}
export function claimOptions(a){access(a);return {shipments:db.prepare('SELECT id,goods,destination,customer_ref FROM shipments'+(a.role==='store'?' WHERE store_id=?':'')+' ORDER BY rowid DESC LIMIT 200').all(...(a.role==='store'?[a.id]:[])),brokers:a.role==='broker'?db.prepare("SELECT id,name FROM users WHERE role='broker' AND disabled=0 ORDER BY name").all():[]}}
export function claimPhotos(a,id){access(a);findVisible(a,id);return listPhotos(id)}
