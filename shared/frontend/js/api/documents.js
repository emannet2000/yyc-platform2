import {req,reqBlob} from './client.js';
export const documents={
  mine:()=>req('/documents'),
  upload:(p)=>req('/documents',{method:'POST',body:p}),
  forDriver:(id)=>req(`/drivers/${id}/documents`),
  verify:(id)=>req(`/documents/${id}/verify`,{method:'POST'}),
  file:(id)=>reqBlob(`/documents/${id}/file`)
};
export const pricing={suggest:(id)=>req(`/shipments/${id}/price-suggestion`)};
export const stops={complete:(id,stopId,p)=>req(`/shipments/${id}/stops/${stopId}/complete`,{method:'POST',body:p})};
