// Messages to the person receiving the goods. They have no account, so these go straight out by text and/or
// email (when set up), with the public tracking link. Each kind is sent at most once per delivery and channel.
//   on-the-way  the driver picked the goods up
//   late        the ETA moved past the delivery window
//   arriving    the truck is about 15 minutes away
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {sendEmail,sendSms,toE164} from './channels.js';
import {APP_PUBLIC_URL} from '../../config.js';

const EMAIL_RE=/^\S+@\S+\.\S+$/;
const trackUrl=s=>`${APP_PUBLIC_URL}/t/${s.track_token}`;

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
    body:`Your delivery from ${s.store_name} (${s.id}) is about ${x.minutes} min away. Please have someone ready to receive it.`})
};

/**
 * Tell the receiver of shipment `s` (a shipments row joined with store_name) about `kind`.
 * Sends in the background; returns the channels claimed this time (empty when already sent or no contact).
 */
export function notifyReceiver(s,kind,extra={}){
  if(!TEXT[kind]||!s?.track_token)return [];
  if(!s.store_name)s={...s,store_name:db.prepare('SELECT name FROM users WHERE id=?').get(s.store_id)?.name||'YYC Brokers'};
  const {subject,body}=TEXT[kind](s,extra),link=trackUrl(s);
  const claim=db.prepare('INSERT OR IGNORE INTO receiver_notices(id,shipment_id,kind,channel,sent_to,status) VALUES(?,?,?,?,?,?)');
  const jobs=[];
  // Claiming the row first means two app processes (or a retry) can never send the same message twice.
  if(s.receiver_phone){const id=nanoid();if(claim.run(id,s.id,kind,'sms',s.receiver_phone,'sending').changes)
    jobs.push([id,'sms',()=>sendSms(s.receiver_phone,`${body} Track it: ${link}`)])}
  if(s.receiver_email){const id=nanoid();if(claim.run(id,s.id,kind,'email',s.receiver_email,'sending').changes)
    jobs.push([id,'email',()=>sendEmail(s.receiver_email,subject,`${s.receiver_name?`Hi ${s.receiver_name},\n\n`:''}${body}\n\nTrack it live: ${link}\n\n— YYC Brokers, on behalf of ${s.store_name}`)])}
  const set=db.prepare('UPDATE receiver_notices SET status=? WHERE id=?');
  setImmediate(()=>jobs.forEach(async([id,,send])=>{
    try{set.run(String(await send()).slice(0,200),id)}catch(e){set.run(('failed: '+e.message).slice(0,200),id)}
  }));
  return jobs.map(j=>j[1]);
}

/** What was sent to the receiver of a delivery (for the delivery drawer). */
export const receiverNotices=shipmentId=>db.prepare(
  'SELECT kind,channel,sent_to,status,created_at FROM receiver_notices WHERE shipment_id=? ORDER BY created_at,rowid').all(shipmentId);
