import {applyApprovedCharges} from '../surcharges/billing.js';
// Money: every delivered job creates an invoice to the store (price + GST) and a payout to the driver (rate).
// YYC records payments here (e-Transfer, cheque, card, EFT); actual card processing would plug in later.
import {recordEvent} from '../events/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {GST_RATE} from '../../config.js';
import {ms,localDate,localToMs} from '../../time.js';

const DUE_DAYS=Number(process.env.INVOICE_DUE_DAYS||30);
export const METHODS=Object.freeze(['e-Transfer','EFT / bank transfer','Cheque','Credit card','Cash']);

/** Inside the delivery transaction: bill the store and owe the driver. */
export function billDelivery(s){
  if(db.prepare('SELECT 1 FROM invoices WHERE shipment_id=?').get(s.id))return null;
  const n=db.prepare("UPDATE counters SET n=n+1 WHERE name='invoice' RETURNING n").get().n;
  const number=`INV-${new Date().getFullYear()}-${String(n).padStart(4,'0')}`;
  const sub=s.price_cents||0,gst=Math.round(sub*GST_RATE);
  db.prepare(`INSERT INTO invoices(id,number,shipment_id,store_id,subtotal_cents,gst_cents,total_cents,due_at)
    VALUES(?,?,?,?,?,?,?,datetime('now',?))`).run(nanoid(),number,s.id,s.store_id,sub,gst,sub+gst,`+${DUE_DAYS} days`);
  if(s.driver_id&&s.rate_cents!=null)
    db.prepare('INSERT INTO payouts(id,shipment_id,driver_id,amount_cents) VALUES(?,?,?,?)').run(nanoid(),s.id,s.driver_id,s.rate_cents);
  applyApprovedCharges(s.id);
  return number;
}

const INV=`SELECT i.*,s.goods,s.pickup,s.destination,s.requested_date,s.customer_ref,s.po_number,s.arrived_at,s.recipient,u.name AS store_name,u.email AS store_email,
  st.address AS store_address FROM invoices i JOIN shipments s ON s.id=i.shipment_id JOIN users u ON u.id=i.store_id LEFT JOIN stores st ON st.id=i.store_id`;
const entries=id=>db.prepare("SELECT e.*,COALESCE(u.name,'Legacy record') AS recorded_by_name FROM money_entries e LEFT JOIN users u ON u.id=e.recorded_by WHERE invoice_id=? ORDER BY e.rowid").all(id);
function totals(i){
 const ledger=entries(i.id),reversed=new Set(ledger.filter(e=>e.kind==='reversal').map(e=>e.reverses_id));
 const sum=kind=>ledger.filter(e=>e.kind===kind&&!reversed.has(e.id)).reduce((n,e)=>n+e.amount_cents,0);
 const paid=sum('payment')-sum('refund'),credit=sum('credit');
 const debits=db.prepare('SELECT * FROM invoice_debits WHERE invoice_id=? ORDER BY rowid').all(i.id),debit_subtotal_cents=debits.reduce((n,d)=>n+d.subtotal_cents,0),debit_gst_cents=debits.reduce((n,d)=>n+d.gst_cents,0),billed_total_cents=(i.original_total_cents??i.total_cents)+debit_subtotal_cents+debit_gst_cents;
 return {ledger,debits,debit_subtotal_cents,debit_gst_cents,billed_total_cents,paid_cents:paid,credit_cents:credit,balance_cents:i.status==='void'?0:billed_total_cents-credit-paid};
}
const shapeInv=raw=>{if(!raw)return raw;const t=totals(raw),i={...raw,original_total_cents:raw.total_cents,original_subtotal_cents:raw.subtotal_cents,original_gst_cents:raw.gst_cents,total_cents:t.billed_total_cents,subtotal_cents:raw.subtotal_cents+t.debit_subtotal_cents,gst_cents:raw.gst_cents+t.debit_gst_cents};return {...i,...t,overdue:i.status==='unpaid'&&t.balance_cents>0&&ms(i.due_at)<Date.now(),
 subtotal:i.subtotal_cents/100,gst:i.gst_cents/100,total:i.total_cents/100,gst_rate:i.subtotal_cents?i.gst_cents/i.subtotal_cents:0,
 balance:t.balance_cents/100,paid:t.paid_cents/100,credit:t.credit_cents/100}};

export function listInvoices(actor,{status}={}){
  if(actor.role==='driver')throw fail(403,'Drivers see payouts, not invoices');
  const where=[],args=[];
  if(actor.role==='store'){where.push('i.store_id=?');args.push(actor.id)}
  if(status==='overdue'){where.push("i.status='unpaid' AND i.due_at<datetime('now')")}
  else if(status){where.push('i.status=?');args.push(status)}
  return db.prepare(INV+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY i.issued_at DESC').all(...args).map(shapeInv);
}
export function getInvoice(actor,id){
  const i=db.prepare(INV+' WHERE i.id=? OR i.number=?').get(id,id);
  if(!i||(actor.role==='store'&&i.store_id!==actor.id)||actor.role==='driver')throw fail(404,'Invoice not found');
  return shapeInv(i);
}
export function payInvoice(actor,id,b={}){return invoiceEntry(actor,id,{...b,kind:'payment'})}
export function payInvoiceInner(actor,id,b={}){return invoiceEntryInner(actor,id,{...b,kind:'payment'})}
function positiveCents(value){const n=Number(value);if(!Number.isSafeInteger(n)||n<=0)throw fail(400,'Amount must be a positive whole number of cents');return n}
/** Inner logic shared by invoiceEntry and callers already inside a transaction. */
export function invoiceEntryInner(actor,id,{kind,amountCents,method,ref,reason,entryId}={}){
 if(actor.role!=='broker')throw fail(403,'Only YYC records financial corrections');
 const i=getInvoice(actor,id);if(i.status==='void')throw fail(409,'Invoice is void');
 if(!['payment','refund','credit','reversal'].includes(kind))throw fail(400,'Choose payment, refund, credit, or reversal');
 if(kind!=='payment'&&!String(reason||'').trim())throw fail(400,'A correction needs a reason');
 if(['payment','refund'].includes(kind)&&!METHODS.includes(method))throw fail(400,'Choose the payment method');
 let amount;
 if(kind==='reversal'){
  const original=i.ledger.find(e=>e.id===entryId&&e.kind!=='reversal');
  if(!original||i.ledger.some(e=>e.reverses_id===entryId))throw fail(409,'Choose an unreversed entry');
  amount=original.amount_cents;
 }else amount=positiveCents(amountCents??(kind==='payment'?i.balance_cents:undefined));
 if(kind==='payment'&&amount>i.balance_cents)throw fail(409,'Payment exceeds the outstanding balance');
 if(kind==='refund'&&amount>i.paid_cents)throw fail(409,'Refund exceeds payments received');
 if(kind==='credit'&&amount>i.total_cents-i.credit_cents)throw fail(409,'Credit exceeds the invoice amount');
 const entry=nanoid();
 db.prepare('INSERT INTO money_entries(id,invoice_id,kind,amount_cents,method,ref,reason,reverses_id,recorded_by) VALUES(?,?,?,?,?,?,?,?,?)')
  .run(entry,i.id,kind,amount,method||null,String(ref||'').slice(0,100)||null,String(reason||'Payment recorded').trim(),kind==='reversal'?entryId:null,actor.id);
 const t=totals(i);if(t.paid_cents<0||t.credit_cents<0||t.credit_cents>i.total_cents)throw fail(409,'Reverse dependent refunds or credits first');
 const updMethod=kind==='payment'?method||null:i.paid_method,updRef=kind==='payment'?ref||null:i.paid_ref;
 db.prepare("UPDATE invoices SET status=?,paid_at=?,paid_method=?,paid_ref=?,recorded_by=? WHERE id=?")
  .run(t.balance_cents<=0?'paid':'unpaid',t.balance_cents<=0?new Date().toISOString():null,updMethod,updRef,actor.id,i.id);
 recordEvent(i.shipment_id,`Invoice ${kind}: ${(amount/100).toFixed(2)} CAD — ${reason||'Payment recorded'}`,actor,'api','billing');
 const paidFull=kind==='payment'&&t.balance_cents<=0;
 const snapInv=i,snapTotal=t.billed_total_cents;
 if(paidFull)setImmediate(()=>notifyBrokers({kind:'payment',title:`Invoice ${snapInv.number} paid in full`,body:`${snapInv.store_name} paid ${(snapTotal/100).toFixed(2)} CAD for ${snapInv.shipment_id}.`,shipmentId:snapInv.shipment_id}));
 if(kind==='refund'||kind==='credit')setImmediate(()=>notify([snapInv.store_id],{kind:'invoice',title:`Invoice ${snapInv.number} ${kind} applied`,body:`A ${kind} of ${(amount/100).toFixed(2)} CAD was applied to your invoice for ${snapInv.shipment_id}. ${reason||''}`.trim(),shipmentId:snapInv.shipment_id}));
 const result=getInvoice(actor,i.id);result._entryId=entry;return result;
}
export function invoiceEntry(actor,id,opts){return db.transaction(()=>invoiceEntryInner(actor,id,opts)).immediate()}
export function voidInvoice(actor,id,{reason,payoutDisposition}={}){
 if(actor.role!=='broker')throw fail(403,'Only YYC can void invoices');
 if(!String(reason||'').trim()||!['keep','void-unpaid'].includes(payoutDisposition))throw fail(400,'Give a reason and choose whether to keep or void the unpaid driver payout');
 return db.transaction(()=>{
  const i=getInvoice(actor,id);if(i.status==='void'||i.paid_cents!==0)throw fail(409,'Refund or reverse all payments before voiding');
  const p=db.prepare('SELECT * FROM payouts WHERE shipment_id=?').get(i.shipment_id);
  if(payoutDisposition==='void-unpaid'&&p?.status==='paid')throw fail(409,'Reverse the driver payment first, or keep the payout');
  if(p&&payoutDisposition==='void-unpaid')db.prepare("UPDATE payouts SET voided_at=datetime('now'),recorded_by=? WHERE id=?").run(actor.id,p.id);
  db.prepare("UPDATE invoices SET status='void',recorded_by=? WHERE id=?").run(actor.id,i.id);
  recordEvent(i.shipment_id,`Invoice voided; driver payout ${payoutDisposition}: ${reason}`,actor,'api','billing');
  const snapI=i;
  setImmediate(()=>notify([snapI.store_id],{kind:'invoice',title:`Invoice ${snapI.number} voided`,body:`The invoice for ${snapI.shipment_id} was voided. ${reason}`,shipmentId:snapI.shipment_id}));
  return getInvoice(actor,i.id);
 }).immediate();
}
export function reversePayout(actor,id,{reason}={}){
 if(actor.role!=='broker')throw fail(403,'Only brokers reverse payout records');
 if(!String(reason||'').trim())throw fail(400,'Give a reason');
 return db.transaction(()=>{
  const p=db.prepare("SELECT * FROM payouts WHERE id=? AND status='paid' AND voided_at IS NULL").get(id);
  if(!p)throw fail(409,'Choose a paid payout');
  db.prepare("UPDATE payouts SET status='pending',paid_at=NULL,paid_method=NULL,paid_ref=NULL,recorded_by=? WHERE id=?").run(actor.id,id);
  db.prepare("INSERT INTO money_entries(id,payout_id,kind,amount_cents,reason,recorded_by) VALUES(?,?,'payout-reversal',?,?,?)").run(nanoid(),id,p.amount_cents,reason,actor.id);
  recordEvent(p.shipment_id,'Payout payment reversed: '+reason,actor,'api','pay');
  const snapP=p;
  setImmediate(()=>notify([snapP.driver_id],{kind:'payment',title:'Payout reversed',body:`Your payment of $${(snapP.amount_cents/100).toFixed(2)} for ${snapP.shipment_id} was reversed. ${reason}`,shipmentId:snapP.shipment_id,sms:true}));
  return {ok:true};
 }).immediate();
}
export function settleException(actor,id,{priceCents,rateCents,reason}={}){
 if(actor.role!=='broker')throw fail(403,'Only brokers settle exceptions');
 if(!String(reason||'').trim())throw fail(400,'Explain the agreed charges and driver pay');
 return db.transaction(()=>{
  const s=db.prepare("SELECT * FROM shipments WHERE id=? AND status IN ('Cancelled','Returned')").get(id);
  if(!s)throw fail(409,'Only cancelled or returned jobs can be settled here');
  if(db.prepare('SELECT 1 FROM invoices WHERE shipment_id=?').get(id))throw fail(409,'Use invoice corrections for an existing settlement');
  const price=Number(priceCents),rate=Number(rateCents);
  if(!Number.isSafeInteger(price)||price<0||price+rate<=0)throw fail(400,'Charges and driver pay must be nonnegative, with at least one positive amount');
  if(!Number.isSafeInteger(rate)||rate<0||(!s.driver_id&&rate>0))throw fail(400,'Driver pay needs an assigned driver and a nonnegative amount');
  const number=billDelivery({...s,price_cents:price,rate_cents:rate||null});
  if(price===0&&getInvoice(actor,number).balance_cents===0)db.prepare("UPDATE invoices SET status='paid',paid_at=datetime('now'),recorded_by=? WHERE shipment_id=?").run(actor.id,id);
  recordEvent(id,`Exception settlement ${number}: customer ${(price/100).toFixed(2)}, driver ${(rate/100).toFixed(2)} CAD — ${reason}`,actor,'api','broker');
  const snapS=s,snapN=number;
  setImmediate(()=>{
    if(price>0)notify([snapS.store_id],{kind:'invoice',title:`Invoice ${snapN} issued`,body:`Settlement invoice for ${id}: $${(price/100).toFixed(2)} CAD. ${reason}`,shipmentId:id});
    if(rate>0&&snapS.driver_id)notify([snapS.driver_id],{kind:'payment',title:`Payout created for ${id}`,body:`$${(rate/100).toFixed(2)} CAD for the ${snapS.status.toLowerCase()} job. ${reason}`,shipmentId:id});
  });
  return {number};
 }).immediate();
}

const PAY=`SELECT p.*,s.pickup,s.destination,s.arrived_at,s.goods,u.name AS driver_name FROM payouts p
  JOIN shipments s ON s.id=p.shipment_id JOIN users u ON u.id=p.driver_id`;
const shapePay=p=>({...p,status:p.voided_at?'void':p.status,amount:p.amount_cents/100});
export function listPayouts(actor,{status}={}){
  if(actor.role==='store')throw fail(403,'Stores see invoices, not payouts');
  const where=[],args=[];
  if(actor.role==='driver'){where.push('p.driver_id=?');args.push(actor.id)}
  if(status==='void')where.push('p.voided_at IS NOT NULL');
  else if(status){where.push('p.status=? AND p.voided_at IS NULL');args.push(status)}
  return db.prepare(PAY+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY p.created_at DESC').all(...args).map(shapePay);
}
/** Mark payouts paid. ids = one or many (e.g. "pay everything Alex is owed"). */
export function payPayouts(actor,{ids,method,ref}={}){
  if(actor.role!=='broker')throw fail(403,'Only YYC records payouts');
  if(!METHODS.includes(method))throw fail(400,'Choose how it was paid');
  if(!Array.isArray(ids)||!ids.length)throw fail(400,'Choose payouts to mark paid');
  const q=db.prepare("UPDATE payouts SET status='paid',paid_at=datetime('now'),paid_method=?,paid_ref=?,recorded_by=? WHERE id=? AND status='pending' AND voided_at IS NULL");
  let n=0;
  const paid_payouts=[];
  db.transaction(()=>ids.forEach(id=>{const p=db.prepare('SELECT * FROM payouts WHERE id=?').get(id);if(!p)return;const changed=q.run(method,String(ref||'').slice(0,100)||null,actor.id,id).changes;n+=changed;if(changed){db.prepare("INSERT INTO money_entries(id,payout_id,kind,amount_cents,method,ref,reason,recorded_by) VALUES(?,?,'payment',?,?,?,'Driver payment recorded',?)").run(nanoid(),id,p.amount_cents,method,ref||null,actor.id);recordEvent(p.shipment_id,'Driver payment recorded: '+method,actor,'api','pay');paid_payouts.push({driver_id:p.driver_id,amount_cents:p.amount_cents,shipment_id:p.shipment_id})}})).immediate();
  setImmediate(()=>paid_payouts.forEach(p=>notify([p.driver_id],{kind:'payment',title:`You've been paid $${(p.amount_cents/100).toFixed(2)}`,body:`Payment via ${method} for ${p.shipment_id}${ref?' (ref: '+ref+')':''}.`,shipmentId:p.shipment_id,sms:true})));
  return {paid:n};
}

/** Money for one week (Monday–Sunday, local time). `week` = any date in that week, default this week. */
export function statement(actor,week=localDate()){
  if(!/^\d{4}-\d\d-\d\d$/.test(week))throw fail(400,'Week must be a date like 2026-11-23');
  const d=new Date(week+'T12:00:00Z'),dow=(d.getUTCDay()+6)%7;
  const monday=new Date(d-dow*864e5).toISOString().slice(0,10),next=new Date(Date.parse(monday)+7*864e5).toISOString().slice(0,10);
  const from=localToMs(monday),to=localToMs(next);
  const inWeek=t=>{const x=ms(t);return x>=from&&x<to};
  const out={week:monday,weekEnd:new Date(Date.parse(next)-864e5).toISOString().slice(0,10)};
  if(actor.role!=='driver'){
    const inv=listInvoices(actor).filter(i=>i.status!=='void'&&inWeek(i.issued_at));
    out.invoices=inv;
    out.invoiced=inv.reduce((n,i)=>n+i.total-i.credit,0);out.gst=inv.reduce((n,i)=>n+(i.total_cents>0?i.gst*(i.total_cents-i.credit_cents)/i.total_cents:0),0);
    out.paid=inv.reduce((n,i)=>n+i.paid,0);
  }
  if(actor.role!=='store'){
    const pay=listPayouts(actor).filter(p=>p.status!=='void'&&inWeek(p.created_at));
    out.payouts=pay;out.earned=pay.reduce((n,p)=>n+p.amount,0);out.paidOut=pay.filter(p=>p.status==='paid').reduce((n,p)=>n+p.amount,0);
  }
  if(actor.role==='broker'){
    out.byStore=group(out.invoices,i=>i.store_name,i=>i.total-i.credit);
    out.byDriver=group(out.payouts,p=>p.driver_id,p=>p.amount,p=>p.driver_name);
    out.margin=out.invoices.reduce((n,i)=>n+(i.total_cents>0?(i.total_cents-i.credit_cents-i.gst_cents)/100:0),0)-out.earned;
  }
  return out;
}
const group=(rows,key,val,label=key)=>Object.values(rows.reduce((m,r)=>{const k=key(r);(m[k]??={id:k,name:label(r),count:0,total:0});m[k].count++;m[k].total+=val(r);return m},{}));

/** Spreadsheet export (opens in Excel). */
export function toCsv(rows,cols){
  const esc=v=>v==null?'':/[",\n]/.test(String(v))?`"${String(v).replace(/"/g,'""')}"`:String(v);
  return [cols.map(c=>c[0]).join(','),...rows.map(r=>cols.map(c=>esc(typeof c[1]==='function'?c[1](r):r[c[1]])).join(','))].join('\n');
}
export const invoiceCsv=rows=>toCsv(rows,[['Invoice','number'],['Delivery','shipment_id'],['Customer reference','customer_ref'],['Purchase order','po_number'],['Store','store_name'],['Issued','issued_at'],
  ['Due','due_at'],['Subtotal','subtotal'],['GST','gst'],['Total','total'],['Credit','credit'],['Net payments','paid'],['Balance','balance'],['Status','status'],['Paid on','paid_at'],['Method','paid_method'],['Reference','paid_ref']]);
export const payoutCsv=rows=>toCsv(rows,[['Delivery','shipment_id'],['Driver','driver_name'],['Delivered','arrived_at'],['Amount','amount'],
  ['Status','status'],['Paid on','paid_at'],['Method','paid_method'],['Reference','paid_ref']]);

export function refreshInvoiceStatus(id){const i=db.prepare('SELECT * FROM invoices WHERE id=?').get(id);if(!i||i.status==='void')return;const t=totals(i);const wasPaid=i.status==='paid';db.prepare('UPDATE invoices SET status=?,paid_at=? WHERE id=?').run(t.balance_cents<=0?'paid':'unpaid',t.balance_cents<=0?(i.paid_at||new Date().toISOString()):null,id);if(!wasPaid&&t.balance_cents<=0)setImmediate(()=>notifyBrokers({kind:'payment',title:`Invoice ${i.number} paid in full`,body:`${i.store_id} invoice for ${i.shipment_id} balance cleared by charges.`,shipmentId:i.shipment_id}))}
