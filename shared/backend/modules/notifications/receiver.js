// Messages to the person receiving the goods. They have no account, so these go straight out by text and/or
// email (when set up), with the public tracking link. Each kind is sent at most once per delivery and channel.
//   on-the-way  the driver picked the goods up
//   late        the ETA moved past the delivery window
//   arriving    the truck is about 15 minutes away
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {recordEvent} from '../events/service.js';
import {fail} from '../http.js';
import {sendEmail,sendSms,toE164} from './channels.js';
import {PUBLIC_URL} from '../../config.js';
import {aiReceiverMessage} from '../ai/service.js';

const EMAIL_RE=/^\S+@\S+\.\S+$/;
const trackUrl=s=>`${PUBLIC_URL.store}/t/${s.track_token}`;

/** Checks and tidies the receiver fields of a booking. Empty fields are fine: the receiver is optional. */
export function receiverFields(b={}){
  const name=String(b.receiver_name||'').trim().slice(0,100)||null;
  const phone=String(b.receiver_phone||'').trim()||null;
  const email=String(b.receiver_email||'').trim().toLowerCase()||null;
  if(phone&&!toE164(phone))throw fail(400,"Enter the receiver's mobile as a 10-digit number, e.g. 403-555-0101");
  if(email&&!EMAIL_RE.test(email))throw fail(400,"Enter a valid email for the receiver");
  return {receiver_name:name,receiver_phone:phone,receiver_email:email};
}

const TEXT={
  'on-the-way':(s)=>({subject:`Your delivery from ${s.store_name} is on the way`,
    body:`Your delivery from ${s.store_name} (${s.id}) has been picked up and is on its way to ${s.destination}.`}),
  late:(s,x)=>({subject:`Your delivery from ${s.store_name} is running late`,
    body:`Your delivery from ${s.store_name} (${s.id}) is running late. New estimate: ${x.eta}${x.windowEnd?` (the window ended at ${x.windowEnd})`:''}. Sorry for the wait.`}),
  arriving:(s,x)=>({subject:`Your delivery from ${s.store_name} arrives in about ${x.minutes} min`,
    body:`Your delivery from ${s.store_name} (${s.id}) is about ${x.minutes} min away. Please have someone ready to receive it.`}),
  delivered:(s)=>({subject:`Your delivery from ${s.store_name} has arrived`,
    body:`Your delivery from ${s.store_name} (${s.id}) was successfully delivered to ${s.destination}${s.recipient?', received by '+s.recipient:''}.`}),
  rejected:(s,x)=>({subject:`Your request for delivery ${s.id} could not be accommodated`,
    body:`Your ${x.kind||'request'} for delivery ${s.id} from ${s.store_name} was not approved. ${x.reason||'Please contact the store for details.'}`})
};

/**
 * Tell the receiver of shipment `s` (a shipments row joined with store_name) about `kind`.
 * Sends in the background; returns the channels claimed this time (empty when already sent or no contact).
 */
export function notifyReceiver(s,kind,extra={}){
  if(!TEXT[kind]||!s?.track_token)return [];
  if(!s.store_name)s={...s,store_name:db.prepare('SELECT name FROM users WHERE id=?').get(s.store_id)?.name||'YYC Brokers'};
  const {subject,body}=TEXT[kind](s,extra),link=trackUrl(s);
  const claim=db.prepare("INSERT OR IGNORE INTO receiver_notices(id,shipment_id,kind,channel,sent_to,status,subject,body) VALUES(?,?,?,?,?,'pending',?,?)");
  const channels=[];
  const smsId=nanoid(),emailId=nanoid();
  if(s.receiver_phone&&claim.run(smsId,s.id,kind,'sms',s.receiver_phone,subject,`${body} Track it: ${link}`).changes)channels.push('sms');
  if(s.receiver_email&&claim.run(emailId,s.id,kind,'email',s.receiver_email,subject,`${s.receiver_name?`Hi ${s.receiver_name},\n\n`:''}${body}\n\nTrack it: ${link}\n\n— YYC Brokers`).changes)channels.push('email');
  // If AI is configured, upgrade the message bodies before the queue drains them.
  if(channels.length&&process.env.ANTHROPIC_API_KEY){
    setImmediate(()=>aiReceiverMessage(s,kind,extra).then(ai=>{
      if(!ai?.body)return;
      const aibody=ai.body.replace('[TRACKING_LINK]',link);
      if(channels.includes('sms'))db.prepare("UPDATE receiver_notices SET body=?,subject=? WHERE id=? AND status='pending'").run(aibody.slice(0,320),ai.subject,smsId);
      if(channels.includes('email'))db.prepare("UPDATE receiver_notices SET body=?,subject=? WHERE id=? AND status='pending'").run(aibody+'\n\n— YYC Brokers',ai.subject,emailId);
    }).catch(()=>{}));
  }
  setImmediate(()=>processReceiverNotices().catch(e=>console.error('receiver queue',e)));
  return channels;
}

// Leases survive process crashes. At-least-once delivery: providers may accept a send before a crash.
export async function processReceiverNotices({now=Date.now(),email=sendEmail,sms=sendSms}={}){
 const stamp=new Date(now).toISOString();
 const rows=db.prepare("SELECT * FROM receiver_notices WHERE attempts<8 AND (status IN ('pending','retry') OR status LIKE 'failed:%' OR (status='sending' AND (lease_until IS NULL OR lease_until<=?))) AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY created_at LIMIT 50").all(stamp,stamp);
 for(const row of rows){
  const claimed=db.prepare("UPDATE receiver_notices SET status='sending',lease_until=?,attempts=attempts+1 WHERE id=? AND status=? AND (status<>'sending' OR lease_until IS NULL OR lease_until<=?) AND attempts<8").run(new Date(now+120e3).toISOString(),row.id,row.status,stamp);
  if(!claimed.changes)continue;
  const shipment=db.prepare('SELECT * FROM shipments WHERE id=?').get(row.shipment_id);
  if(!shipment||shipment.status==='Cancelled'||(shipment.status==='Returned'&&row.kind==='on-the-way')){db.prepare("UPDATE receiver_notices SET status='superseded',lease_until=NULL WHERE id=?").run(row.id);continue}
  const subject=row.subject||'YYC delivery update';
  const body=row.body||`${row.kind}: delivery ${row.shipment_id}. Track it: ${trackUrl(shipment)}`;
  try{
   const result=await (row.channel==='sms'?sms(row.sent_to,body):email(row.sent_to,subject,body));
   db.prepare('UPDATE receiver_notices SET status=?,lease_until=NULL,next_attempt_at=NULL WHERE id=?').run(String(result).slice(0,200),row.id);
  }catch(e){
   const attempts=row.attempts+1;
   db.prepare('UPDATE receiver_notices SET status=?,lease_until=NULL,next_attempt_at=? WHERE id=?').run(attempts>=8?'failed: '+e.message:'retry',new Date(now+Math.min(3600e3,30e3*2**row.attempts)).toISOString(),row.id);
  }
 }
}
export function retryReceiverNotice(actor,shipmentId,id){
 if(actor.role!=='broker')throw fail(403,'Only brokers resend receiver messages');
 const row=db.prepare('SELECT * FROM receiver_notices WHERE id=? AND shipment_id=?').get(id,shipmentId);
 if(!row)throw fail(404,'Message not found');
 const shipment=db.prepare('SELECT * FROM shipments WHERE id=?').get(shipmentId);
 if(shipment&&['Delivered','Returned','Cancelled'].includes(shipment.status)&&!['delivered','rejected'].includes(row.kind))throw fail(409,'This delivery is finished; an old arrival message should not be resent');
 if(row.status==='sent')throw fail(409,'This message was already sent');
 if(row.status==='sending'&&row.lease_until>new Date().toISOString())throw fail(409,'Message is currently being sent');
 const contact=row.channel==='sms'?shipment.receiver_phone:shipment.receiver_email;
 if(!contact)throw fail(400,'Set the receiver contact on the booking before retrying');
 const body=row.status==='superseded'?`Delivery ${shipment.id}: ${shipment.status}, destination ${shipment.destination}. Track it: ${trackUrl(shipment)}`:row.body;
 db.prepare("UPDATE receiver_notices SET status='pending',attempts=0,next_attempt_at=NULL,lease_until=NULL,sent_to=?,body=? WHERE id=?").run(contact,body,id);
 recordEvent(shipmentId,'Receiver message retry requested: '+row.kind,actor);
 setImmediate(()=>processReceiverNotices().catch(e=>console.error('receiver queue',e)));
 return {ok:true};
}

/** What was sent to the receiver of a delivery (for the delivery drawer). */
export const receiverNotices=shipmentId=>db.prepare(
  'SELECT id,kind,channel,sent_to,status,created_at FROM receiver_notices WHERE shipment_id=? ORDER BY created_at,rowid').all(shipmentId);
