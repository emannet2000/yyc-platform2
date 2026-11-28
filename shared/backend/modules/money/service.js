// Money: every delivered job creates an invoice to the store (price + GST) and a payout to the driver (rate).
// YYC records payments here (e-Transfer, cheque, card, EFT); actual card processing would plug in later.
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
  return number;
}

const INV=`SELECT i.*,s.goods,s.pickup,s.destination,s.requested_date,s.arrived_at,s.recipient,u.name AS store_name,u.email AS store_email,
  st.address AS store_address FROM invoices i JOIN shipments s ON s.id=i.shipment_id JOIN users u ON u.id=i.store_id LEFT JOIN stores st ON st.id=i.store_id`;
const shapeInv=i=>i&&{...i,overdue:i.status==='unpaid'&&ms(i.due_at)<Date.now(),
  subtotal:i.subtotal_cents/100,gst:i.gst_cents/100,total:i.total_cents/100,gst_rate:GST_RATE};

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
export function payInvoice(actor,id,{method,ref}={}){
  if(actor.role!=='broker')throw fail(403,'Only YYC records payments');
  if(!METHODS.includes(method))throw fail(400,'Choose how it was paid');
  const r=db.prepare("UPDATE invoices SET status='paid',paid_at=datetime('now'),paid_method=?,paid_ref=?,recorded_by=? WHERE id=? AND status='unpaid'")
    .run(method,String(ref||'').slice(0,100)||null,actor.id,id);
  if(!r.changes)throw fail(409,'Invoice is not unpaid');
  return getInvoice(actor,id);
}
export function voidInvoice(actor,id){
  if(actor.role!=='broker')throw fail(403,'Only YYC can void invoices');
  const r=db.prepare("UPDATE invoices SET status='void',recorded_by=? WHERE id=? AND status='unpaid'").run(actor.id,id);
  if(!r.changes)throw fail(409,'Only unpaid invoices can be voided');
  return getInvoice(actor,id);
}

const PAY=`SELECT p.*,s.pickup,s.destination,s.arrived_at,s.goods,u.name AS driver_name FROM payouts p
  JOIN shipments s ON s.id=p.shipment_id JOIN users u ON u.id=p.driver_id`;
const shapePay=p=>({...p,amount:p.amount_cents/100});
export function listPayouts(actor,{status}={}){
  if(actor.role==='store')throw fail(403,'Stores see invoices, not payouts');
  const where=[],args=[];
  if(actor.role==='driver'){where.push('p.driver_id=?');args.push(actor.id)}
  if(status){where.push('p.status=?');args.push(status)}
  return db.prepare(PAY+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY p.created_at DESC').all(...args).map(shapePay);
}
/** Mark payouts paid. ids = one or many (e.g. "pay everything Alex is owed"). */
export function payPayouts(actor,{ids,method,ref}={}){
  if(actor.role!=='broker')throw fail(403,'Only YYC records payouts');
  if(!METHODS.includes(method))throw fail(400,'Choose how it was paid');
  if(!Array.isArray(ids)||!ids.length)throw fail(400,'Choose payouts to mark paid');
  const q=db.prepare("UPDATE payouts SET status='paid',paid_at=datetime('now'),paid_method=?,paid_ref=?,recorded_by=? WHERE id=? AND status='pending'");
  let n=0;
  db.transaction(()=>ids.forEach(id=>{n+=q.run(method,String(ref||'').slice(0,100)||null,actor.id,id).changes}))();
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
    out.invoiced=inv.reduce((n,i)=>n+i.total,0);out.gst=inv.reduce((n,i)=>n+i.gst,0);
    out.paid=inv.filter(i=>i.status==='paid').reduce((n,i)=>n+i.total,0);
  }
  if(actor.role!=='store'){
    const pay=listPayouts(actor).filter(p=>inWeek(p.created_at));
    out.payouts=pay;out.earned=pay.reduce((n,p)=>n+p.amount,0);out.paidOut=pay.filter(p=>p.status==='paid').reduce((n,p)=>n+p.amount,0);
  }
  if(actor.role==='broker'){
    out.byStore=group(out.invoices,i=>i.store_name,i=>i.total);
    out.byDriver=group(out.payouts,p=>p.driver_id,p=>p.amount,p=>p.driver_name);
    out.margin=out.invoices.reduce((n,i)=>n+i.subtotal,0)-out.earned;
  }
  return out;
}
const group=(rows,key,val,label=key)=>Object.values(rows.reduce((m,r)=>{const k=key(r);(m[k]??={id:k,name:label(r),count:0,total:0});m[k].count++;m[k].total+=val(r);return m},{}));

/** Spreadsheet export (opens in Excel). */
export function toCsv(rows,cols){
  const esc=v=>v==null?'':/[",\n]/.test(String(v))?`"${String(v).replace(/"/g,'""')}"`:String(v);
  return [cols.map(c=>c[0]).join(','),...rows.map(r=>cols.map(c=>esc(typeof c[1]==='function'?c[1](r):r[c[1]])).join(','))].join('\n');
}
export const invoiceCsv=rows=>toCsv(rows,[['Invoice','number'],['Delivery','shipment_id'],['Store','store_name'],['Issued','issued_at'],
  ['Due','due_at'],['Subtotal','subtotal'],['GST','gst'],['Total','total'],['Status','status'],['Paid on','paid_at'],['Method','paid_method'],['Reference','paid_ref']]);
export const payoutCsv=rows=>toCsv(rows,[['Delivery','shipment_id'],['Driver','driver_name'],['Delivered','arrived_at'],['Amount','amount'],
  ['Status','status'],['Paid on','paid_at'],['Method','paid_method'],['Reference','paid_ref']]);
