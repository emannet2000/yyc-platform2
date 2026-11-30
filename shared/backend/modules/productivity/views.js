import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {userId} from '../accounts/permissions.js';
import {searchShipments} from '../shipments/service.js';
import {csvRows} from './csv.js';
const STATUSES=['','open','done','Awaiting quote','Quote ready','Ready to assign','Offered','Assigned','In transit','Delivery failed','Returning','Returned','Delivered','Cancelled'];
export function cleanFilters(b={}){
 if(!b||typeof b!=='object'||Array.isArray(b))throw fail(400,'Filters must be an object');
 const f=Object.fromEntries(['q','status','from','to'].map(k=>[k,String(b[k]??'').trim()]));
 if(f.q.length>200||!STATUSES.includes(f.status))throw fail(400,'Invalid search or status filter');
 for(const k of ['from','to'])if(f[k]&&(!/^\d{4}-\d{2}-\d{2}$/.test(f[k])||Number.isNaN(Date.parse(f[k]))||new Date(f[k]).toISOString().slice(0,10)!==f[k]))throw fail(400,'Choose valid date filters');
 if(f.from&&f.to&&f.from>f.to)throw fail(400,'From date must not be after To date');return f;
}
export function deliveryViews(a){return db.prepare('SELECT * FROM saved_delivery_views WHERE user_id=? ORDER BY name').all(userId(a)).map(v=>({...v,filters:JSON.parse(v.filters)}))}
export function saveView(a,{name,filters}={}){
 name=String(name||'').trim();if(!name||name.length>80)throw fail(400,'Use a view name up to 80 characters');
 const f=cleanFilters(filters);return db.transaction(()=>{
  const previous=db.prepare('SELECT id FROM saved_delivery_views WHERE user_id=? AND name=?').get(userId(a),name);
  if(!previous&&deliveryViews(a).length>=30)throw fail(400,'Keep at most 30 saved views');
  db.prepare('INSERT INTO saved_delivery_views(id,user_id,name,filters) VALUES(?,?,?,?) ON CONFLICT(user_id,name) DO UPDATE SET filters=excluded.filters').run(previous?.id||nanoid(),userId(a),name,JSON.stringify(f));return deliveryViews(a);
 }).immediate();
}
export function deleteView(a,id){db.prepare('DELETE FROM saved_delivery_views WHERE user_id=? AND id=?').run(userId(a),id);return {ok:true}}
function deliveryCsvInner(a,b={}){
 if(a.role==='store'&&a.store_permission==='billing')throw fail(403,'Delivery access required');
 const f=cleanFilters(b),first=searchShipments(a,{...f,limit:200});if(first.total>10000)throw fail(400,'Narrow the filters to export at most 10,000 deliveries');
 const items=[...first.items];for(let offset=200;offset<first.total;offset+=200)items.push(...searchShipments(a,{...f,limit:200,offset}).items);
 const header=['Delivery','Status','Customer reference','Purchase order','Pickup','Destination','Goods','Pallets','Weight kg','Truck','Service date'];
 const customerPrice=a.role==='broker'||(a.role==='store'&&a.store_permission!=='tracking'),driverRate=a.role==='broker'||a.role==='driver';
 if(customerPrice)header.push('Customer price CAD');if(driverRate)header.push('Driver rate CAD');
 return csvRows([header,...items.map(s=>{const r=[s.id,s.status,s.customer_ref,s.po_number,s.pickup,s.destination,s.goods,s.pallets,s.kg,s.type,s.requested_date];if(customerPrice)r.push(s.price);if(driverRate)r.push(s.rate);return r})]);
}

export function deliveryCsv(a,b={}){return db.transaction(()=>deliveryCsvInner(a,b))()}
