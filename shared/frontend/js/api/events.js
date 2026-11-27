import {req} from './client.js';
export const events={forShipment:(id)=>req(`/shipments/${id}/events`)};
