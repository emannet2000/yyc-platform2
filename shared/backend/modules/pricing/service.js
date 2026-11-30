// Price suggestion for a quote: a simple rate card (distance, truck, load, liftgate, stops), then adjusted
// toward what YYC actually charged for similar delivered jobs once there are enough of them.
// The broker always decides; this only fills in a starting point.
import {agreementPrice} from '../agreements/service.js';
import {db} from '../../db/index.js';
import {ensureShipmentGeo,route,stopsOf} from '../geo/service.js';

import {RATE_CARD,calculatePrice} from './policy.js';
export {RATE_CARD} from './policy.js';

export async function suggestPrice(s){
  s=await ensureShipmentGeo(s);
  const stops=stopsOf(s.id);
  let km=s.route_distance_m?s.route_distance_m/1000:null,method='road';
  if(km==null&&s.pickup_lat!=null&&s.dest_lat!=null){
    const r=await route({lat:s.pickup_lat,lng:s.pickup_lng},{lat:s.dest_lat,lng:s.dest_lng},{geometry:false,via:stops});
    km=r.distance_m/1000;method=r.method;
  }
  if(km==null){const fixed=agreementPrice(s,null,stops.length);if(fixed)return {...fixed,method:'zone'}}
  if(km==null)return {available:false,reason:'The addresses could not be found on the map, so distance is unknown.'};
  const agreed=agreementPrice(s,km,stops.length);if(agreed)return {...agreed,method};
  // What YYC charged per km for the same truck type on delivered jobs.
  const hist=db.prepare(`SELECT price_cents,rate_cents,route_distance_m FROM shipments WHERE status='Delivered' AND type=? AND route_distance_m>1000
    AND price_cents>0 AND id!=? ORDER BY arrived_at DESC LIMIT 50`).all(RATE_CARD.base[s.type]?s.type:'Box truck',s.id);
  return calculatePrice(s,{km,method,stopCount:stops.length,history:hist});
}
