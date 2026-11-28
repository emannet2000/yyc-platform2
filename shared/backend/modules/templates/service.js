// Saved bookings ("templates") a store reuses, and repeat bookings created automatically on chosen weekdays.
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {createShipment} from '../shipments/service.js';
import {loadActor} from '../auth/service.js';
import {localDate} from '../../time.js';

const FIELDS=['pickup','destination','stops','goods','pallets','kg','type','window','unloading','notes','pickup_lat','pickup_lng','dest_lat','dest_lng'];
const pick=b=>Object.fromEntries(FIELDS.filter(k=>b[k]!=null&&b[k]!=='').map(k=>[k,b[k]]));
const days=v=>[...new Set((Array.isArray(v)?v:String(v||'').split(',')).map(Number).filter(d=>d>=1&&d<=7))].sort().join(',');
const shape=t=>({...t,fields:JSON.parse(t.fields),repeat_days:t.repeat_days?t.repeat_days.split(',').map(Number):[]});
const own=(actor,id)=>{
  const t=db.prepare('SELECT * FROM booking_templates WHERE id=? AND store_id=?').get(id,actor.id);
  if(!t)throw fail(404,'Saved booking not found');
  return t;
};

export const listTemplates=actor=>db.prepare('SELECT * FROM booking_templates WHERE store_id=? ORDER BY name').all(actor.id).map(shape);

export function saveTemplate(actor,{name,fields,repeat_days}={}){
  if(actor.role!=='store')throw fail(403,'Stores only');
  if(!String(name||'').trim())throw fail(400,'Give the saved booking a name');
  const f=pick(fields||{});
  if(!f.pickup||!f.destination||!f.goods)throw fail(400,'A saved booking needs pickup, destination and goods');
  const id=nanoid();
  db.prepare('INSERT INTO booking_templates(id,store_id,name,fields,repeat_days) VALUES(?,?,?,?,?)')
    .run(id,actor.id,String(name).trim().slice(0,80),JSON.stringify(f),days(repeat_days));
  return shape(own(actor,id));
}
export function updateTemplate(actor,id,{name,repeat_days}={}){
  own(actor,id);
  db.prepare('UPDATE booking_templates SET name=COALESCE(?,name),repeat_days=COALESCE(?,repeat_days) WHERE id=?')
    .run(name?.trim()||null,repeat_days==null?null:days(repeat_days),id);
  return shape(own(actor,id));
}
export function deleteTemplate(actor,id){own(actor,id);db.prepare('DELETE FROM booking_templates WHERE id=?').run(id);return {ok:true}}

/** Book from a saved booking for a given date. */
export function bookTemplate(actor,id,{requested_date}={}){
  const t=shape(own(actor,id));
  return createShipment(actor,{...t.fields,requested_date:requested_date||null});
}

const LEAD_DAYS=Number(process.env.REPEAT_LEAD_DAYS||2);   // repeat requests are created this many days ahead
/** Run by the worker: create the requests for repeat bookings that fall LEAD_DAYS from now. */
export function createRepeatBookings(now=Date.now()){
  const date=localDate(now+LEAD_DAYS*864e5);
  const weekday=((new Date(date+'T12:00:00Z').getUTCDay()+6)%7)+1;   // 1=Mon … 7=Sun
  const due=db.prepare("SELECT * FROM booking_templates WHERE repeat_days!='' AND (last_booked_for IS NULL OR last_booked_for<?)").all(date)
    .filter(t=>t.repeat_days.split(',').map(Number).includes(weekday));
  const made=[];
  for(const t of due){
    // claim it first, so a second worker run can't book the same day twice
    if(!db.prepare('UPDATE booking_templates SET last_booked_for=? WHERE id=? AND (last_booked_for IS NULL OR last_booked_for<?)').run(date,t.id,date).changes)continue;
    const store=loadActor(t.store_id);
    if(!store)continue;
    try{made.push(createShipment(store,{...JSON.parse(t.fields),requested_date:date,notes:[JSON.parse(t.fields).notes,`Repeat booking: ${t.name}`].filter(Boolean).join(' · ')}).id)}
    catch(e){console.error('repeat booking',t.id,e.message)}
  }
  return made;
}
