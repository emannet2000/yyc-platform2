// Notifications: who hears about what. Every notification goes to the in-app inbox (bell icon);
// it is also emailed and/or texted when the person has that turned on and the channel is configured.
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {PUBLIC_URL} from '../../config.js';
import {sendEmail,sendSms,emailConfigured,smsConfigured} from './channels.js';
import {buildReceipt} from '../receipts/service.js';

const money=c=>c==null?'':'$'+(c/100).toLocaleString('en-CA',{minimumFractionDigits:0,maximumFractionDigits:2});
const brokers=()=>db.prepare("SELECT id FROM users WHERE role='broker' AND disabled=0").all().map(u=>u.id);
export const trackUrl=s=>`${PUBLIC_URL.store}/t/${s.track_token}`;

/** Notify people. `to` = user ids. Texts are only sent for kinds marked urgent (sms:true) to keep them useful.
 *  attach: optional async (user) => email attachments for that person (built only when an email is actually sent). */
export function notify(to,{kind,title,body,shipmentId=null,sms=false,attach=null,excludeUserId=null}){
  const recipients=[...to.filter(Boolean)];
  for(const id of [...recipients])for(const m of db.prepare('SELECT user_id,permission FROM store_members WHERE store_id=? AND active=1').all(id)){if(m.permission!=='billing'||['payment','invoice'].includes(kind))recipients.push(m.user_id)}
  const ids=[...new Set(recipients)].filter(id=>id!==excludeUserId);
  const insert=db.prepare('INSERT INTO notifications(id,user_id,shipment_id,kind,title,body,link) VALUES(?,?,?,?,?,?,?)');
  const rows=ids.map(uid=>{
    const u=db.prepare('SELECT id,role,email,phone,notify_email,notify_sms,disabled FROM users WHERE id=?').get(uid);
    if(!u||u.disabled)return null;
    const id=nanoid(),link=shipmentId?`${PUBLIC_URL[u.role]}/#open=${shipmentId}`:PUBLIC_URL[u.role];
    insert.run(id,uid,shipmentId,kind,title,body,link);
    return {id,u,link};
  }).filter(Boolean);
  // Send outside the request, so a slow mail server never slows the app down.
  setImmediate(()=>rows.forEach(r=>deliver(r,{title,body,sms,attach})));
}

async function deliver({id,u,link},{title,body,sms,attach}){
  const set=(col,v)=>db.prepare(`UPDATE notifications SET ${col}=? WHERE id=?`).run(String(v).slice(0,200),id);
  if(!u.notify_email)set('email_status','off');
  else if(!emailConfigured)set('email_status','not configured');
  else try{set('email_status',await sendEmail(u.email,title,`${body}\n\nOpen: ${link}\n\n— YYC Brokers`,attach?await attach(u):undefined))}catch(e){set('email_status','failed: '+e.message)}
  if(!sms)return;
  if(!u.notify_sms)set('sms_status','off');
  else try{set('sms_status',await sendSms(u.phone,`YYC: ${title}. ${body}`))}catch(e){set('sms_status','failed: '+e.message)}
}

export function listNotifications(actor,{limit=50}={}){
  const items=db.prepare('SELECT id,shipment_id,kind,title,body,read_at,created_at,email_status,sms_status FROM notifications WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?').all(actor.user_id||actor.id,Math.min(200,limit));
  const unread=db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL').get(actor.user_id||actor.id).n;
  return {items,unread,channels:{email:emailConfigured,sms:smsConfigured}};
}
export function markRead(actor,{ids,all}={}){
  if(all)db.prepare("UPDATE notifications SET read_at=datetime('now') WHERE user_id=? AND read_at IS NULL").run(actor.user_id||actor.id);
  else if(Array.isArray(ids)){
    const q=db.prepare("UPDATE notifications SET read_at=datetime('now') WHERE id=? AND user_id=? AND read_at IS NULL");
    ids.slice(0,200).forEach(id=>q.run(id,actor.user_id||actor.id));
  }else throw fail(400,'Nothing to mark');
  return listNotifications(actor);
}
export function setPreferences(actor,{notify_email,notify_sms}={}){
  db.prepare('UPDATE users SET notify_email=COALESCE(?,notify_email),notify_sms=COALESCE(?,notify_sms) WHERE id=?')
    .run(notify_email==null?null:notify_email?1:0,notify_sms==null?null:notify_sms?1:0,actor.user_id||actor.id);
  return {ok:true};
}

/** What each workflow step tells whom. Called after the step is saved. */
export function onShipmentAction(action,s,actor,extra={}){
  const id=s.id,where=`${s.pickup} → ${s.destination}`;
  const store=s.store_id,driver=s.driver_id,B=brokers();
  const T={
    created:[B,{kind:'request',title:`New delivery request ${id}`,body:`${s.store_name||'A store'} needs ${s.goods} moved: ${where}.`}],
    quote:[[store],{kind:'quote',title:`Your quote for ${id} is ready`,body:`${money(s.price_cents)} for ${where}. Accept it in the app to book.`,sms:true}],
    requote:[[store],{kind:'quote',title:`Revised quote for ${id}`,body:`New price ${money(s.price_cents)} for ${where}.`,sms:true}],
    accept:[B,{kind:'accepted',title:`${id} accepted, needs a driver`,body:`${s.store_name||'The store'} accepted ${money(s.price_cents)}. Offer it to a driver.`}],
    cancel:[[...B,...[s.offered_to,driver].filter(Boolean)],{kind:'cancelled',title:`${id} was cancelled`,body:`The request ${where} was cancelled by the store.`}],
    offer:[[s.offered_to],{kind:'offer',title:`New job offer ${id}`,body:`${where} · ${s.requested_date||''} ${s.window||''} · you earn ${money(s.rate_cents)}. Accept or decline in the app.`,sms:true}],
    'accept-job':[[...B,store],{kind:'assigned',title:`Driver assigned to ${id}`,body:`${actor.name} will pick up your delivery. Follow it live: ${trackUrl(s)}`}],
    decline:[B,{kind:'declined',title:`${actor.name} declined ${id}`,body:'Offer it to another driver.',sms:true}],
    pickup:[[store],{kind:'pickup',title:`${id} picked up`,body:`Your goods are on the way to ${s.destination}. Track live: ${trackUrl(s)}`}],
    deliver:[[store,...B],{kind:'delivered',title:`${id} delivered`,body:`Received by ${s.recipient}. The delivery receipt (photos, signature, times and GPS) is attached and in the app.${extra.invoice?` Invoice ${extra.invoice} issued. View and pay invoices: ${PUBLIC_URL.store}/#/invoices`:''}`,
      attach:async u=>u.role==='store'?[{filename:`${id}-receipt.pdf`,content:await buildReceipt(id),contentType:'application/pdf'}]:null}]
  }[action];
  if(T)notify(T[0],{...T[1],shipmentId:id});
}
export const notifyBrokers=(n)=>notify(brokers(),n);
