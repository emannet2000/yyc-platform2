// Maps (Leaflet + OpenStreetMap). A view only writes mapBox({...}); the map builds itself when it appears on the page.
//   mapBox({shipment:'YYC-1042'})   addresses, planned route, live driver position, trail and ETA
//   mapBox({fleet:true})            every truck (broker)
//   mapBox({picker:true})           booking form: shows the typed addresses and lets the store drag the pins
import {api} from '../api.js';
import * as live from '../live.js';
import {E} from './badge.js';

// Tile provider. The server's /api/map-config supplies TILE_URL / TILE_ATTRIBUTION / TILE_MAX_ZOOM
// from .env; these are the fallbacks. OpenStreetMap's volunteer tiles are for light use only and
// block apps that don't send a referer, so set TILE_URL to a paid or self-hosted provider in production.
const TILES='https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const CALGARY=[51.0447,-114.0719];
let leaflet=null;
const loadLeaflet=()=>leaflet??=import('/shared/vendor/leaflet/leaflet-src.esm.js');
let tileConfig=null;
async function loadTileConfig(){
  if(tileConfig)return tileConfig;
  try{
    const r=await fetch('/api/map-config',{headers:{accept:'application/json'}});
    tileConfig=r.ok?await r.json():{};
  }catch{tileConfig={}}
  return tileConfig;
}

export function mapBox(opts){
  return `<div class="mapwrap"><div class="map" style="height:${opts.height||280}px" data-map="${E(JSON.stringify(opts))}"></div>
    <div class="mapinfo muted">Loading map…</div></div>`;
}

const km=m=>m>=1000?(m/1000).toFixed(m<10000?1:0)+' km':Math.round(m)+' m';
const mins=s=>{const m=Math.max(1,Math.round(s/60));return m<60?`${m} min`:`${Math.floor(m/60)} h ${m%60} min`};
const clock=t=>new Date(t).toLocaleTimeString('en-CA',{hour:'numeric',minute:'2-digit'});
const ago=s=>s<60?'just now':s<3600?`${Math.round(s/60)} min ago`:`${Math.round(s/3600)} h ago`;
const utc=t=>Date.parse(t.replace(' ','T')+(/Z|\+/.test(t)?'':'Z'));

function pin(L,cls,html,title){
  return L.divIcon({className:'pin '+cls,html,iconSize:[28,28],iconAnchor:[14,14],popupAnchor:[0,-14],tooltipAnchor:[0,-14]});
}
const truckIcon=(L,fresh)=>pin(L,'pin-truck'+(fresh?'':' stale'),'🚚');

/** Build every map placeholder under `root` that isn't built yet. */
async function hydrate(el){
  el.dataset.ready='1';
  const opts=JSON.parse(el.dataset.map);
  const info=el.parentNode.querySelector('.mapinfo');
  let L;
  try{L=await loadLeaflet()}catch{info.textContent='Map could not be loaded.';return}
  const tc=await loadTileConfig();
  const map=L.map(el,{scrollWheelZoom:false,zoomControl:true}).setView(CALGARY,10);
  L.tileLayer(tc.tiles||TILES,{maxZoom:tc.maxZoom||19,attribution:tc.attribution||ATTRIBUTION}).addTo(map);
  setTimeout(()=>{if(el.isConnected)map.invalidateSize()},50);
  const cleanups=[];
  // When the page or drawer is re-rendered the element goes away: stop listening and free the map.
  let dead=false;
  const alive=()=>{if(el.isConnected)return true;if(!dead){dead=true;cleanups.forEach(f=>f());map.remove()}return false};
  built.add(alive);
  const every=(ms,fn)=>{const t=setInterval(()=>alive()&&fn(),ms);cleanups.push(()=>clearInterval(t))};
  if(opts.shipment)return shipmentMap(L,map,el,info,opts,cleanups,alive,every);
  if(opts.fleet)return fleetMap(L,map,info,cleanups,alive,every);
  if(opts.picker)return pickerMap(L,map,el,info);
}

function shipmentMap(L,map,el,info,opts,cleanups,alive,every){
  const layers=L.layerGroup().addTo(map);
  let data=null,fitted=false,loading=false;

  function infoText(){
    const t=data;if(!t)return '';
    if(!t.pickup&&!t.destination)return 'These addresses could not be found on the map.';
    const parts=[];
    if(t.eta){
      parts.push(`<b>${t.eta.stale?'Last known ETA':'ETA'} ${clock(t.eta.arrive_at)}</b> at ${t.eta.to==='pickup'?'pickup':'destination'}
        · ${km(t.eta.distance_m)} · ${mins(t.eta.duration_s)} left${t.eta.method==='road'?'':' (estimate)'}`);
    }else if(t.plan&&!['Delivered','Cancelled'].includes(t.status)){
      parts.push(`Route ${km(t.plan.distance_m)} · about ${mins(t.plan.duration_s)} drive${t.plan.method==='road'?'':' (straight-line estimate)'}`);
    }
    if(t.eta?.next)parts.unshift(`<b>Next stop ${t.eta.next.seq}</b> ${E(t.eta.next.address)} · ${mins(t.eta.next.duration_s)} (${clock(t.eta.next.arrive_at)})`);
    if(t.position){
      const age=Math.round((Date.now()-utc(t.position.recorded_at))/1000);
      parts.push(`Driver location ${ago(age)}${age>120?' · <b style="color:#b14932">signal lost</b>':''}${t.position.simulated?' · demo':''}`);
    }else if(['Assigned','In transit'].includes(t.status))parts.push("Waiting for the driver's phone to share location");
    if(t.status==='Delivered'&&t.trail.length)parts.push('Delivered · grey line shows the path driven');
    if(opts.navigate){
      const next=(t.stops||[]).find(x=>!x.done&&x.lat!=null);
      const to=t.status==='Assigned'?t.pickup:next||t.destination;
      if(to)parts.push(`<a href="https://www.google.com/maps/dir/?api=1&destination=${to.lat},${to.lng}" target="_blank" rel="noopener">Navigate →</a>`);
    }
    return parts.join(' · ');
  }

  function draw(){
    layers.clearLayers();
    const t=data,bounds=[];
    if(t.plan?.geometry)L.polyline(t.plan.geometry,{color:'#2c527e',weight:4,opacity:.35,dashArray:t.plan.method==='road'?null:'6 8'}).addTo(layers);
    if(t.trail.length>1)L.polyline(t.trail,{color:t.status==='Delivered'?'#7a879b':'#397156',weight:4}).addTo(layers);
    if(t.eta?.remaining)L.polyline(t.eta.remaining,{color:'#c8a56b',weight:5,opacity:.9}).addTo(layers);
    if(t.pickup){L.marker([t.pickup.lat,t.pickup.lng],{icon:pin(L,'pin-p','P')}).bindTooltip('Pickup: '+E(t.pickup.label)).addTo(layers);bounds.push([t.pickup.lat,t.pickup.lng])}
    for(const st of t.stops||[])if(st.lat!=null){
      L.marker([st.lat,st.lng],{icon:pin(L,st.done?'pin-stop done':'pin-stop',String(st.seq))}).bindTooltip(`Stop ${st.seq}: ${E(st.address)}${st.done?' (done)':''}`).addTo(layers);
      bounds.push([st.lat,st.lng]);
    }
    if(t.destination){L.marker([t.destination.lat,t.destination.lng],{icon:pin(L,'pin-d','D')}).bindTooltip('Delivery: '+E(t.destination.label)).addTo(layers);bounds.push([t.destination.lat,t.destination.lng])}
    if(t.position){
      const fresh=(Date.now()-utc(t.position.recorded_at))/1000<=120;
      L.marker([t.position.lat,t.position.lng],{icon:truckIcon(L,fresh),zIndexOffset:1000}).bindTooltip('Driver').addTo(layers);
      if(t.position.accuracy_m>30)L.circle([t.position.lat,t.position.lng],{radius:t.position.accuracy_m,weight:1,color:'#c8a56b',fillOpacity:.08}).addTo(layers);
      bounds.push([t.position.lat,t.position.lng]);
    }
    if(!fitted&&bounds.length){fitted=true;bounds.length>1?map.fitBounds(bounds,{padding:[30,30],maxZoom:14,animate:false}):map.setView(bounds[0],13,{animate:false})}
    info.innerHTML=infoText();
  }

  async function load(){
    if(loading||!alive())return;loading=true;
    try{data=await api.tracking(opts.shipment);if(alive())draw()}
    catch(e){info.textContent='Map data unavailable: '+e.message}
    finally{loading=false}
  }
  load();
  let pending=null;
  const reload=()=>{clearTimeout(pending);pending=setTimeout(load,800)};
  cleanups.push(live.on('position',p=>{if(alive()&&p.shipments?.includes(opts.shipment))reload()}));
  cleanups.push(live.on('shipment',s=>{if(alive()&&s.id===opts.shipment)reload()}));
  every(15000,()=>{if(data)info.innerHTML=infoText()});           // keep "2 min ago" current
  every(60000,()=>{if(data&&['Assigned','In transit'].includes(data.status))load()});  // in case live updates are down
}

function fleetMap(L,map,info,cleanups,alive,every){
  const markers=new Map(),layers=L.layerGroup().addTo(map);
  let drivers=[],fitted=false;
  const label=d=>`<b>${E(d.name)}</b> · ${E(d.truck||'')}${d.job?`<br>${E(d.job.id)} · ${E(d.job.status)} → ${E(d.job.status==='Assigned'?d.job.pickup:d.job.destination)}`:'<br>No active job'}`;
  function summary(){
    const on=drivers.filter(d=>d.position),fresh=on.filter(d=>(Date.now()-utc(d.position.recorded_at))/1000<=120);
    info.innerHTML=`${on.length} of ${drivers.length} trucks on the map · ${fresh.length} live${live.isConnected()?'':' · reconnecting…'}`;
  }
  function draw(){
    layers.clearLayers();markers.clear();
    const b=[];
    for(const d of drivers){
      if(d.job?.target)L.marker([d.job.target.lat,d.job.target.lng],{icon:pin(L,'pin-d small','D')}).bindTooltip(E(d.job.id)).addTo(layers);
      if(!d.position)continue;
      const fresh=(Date.now()-utc(d.position.recorded_at))/1000<=120;
      const m=L.marker([d.position.lat,d.position.lng],{icon:truckIcon(L,fresh),zIndexOffset:1000}).bindTooltip(label(d)).addTo(layers);
      if(d.job)m.on('click',()=>window.__open(d.job.id));
      markers.set(d.id,m);b.push([d.position.lat,d.position.lng]);
    }
    if(!fitted&&b.length){fitted=true;b.length>1?map.fitBounds(b,{padding:[40,40],maxZoom:13,animate:false}):map.setView(b[0],12,{animate:false})}
    summary();
  }
  const load=async()=>{try{drivers=await api.tracking.fleet();if(alive())draw()}catch(e){info.textContent='Fleet unavailable: '+e.message}};
  load();
  cleanups.push(live.on('position',p=>{
    if(!alive())return;
    const d=drivers.find(x=>x.id===p.driverId);
    if(!d)return load();
    d.position={...d.position,lat:p.lat,lng:p.lng,recorded_at:p.recorded_at};
    const m=markers.get(d.id);
    if(m){m.setLatLng([p.lat,p.lng]);m.setIcon(truckIcon(L,true));summary()}else draw();
  }));
  cleanups.push(live.on('shipment',()=>alive()&&load()));
  every(30000,draw);
}

// Booking form: look up what the store typed and let them drag each pin to the exact door.
function pickerMap(L,map,el,info){
  const form=el.closest('form');
  const pins={};
  info.textContent='Type the addresses above. They appear here; drag a pin if it is not in the right spot.';
  const setHidden=(k,ll)=>{form.querySelector(`[name=${k}_lat]`).value=ll?ll.lat.toFixed(6):'';form.querySelector(`[name=${k}_lng]`).value=ll?ll.lng.toFixed(6):''};
  const fit=()=>{const b=Object.values(pins).map(m=>m.getLatLng());if(b.length>1)map.fitBounds(b,{padding:[30,30],maxZoom:14,animate:false});else if(b.length)map.setView(b[0],13,{animate:false})};
  async function locate(field,key,letter){
    const q=form.querySelector('#'+field).value.trim();
    if(q.length<3)return;
    try{
      const g=await api.geo.search(q);
      if(!el.isConnected)return;
      if(pins[key])pins[key].setLatLng([g.lat,g.lng]);
      else{
        pins[key]=L.marker([g.lat,g.lng],{draggable:true,icon:pin(L,key==='pickup'?'pin-p':'pin-d',letter)}).addTo(map);
        pins[key].on('dragend',()=>{setHidden(key,pins[key].getLatLng());info.textContent=`${key==='pickup'?'Pickup':'Delivery'} pin moved. We'll use this exact spot.`});
      }
      pins[key].bindTooltip(E(g.label));
      setHidden(key,pins[key].getLatLng());
      info.textContent=`Found: ${g.label}`;
      fit();
    }catch(e){
      if(!el.isConnected)return;   // the store already left the form
      info.textContent=e.message;
      if(!pins[key]){   // not found: drop a pin in the middle so the store can place it by hand
        pins[key]=L.marker(map.getCenter(),{draggable:true,icon:pin(L,key==='pickup'?'pin-p':'pin-d',letter)}).addTo(map);
        pins[key].on('dragend',()=>setHidden(key,pins[key].getLatLng()));
      }
    }
  }
  form.querySelector('#pickup').addEventListener('change',()=>locate('pickup','pickup','P'));
  form.querySelector('#destination').addEventListener('change',()=>locate('destination','dest','D'));
  if(form.querySelector('#destination').value)locate('destination','dest','D');
}

const scan=root=>root.querySelectorAll?.('.map[data-map]:not([data-ready])').forEach(hydrate);
const built=new Set();   // alive() checks of maps that are on the page
new MutationObserver(ms=>{
  ms.forEach(m=>m.addedNodes.forEach(n=>n.nodeType===1&&scan(n.parentNode||n)));
  if(ms.some(m=>m.removedNodes.length))built.forEach(alive=>alive()||built.delete(alive));
})
  .observe(document.documentElement,{childList:true,subtree:true});
