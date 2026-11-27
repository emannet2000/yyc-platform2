import {req} from './client.js';
/** api.tracking(id): addresses, route, driver position and ETA for one shipment. */
export const tracking=(id)=>req('/tracking/'+id);
tracking.fleet=()=>req('/tracking/fleet');                                        // broker app
tracking.report=(p)=>req('/tracking/position',{method:'POST',body:p});           // driver app
export const demo={
  advance:(shipmentId)=>req('/demo/advance',{method:'POST',body:{shipmentId}})   // broker app
};
