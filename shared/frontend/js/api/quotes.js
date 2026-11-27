import {req} from './client.js';
export const quotes={forShipment:(id)=>req(`/shipments/${id}/quotes`)};
