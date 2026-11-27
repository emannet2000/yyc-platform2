// Shared money pieces: invoice status tag, week picker, printable invoice, money actions.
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
    <p>Issued ${day(i.issued_at)} · Due ${day(i.due_at)} · Status: <b>${E(i.status.toUpperCase())}</b>${i.paid_at?` (paid ${day(i.paid_at)} by ${E(i.paid_method)})`:''}</p>
    <table><tr><th>Description</th><th class="r">Amount</th></tr>
      <tr><td>Delivery ${E(i.shipment_id)}: ${E(i.goods)}<br><span class="muted">${E(i.pickup)} → ${E(i.destination)} · delivered ${day(i.arrived_at)}${i.recipient?' · received by '+E(i.recipient):''}</span></td><td class="r">${cents(i.subtotal)}</td></tr>
      <tr><td class="r">GST (${Math.round(i.gst_rate*100)}%)</td><td class="r">${cents(i.gst)}</td></tr>
      <tr class="tot"><td class="r">Total</td><td class="r">${cents(i.total)}</td></tr></table>
    <p class="muted" style="margin-top:30px">Pay by e-Transfer or EFT within ${Math.round((Date.parse(i.due_at.replace(' ','T')+'Z')-Date.parse(i.issued_at.replace(' ','T')+'Z'))/864e5)} days. Please quote ${E(i.number)}.</p>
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
  try{await api.money.payInvoice(id,{method:f.get('method'),ref:f.get('ref')});toast('Payment recorded');window.__mount()}catch(err){toast(err.message)}
};
window.__voidInvoice=async id=>{
  if(!confirm('Void this invoice? Use this only if it was issued by mistake.'))return;
  try{await api.money.voidInvoice(id);toast('Invoice voided');window.__mount()}catch(err){toast(err.message)}
};
window.__payDriver=async(ids,e)=>{
  e.preventDefault();const f=new FormData(e.target);
  try{const r=await api.money.payPayouts({ids,method:f.get('method'),ref:f.get('ref')});toast(`${r.paid} payout(s) marked paid`);window.__mount()}catch(err){toast(err.message)}
};
