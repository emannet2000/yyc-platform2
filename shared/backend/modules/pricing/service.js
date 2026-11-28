// Price suggestion for a quote: a simple rate card (distance, truck, load, liftgate, stops), then adjusted
// toward what YYC actually charged for similar delivered jobs once there are enough of them.
// The broker always decides; this only fills in a starting point.
import {db} from '../../db/index.js';
import {ensureShipmentGeo,route,stopsOf} from '../geo/service.js';

// Rate card in dollars. Tune these to YYC's real prices.
export const RATE_CARD={
  base:{'Box truck':140,'Cube van':110,'Flatbed':190,'Refrigerated truck':210},
  perKm:{'Box truck':2.1,'Cube van':1.7,'Flatbed':2.6,'Refrigerated truck':2.8},
  perPallet:12, perTonne:20, liftgate:40, perStop:35, minimum:120,
  targetMargin:0.25          // driver rate = price × (1 − this)
};
const MIN_HISTORY=3;          // past jobs needed before history influences the price

const round5=n=>Math.round(n/5)*5;

export async function suggestPrice(s){
  s=await ensureShipmentGeo(s);
  const stops=stopsOf(s.id);
  let km=s.route_distance_m?s.route_distance_m/1000:null,method='road';
  if(km==null&&s.pickup_lat!=null&&s.dest_lat!=null){
    const r=await route({lat:s.pickup_lat,lng:s.pickup_lng},{lat:s.dest_lat,lng:s.dest_lng},{geometry:false,via:stops});
    km=r.distance_m/1000;method=r.method;
  }
  if(km==null)return {available:false,reason:'The addresses could not be found on the map, so distance is unknown.'};
  const C=RATE_CARD,type=C.base[s.type]?s.type:'Box truck';
  const parts=[
    ['Base ('+type+')',C.base[type]],
    [`${km.toFixed(0)} km × $${C.perKm[type]}`,km*C.perKm[type]],
    [`${s.pallets} pallet(s)`,s.pallets*C.perPallet],
    [`${(s.kg/1000).toFixed(1)} t`,s.kg/1000*C.perTonne]];
  if(s.unloading?.includes('Liftgate'))parts.push(['Liftgate',C.liftgate]);
  if(stops.length)parts.push([`${stops.length} extra stop(s)`,stops.length*C.perStop]);
  const card=Math.max(C.minimum,parts.reduce((n,p)=>n+p[1],0));

  // What YYC charged per km for the same truck type on delivered jobs.
  const hist=db.prepare(`SELECT price_cents,rate_cents,route_distance_m FROM shipments WHERE status='Delivered' AND type=? AND route_distance_m>1000
    AND price_cents>0 AND id!=? ORDER BY arrived_at DESC LIMIT 50`).all(type,s.id);
  let price=card,basis='rate card';
  if(hist.length>=MIN_HISTORY){
    const perKm=hist.map(h=>h.price_cents/100/(h.route_distance_m/1000)).sort((a,b)=>a-b);
    const median=perKm[Math.floor(perKm.length/2)];
    const fromHistory=Math.max(C.minimum,median*km+stops.length*C.perStop);
    const w=Math.min(0.6,hist.length/20);   // trust history more as it grows, up to 60%
    price=card*(1-w)+fromHistory*w;basis=`rate card + ${hist.length} past ${type} jobs`;
  }
  const realMargin=hist.length>=MIN_HISTORY?hist.reduce((n,h)=>n+(h.price_cents-h.rate_cents)/h.price_cents,0)/hist.length:null;
  const margin=realMargin!=null?Math.min(0.4,Math.max(0.15,realMargin)):C.targetMargin;
  price=round5(price);
  return {available:true,price,rate:round5(price*(1-margin)),km:Math.round(km),method,basis,margin:Math.round(margin*100),
    breakdown:parts.map(([label,v])=>({label,amount:Math.round(v)}))};
}
