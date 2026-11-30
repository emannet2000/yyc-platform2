import {templateFields,templateName,repeatDays} from './policy.js';
// Saved bookings ("templates") a store reuses, and repeat bookings created automatically on chosen weekdays.
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {createShipment} from '../shipments/service.js';
import {loadActor} from '../auth/service.js';
import {receiverFields} from '../notifications/receiver.js';
import {notifyBrokers} from '../notifications/service.js';
import {localDate} from '../../time.js';

const LEAD_DAYS=Number(process.env.REPEAT_LEAD_DAYS||2);   // repeat requests are created this many days ahead
const shape=t=>({...t,fields:JSON.parse(t.fields),repeat_days:t.repeat_days?t.repeat_days.split(',').map(Number):[],failures:db.prepare('SELECT service_date,error FROM repeat_booking_runs WHERE template_id=? AND error IS NOT NULL ORDER BY service_date DESC').all(t.id)});
const own=(actor,id)=>{
  const t=db.prepare('SELECT * FROM booking_templates WHERE id=? AND store_id=?').get(id,actor.id);
  if(!t)throw fail(404,'Saved booking not found');
  return t;
};

export const listTemplates=actor=>db.prepare('SELECT * FROM booking_templates WHERE store_id=? ORDER BY name').all(actor.id).map(shape);

export function saveTemplate(actor,body={}){
  if(actor.role!=='store')throw fail(403,'Stores only');
  if(!body||typeof body!=='object'||Array.isArray(body))throw fail(400,'Send a saved booking object');
  const name=templateName(body.name),f=templateFields(body.fields),days=repeatDays(body.repeat_days);
  receiverFields(f);
  const id=nanoid();
  db.transaction(()=>{
    db.prepare('INSERT INTO booking_templates(id,store_id,name,fields,repeat_days) VALUES(?,?,?,?,?)')
      .run(id,actor.id,name,JSON.stringify(f),days);
    db.prepare('UPDATE booking_templates SET repeat_started_on=? WHERE id=?').run(localDate(Date.now()+LEAD_DAYS*864e5),id);
  })();
  return shape(own(actor,id));
}
export function updateTemplate(actor,id,body={}){
  const previous=own(actor,id);
  if(!body||typeof body!=='object'||Array.isArray(body))throw fail(400,'Send a saved booking object');
  const name=body.name==null?null:templateName(body.name),days=body.repeat_days==null?null:repeatDays(body.repeat_days);
  let fields=null;
  if(body.fields!==undefined){
    if(!body.fields||typeof body.fields!=='object'||Array.isArray(body.fields))throw fail(400,'Saved booking fields must be an object');
    fields=templateFields({...JSON.parse(previous.fields),...body.fields});receiverFields(fields);
  }
  db.transaction(()=>{
    if(fields)db.prepare('UPDATE booking_templates SET fields=? WHERE id=?').run(JSON.stringify(fields),id);
    db.prepare('UPDATE booking_templates SET name=COALESCE(?,name),repeat_days=COALESCE(?,repeat_days) WHERE id=?').run(name,days,id);
    if(!previous.repeat_days&&days)db.prepare('UPDATE booking_templates SET repeat_started_on=? WHERE id=?').run(localDate(Date.now()+LEAD_DAYS*864e5),id);
  })();
  return shape(own(actor,id));
}
export function deleteTemplate(actor,id){own(actor,id);db.prepare('DELETE FROM booking_templates WHERE id=?').run(id);return {ok:true}}

/** Book from a saved booking for a given date. */
export function bookTemplate(actor,id,{requested_date}={}){
  const t=shape(own(actor,id));
  return createShipment(actor,{...t.fields,requested_date:requested_date||null});
}

/** Run by the worker: create the requests for repeat bookings that fall LEAD_DAYS from now. */
export function createRepeatBookings(now=Date.now()){
 const today=localDate(now),horizon=localDate(now+LEAD_DAYS*864e5),made=[];
 const templates=db.prepare("SELECT t.* FROM booking_templates t JOIN users u ON u.id=t.store_id WHERE t.repeat_days!='' AND u.disabled=0").all();
 for(const t of templates){
  const start=t.repeat_started_on||today;
  for(let date=start;date<=horizon;date=new Date(Date.parse(date+'T12:00:00Z')+864e5).toISOString().slice(0,10)){
   const weekday=((new Date(date+'T12:00:00Z').getUTCDay()+6)%7)+1;
   if(!t.repeat_days.split(',').map(Number).includes(weekday))continue;
   const existing=db.prepare('SELECT * FROM repeat_booking_runs WHERE template_id=? AND service_date=?').get(t.id,date);
   if(existing?.shipment_id)continue;
   if(date<today){
    if(!existing){db.prepare('INSERT OR IGNORE INTO repeat_booking_runs(template_id,service_date,error) VALUES(?,?,?)').run(t.id,date,'Missed during downtime; broker review required');
     notifyBrokers({kind:'repeat-failed',title:'Missed repeat booking: '+t.name,body:date+' was not booked. Contact the store to reschedule.'});}
    continue;
   }
   try{
    let newSid;
    db.transaction(()=>{
     if(db.prepare('SELECT shipment_id FROM repeat_booking_runs WHERE template_id=? AND service_date=?').get(t.id,date)?.shipment_id)return;
     const actor=loadActor(t.store_id);if(!actor)throw new Error('Store is disabled or not found');
     const fields=JSON.parse(t.fields),s=createShipment(actor,{...fields,requested_date:date,notes:[fields.notes,'Repeat booking: '+t.name].filter(Boolean).join(' · ')});
     db.prepare('INSERT INTO repeat_booking_runs(template_id,service_date,shipment_id,error) VALUES(?,?,?,NULL) ON CONFLICT(template_id,service_date) DO UPDATE SET shipment_id=excluded.shipment_id,error=NULL').run(t.id,date,s.id);
     db.prepare('UPDATE booking_templates SET last_booked_for=? WHERE id=?').run(date,t.id);made.push(s.id);newSid=s.id;
    }).immediate();
    const tName=t.name;if(newSid)setImmediate(()=>notifyBrokers({kind:'repeat-booked',title:'Repeat booking auto-created: '+tName,body:`${newSid} scheduled for ${date}.`}));
   }catch(e){
    db.prepare('INSERT INTO repeat_booking_runs(template_id,service_date,error) VALUES(?,?,?) ON CONFLICT(template_id,service_date) DO UPDATE SET error=excluded.error').run(t.id,date,e.message);
    if(!existing)notifyBrokers({kind:'repeat-failed',title:'Repeat booking failed: '+t.name,body:date+': '+e.message});
   }
  }
 }
 return made;
}
