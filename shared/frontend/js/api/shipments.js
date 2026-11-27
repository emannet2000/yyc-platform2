import {req} from './client.js';
export const shipments={
  list:()=>req('/shipments'),
  get:(id)=>req('/shipments/'+id),
  create:(p)=>req('/shipments',{method:'POST',body:p}),
  action:(id,action,p={})=>req(`/shipments/${id}/${action}`,{method:'POST',body:p})
};
