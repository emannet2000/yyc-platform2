import crypto from 'node:crypto';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {PUBLIC_URL} from '../../config.js';
import {fail} from '../http.js';
import {getInvoice,payInvoice,payInvoiceInner,listInvoices} from '../money/service.js';
import {recordEvent} from '../events/service.js';
import {queueMail} from '../accounts/mail.js';
import {limit} from '../accounts/service.js';
import {brokerOnly} from '../operations/service.js';
const system={id:'system-payments',role:'broker',name:'Payment processor'};
function key(){const key=process.env.STRIPE_SECRET_KEY;if(!key)throw fail(503,'Online payments are not configured');if(key.startsWith('sk_live_')&&process.env.STRIPE_ALLOW_LIVE!=='1')throw fail(503,'Live payments have not been enabled');return key}
export async function stripeRequest(path,body,requestKey,{fetcher=fetch}={}){
 const res=await fetcher('https://api.stripe.com/v1/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+key(),...(body?{'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':requestKey}:{}),'Stripe-Version':'2026-11-18.endive'},body:body?new URLSearchParams(body):undefined,signal:AbortSignal.timeout(15000)});
 const data=await res.json();if(!res.ok)throw fail(502,'Payment provider could not complete this request');return data;
}
export async function checkout(actor,id,{request=stripeRequest}={}){
 if(!['store','broker'].includes(actor.role))throw fail(403,'Stores and brokers only');
 if(!process.env.STRIPE_WEBHOOK_SECRET)throw fail(503,'Payment confirmation is not configured');
 const i=getInvoice(actor,id);if(i.balance_cents<=0||i.status==='void')throw fail(409,'No payment is due');limit('checkout:'+i.id,10,3600e3);key();
 const fingerprint=crypto.createHash('sha256').update(JSON.stringify([i.id,i.balance_cents,i.ledger.map(e=>e.id)])).digest('hex');
 let sessionKey=fingerprint,existing=db.prepare('SELECT * FROM checkout_sessions WHERE id=?').get(sessionKey);
 for(let _i=0;_i<20&&existing?.url&&existing.expires_at<=new Date().toISOString()&&existing.status!=='paid';_i++){sessionKey=crypto.createHash('sha256').update(sessionKey+':renew').digest('hex');existing=db.prepare('SELECT * FROM checkout_sessions WHERE id=?').get(sessionKey)}
 if(existing?.url&&existing.status==='open'&&existing.expires_at>new Date().toISOString())return {url:existing.url};
 if(existing?.status==='paid')throw fail(409,'This payment has already been received');
 db.prepare('INSERT OR IGNORE INTO checkout_sessions(id,invoice_id,amount_cents) VALUES(?,?,?)').run(sessionKey,i.id,i.balance_cents);
 const body={mode:'payment','payment_method_types[0]':'card',client_reference_id:i.id,'metadata[invoice_id]':i.id,'line_items[0][price_data][currency]':'cad','line_items[0][price_data][unit_amount]':String(i.balance_cents),'line_items[0][price_data][product_data][name]':i.number+' '+(i.po_number||i.customer_ref||''),'line_items[0][quantity]':'1',success_url:PUBLIC_URL.store+'/#/invoices',cancel_url:PUBLIC_URL.store+'/#/invoices'};
 const session=await request('checkout/sessions',body,sessionKey);
 if(!session.id||!session.url?.startsWith('https://checkout.stripe.com/')||!session.expires_at)throw fail(502,'Invalid checkout response');
 db.prepare("UPDATE checkout_sessions SET provider_id=?,url=?,status='open',expires_at=? WHERE id=? AND status<>'paid'").run(session.id,session.url,new Date(session.expires_at*1000).toISOString(),sessionKey);
 return {url:session.url};
}
export function verifyWebhook(raw,signature,{secret=process.env.STRIPE_WEBHOOK_SECRET,now=Date.now()}={}){
 if(!secret)throw fail(503,'Payment webhook is not configured');
 const parts=String(signature||'').split(',').map(p=>p.split('=')),timestamp=parts.find(([k])=>k==='t')?.[1],signatures=parts.filter(([k])=>k==='v1').map(([,v])=>v);
 if(!/^\d+$/.test(timestamp||'')||Math.abs(now/1000-Number(timestamp))>300)throw fail(400,'Invalid payment signature');
 const expected=crypto.createHmac('sha256',secret).update(timestamp+'.').update(raw).digest();
 if(!signatures.some(s=>/^[a-f0-9]{64}$/i.test(s)&&crypto.timingSafeEqual(Buffer.from(s,'hex'),expected)))throw fail(400,'Invalid payment signature');
 try{return JSON.parse(raw.toString())}catch{throw fail(400,'Invalid payment event')}
}
export function processPayment(event){
 if(event.livemode&&process.env.STRIPE_ALLOW_LIVE!=='1')throw fail(403,'Live payments are not enabled');
 if(!event.id||typeof event.id!=='string')throw fail(400,'Event identifier required');
 if(!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type))return {ok:true};
 const s=event.data?.object;if(!s||s.payment_status!=='paid')return {ok:true};
 return db.transaction(()=>{
  if(db.prepare('SELECT 1 FROM payment_events WHERE id=?').get(event.id))return {ok:true,duplicate:true};
  const saved=db.prepare('SELECT * FROM checkout_sessions WHERE provider_id=?').get(s.id);
  const insert=(status,error,entry=null)=>db.prepare('INSERT INTO payment_events(id,session_id,invoice_id,amount_cents,currency,status,error,entry_id,provider_ref) VALUES(?,?,?,?,?,?,?,?,?)').run(event.id,s.id,saved?.invoice_id||null,Number.isSafeInteger(s.amount_total)?s.amount_total:null,s.currency||null,status,error,entry,s.payment_intent||s.id);
  if(!saved){insert('review','Unknown checkout session');return {ok:true,review:true}}
  if(saved.status==='paid'){insert('duplicate',null);return {ok:true,duplicate:true}}
  if(s.currency!=='cad'||s.amount_total!==saved.amount_cents||s.client_reference_id!==saved.invoice_id||s.metadata?.invoice_id!==saved.invoice_id){
    db.prepare("UPDATE checkout_sessions SET status='review' WHERE id=? AND status<>'paid'").run(saved.id);
    insert('review','Invoice, amount, or currency mismatch');return {ok:true,review:true}}
  const i=getInvoice(system,saved.invoice_id);
  if(i.status==='void'||i.balance_cents<s.amount_total){insert('review','Payment exceeds current balance; verify existing entries or refund the excess');return {ok:true,review:true}}
  const paid=payInvoiceInner(system,i.id,{amountCents:s.amount_total,method:'Credit card',ref:s.payment_intent||s.id,reason:'Stripe verified payment'}),entry=paid._entryId;
  db.prepare("UPDATE checkout_sessions SET status='paid' WHERE id=?").run(saved.id);insert('matched',null,entry);
  queueMail(i.store_email,'Payment received: '+i.number,`Received CAD ${(s.amount_total/100).toFixed(2)}. Remaining balance CAD ${paid.balance.toFixed(2)}. Open ${PUBLIC_URL.store}/#/invoices`);
  return {ok:true};
 }).immediate();
}
export function paymentEvents(actor){brokerOnly(actor);return db.prepare('SELECT e.*,i.number FROM payment_events e LEFT JOIN invoices i ON i.id=e.invoice_id ORDER BY e.created_at DESC LIMIT 200').all()}
export function reconcile(actor,id,{entry_id,reason}={}){
 brokerOnly(actor);if(!String(reason||'').trim())throw fail(400,'Explain how the payment was reconciled');
 return db.transaction(()=>{
  const event=db.prepare("SELECT * FROM payment_events WHERE id=? AND status='review'").get(id),entry=db.prepare("SELECT * FROM money_entries WHERE id=? AND kind='payment' AND invoice_id IS NOT NULL").get(entry_id);
  if(!event||!entry||event.currency!=='cad'||(event.invoice_id&&event.invoice_id!==entry.invoice_id)||entry.ref!==event.provider_ref||event.amount_cents!==entry.amount_cents||db.prepare('SELECT 1 FROM money_entries WHERE reverses_id=?').get(entry_id))throw fail(409,'Choose a matching unreversed invoice payment');
  if(db.prepare("SELECT 1 FROM payment_events WHERE entry_id=? AND status IN ('matched','reconciled')").get(entry_id))throw fail(409,'This entry is already reconciled');
  db.prepare("UPDATE payment_events SET status='reconciled',error=?,entry_id=?,invoice_id=? WHERE id=?").run(reason,entry_id,entry.invoice_id,id);
  db.prepare("UPDATE checkout_sessions SET status='paid' WHERE provider_id=?").run(event.session_id);
  const i=getInvoice(actor,entry.invoice_id);recordEvent(i.shipment_id,'Payment reconciled: '+reason,actor);return {ok:true};
 }).immediate();
}
export function remindInvoices(actor,{automatic=false,now=Date.now()}={}){
 brokerOnly(actor);const date=new Date(now).toISOString().slice(0,10);let queued=0;
 db.transaction(()=>{
  for(const i of listInvoices(actor,{status:'unpaid'})){
   if(i.balance_cents<=0||(automatic&&!i.overdue))continue;
   if(db.prepare('SELECT 1 FROM invoice_reminders WHERE invoice_id=? AND reminder_date>?').get(i.id,new Date(now-7*864e5).toISOString().slice(0,10)))continue;
   const defaultLink=`${PUBLIC_URL.store}/#/invoices`;
   const mailId=queueMail(i.store_email,'Payment reminder: '+i.number,`Balance CAD ${i.balance.toFixed(2)} is due.\n\nPay here: ${defaultLink}\n\n— YYC Brokers`);
   db.prepare('INSERT INTO invoice_reminders(invoice_id,reminder_date,mail_id) VALUES(?,?,?)').run(i.id,date,mailId);
   recordEvent(i.shipment_id,`Payment reminder sent for ${i.number} — balance CAD ${i.balance.toFixed(2)}`,actor);queued++;
   // If Stripe is configured, upgrade the email body with a direct checkout link before it drains.
   if(process.env.STRIPE_SECRET_KEY&&process.env.STRIPE_WEBHOOK_SECRET){
    setImmediate(()=>checkout(actor,i.id).then(session=>{if(session?.url)db.prepare("UPDATE mail_jobs SET body=REPLACE(body,?,?) WHERE id=? AND status='pending'").run(defaultLink,session.url,mailId)}).catch(()=>{}));
   }
  }
 }).immediate();return {queued};
}
