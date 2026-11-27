import {req} from './client.js';
export const issues={
  reasons:()=>req('/issues/reasons'),
  list:({open}={})=>req('/issues'+(open?'?open=1':'')),
  forShipment:(id)=>req(`/shipments/${id}/issues`),
  report:(id,p)=>req(`/shipments/${id}/issues`,{method:'POST',body:p}),
  resolve:(id,p)=>req(`/issues/${id}/resolve`,{method:'POST',body:p})
};
