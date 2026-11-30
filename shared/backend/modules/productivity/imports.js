import crypto from 'node:crypto';
import {notifyBrokers} from '../notifications/service.js';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {userId} from '../accounts/permissions.js';
import {createShipment} from '../shipments/service.js';
import {receiverFields} from '../notifications/receiver.js';
import {parseCsv,csvRows} from './csv.js';
const COLUMNS=['pickup','destination','goods','pallets','kg','type','requested_date','time_window','customer_ref','po_number','receiver_name','receiver_phone','receiver_email','stops','notes','unloading'];
const TRUCKS=['Box truck','Cube van','Flatbed','Refrigerated truck'];
function bookingAccess(a){if(a.role!=='store'||!['owner','admin','booking'].includes(a.store_permission||'owner'))throw fail(403,'Booking permission required')}
export const importTemplate=()=>csvRows([COLUMNS,['Warehouse address','Delivery address','Packaged goods',2,500,'Box truck','2099-01-05','09:00–12:00','ORDER-001','PO-001','Sam','','','','Handle with care','Loading dock']]);
export function previewImport(actor,{csv}={}){
 bookingAccess(actor);const parsed=parseCsv(csv);if(parsed.length<2)throw fail(400,'Include a header row and at least one booking');
 const headers=parsed.shift().map(x=>x.trim().toLowerCase());
 if(new Set(headers).size!==headers.length||headers.some(h=>!COLUMNS.includes(h)))throw fail(400,'Use unique column names from the downloadable CSV template');
 for(const h of ['pickup','destination','goods','pallets','kg','type'])if(!headers.includes(h))throw fail(400,'Missing column: '+h);
 const seen=new Set(),rows=parsed.map((cells,index)=>{
  const errors=[],fields={};if(cells.length!==headers.length)errors.push('Column count does not match the header');
  headers.forEach((h,i)=>fields[h==='time_window'?'window':h]=String(cells[i]??'').trim());
  for(const k of ['pickup','destination','goods'])if(!fields[k])errors.push(k+' is required');
  for(const k of ['pallets','kg']){fields[k]=Number(fields[k]);if(!Number.isFinite(fields[k])||fields[k]<=0||(k==='pallets'&&!Number.isInteger(fields[k])))errors.push(k+' must be a positive '+(k==='pallets'?'whole number':'number'))}
  if(!TRUCKS.includes(fields.type))errors.push('Choose a supported truck type');
  if(fields.requested_date&&(!/^\d{4}-\d{2}-\d{2}$/.test(fields.requested_date)||Number.isNaN(Date.parse(fields.requested_date))||new Date(fields.requested_date).toISOString().slice(0,10)!==fields.requested_date))errors.push('Invalid service date');
  if(fields.stops&&fields.stops.split('\n').filter(x=>x.trim()).length>8)errors.push('At most eight extra stops');
  for(const k of ['customer_ref','po_number'])if(fields[k]?.length>120)errors.push(k+' must be at most 120 characters');
  try{receiverFields(fields)}catch(e){errors.push(e.message)}
  const signature=JSON.stringify(fields);if(seen.has(signature))errors.push('Duplicate booking within this file');seen.add(signature);
  return {row:index+2,fields,errors};
 });
 const hash=crypto.createHash('sha256').update(JSON.stringify(rows.map(r=>COLUMNS.map(k=>r.fields[k==='time_window'?'window':k]??'')))).digest('hex');
 const old=db.prepare('SELECT shipment_ids FROM booking_imports WHERE store_id=? AND fingerprint=?').get(actor.id,hash);
 return {hash,rows,total:rows.length,valid:rows.every(r=>!r.errors.length),already_imported:!!old,shipment_ids:old?JSON.parse(old.shipment_ids):[]};
}
export function commitImport(actor,b={}){
 bookingAccess(actor);return db.transaction(()=>{
  const preview=previewImport(actor,b);if(preview.hash!==b.preview_hash)throw fail(409,'The file changed. Preview it again before importing');
  if(!preview.valid)throw fail(400,'Correct every invalid row before importing');
  if(preview.already_imported)return {replayed:true,shipment_ids:preview.shipment_ids};
  const ids=preview.rows.map(r=>createShipment(actor,r.fields,{notify:false}).id);
  db.prepare('INSERT INTO booking_imports(id,store_id,user_id,fingerprint,shipment_ids) VALUES(?,?,?,?,?)').run(nanoid(),actor.id,userId(actor),preview.hash,JSON.stringify(ids));
  const importN={count:ids.length,name:actor.name};setImmediate(()=>notifyBrokers({kind:'batch-booking',title:importN.count+' bookings imported',body:importN.name+' imported '+importN.count+' delivery requests. Open Deliveries or Attention queue to quote them.'}));
  return {replayed:false,shipment_ids:ids};
 }).immediate();
}
