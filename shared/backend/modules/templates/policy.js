import {bookingError} from '../../../domain/booking.js';
import {fail} from '../http.js';
import {normalizeStops} from '../stops/policy.js';
const FIELDS=['customer_ref','po_number','pickup','destination','stops','goods','pallets','kg','type','window','unloading','notes','pickup_lat','pickup_lng','dest_lat','dest_lng','receiver_name','receiver_phone','receiver_email'];
export function templateFields(fields){
 if(!fields||typeof fields!=='object'||Array.isArray(fields))throw fail(400,'Saved booking fields must be an object');
 const selected=Object.fromEntries(FIELDS.filter(key=>fields[key]!=null&&fields[key]!=='').map(key=>[key,fields[key]]));
 const error=bookingError(selected);if(error)throw fail(400,error);
 if(selected.stops!==undefined)normalizeStops(selected.stops);
 return selected;
}
export function templateName(value){
 if(typeof value!=='string'||!value.trim())throw fail(400,'Give the saved booking a name');
 return value.trim().slice(0,80);
}
export function repeatDays(value){
 if(value==null||value==='')return '';
 if(!Array.isArray(value)&&typeof value!=='string')throw fail(400,'Choose weekdays from 1 to 7');
 const days=(Array.isArray(value)?value:value.split(',')).filter(day=>typeof day!=='string'||day.trim()!=='');
 if(days.some(day=>!['number','string'].includes(typeof day)||!Number.isInteger(Number(day))||Number(day)<1||Number(day)>7))throw fail(400,'Choose weekdays from 1 to 7');
 return [...new Set(days.map(Number))].sort((a,b)=>a-b).join(',');
}
