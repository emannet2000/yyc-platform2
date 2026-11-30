import {api} from '/shared/js/api.js';
import {E,cents} from '/shared/js/ui/badge.js';
import {invTag,day,week,weekPicker} from '/shared/js/money-ui.js';
export async function render(){
  const [all,st]=await Promise.all([api.money.invoices(),api.money.statement(week.get())]);
  const open=all.filter(i=>i.status==='unpaid'),due=open.reduce((n,i)=>n+i.balance,0),overdue=open.filter(i=>i.overdue);
  return `<div class="heading"><div><h1>Invoices.</h1><p>One invoice per delivered job, GST included. Pay by e-Transfer or EFT and quote the invoice number.</p></div>
    <button class="btn small light noprint" onclick="window.__csv('invoices')">Download for Excel</button></div>
  <div class="kpis">
    <div class="card"><small class="muted">BALANCE DUE</small><h2>${cents(due)}</h2><small class="muted">${open.length} unpaid</small></div>
    <div class="card" style="${overdue.length?'border-left:4px solid #b14932':''}"><small class="muted">OVERDUE</small><h2>${cents(overdue.reduce((n,i)=>n+i.balance,0))}</h2><small class="muted">${overdue.length} invoice(s)</small></div>
    <div class="card"><small class="muted">THIS WEEK</small><h2>${cents(st.invoiced)}</h2><small class="muted">${st.invoices.length} deliveries · GST ${cents(st.gst)}</small></div></div>
  <div class="card"><table class="tablewrap"><thead><tr><th>INVOICE</th><th>DELIVERY</th><th>ISSUED</th><th>DUE</th><th>BALANCE</th><th>STATUS</th><th></th></tr></thead><tbody>
  ${all.map(i=>`<tr><td><b>${E(i.number)}</b></td><td>${E(i.shipment_id)}<small>${E(i.customer_ref||'')} ${E(i.po_number||'')}</small><small>${E(i.destination)}</small></td><td>${day(i.issued_at)}</td><td>${day(i.due_at)}</td>
    <td>${cents(i.balance)}<small>Original ${cents(i.total)} · credit ${cents(i.credit)}</small></td><td>${invTag(i)}${i.balance>0?`<button class="tablebtn" onclick="window.__checkout('${i.id}')">Pay online</button>`:''}</td><td><button class="tablebtn" onclick="window.__printInvoice('${i.id}')">View / print</button></td></tr>`).join('')||'<tr><td colspan="7" class="muted">No invoices yet. They appear when a delivery is completed.</td></tr>'}
  </tbody></table></div>
  <div class="card" style="margin-top:16px"><h2>Weekly statement</h2>${weekPicker(st)}
    ${st.invoices.map(i=>`<div class="activity"><b>${E(i.number)}</b> · ${E(i.shipment_id)} · ${cents(i.total)} ${invTag(i)}</div>`).join('')||'<p class="muted" style="margin-top:10px">No deliveries billed this week.</p>'}
    <p style="margin-top:10px">Total <b>${cents(st.invoiced)}</b> · paid ${cents(st.paid)}</p></div>`;
}
