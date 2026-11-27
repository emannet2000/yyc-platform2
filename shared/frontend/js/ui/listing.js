// Search box, status filter and "Show more" for long delivery lists. State is kept per page while browsing.
import {api} from '../api.js';
import {E} from './badge.js';

const KEY=page=>'yyc.list.'+page;
const PAGE_SIZE=25;
const get=page=>({q:'',status:'',limit:PAGE_SIZE,...JSON.parse(sessionStorage.getItem(KEY(page))||'{}')});
const put=(page,s)=>sessionStorage.setItem(KEY(page),JSON.stringify(s));

/** Load one page of results for this list. */
export async function loadList(page){
  const s=get(page);
  return {...await api.shipments.search({q:s.q,status:s.status,limit:s.limit}),state:s};
}

const STATUS=[['','All'],['open','Open'],['Awaiting quote','Awaiting quote'],['Quote ready','Quote ready'],['Ready to assign','Ready to assign'],
  ['Offered','Offered'],['Assigned','Assigned'],['In transit','In transit'],['Delivered','Delivered'],['Cancelled','Cancelled']];
export function filters(page,state,statuses=STATUS.map(x=>x[0])){
  return `<form class="filters" onsubmit="window.__listSearch('${page}',event)">
    <input name="q" type="search" value="${E(state.q)}" placeholder="Search YYC number, address, goods, store or driver" aria-label="Search">
    <select name="status" onchange="this.form.requestSubmit()" aria-label="Status">${STATUS.filter(([v])=>statuses.includes(v)).map(([v,l])=>`<option value="${E(v)}" ${state.status===v?'selected':''}>${E(l)}</option>`).join('')}</select>
    <button class="btn small light">Search</button>${state.q||state.status?`<button type="button" class="textbtn" onclick="window.__listReset('${page}')">Clear</button>`:''}</form>`;
}
export function more(page,{items,total}){
  return `<div class="row between" style="margin-top:12px"><small class="muted">Showing ${items.length} of ${total}</small>
    ${items.length<total?`<button class="btn small light" onclick="window.__listMore('${page}')">Show more</button>`:''}</div>`;
}
window.__listSearch=(page,e)=>{e.preventDefault();const f=new FormData(e.target);put(page,{...get(page),q:f.get('q'),status:f.get('status'),limit:PAGE_SIZE});window.__mount()};
window.__listReset=page=>{put(page,{});window.__mount()};
window.__listMore=page=>{const s=get(page);put(page,{...s,limit:s.limit+PAGE_SIZE});window.__mount()};
