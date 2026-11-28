import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {canView} from '../shipments/policy.js';
import {recordEvent} from '../events/service.js';
import {savePhoto,decodePhoto} from '../photos/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';

export const REASONS=Object.freeze(['Delay','Damaged goods','Wrong address','Site access problem','Missing items','Other']);

const SELECT=`SELECT i.*,s.destination,s.status AS shipment_status,s.store_id,s.driver_id,s.offered_to,
  ru.name AS reported_by_name,vu.name AS resolved_by_name
  FROM shipment_issues i JOIN shipments s ON s.id=i.shipment_id
  LEFT JOIN users ru ON ru.id=i.reported_by LEFT JOIN users vu ON vu.id=i.resolved_by`;

const shape=({store_id,driver_id,offered_to,...i})=>({...i,resolved:!!i.resolved});

/** Issues this actor may see, newest first. Pass shipmentId to limit to one shipment. */
export function listIssues(actor,{shipmentId,openOnly}={}){
  const where=[],args=[];
  if(shipmentId){where.push('i.shipment_id=?');args.push(shipmentId)}
  if(openOnly)where.push('i.resolved=0');
  const rows=db.prepare(SELECT+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY i.resolved,i.created_at DESC').all(...args);
  return rows.filter(r=>canView(actor,{...r,status:r.shipment_status})).map(shape);
}

/** photo (optional): {dataUrl,lat,lng} — e.g. a picture of damaged goods. */
export function reportIssue(actor,s,{reason,note,photo}={}){
  if(!REASONS.includes(reason))throw fail(400,'Choose a reason: '+REASONS.join(', '));
  if(!note?.trim())throw fail(400,'Describe the problem');
  if(photo?.dataUrl)decodePhoto(photo);
  const id=nanoid();
  db.transaction(()=>{
    db.prepare('INSERT INTO shipment_issues(id,shipment_id,reason,note,reported_by) VALUES(?,?,?,?,?)')
      .run(id,s.id,reason,note.trim(),actor.id);
    if(photo?.dataUrl)savePhoto(actor,s,'issue',{...photo,note:reason},{issueId:id});
    recordEvent(s.id,`Issue reported: ${reason}`,actor);
  })();
  const n={kind:'issue',title:`Problem on ${s.id}: ${reason}`,body:`${actor.name}: ${note.trim()}`,shipmentId:s.id,sms:true};
  notifyBrokers(n);
  notify([s.store_id,s.driver_id].filter(u=>u&&u!==actor.id&&actor.role!=='broker'),{...n,sms:false});
  return getIssue(id);
}

export function resolveIssue(actor,id,{resolution}={}){
  if(actor.role!=='broker')throw fail(403,'Only YYC brokers can resolve issues');
  const issue=db.prepare('SELECT * FROM shipment_issues WHERE id=?').get(id);
  if(!issue)throw fail(404,'Issue not found');
  if(issue.resolved)throw fail(409,'Issue is already resolved');
  if(!resolution?.trim())throw fail(400,'Describe how it was resolved');
  db.transaction(()=>{
    const r=db.prepare("UPDATE shipment_issues SET resolved=1,resolution=?,resolved_by=?,resolved_at=datetime('now') WHERE id=? AND resolved=0")
      .run(resolution.trim(),actor.id,id);
    if(!r.changes)throw fail(409,'Issue is already resolved');
    recordEvent(issue.shipment_id,`Issue resolved: ${issue.reason}`,actor);
  })();
  notify([issue.reported_by],{kind:'issue-resolved',title:`Resolved: ${issue.reason} on ${issue.shipment_id}`,body:resolution.trim(),shipmentId:issue.shipment_id});
  return getIssue(id);
}

const getIssue=id=>shape(db.prepare(SELECT+' WHERE i.id=?').get(id));
