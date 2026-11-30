import {api} from '/shared/js/api.js';
import {req} from '/shared/js/api/client.js';
import {badge,money,E} from '/shared/js/ui/badge.js';
import {mapBox} from '/shared/js/ui/map.js';

const ts=t=>t?Date.parse(t.replace(' ','T')+(/Z|\+/.test(t)?'':'Z')):NaN;
function age(t){
  const m=Math.max(0,Math.round((Date.now()-ts(t))/6e4));
  return m<60?`${m} min`:m<1440?`${Math.floor(m/60)} h ${m%60} min`:`${Math.floor(m/1440)} d`;
}
const kpi=(label,value,sub='',warn=false)=>`<div class="card" style="${warn?'border-left:4px solid #c9a24a':''}">
  <small class="muted">${label}</small><h2 style="margin:6px 0 2px">${value}</h2><small class="muted">${sub}</small></div>`;

const PRIORITY_COLOR={critical:'#b14932',high:'#c9a24a',medium:'#1d3f68',low:'#555'};
const PRIORITY_LABEL={critical:'🔴 Critical',high:'🟡 High',medium:'🔵 Medium',low:'⚪ Low'};
const CAT_ICON={alert:'⚠️',issue:'🔧',invoice:'💰',shipment:'📦',driver:'🚛'};

function attentionCard(item){
  const color=PRIORITY_COLOR[item.priority]||'#555';
  const label=PRIORITY_LABEL[item.priority]||item.priority||'';
  const icon=CAT_ICON[item.category]||'•';
  let action='';
  if(item.shipmentId)action=`<button class="textbtn" onclick="window.__open('${item.shipmentId}')">Open →</button>`;
  else if(item.category==='driver')action=`<button class="textbtn" onclick="window.__nav('approvals')">Review →</button>`;
  else if(item.category==='invoice')action=`<button class="textbtn" onclick="window.__nav('money')">View →</button>`;
  return `<div class="activity" style="border-left:3px solid ${color};padding-left:10px">
    <div class="row between"><b>${icon} ${E(item.title)}</b><span style="color:${color};font-size:12px">${label}</span></div>
    ${item.body?`<small class="muted">${E(item.body)}</small>`:''}
    ${item.reason?`<small style="color:${color}">${E(item.reason)}</small>`:''}
    ${action?`<div style="margin-top:4px">${action}</div>`:''}
  </div>`;
}

export async function render(){
  const [jobs,drivers]=await Promise.all([api.shipments.list(),api.drivers.list()]);
  const needQuote=jobs.filter(s=>s.status==='Awaiting quote');
  const needDriver=jobs.filter(s=>s.status==='Ready to assign');
  const moving=jobs.filter(s=>['Offered','Assigned','In transit','Delivery failed','Returning'].includes(s.status));
  const weekAgo=Date.now()-7*864e5;
  const week=jobs.filter(s=>s.status==='Delivered'&&ts(s.arrived_at||s.updated_at)>=weekAgo);
  const revenue=week.reduce((n,s)=>n+(s.price||0),0),margin=week.reduce((n,s)=>n+((s.price||0)-(s.rate||0)),0);
  const pending=[...needQuote,...needDriver].sort((a,b)=>ts(a.created_at)-ts(b.created_at));
  const oldest=pending[0];
  const slow=oldest&&(Date.now()-ts(oldest.created_at))>2*36e5;
  const awaitingApproval=drivers.filter(d=>!d.approved).length;

  // Load AI attention list in background — renders placeholder, fills in async
  const attentionId='dispatch-attention-'+Date.now();

  setTimeout(async()=>{
    const el=document.getElementById(attentionId);if(!el)return;
    try{
      const r=await req('/ai/attention');
      const items=r?.items||[];
      if(!items.length){el.innerHTML='<p class="muted">All clear — nothing urgent right now.</p>';return}
      el.innerHTML=items.map(attentionCard).join('');
      if(r.unavailable)el.innerHTML+='<small class="muted">AI ranking unavailable — showing unranked items.</small>';
    }catch{el.innerHTML='<small class="muted">Could not load attention items.</small>'}
  },0);

  return `<div class="heading"><div><h1>Every truck. Every delivery.</h1><p>What needs you now, and how the week is going.</p></div></div>
  <div class="kpis">
    ${kpi('NEEDS A QUOTE',needQuote.length,oldest?`Oldest waiting ${age(oldest.created_at)}`:'All quoted',slow)}
    ${kpi('NEEDS A DRIVER',needDriver.length,needDriver.length?'Accepted, not dispatched':'All dispatched',needDriver.length>0)}
    ${kpi('ON THE MOVE',moving.length,'Offered, assigned or in transit')}
    ${kpi('REVENUE · 7 DAYS',money(revenue),`${week.length} deliveries`)}
    ${kpi('MARGIN · 7 DAYS',money(margin),revenue?Math.round(margin/revenue*100)+'% of revenue':'—')}
  </div>
  <div class="card" style="margin-bottom:16px">
    <div class="row between" style="margin-bottom:8px">
      <h2 style="margin:0">Needs your attention</h2>
      <small class="muted">AI-ranked by urgency</small>
    </div>
    <div id="${attentionId}"><span class="muted">Analysing…</span></div>
  </div>
  <div class="card" style="margin-bottom:16px"><h2>Live map</h2><small class="muted">Every truck's last position. Click a truck to open its delivery.</small>
    ${mapBox({fleet:true,height:380})}</div>
  <div class="grid2"><div class="card"><h2>Waiting on YYC (${pending.length})</h2><small class="muted">Oldest first</small>
    ${pending.map(s=>`<div class="activity"><b>${E(s.id)}</b> · ${E(s.customer)} → ${E(s.destination)} ${badge(s.status)}
      <small class="muted">${age(s.created_at)}</small>
      <button class="textbtn" onclick="window.__open('${s.id}')">${s.status==='Awaiting quote'?'Quote':'Dispatch'} →</button></div>`).join('')||'<p class="muted">All clear.</p>'}</div>
  <div class="card"><h2>Fleet (${drivers.length})</h2>
    ${awaitingApproval?`<p><span class="tag amber">${awaitingApproval} awaiting approval</span> <button class="textbtn" onclick="window.__nav('approvals')">Review →</button></p>`:''}
    ${drivers.map(d=>`<div class="activity"><b>${E(d.name)}</b>${d.score?.count?` <span class="tag amber">★ ${d.score.avg}</span>`:''} · ${E(d.truck||'')}<br><small>${d.approved?'Approved':'Pending'} · ${E(d.type||'')} · ${d.kg||0} kg · ${d.pallets||0} pallets${d.liftgate?' · liftgate':''}</small></div>`).join('')}</div></div>`;
}
