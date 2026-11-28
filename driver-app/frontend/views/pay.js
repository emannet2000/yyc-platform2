import {api} from '/shared/js/api.js';
import {E,cents} from '/shared/js/ui/badge.js';
import {day,week,weekPicker} from '/shared/js/money-ui.js';
export async function render(){
  const [all,st]=await Promise.all([api.money.payouts(),api.money.statement(week.get())]);
  const pending=all.filter(p=>p.status==='pending');
  const tag=p=>p.status==='paid'?'<span class="tag">Paid</span>':'<span class="tag amber">Owed</span>';
  return `<div class="heading"><div><h1>My pay.</h1><p>What YYC owes you for each delivered job, and what has been paid.</p></div>
    <button class="btn small light noprint" onclick="window.__csv('payouts')">Download for Excel</button></div>
  <div class="kpis">
    <div class="card"><small class="muted">OWED TO YOU</small><h2>${cents(pending.reduce((n,p)=>n+p.amount,0))}</h2><small class="muted">${pending.length} job(s)</small></div>
    <div class="card"><small class="muted">EARNED THIS WEEK</small><h2>${cents(st.earned)}</h2><small class="muted">${st.payouts.length} job(s)</small></div>
    <div class="card"><small class="muted">PAID ALL TIME</small><h2>${cents(all.filter(p=>p.status==='paid').reduce((n,p)=>n+p.amount,0))}</h2></div></div>
  <div class="card"><table class="tablewrap"><thead><tr><th>JOB</th><th>ROUTE</th><th>DELIVERED</th><th>AMOUNT</th><th>STATUS</th><th>PAID</th></tr></thead><tbody>
  ${all.map(p=>`<tr><td><b>${E(p.shipment_id)}</b></td><td>${E(p.pickup)} → ${E(p.destination)}</td><td>${day(p.arrived_at)}</td><td>${cents(p.amount)}</td>
    <td>${tag(p)}</td><td>${p.paid_at?`${day(p.paid_at)} · ${E(p.paid_method)}${p.paid_ref?' · '+E(p.paid_ref):''}`:''}</td></tr>`).join('')||'<tr><td colspan="6" class="muted">No completed jobs yet.</td></tr>'}
  </tbody></table></div>
  <div class="card" style="margin-top:16px"><div class="row between wrap"><h2>Weekly statement</h2>
    <button class="btn small light noprint" onclick="window.__openPdf('/money/statement.pdf?week=${E(st.week)}')">Download PDF</button></div>${weekPicker(st)}
    ${st.payouts.map(p=>`<div class="activity"><b>${E(p.shipment_id)}</b> · ${cents(p.amount)} ${tag(p)}</div>`).join('')||'<p class="muted" style="margin-top:10px">No jobs this week.</p>'}
    <p style="margin-top:10px">Earned <b>${cents(st.earned)}</b> · paid ${cents(st.paidOut)}</p></div>`;
}
