import {req,reqBlob} from './client.js';
export const photos={
  forShipment:(id)=>req(`/shipments/${id}/photos`),
  add:(id,photo)=>req(`/shipments/${id}/photos`,{method:'POST',body:photo}),
  blob:(photoId)=>reqBlob('/photos/'+photoId)
};
