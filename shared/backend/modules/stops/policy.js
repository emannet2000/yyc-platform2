import {isPoint} from '../../../domain/geo.js';
import {fail} from '../http.js';
export const MAX_STOPS=8;
/** Normalize the complete list before a repository inserts any stop rows. */
export function normalizeStops(stops=[]){
 if(!Array.isArray(stops)&&typeof stops!=='string')throw fail(400,'Stops must be a list or one address per line');
 const list=(Array.isArray(stops)?stops:stops.split('\n')).map(value=>{
  const stop=typeof value==='string'?{address:value}:value;
  if(!stop||typeof stop!=='object'||Array.isArray(stop)||typeof stop.address!=='string')throw fail(400,'Each stop needs a text address');
  const address=stop.address.trim().slice(0,200),pin=isPoint(stop);
  return {address,lat:pin?Number(stop.lat):null,lng:pin?Number(stop.lng):null};
 }).filter(stop=>stop.address);
 if(list.length>MAX_STOPS)throw fail(400,`At most ${MAX_STOPS} extra stops`);
 return list;
}
