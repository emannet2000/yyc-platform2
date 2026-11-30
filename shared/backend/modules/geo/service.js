// Addresses → map coordinates (geocoding), road routes, distance and ETA.
// Geocoding: Nominatim (OpenStreetMap). Routing: Valhalla (truck-aware) with OSRM fallback.
// GEO_OFFLINE=1 turns outside calls off: routes become straight lines and ETA uses an average speed.
//
// Valhalla (VALHALLA_URL) is the preferred router — it supports truck costing with height/weight/axle
// constraints, bridge/tunnel avoidance, and hazmat. When VALHALLA_URL is set it is tried first.
// ROUTER_URL (OSRM) is the fallback and the default when no Valhalla URL is configured.
import {db} from '../../db/index.js';

const GEOCODER_URL=process.env.GEOCODER_URL||'https://nominatim.openstreetmap.org/search';
const VALHALLA_URL=process.env.VALHALLA_URL||'';          // e.g. http://localhost:8002  (self-hosted)
const ROUTER_URL=process.env.ROUTER_URL||'https://router.project-osrm.org/route/v1/driving';
const OFFLINE=process.env.GEO_OFFLINE==='1';
const USER_AGENT='yyc-platform/1.0';
const AVG_SPEED_KMH=50;          // used when no road route is available
const ROAD_FACTOR=1.3;           // straight-line distance × this ≈ road distance

import {isPoint} from '../../../domain/geo.js';
export {isPoint} from '../../../domain/geo.js';

/** Distance in metres between two {lat,lng} points, as the crow flies. */
export function haversine(a,b){
  const R=6371e3,rad=x=>x*Math.PI/180;
  const dLat=rad(b.lat-a.lat),dLng=rad(b.lng-a.lng);
  const h=Math.sin(dLat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(h));
}

async function getJson(url,ms=5000,opts={}){
  const res=await fetch(url,{headers:{'User-Agent':USER_AGENT,Accept:'application/json',...(opts.headers||{})},signal:AbortSignal.timeout(ms),...(opts.body?{method:'POST',body:opts.body}:{})});
  if(!res.ok)throw new Error('HTTP '+res.status);
  return res.json();
}

// Nominatim allows about 1 request per second, so lookups from this process wait their turn.
let queue=Promise.resolve();
const throttled=fn=>{const p=queue.then(fn,fn);queue=p.then(()=>new Promise(r=>setTimeout(r,1100)),()=>new Promise(r=>setTimeout(r,1100)));return p};
const inflight=new Map();

async function lookup(q){
  const hit=db.prepare('SELECT * FROM geo_cache WHERE query=?').get(q);
  if(hit)return hit.found?{lat:hit.lat,lng:hit.lng,label:hit.label}:null;
  if(OFFLINE)return null;
  if(inflight.has(q))return inflight.get(q);
  const p=throttled(async()=>{
    // Biased toward the Calgary region, Canada only.
    const url=`${GEOCODER_URL}?format=json&limit=1&countrycodes=ca&viewbox=-115.6,52.2,-112.4,50.2&q=${encodeURIComponent(q)}`;
    const [r]=await getJson(url);
    const out=r?{lat:Number(r.lat),lng:Number(r.lon),label:r.display_name}:null;
    db.prepare('INSERT OR REPLACE INTO geo_cache(query,found,lat,lng,label) VALUES(?,?,?,?,?)')
      .run(q,out?1:0,out?.lat??null,out?.lng??null,out?.label??null);
    return out;
  }).catch(()=>null).finally(()=>inflight.delete(q));  // network errors are not cached, so they are retried later
  inflight.set(q,p);
  return p;
}

/** Find an address. Tries the full text, then simpler versions ("Airdrie · Store 04" → "Airdrie"). */
export async function geocode(address){
  const q=String(address||'').trim().replace(/\s+/g,' ');
  if(!q)return null;
  const tries=[...new Set([q,q.split(/\s[·|–-]\s/)[0],q.split(',').slice(-2).join(',')].map(x=>x.trim()).filter(x=>x.length>2))];
  for(const t of tries){const r=await lookup(t);if(r)return r}
  return null;
}

/**
 * Truck profile options (all optional):
 *   height_m, length_m, width_m, weight_t (gross vehicle weight in metric tonnes),
 *   axle_load_t (per-axle weight in metric tonnes),
 *   hazmat (boolean)
 *
 * When VALHALLA_URL is set, these are forwarded to Valhalla's truck costing model.
 * Without Valhalla, truck constraints are ignored and OSRM car routing is used.
 */
async function routeValhalla(pts,{geometry=true,truck={}}={}){
  const locations=pts.map(p=>({lon:Number(p.lng),lat:Number(p.lat),type:'break'}));
  const costing='truck';
  const costing_options={truck:{
    ...(truck.height_m!=null?{height:Number(truck.height_m)}:{}),
    ...(truck.length_m!=null?{length:Number(truck.length_m)}:{}),
    ...(truck.width_m!=null?{width:Number(truck.width_m)}:{}),
    ...(truck.weight_t!=null?{weight:Number(truck.weight_t)}:{}),
    ...(truck.axle_load_t!=null?{axle_load:Number(truck.axle_load_t)}:{}),
    ...(truck.hazmat?{hazmat:true}:{})
  }};
  const body=JSON.stringify({locations,costing,costing_options,...(geometry?{shape_match:'walk_or_snap'}:{})});
  const url=VALHALLA_URL.replace(/\/$/,'')+'/route';
  const data=await getJson(url,8000,{headers:{'Content-Type':'application/json'},body});
  const leg=data.trip?.legs?.[0];if(!leg)throw new Error('No route returned');
  const summary=data.trip.summary;
  let geo=null;
  if(geometry&&leg.shape){
    // Valhalla encoded polyline (precision 6)
    geo=decodePolyline6(leg.shape);
  }
  return {distance_m:Math.round(summary.length*1000),duration_s:Math.round(summary.time),geometry:geo,method:'road'};
}

async function routeOSRM(pts,{geometry=true}={}){
  const url=`${ROUTER_URL}/${pts.map(p=>`${p.lng},${p.lat}`).join(';')}?overview=${geometry?'simplified':'false'}&geometries=geojson`;
  const r=(await getJson(url,6000)).routes?.[0];
  if(!r)throw new Error('No route returned');
  const geo=geometry?r.geometry.coordinates.map(([lng,lat])=>[+lat.toFixed(5),+lng.toFixed(5)]):null;
  return {distance_m:r.distance,duration_s:r.duration,geometry:geo,method:'road'};
}

/** Valhalla uses precision-6 encoded polyline. */
function decodePolyline6(encoded){
  let index=0,lat=0,lng=0;const coords=[];
  while(index<encoded.length){
    let shift=0,result=0,byte;
    do{byte=encoded.charCodeAt(index++)-63;result|=(byte&0x1f)<<shift;shift+=5}while(byte>=0x20);
    lat+=result&1?~(result>>1):(result>>1);
    shift=0;result=0;
    do{byte=encoded.charCodeAt(index++)-63;result|=(byte&0x1f)<<shift;shift+=5}while(byte>=0x20);
    lng+=result&1?~(result>>1):(result>>1);
    coords.push([+(lat/1e6).toFixed(5),+(lng/1e6).toFixed(5)]);
  }
  return coords;
}

/** Road route from → (via…) → to: {distance_m, duration_s, geometry:[[lat,lng],...], method:'road'|'straight-line'}.
 *  truck: optional {height_m, length_m, width_m, weight_t, axle_load_t, hazmat} — forwarded to Valhalla when configured. */
export async function route(from,to,{geometry=true,via=[],truck={}}={}){
  const pts=[from,...via.filter(isPoint),to];
  const truckKey=Object.keys(truck).length?':'+JSON.stringify(truck):'';
  const key=pts.flatMap(p=>[p.lat,p.lng]).map(n=>Number(n).toFixed(3)).join(',')+(geometry?':g':'')+truckKey;
  const hit=db.prepare('SELECT * FROM route_cache WHERE key=?').get(key);
  if(hit)return {distance_m:hit.distance_m,duration_s:hit.duration_s,geometry:hit.geometry?JSON.parse(hit.geometry):null,method:'road'};
  if(!OFFLINE){
    // Try Valhalla first (truck-aware), fall back to OSRM.
    const routers=[
      ...(VALHALLA_URL?[()=>routeValhalla(pts,{geometry,truck})]:[]),
      ()=>routeOSRM(pts,{geometry})
    ];
    for(const router of routers){
      try{
        const r=await router();
        db.prepare('INSERT OR REPLACE INTO route_cache(key,distance_m,duration_s,geometry) VALUES(?,?,?,?)')
          .run(key,r.distance_m,r.duration_s,r.geometry?JSON.stringify(r.geometry):null);
        return r;
      }catch{/* try next router */}
    }
  }
  // Straight-line estimate when all routers fail or offline.
  let d=0;for(let i=1;i<pts.length;i++)d+=haversine(pts[i-1],pts[i])*ROAD_FACTOR;
  return {distance_m:d,duration_s:d/(AVG_SPEED_KMH/3.6),geometry:geometry?pts.map(p=>[p.lat,p.lng]):null,method:'straight-line'};
}

/** Extra stops of a shipment, in order. */
export const stopsOf=shipmentId=>db.prepare('SELECT * FROM shipment_stops WHERE shipment_id=? ORDER BY seq').all(shipmentId);

const pending=new Map();
/** Make sure a shipment has map coordinates for both addresses and a planned route. Returns the updated row. */
export function ensureShipmentGeo(s){
  const stops=stopsOf(s.id);
  if(s.pickup_lat!=null&&s.dest_lat!=null&&s.route_geometry&&stops.every(x=>x.lat!=null))return Promise.resolve(s);
  const pendingKey=s.id+'|'+s.pickup+'|'+s.destination+'|'+(s.updated_at||'');
  if(pending.has(pendingKey))return pending.get(pendingKey);
  const p=(async()=>{
    const next={...s};
    if(next.pickup_lat==null){const g=await geocode(s.pickup);if(g){next.pickup_lat=g.lat;next.pickup_lng=g.lng}}
    for(const st of stops)if(st.lat==null){
      const g=await geocode(st.address);
      if(g){st.lat=g.lat;st.lng=g.lng;db.prepare('UPDATE shipment_stops SET lat=?,lng=? WHERE id=?').run(g.lat,g.lng,st.id)}
    }
    if(next.dest_lat==null){const g=await geocode(s.destination);if(g){next.dest_lat=g.lat;next.dest_lng=g.lng}}
    if(next.pickup_lat!=null&&next.dest_lat!=null&&!next.route_geometry){
      // Use truck dimensions from fleet profile if available.
      const profile=db.prepare('SELECT * FROM fleet_profiles WHERE driver_id=?').get(s.driver_id||s.offered_to||'');
      const truck=profile?{height_m:profile.height_m??null,length_m:profile.length_m??null,width_m:profile.width_m??null,weight_t:profile.weight_t??null,axle_load_t:profile.axle_load_t??null}:{};
      const r=await route({lat:next.pickup_lat,lng:next.pickup_lng},{lat:next.dest_lat,lng:next.dest_lng},{via:stops,truck});
      if(r.method==='road'){   // only keep real road routes; the straight-line estimate is recomputed each time
        next.route_distance_m=r.distance_m;next.route_duration_s=r.duration_s;next.route_geometry=JSON.stringify(r.geometry);
      }
    }
    db.prepare(`UPDATE shipments SET pickup_lat=?,pickup_lng=?,dest_lat=?,dest_lng=?,route_distance_m=?,route_duration_s=?,route_geometry=?
      WHERE id=? AND pickup=? AND destination=?`).run(next.pickup_lat,next.pickup_lng,next.dest_lat,next.dest_lng,next.route_distance_m,next.route_duration_s,next.route_geometry,s.id,s.pickup,s.destination);
    return next;
  })().catch(()=>s).finally(()=>pending.delete(pendingKey));
  pending.set(pendingKey,p);
  return p;
}
