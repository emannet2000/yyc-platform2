import {api} from '/shared/js/api.js';
import {E,cents} from '/shared/js/ui/badge.js';
import {invTag,day,week,weekPicker,methodSelect} from '/shared/js/money-ui.js';
export async function render(){
  const [invoices,payouts,st,methods]=await Promise.all([api.money.invoices(),api.money.payouts({status:'pending'}),api.money.statement(week.get()),api.money.methods()]);
  const unpaid=invoices.filter(i=>i.status==='unpaid'),overdue=unpaid.filter(i=>i.overdue);
  const byDriver=Object.values(payouts.reduce((m,p)=>{(m[p.driver_id]??={id:p.driver_id,name:p.driver_name,items:[],total:0}).items.push(p);m[p.driver_id].total+=p.amount;return m},{}));
  const payForm=(onsubmit,label)=>`<form class="row wrap noprint" style="gap:6px;margin-top:8px" onsubmit="${onsubmit}">${methodSelect(methods)}
    <input name="ref" placeholder="Reference (optional)" style="width:170px"><button class="btn small">${label}</button></form>`;
  return `<div class="heading"><div><h1>Money.</h1><p>Invoices to stores, payouts to drivers, and the weekly statement.</p></div>
    <div class="row noprint"><button class="btn small light" onclick="window.__csv('invoices')">Invoices CSV</button><button class="btn small light" onclick="window.__csv('payouts')">Payouts CSV</button></div></div>
  <div class="kpis">
    <div class="card"><small class="muted">STORES OWE YYC</small><h2>${cents(unpaid.reduce((n,i)=>n+i.total,0))}</h2><small class="muted">${unpaid.length} unpaid invoices</small></div>
    <div class="card" style="${overdue.length?'border-left:4px solid #b14932':''}"><small class="muted">OVERDUE</small><h2>${cents(overdue.reduce((n,i)=>n+i.total,0))}</h2><small class="muted">${overdue.length} invoice(s)</small></div>
    <div class="card"><small class="muted">YYC OWES DRIVERS</small><h2>${cents(payouts.reduce((n,p)=>n+p.amount,0))}</h2><small class="muted">${payouts.length} job(s)</small></div>
    <div class="card"><small class="muted">MARGIN THIS WEEK</small><h2>${cents(st.margin)}</h2><small class="muted">before GST</small></div></div>
  <div class="grid2">
  <div class="card"><h2>Unpaid invoices (${unpaid.length})</h2><small class="muted">Oldest due first</small>
    ${unpaid.sort((a,b)=>a.due_at.localeCompare(b.due_at)).map(i=>`<div class="activity" style="display:block">
      <div class="row between"><b>${E(i.number)} · ${E(i.store_name)}</b>${invTag(i)}</div>
      <small class="muted">${E(i.shipment_id)} · ${cents(i.total)} · due ${day(i.due_at)}</small>
      ${payForm(`window.__payInvoice('${i.id}',event)`,'Mark paid')}
      <div class="noprint"><button class="textbtn" onclick="window.__printInvoice('${i.id}')">View</button><button class="textbtn" style="color:#b14932" onclick="window.__voidInvoice('${i.id}')">Void</button></div></div>`).join('')||'<p class="muted">Everything is paid.</p>'}</div>
  <div class="card"><h2>Driver payouts owed</h2>
    ${byDriver.map(d=>`<div class="activity" style="display:block"><div class="row between"><b>${E(d.name)}</b><b>${cents(d.total)}</b></div>
      <small class="muted">${d.items.map(p=>`${E(p.shipment_id)} ${cents(p.amount)}`).join(' · ')}</small>
      ${payForm(`window.__payDriver(${E(JSON.stringify(d.items.map(p=>p.id)))},event)`,`Pay ${d.items.length} job(s)`)}</div>`).join('')||'<p class="muted">No payouts owed.</p>'}</div></div>
  <div class="card" style="margin-top:16px"><h2>Weekly statement</h2>${weekPicker(st)}
    <div class="kpis" style="margin-top:14px">
      <div class="card"><small class="muted">INVOICED (INCL. GST)</small><h2>${cents(st.invoiced)}</h2></div>
      <div class="card"><small class="muted">GST COLLECTED</small><h2>${cents(st.gst)}</h2></div>
      <div class="card"><small class="muted">DRIVER PAY</small><h2>${cents(st.earned)}</h2></div>
      <div class="card"><small class="muted">MARGIN</small><h2>${cents(st.margin)}</h2></div></div>
    <div class="grid2"><div><h3>By store</h3>${st.byStore.map(r=>`<div class="activity">${E(r.name)} · ${r.count} · <b>${cents(r.total)}</b></div>`).join('')||'<p class="muted">—</p>'}</div>
      <div><h3>By driver</h3>${st.byDriver.map(r=>`<div class="activity">${E(r.name)} · ${r.count} · <b>${cents(r.total)}</b>
        <button class="textbtn noprint" onclick="window.__openPdf('/money/statement.pdf?week=${E(st.week)}&driver=${encodeURIComponent(r.id)}')">Statement PDF</button></div>`).join('')||'<p class="muted">—</p>'}
        <small class="muted">Drivers are emailed their statement automatically each Monday morning.</small></div></div></div>`;
}
