import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {brokerOnly} from '../operations/service.js';
import {notify} from '../notifications/service.js';
export function followups(actor,{mine=false,status='open'}={}){
 brokerOnly(actor);if(!['open','done','all'].includes(status))throw fail(400,'Choose open, done, or all');
 const where=[],args=[];if(mine===true||mine==='1'){where.push('t.assigned_to=?');args.push(actor.id)}if(status!=='all'){where.push('t.status=?');args.push(status)}
 return {items:db.prepare('SELECT t.*,u.name AS assigned_name FROM followups t JOIN users u ON u.id=t.assigned_to'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY t.status,t.due_at').all(...args).map(t=>({...t,overdue:t.status==='open'&&Date.parse(t.due_at)<Date.now(),history:db.prepare('SELECT h.*,u.name AS actor_name FROM followup_history h JOIN users u ON u.id=h.actor_id WHERE followup_id=? ORDER BY h.rowid').all(t.id)})),brokers:db.prepare("SELECT id,name FROM users WHERE role='broker' AND disabled=0").all()};
}
export function saveFollowup(actor,b={}){
 brokerOnly(actor);let item,old;
 db.transaction(()=>{
  old=b.id?db.prepare('SELECT * FROM followups WHERE id=?').get(b.id):null;if(b.id&&!old)throw fail(404,'Follow-up not found');
  if(old&&Number(b.version)!==old.version)throw fail(409,'This follow-up changed. Refresh before saving');
  const title=String(b.title??old?.title??'').trim(),note=String(b.note??old?.note??'').trim(),assigned=b.assigned_to??old?.assigned_to??actor.id,due=b.due_at??old?.due_at,priority=b.priority??old?.priority??'normal',status=b.status??old?.status??'open',shipment=(b.shipment_id??old?.shipment_id)||null;
  if(!title||title.length>160||note.length>2000)throw fail(400,'Use a title up to 160 characters and notes up to 2000');
  if(!['normal','urgent'].includes(priority)||!['open','done'].includes(status))throw fail(400,'Invalid priority or status');
  if(typeof due!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(due)||!Number.isFinite(Date.parse(due)))throw fail(400,'Choose a due date with a time zone');
  if(!db.prepare("SELECT 1 FROM users WHERE id=? AND role='broker' AND disabled=0").get(assigned))throw fail(400,'Choose an active broker');
  if(shipment&&!db.prepare('SELECT 1 FROM shipments WHERE id=?').get(shipment))throw fail(400,'Shipment not found');
  const id=old?.id||nanoid(),version=(old?.version||0)+1;
  db.prepare(`INSERT INTO followups(id,title,note,shipment_id,assigned_to,due_at,priority,status,version,created_by,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,note=excluded.note,shipment_id=excluded.shipment_id,assigned_to=excluded.assigned_to,due_at=excluded.due_at,priority=excluded.priority,status=excluded.status,version=excluded.version,completed_at=excluded.completed_at,updated_at=datetime('now')`).run(id,title,note,shipment,assigned,new Date(due).toISOString(),priority,status,version,actor.id,status==='done'?old?.completed_at||new Date().toISOString():null);
  db.prepare('INSERT INTO followup_history(id,followup_id,actor_id,text) VALUES(?,?,?,?)').run(nanoid(),id,actor.id,JSON.stringify({title,note,shipment_id:shipment,assigned_to:assigned,due_at:due,priority,status,version}));
  item=db.prepare('SELECT * FROM followups WHERE id=?').get(id);
 }).immediate();
 if(item.status==='open'&&(!old||old.assigned_to!==item.assigned_to))notify([item.assigned_to],{kind:'followup',title:'Follow-up assigned: '+item.title,body:item.note||'Open Follow-ups to review the due date.',shipmentId:item.shipment_id});return item;
}
export function checkFollowups(now=Date.now()){
 let reminded=0;const toNotify=[];
 db.transaction(()=>{
  for(const t of db.prepare("SELECT t.* FROM followups t JOIN users u ON u.id=t.assigned_to WHERE t.status='open' AND t.due_at<=? AND t.reminded_version<t.version AND u.disabled=0").all(new Date(now).toISOString())){
   db.prepare('UPDATE followups SET reminded_version=version WHERE id=?').run(t.id);
   toNotify.push({id:t.assigned_to,title:'Follow-up due: '+t.title,body:t.note||'Open Follow-ups to complete or reschedule.',shipmentId:t.shipment_id});reminded++;
  }
 }).immediate();
 for(const n of toNotify)setImmediate(()=>notify([n.id],{kind:'followup-due',title:n.title,body:n.body,shipmentId:n.shipmentId}));
 return {reminded};
}
