import {api} from '/shared/js/api.js';
import {E,cents} from '/shared/js/ui/badge.js';
const KEY='yyc.report';
export async function render(){
  const today=new Date().toLocaleDateString('en-CA');
  const f={from:today.slice(0,5)+'01-01',to:today,group:'month',...JSON.parse(sessionStorage.getItem(KEY)||'{}')};
  const r=await api.reports.get(f);
  const pct=v=>v==null?'—':v+'%';
  return `<div class="heading"><div><h1>Reports.</h1><p>Delivered jobs: revenue, driver cost, margin, on-time rate and rating.</p></div></div>
  <form class="card filters noprint" onsubmit="window.__report(event)" style="align-items:end">
    <div><label for="from">From</label><input id="from" name="from" type="date" value="${E(r.from)}"></div>
    <div><label for="to">To</label><input id="to" name="to" type="date" value="${E(r.to)}"></div>
    <div><label for="group">Group by</label><select id="group" name="group">${[['month','Month'],['week','Week'],['store','Store'],['driver','Driver']].map(([v,l])=>`<option value="${v}" ${r.group===v?'selected':''}>${l}</option>`).join('')}</select></div>
    <button class="btn small">Show</button>
    <button type="button" class="btn small light" onclick="window.__reportCsv()">Download for Excel</button>
    <button type="button" class="btn small light" onclick="window.print()">Print</button></form>
  <div class="kpis">
    <div class="card"><small class="muted">DELIVERIES</small><h2>${r.totals.deliveries}</h2></div>
    <div class="card"><small class="muted">REVENUE (BEFORE GST)</small><h2>${cents(r.totals.revenue)}</h2></div>
    <div class="card"><small class="muted">MARGIN</small><h2>${cents(r.totals.margin)}</h2><small class="muted">${pct(r.totals.marginPct)}</small></div>
    <div class="card"><small class="muted">ON TIME</small><h2>${pct(r.totals.onTimePct)}</h2><small class="muted">delivered within the window</small></div></div>
  <div class="card"><table class="tablewrap"><thead><tr><th>${E(r.group.toUpperCase())}</th><th>DELIVERIES</th><th>REVENUE</th><th>DRIVER COST</th><th>MARGIN</th><th>ON TIME</th><th>RATING</th></tr></thead><tbody>
    ${r.rows.map(x=>`<tr><td><b>${E(x.key)}</b></td><td>${x.deliveries}</td><td>${cents(x.revenue)}</td><td>${cents(x.cost)}</td>
      <td><b>${cents(x.margin)}</b> <small class="muted">${pct(x.marginPct)}</small></td><td>${pct(x.onTimePct)}${x.late?` <small class="muted">${x.late} late</small>`:''}</td>
      <td>${x.rating?'★ '+x.rating:'—'}</td></tr>`).join('')||'<tr><td colspan="7" class="muted">No delivered jobs in this period.</td></tr>'}
  </tbody></table></div>`;
}
window.__report=e=>{e.preventDefault();sessionStorage.setItem(KEY,JSON.stringify(Object.fromEntries(new FormData(e.target))));window.__mount()};
window.__reportCsv=async()=>{
  const f=JSON.parse(sessionStorage.getItem(KEY)||'{}');
  const {reqBlob}=await import('/shared/js/api/client.js');
  const blob=await reqBlob('/reports.csv?'+new URLSearchParams(f));
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='yyc-report.csv';a.click();
};
