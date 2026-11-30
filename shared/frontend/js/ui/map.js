// Maps (MapLibre GL JS + OpenStreetMap). A view only writes mapBox({...}); the map builds itself.
//   mapBox({shipment:'YYC-1042'})   addresses, planned route, live driver position, trail and ETA
//   mapBox({fleet:true})            every truck (broker)
//   mapBox({picker:true})           booking form: shows the typed addresses and lets the store drag the pins
import {api} from '../api.js';
import * as live from '../live.js';
import {E} from './badge.js';

// Tile and style config. The server's /api/map-config supplies overrides from .env.
// MapLibre needs a style object or a style URL. We build a minimal raster style from the tile URL.
const DEFAULT_TILES='https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEFAULT_ATTRIBUTION='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const CALGARY=[51.0447,-114.0719];

let maplibre=null;
const loadMapLibre=()=>maplibre??=import('/shared/vendor/maplibre/maplibre-gl.mjs').then(ml=>{
  ml.setWorkerUrl('/shared/vendor/maplibre/maplibre-gl-worker.mjs');
  return ml;
});
let tileConfig=null;
async function loadTileConfig(){
  if(tileConfig)return tileConfig;
  try{const r=await fetch('/api/map-config',{headers:{accept:'application/json'}});tileConfig=r.ok?await r.json():{}}
  catch{tileConfig={}}
  return tileConfig;
}

/** Minimal MapLibre style using a raster tile source (OSM or configured provider). */
function rasterStyle(tc){
  const tiles=tc.tiles||DEFAULT_TILES;
  const attribution=tc.attribution||DEFAULT_ATTRIBUTION;
  const maxzoom=Number(tc.maxZoom)||19;
  // If TILE_URL is a MapLibre style URL (ends in .json or /style), use it directly.
  if(/\.json(\?|$)|\/style(\?|$)/.test(tiles))return tiles;
  return {
    version:8,
    sources:{osm:{type:'raster',tiles:[tiles],tileSize:256,attribution,maxzoom}},
    layers:[{id:'osm',type:'raster',source:'osm'}]
  };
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

// Colour palette
const C={route:'#2c527e',trail:'#397156',trailDone:'#7a879b',remaining:'#c8a56b',pickup:'#397156',dest:'#1d3f68',stop:'#8b6914',truck:'#c8a56b',truckStale:'#b0b8c4'};

function addSource(map,id,data){
  if(map.getSource(id))map.getSource(id).setData(data);
  else map.addSource(id,{type:'geojson',data});
}

function addLayer(map,layer){
  if(!map.getLayer(layer.id))map.addLayer(layer);
}

function lineFC(coords){return{type:'Feature',geometry:{type:'LineString',coordinates:coords.map(([lat,lng])=>[lng,lat])}}}
function pointFC(lat,lng){return{type:'Feature',geometry:{type:'Point',coordinates:[lng,lat]}}}

/** Build every map placeholder under `root` that isn't built yet. */
async function hydrate(el){
  el.dataset.ready='1';
  const opts=JSON.parse(el.dataset.map);
  const info=el.parentNode.querySelector('.mapinfo');
  let ml;
  try{ml=await loadMapLibre()}catch{info.textContent='Map could not be loaded.';return}
  const tc=await loadTileConfig();
  const style=rasterStyle(tc);
  const map=new ml.Map({container:el,style,center:[CALGARY[1],CALGARY[0]],zoom:10,attributionControl:true});
  map.addControl(new ml.NavigationControl({showCompass:false}),'top-right');
  const cleanups=[];
  let dead=false;
  const alive=()=>{if(el.isConnected)return true;if(!dead){dead=true;cleanups.forEach(f=>f());map.remove()}return false};
  built.add(alive);
  const every=(ms,fn)=>{const t=setInterval(()=>alive()&&fn(),ms);cleanups.push(()=>clearInterval(t))};

  map.once('load',()=>{
    if(!alive())return;
    if(opts.shipment)shipmentMap(ml,map,el,info,opts,cleanups,alive,every);
    else if(opts.fleet)fleetMap(ml,map,info,cleanups,alive,every);
    else if(opts.picker)pickerMap(ml,map,el,info);
  });
  // Invalidate size once rendered to avoid blank tiles.
  setTimeout(()=>{if(el.isConnected)map.resize()},60);
}

function ensureMapLayers(map){
  if(map.getSource('route'))return;
  // Route, trail, remaining
  map.addSource('route',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addSource('trail',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addSource('remaining',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addSource('pins',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addSource('truck',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({id:'route-line',type:'line',source:'route',layout:{'line-cap':'round'},paint:{'line-color':['case',['==',['get','method'],'straight-line'],C.route,C.route],'line-width':4,'line-opacity':.35,'line-dasharray':['case',['==',['get','method'],'straight-line'],['literal',[3,5]],['literal',[1,0]]]}});
  map.addLayer({id:'trail-line',type:'line',source:'trail',layout:{'line-cap':'round'},paint:{'line-color':['get','color'],'line-width':4}});
  map.addLayer({id:'remaining-line',type:'line',source:'remaining',layout:{'line-cap':'round'},paint:{'line-color':C.remaining,'line-width':5,'line-opacity':.9}});
  map.addLayer({id:'pin-circles',type:'circle',source:'pins',paint:{'circle-radius':14,'circle-color':['get','bg'],'circle-stroke-width':2,'circle-stroke-color':'#fff'}});
  map.addLayer({id:'pin-labels',type:'symbol',source:'pins',layout:{'text-field':['get','label'],'text-size':12,'text-font':['literal',['Open Sans Bold','Arial Unicode MS Bold']]},paint:{'text-color':'#fff'}});
  map.addLayer({id:'truck-circle',type:'circle',source:'truck',paint:{'circle-radius':18,'circle-color':['get','bg'],'circle-stroke-width':2,'circle-stroke-color':'#c8a56b'}});
  map.addLayer({id:'truck-label',type:'symbol',source:'truck',layout:{'text-field':'🚚','text-size':14},paint:{}});
}

function fitBounds(map,coords,{animate=false}={}){
  if(!coords.length)return;
  if(coords.length===1){map.flyTo({center:coords[0],zoom:13,animate});return}
  const lngs=coords.map(c=>c[0]),lats=coords.map(c=>c[1]);
  map.fitBounds([[Math.min(...lngs),Math.min(...lats)],[Math.max(...lngs),Math.max(...lats)]],{padding:50,maxZoom:14,animate});
}

function shipmentMap(ml,map,el,info,opts,cleanups,alive,every){
  ensureMapLayers(map);
  let data=null,fitted=false,loading=false;

  function infoText(){
    const t=data;if(!t)return '';
    if(!t.pickup&&!t.destination)return 'These addresses could not be found on the map.';
    const parts=[];
    if(t.eta){
      parts.push(`<b>${t.eta.stale?'Last known ETA':'ETA'} ${clock(t.eta.arrive_at)}</b> at ${t.eta.to==='pickup'?'pickup':'destination'} · ${km(t.eta.distance_m)} · ${mins(t.eta.duration_s)} left${t.eta.method==='road'?'':' (estimate)'}`);
    }else if(t.plan&&!['Delivered','Cancelled'].includes(t.status)){
      parts.push(`Route ${km(t.plan.distance_m)} · about ${mins(t.plan.duration_s)} drive${t.plan.method==='road'?'':' (straight-line estimate)'}`);
    }
    if(t.eta?.next)parts.unshift(`<b>Next stop ${t.eta.next.seq}</b> ${E(t.eta.next.address)} · ${mins(t.eta.next.duration_s)} (${clock(t.eta.next.arrive_at)})`);
    if(t.position){
      const age=Math.round((Date.now()-utc(t.position.recorded_at))/1000);
      parts.push(`Driver location ${ago(age)}${age>120?' · <b style="color:#b14932">signal lost</b>':''}${t.position.simulated?' · demo':''}`);
    }else if(['Assigned','In transit'].includes(t.status))parts.push("Waiting for the driver's phone to share location");
    if(t.status==='Delivered'&&t.trail.length)parts.push('Delivered · line shows the path driven');
    if(opts.navigate){
      const next=(t.stops||[]).find(x=>!x.done&&x.lat!=null);
      const to=t.status==='Assigned'?t.pickup:next||t.destination;
      if(to)parts.push(`<a href="https://www.google.com/maps/dir/?api=1&destination=${to.lat},${to.lng}" target="_blank" rel="noopener">Navigate →</a>`);
    }
    return parts.join(' · ');
  }

  function draw(){
    const t=data;
    // Route line
    const routeFeature=t.plan?.geometry?.length>1
      ?{type:'Feature',geometry:{type:'LineString',coordinates:t.plan.geometry.map(([lat,lng])=>[lng,lat])},properties:{method:t.plan.method||'road'}}
      :{type:'Feature',geometry:{type:'LineString',coordinates:[]},properties:{method:'road'}};
    map.getSource('route').setData({type:'FeatureCollection',features:[routeFeature]});

    // Trail
    const trailColor=t.status==='Delivered'?C.trailDone:C.trail;
    const trailFeature=t.trail.length>1
      ?{type:'Feature',geometry:{type:'LineString',coordinates:t.trail.map(([lat,lng])=>[lng,lat])},properties:{color:trailColor}}
      :{type:'Feature',geometry:{type:'LineString',coordinates:[]},properties:{color:trailColor}};
    map.getSource('trail').setData({type:'FeatureCollection',features:[trailFeature]});

    // Remaining
    const remFeature=t.eta?.remaining?.length>1
      ?{type:'Feature',geometry:{type:'LineString',coordinates:t.eta.remaining.map(([lat,lng])=>[lng,lat])}}
      :{type:'Feature',geometry:{type:'LineString',coordinates:[]}};
    map.getSource('remaining').setData({type:'FeatureCollection',features:[remFeature]});

    // Pins (pickup, stops, destination)
    const pinFeatures=[];
    if(t.pickup)pinFeatures.push({type:'Feature',geometry:{type:'Point',coordinates:[t.pickup.lng,t.pickup.lat]},properties:{label:'P',bg:C.pickup}});
    for(const st of t.stops||[])if(st.lat!=null)pinFeatures.push({type:'Feature',geometry:{type:'Point',coordinates:[st.lng,st.lat]},properties:{label:String(st.seq),bg:st.done?C.trailDone:C.stop}});
    if(t.destination)pinFeatures.push({type:'Feature',geometry:{type:'Point',coordinates:[t.destination.lng,t.destination.lat]},properties:{label:'D',bg:C.dest}});
    map.getSource('pins').setData({type:'FeatureCollection',features:pinFeatures});

    // Truck
    const truckFeatures=t.position
      ?[{type:'Feature',geometry:{type:'Point',coordinates:[t.position.lng,t.position.lat]},properties:{bg:(Date.now()-utc(t.position.recorded_at))/1000<=120?C.truck:C.truckStale}}]
      :[];
    map.getSource('truck').setData({type:'FeatureCollection',features:truckFeatures});

    // Fit
    if(!fitted){
      const pts=[];
      if(t.pickup)pts.push([t.pickup.lng,t.pickup.lat]);
      if(t.destination)pts.push([t.destination.lng,t.destination.lat]);
      if(t.position)pts.push([t.position.lng,t.position.lat]);
      if(pts.length){fitted=true;fitBounds(map,pts)}
    }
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
  every(15000,()=>{if(data)info.innerHTML=infoText()});
  every(60000,()=>{if(data&&['Assigned','In transit'].includes(data.status))load()});
}

function fleetMap(ml,map,info,cleanups,alive,every){
  if(!map.getSource('fleet-trucks')){
    map.addSource('fleet-trucks',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
    map.addSource('fleet-targets',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
    map.addLayer({id:'fleet-target-pins',type:'circle',source:'fleet-targets',paint:{'circle-radius':8,'circle-color':C.dest,'circle-stroke-width':2,'circle-stroke-color':'#fff'}});
    map.addLayer({id:'fleet-truck-circles',type:'circle',source:'fleet-trucks',paint:{'circle-radius':18,'circle-color':['get','bg'],'circle-stroke-width':2,'circle-stroke-color':C.truck}});
    map.addLayer({id:'fleet-truck-icons',type:'symbol',source:'fleet-trucks',layout:{'text-field':'🚚','text-size':14}});
  }
  let drivers=[],fitted=false;
  function summary(){
    const on=drivers.filter(d=>d.position),fresh=on.filter(d=>(Date.now()-utc(d.position.recorded_at))/1000<=120);
    info.innerHTML=`${on.length} of ${drivers.length} trucks on the map · ${fresh.length} live${live.isConnected()?'':' · reconnecting…'}`;
  }
  function draw(){
    const trucks=[];const targets=[];
    for(const d of drivers){
      if(d.job?.target)targets.push({type:'Feature',geometry:{type:'Point',coordinates:[d.job.target.lng,d.job.target.lat]},properties:{id:d.job.id}});
      if(!d.position)continue;
      const fresh=(Date.now()-utc(d.position.recorded_at))/1000<=120;
      trucks.push({type:'Feature',geometry:{type:'Point',coordinates:[d.position.lng,d.position.lat]},properties:{id:d.id,name:d.name,jobId:d.job?.id||'',bg:fresh?C.truck:C.truckStale}});
    }
    map.getSource('fleet-trucks').setData({type:'FeatureCollection',features:trucks});
    map.getSource('fleet-targets').setData({type:'FeatureCollection',features:targets});
    if(!fitted&&trucks.length){fitted=true;fitBounds(map,trucks.map(f=>f.geometry.coordinates))}
    summary();
  }
  map.on('click','fleet-truck-circles',e=>{const id=e.features?.[0]?.properties?.jobId;if(id&&alive())window.__open(id)});
  map.on('mouseenter','fleet-truck-circles',()=>{map.getCanvas().style.cursor='pointer'});
  map.on('mouseleave','fleet-truck-circles',()=>{map.getCanvas().style.cursor=''});
  const load=async()=>{try{drivers=await api.tracking.fleet();if(alive())draw()}catch(e){info.textContent='Fleet unavailable: '+e.message}};
  load();
  cleanups.push(live.on('position',p=>{
    if(!alive())return;
    const d=drivers.find(x=>x.id===p.driverId);
    if(!d)return load();
    d.position={...d.position,lat:p.lat,lng:p.lng,recorded_at:p.recorded_at};
    draw();
  }));
  cleanups.push(live.on('shipment',()=>alive()&&load()));
  every(30000,draw);
}

function pickerMap(ml,map,el,info){
  if(!map.getSource('picker-pins')){
    map.addSource('picker-pins',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
    map.addLayer({id:'picker-circles',type:'circle',source:'picker-pins',paint:{'circle-radius':14,'circle-color':['get','bg'],'circle-stroke-width':2,'circle-stroke-color':'#fff'}});
    map.addLayer({id:'picker-labels',type:'symbol',source:'picker-pins',layout:{'text-field':['get','label'],'text-size':12,'text-font':['literal',['Open Sans Bold','Arial Unicode MS Bold']]},paint:{'text-color':'#fff'}});
  }
  const form=el.closest('form');
  const pins={};  // key → {lng, lat}
  info.textContent='Type the addresses above. They appear here; drag to adjust.';

  const setHidden=(k,pos)=>{form.querySelector(`[name=${k}_lat]`).value=pos?pos.lat.toFixed(6):'';form.querySelector(`[name=${k}_lng]`).value=pos?pos.lng.toFixed(6):''};
  function redraw(){
    const features=Object.entries(pins).map(([key,pos])=>({type:'Feature',geometry:{type:'Point',coordinates:[pos.lng,pos.lat]},properties:{label:key==='pickup'?'P':'D',bg:key==='pickup'?C.pickup:C.dest}}));
    map.getSource('picker-pins').setData({type:'FeatureCollection',features});
    const pts=features.map(f=>f.geometry.coordinates);if(pts.length>1)fitBounds(map,pts);else if(pts.length)map.flyTo({center:pts[0],zoom:13,animate:true});
  }

  // Draggable pins via MapLibre drag events on the layer
  let dragging=null;
  map.on('mousedown','picker-circles',e=>{
    e.preventDefault();
    const feat=e.features?.[0];if(!feat)return;
    dragging=feat.properties.label==='P'?'pickup':'dest';
    map.getCanvas().style.cursor='grabbing';
    const up=()=>{if(dragging){setHidden(dragging,pins[dragging]);info.textContent=`${dragging==='pickup'?'Pickup':'Delivery'} pin moved. We'll use this exact spot.`}dragging=null;map.getCanvas().style.cursor='';map.off('mousemove',move);map.off('mouseup',up)};
    const move=e2=>{if(!dragging)return;const {lng,lat}=e2.lngLat;pins[dragging]={lng,lat};redraw()};
    map.on('mousemove',move);map.once('mouseup',up);
  });
  map.on('mouseenter','picker-circles',()=>{map.getCanvas().style.cursor='grab'});
  map.on('mouseleave','picker-circles',()=>{if(!dragging)map.getCanvas().style.cursor=''});

  async function locate(field,key,letter){
    const q=form.querySelector('#'+field).value.trim();if(q.length<3)return;
    try{
      const g=await api.geo.search(q);
      if(!el.isConnected)return;
      pins[key]={lng:g.lng,lat:g.lat};
      setHidden(key,pins[key]);
      info.textContent=`Found: ${g.label}`;
      redraw();
    }catch(e){
      if(!el.isConnected)return;
      info.textContent=e.message;
      if(!pins[key]){pins[key]={lng:CALGARY[1],lat:CALGARY[0]};setHidden(key,null);redraw()}
    }
  }
  form.querySelector('#pickup').addEventListener('change',()=>locate('pickup','pickup','P'));
  form.querySelector('#destination').addEventListener('change',()=>locate('destination','dest','D'));
  if(form.querySelector('#destination').value)locate('destination','dest','D');
}

const scan=root=>root.querySelectorAll?.('.map[data-map]:not([data-ready])').forEach(hydrate);
const built=new Set();
new MutationObserver(ms=>{
  ms.forEach(m=>m.addedNodes.forEach(n=>n.nodeType===1&&scan(n.parentNode||n)));
  if(ms.some(m=>m.removedNodes.length))built.forEach(alive=>alive()||built.delete(alive));
}).observe(document.documentElement,{childList:true,subtree:true});
