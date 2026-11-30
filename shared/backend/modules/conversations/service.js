import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {findVisible} from '../shipments/service.js';
import {savePhoto} from '../photos/service.js';
import {recordEvent} from '../events/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';
import {userId} from '../accounts/permissions.js';
export function messages(actor,id){
 findVisible(actor,id);const read=db.prepare('SELECT last_row FROM conversation_reads WHERE user_id=? AND shipment_id=?').get(userId(actor),id)?.last_row||0;
 const items=db.prepare('SELECT m.rowid AS seq,m.id,m.body,m.attachment_id,m.created_at,u.name AS author,u.role,m.user_id FROM shipment_messages m JOIN users u ON u.id=m.user_id WHERE shipment_id=? ORDER BY m.rowid').all(id);
 return {items,unread:items.filter(m=>m.seq>read&&m.user_id!==userId(actor)).length};
}
export function postMessage(actor,id,{body,attachment}={}){
 const s=findVisible(actor,id);body=String(body||'').trim();if(!body&&!attachment)throw fail(400,'Write a message or attach a photo');if(body.length>4000)throw fail(400,'Message must be shorter than 4000 characters');
 const messageId=nanoid();
 db.transaction(()=>{
  const attachmentId=attachment?savePhoto({...actor,id:userId(actor)},s,'other',{...attachment,note:'Conversation attachment'}):null;
  db.prepare('INSERT INTO shipment_messages(id,shipment_id,user_id,body,attachment_id) VALUES(?,?,?,?,?)').run(messageId,id,userId(actor),body,attachmentId);
  recordEvent(id,'Message posted by '+actor.name,actor);
 }).immediate();
 notify([s.store_id,s.driver_id,s.offered_to].filter(Boolean),{kind:'message',title:'New message on '+id,body:actor.name+': '+body,shipmentId:id,excludeUserId:userId(actor)});
 notifyBrokers({kind:'message',title:'New message on '+id,body:actor.name+': '+body,shipmentId:id,excludeUserId:userId(actor)});
 return messages(actor,id);
}
export function readMessages(actor,id,lastRow){
 findVisible(actor,id);const max=db.prepare('SELECT COALESCE(MAX(rowid),0) n FROM shipment_messages WHERE shipment_id=?').get(id).n;
 const last=Math.min(max,Math.max(0,Number(lastRow)||0));db.prepare('INSERT INTO conversation_reads(user_id,shipment_id,last_row) VALUES(?,?,?) ON CONFLICT(user_id,shipment_id) DO UPDATE SET last_row=MAX(last_row,excluded.last_row)').run(userId(actor),id,last);return {ok:true};
}
