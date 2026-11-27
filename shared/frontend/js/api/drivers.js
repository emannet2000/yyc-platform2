import {req} from './client.js';
export const drivers={
  list:(shipmentId)=>req('/drivers'+(shipmentId?'?shipment='+encodeURIComponent(shipmentId):'')),
  approve:(id)=>req(`/drivers/${id}/approve`,{method:'POST'})
};
