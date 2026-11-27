import {req} from './client.js';
const qs=o=>{const p=new URLSearchParams(Object.entries(o||{}).filter(([,v])=>v!==''&&v!=null));return p.toString()?'?'+p:''};
export const shipments={
  list:()=>req('/shipments'),
  /** {q,status,from,to,limit,offset} → {items,total} */
  search:(f)=>req('/shipments/search'+qs(f)),
  get:(id)=>req('/shipments/'+id),
  create:(p)=>req('/shipments',{method:'POST',body:p}),
  action:(id,action,p={})=>req(`/shipments/${id}/${action}`,{method:'POST',body:p}),
  rate:(id,p)=>req(`/shipments/${id}/rating`,{method:'POST',body:p})
};
export const templates={
  list:()=>req('/templates'),
  save:(p)=>req('/templates',{method:'POST',body:p}),
  update:(id,p)=>req('/templates/'+id,{method:'PATCH',body:p}),
  remove:(id)=>req('/templates/'+id,{method:'DELETE'}),
  book:(id,p)=>req(`/templates/${id}/book`,{method:'POST',body:p})
};
export const availability={
  get:()=>req('/drivers/me/availability'),
  set:(p)=>req('/drivers/me/availability',{method:'PUT',body:p}),
  score:()=>req('/drivers/me/score')
};
export const reports={get:(f)=>req('/reports'+qs(f))};
