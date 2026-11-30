// Shared money pieces: invoice status tag, week picker, printable invoice, money actions.
import {req} from './api/client.js';
import {api} from './api.js';
import {toast} from './ui/toast.js';
import {E,cents} from './ui/badge.js';

const day=t=>t?new Date(t.replace(' ','T')+(/Z/.test(t)?'':'Z')).toLocaleDateString('en-CA',{dateStyle:'medium'}):'';
export {day};
export const invTag=i=>i.status==='paid'?'<span class="tag">Paid</span>':i.status==='void'?'<span class="tag gray">Void</span>'
  :i.overdue?'<span class="tag" style="background:#fbe5df;color:#b14932">Overdue</span>':'<span class="tag amber">Unpaid</span>';

/** Selected statement week (any date in it), kept while the person browses. */
export const week={get:()=>sessionStorage.getItem('yyc.week')||'',set:v=>sessionStorage.setItem('yyc.week',v)};
export const weekPicker=s=>`<div class="row wrap noprint" style="gap:8px">
  <button class="btn small light" onclick="window.__week(-7)">← Previous week</button>
  <b>${E(s.week)} – ${E(s.weekEnd)}</b>
  <button class="btn small light" onclick="window.__week(7)">Next week →</button>
  <button class="btn small light" onclick="window.print()">Print statement</button></div>`;
window.__week=d=>{
  const base=week.get()||new Date().toLocaleDateString('en-CA');
  week.set(new Date(Date.parse(base+'T12:00:00Z')+d*864e5).toISOString().slice(0,10));
  window.__mount();
};

export const methodSelect=methods=>`<select name="method" required style="width:auto">${methods.map(m=>`<option>${E(m)}</option>`).join('')}</select>`;

/** Open a printable invoice in a new tab (the browser's print dialog can save it as PDF). */
window.__printInvoice=async id=>{
  const w=window.open('','_blank');
  try{
    const i=await api.money.invoice(id);
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${E(i.number)}</title>
    <style>body{font:14px system-ui,sans-serif;color:#14263f;max-width:720px;margin:40px auto;padding:0 20px}
    h1{font-size:28px;margin:0}table{width:100%;border-collapse:collapse;margin-top:24px}td,th{padding:10px;border-bottom:1px solid #dde3ea;text-align:left}
    .r{text-align:right}.muted{color:#6b7a8c}.tot td{font-weight:700;font-size:16px}.top{display:flex;justify-content:space-between}</style></head><body>
    <div class="top"><div><h1>Invoice</h1><p class="muted">${E(i.number)}</p></div>
      <div style="text-align:right"><b>YYC Brokers</b><br><span class="muted">Calgary, Alberta</span></div></div>
    <p><b>Bill to:</b> ${E(i.store_name)}<br>${E(i.store_address||'')}<br>${E(i.store_email)}</p>
    <p>Reference: ${E(i.customer_ref||'—')} · Purchase order: ${E(i.po_number||'—')}</p><p>Issued ${day(i.issued_at)} · Due ${day(i.due_at)} · Status: <b>${E(i.status.toUpperCase())}</b>${i.paid_at?` (paid ${day(i.paid_at)} by ${E(i.paid_method)})`:''}</p>
    <table><tr><th>Description</th><th class="r">Amount</th></tr>
      <tr><td>Delivery ${E(i.shipment_id)}: ${E(i.goods)}<br><span class="muted">${E(i.pickup)} → ${E(i.destination)} · delivered ${day(i.arrived_at)}${i.recipient?' · received by '+E(i.recipient):''}</span></td><td class="r">${cents((i.original_subtotal_cents??i.subtotal_cents)/100)}</td></tr>
      <tr><td class="r">GST (${Math.round(i.gst_rate*100)}%)</td><td class="r">${cents((i.original_gst_cents??i.gst_cents)/100)}</td></tr>
      <tr class="tot"><td class="r">Original total</td><td class="r">${cents((i.original_total_cents??i.total_cents)/100)}</td></tr>${(i.debits||[]).map(d=>`<tr><td>Debit note ${E(d.number)} (including GST)</td><td class="r">${cents((d.subtotal_cents+d.gst_cents)/100)}</td></tr>`).join('')}<tr><td>Credits</td><td class="r">${cents(i.credit)}</td></tr><tr><td>Net payments</td><td class="r">${cents(i.paid)}</td></tr><tr class="tot"><td>Balance</td><td class="r">${cents(i.balance)}</td></tr></table>
    <p class="muted" style="margin-top:30px">${i.due_at&&i.issued_at?`Pay by e-Transfer or EFT within ${Math.round((Date.parse(i.due_at.replace(' ','T')+'Z')-Date.parse(i.issued_at.replace(' ','T')+'Z'))/864e5)} days. `:''}Please quote ${E(i.number)}.</p>
    <script>setTimeout(()=>print(),300)<\/script></body></html>`);
    w.document.close();
  }catch(e){w.close();toast(e.message)}
};

/** Download a spreadsheet (CSV opens in Excel). */
window.__csv=async(kind,status)=>{
  try{
    const blob=await api.money.csv(kind,{status});
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${kind}-${new Date().toISOString().slice(0,10)}.csv`;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  }catch(e){toast(e.message)}
};

window.__payInvoice=async(id,e)=>{
  e.preventDefault();const f=new FormData(e.target);
  try{await api.money.payInvoice(id,{method:f.get('method'),ref:f.get('ref'),...(f.get('amount')?{amountCents:Math.round(Number(f.get('amount'))*100)}:{})});toast('Payment recorded');window.__mount()}catch(err){toast(err.message)}
};
window.__voidInvoice=async id=>{
  if(!confirm('Void this invoice? Use this only if it was issued by mistake.'))return;
  const reason=prompt('Reason for voiding:');if(!reason)return;
  const choice=prompt('Driver payout: enter keep or void-unpaid','keep');if(!['keep','void-unpaid'].includes(choice))return;
  try{await api.money.voidInvoice(id,{reason,payoutDisposition:choice});toast('Invoice voided');window.__mount()}catch(err){toast(err.message)}
};
window.__payDriver=async(ids,e)=>{
  e.preventDefault();const f=new FormData(e.target);
  try{const r=await api.money.payPayouts({ids,method:f.get('method'),ref:f.get('ref')});toast(`${r.paid} payout(s) marked paid`);window.__mount()}catch(err){toast(err.message)}
};

window.__invoiceCorrection=async(id,e)=>{
 e.preventDefault();const button=e.submitter||e.target.querySelector('button');if(button)button.disabled=true;
 const f=Object.fromEntries(new FormData(e.target));
 try{await req(`/invoices/${id}/entries`,{method:'POST',body:{...f,amountCents:Math.round(Number(f.amount)*100)}});toast('Correction recorded');await window.__mount()}catch(err){toast(err.message)}finally{if(button)button.disabled=false}
};
window.__reverseEntry=async(id,entryId)=>{
 const reason=prompt('Why should this entry be reversed?');if(!reason)return;
 try{await req(`/invoices/${id}/entries`,{method:'POST',body:{kind:'reversal',entryId,reason}});toast('Entry reversed');window.__mount()}catch(err){toast(err.message)}
};
window.__reversePayout=async id=>{
 const reason=prompt('Reason to reverse this payment record (this does not move bank funds):');if(!reason)return;
 try{await req(`/payouts/${id}/reverse`,{method:'POST',body:{reason}});toast('Payout reopened');window.__mount()}catch(err){toast(err.message)}
};
