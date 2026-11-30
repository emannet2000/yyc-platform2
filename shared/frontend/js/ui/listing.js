// Personal saved delivery searches, date filters, paging, and role-aware CSV exports.
import {api} from '../api.js';
import {req,reqBlob} from '../api/client.js';
import {session} from '../session.js';
import {toast} from './toast.js';
import {E} from './badge.js';
const KEY=page=>'yyc.list.'+(session.state.actor?.user_id||session.state.actor?.id||'guest')+'.'+page;
const PAGE_SIZE=25;
const get=page=>{let value={};try{value=JSON.parse(sessionStorage.getItem(KEY(page))||'{}')}catch{}return {q:'',status:'',from:'',to:'',limit:PAGE_SIZE,...value}};
const put=(page,s)=>sessionStorage.setItem(KEY(page),JSON.stringify(s));
const fields=s=>({q:s.q,status:s.status,from:s.from,to:s.to});
const loaded=new Map();
export async function loadList(page){
 const s=get(page);s.limit=Math.min(10000,Math.max(PAGE_SIZE,Math.trunc(Number(s.limit)||PAGE_SIZE)));const [result,views]=await Promise.all([api.shipments.search({...fields(s),limit:s.limit}),req('/delivery-views').catch(()=>[])]);let offset=result.items.length;const seen=new Set(result.items.map(s=>s.id));while(result.items.length<Math.min(s.limit,result.total)&&offset<result.total){const next=await api.shipments.search({...fields(s),limit:Math.min(200,s.limit-result.items.length),offset});if(!next.items.length)break;offset+=next.items.length;for(const item of next.items)if(!seen.has(item.id)){seen.add(item.id);result.items.push(item)}}loaded.set(page,views);return {...result,state:{...s,views}};
}
const STATUS=[['','All'],['open','Open'],['Awaiting quote','Awaiting quote'],['Quote ready','Quote ready'],['Ready to assign','Ready to assign'],['Offered','Offered'],['Assigned','Assigned'],['In transit','In transit'],['Delivery failed','Delivery failed'],['Returning','Returning'],['Returned','Returned'],['Delivered','Delivered'],['Cancelled','Cancelled']];
export function filters(page,state,statuses=STATUS.map(x=>x[0])){
 return `<form class="filters" onsubmit="window.__listSearch('${page}',event)">
 <input name="q" type="search" value="${E(state.q)}" placeholder="Search delivery, reference, address or goods" aria-label="Search">
 <select name="status" onchange="this.form.requestSubmit()" aria-label="Status">${STATUS.filter(([v])=>statuses.includes(v)).map(([v,l])=>`<option value="${E(v)}" ${state.status===v?'selected':''}>${E(l)}</option>`).join('')}</select>
 <label>Service date from<input name="from" type="date" value="${E(state.from||'')}"></label><label>To<input name="to" type="date" value="${E(state.to||'')}"></label>
 <button class="btn small light">Search</button><button type="button" class="textbtn" onclick="window.__listReset('${page}')">Clear</button><button type="button" class="textbtn" onclick="window.__listCsv('${page}')">Export filtered CSV</button></form>
 <div class="row wrap" style="gap:8px;margin-bottom:12px"><select aria-label="Saved delivery view" onchange="window.__applyListView('${page}',this.value)"><option value="">Saved views…</option>${(state.views||[]).map(v=>`<option value="${E(v.id)}">${E(v.name)}</option>`).join('')}</select>
 <form class="row" onsubmit="window.__saveListView('${page}',event)"><input name="name" maxlength="80" required placeholder="Name this search" aria-label="Saved search name"><button class="btn small light">Save current filters</button></form>
 <details><summary>Manage saved views</summary>${(state.views||[]).map(v=>`<button class="textbtn" onclick="window.__deleteListView('${page}','${v.id}')">Delete ${E(v.name)}</button>`).join('')||'<span class="muted">No saved views.</span>'}</details></div>`;
}
export function more(page,{items,total}){return `<div class="row between" style="margin-top:12px"><small class="muted">Showing ${items.length} of ${total}</small>${items.length<total&&items.length<10000?`<button class="btn small light" onclick="window.__listMore('${page}')">Show more</button>`:''}</div>`}
window.__listSearch=(page,e)=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.target));put(page,{...f,limit:PAGE_SIZE});window.__mount()};
window.__listReset=page=>{put(page,{});window.__mount()};
window.__listMore=page=>{const s=get(page);put(page,{...s,limit:s.limit+PAGE_SIZE});window.__mount()};
window.__applyListView=(page,id)=>{const v=(loaded.get(page)||[]).find(v=>v.id===id);if(v){put(page,{...v.filters,limit:PAGE_SIZE});window.__mount()}};
window.__saveListView=async(page,e)=>{e.preventDefault();const button=e.submitter||e.target.querySelector('button');button.disabled=true;try{await req('/delivery-views',{method:'POST',body:{name:new FormData(e.target).get('name'),filters:fields(get(page))}});await window.__mount()}catch(err){toast(err.message)}finally{button.disabled=false}};
window.__deleteListView=async(page,id)=>{try{await req('/delivery-views/'+id+'/delete',{method:'POST'});await window.__mount()}catch(e){toast(e.message)}};
window.__listCsv=async page=>{try{const blob=await reqBlob('/shipments.csv?'+new URLSearchParams(fields(get(page))));const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='deliveries-'+new Date().toISOString().slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000)}catch(e){toast(e.message)}};
