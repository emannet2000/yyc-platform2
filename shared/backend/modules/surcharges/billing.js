import {refreshInvoiceStatus} from '../money/service.js';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {GST_RATE} from '../../config.js';
import {notify,notifyBrokers} from '../notifications/service.js';
export function applyApprovedCharges(shipmentId){
 const invoice=db.prepare("SELECT * FROM invoices WHERE shipment_id=? AND status<>'void'").get(shipmentId);if(!invoice)return;
 let applied=0;
 db.transaction(()=>{
  for(const p of db.prepare("SELECT * FROM surcharge_proposals WHERE shipment_id=? AND state='approved'").all(shipmentId)){
   if(!db.prepare('SELECT 1 FROM invoice_debits WHERE proposal_id=?').get(p.id)){
    const n=db.prepare("UPDATE counters SET n=n+1 WHERE name='debit' RETURNING n").get().n;
    db.prepare('INSERT INTO invoice_debits(id,number,invoice_id,proposal_id,subtotal_cents,gst_cents) VALUES(?,?,?,?,?,?)').run(nanoid(),'DN-'+String(n).padStart(6,'0'),invoice.id,p.id,p.amount_cents,Math.round(p.amount_cents*GST_RATE));
    applied++;
   }
   db.prepare("UPDATE surcharge_proposals SET state='applied' WHERE id=?").run(p.id);
  }
  if(applied>0)refreshInvoiceStatus(invoice.id);
 }).immediate();
 if(applied>0){const snapInvoice=invoice;setImmediate(()=>{notify([snapInvoice.store_id],{kind:'invoice',title:`Surcharge${applied>1?'s':''} applied to invoice`,body:`${applied} approved surcharge item${applied>1?'s':''} added to your invoice for ${shipmentId}.`,shipmentId});notifyBrokers({kind:'invoice',title:`${applied} surcharge${applied>1?'s':''} applied to ${shipmentId}`,body:`Invoice ${snapInvoice.number} updated.`,shipmentId})})}
}

export function invalidateCharges(id,a,reason){db.prepare("UPDATE surcharge_proposals SET state='rejected',decision=?,decided_by=? WHERE shipment_id=? AND state IN ('proposed','approved')").run(reason,a.user_id||a.id,id)}
