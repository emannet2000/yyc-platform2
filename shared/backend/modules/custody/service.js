import crypto from 'node:crypto';
import {nanoid} from 'nanoid';
import bwipjs from 'bwip-js';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {findVisible} from '../shipments/service.js';
import {recordEvent} from '../events/service.js';
import {observedTime} from '../checkins/times.js';
export function normalizeCode(value){
 let s=String(value||'').trim().replace(/^\]C1/,'');if(s.startsWith('(00)'))s=s.slice(4);else if(/^00\d{18}$/.test(s))s=s.slice(2);
 if(!/^[A-Za-z0-9 ._/-]{1,64}$/.test(s))throw fail(400,'Use a supported barcode or an SSCC');
 if(/^\d{18}$/.test(s)){let sum=0;for(let i=0;i<17;i++)sum+=Number(s[i])*(i%2===0?3:1);if((10-sum%10)%10!==Number(s[17]))throw fail(400,'Invalid SSCC check digit')}
 return s;
}
export function manifest(a,id){findVisible(a,id);return {units:db.prepare("SELECT * FROM cargo_units WHERE shipment_id=? AND state<>'removed' ORDER BY rowid").all(id),events:db.prepare('SELECT e.*,u.code,p.name AS actor_name FROM custody_events e JOIN cargo_units u ON u.id=e.unit_id JOIN users p ON p.id=e.actor_id WHERE u.shipment_id=? ORDER BY e.rowid').all(id)}}
function addUnitInner(a,id,b={}){
 const s=findVisible(a,id);if(a.role!=='broker'&&(a.role!=='store'||!['owner','admin','booking'].includes(a.store_permission||'owner')))throw fail(403,'Manifest editing requires booking access');
 if(!['Awaiting quote','Quote ready','Ready to assign','Offered','Assigned'].includes(s.status))throw fail(409,'The manifest is locked after pickup');
 if(!String(b.label||'').trim()||String(b.label).length>120)throw fail(400,'Enter a unit label up to 120 characters');
 if(b.stop_id&&!db.prepare('SELECT 1 FROM shipment_stops WHERE id=? AND shipment_id=?').get(b.stop_id,id))throw fail(400,'Stop does not belong to this delivery');
 if(db.prepare('SELECT COUNT(*) n FROM cargo_units WHERE shipment_id=?').get(id).n>=200)throw fail(400,'At most 200 labelled units per shipment');
 const code=normalizeCode(b.code||'YYC-'+crypto.randomBytes(8).toString('hex').toUpperCase());if(db.prepare('SELECT 1 FROM cargo_units WHERE code=?').get(code))throw fail(409,'This barcode is already in use');
 db.prepare('INSERT INTO cargo_units(id,shipment_id,code,label,stop_id) VALUES(?,?,?,?,?)').run(nanoid(),id,code,String(b.label).trim(),b.stop_id||null);recordEvent(id,'Manifest unit added: '+code,a);return manifest(a,id);
}
function removeUnitInner(a,id,unitId){const s=findVisible(a,id);if(a.role!=='broker'&&(a.role!=='store'||!['owner','admin','booking'].includes(a.store_permission||'owner')))throw fail(403,'Booking access required');if(!['Awaiting quote','Quote ready','Ready to assign','Offered','Assigned'].includes(s.status))throw fail(409,'Manifest is locked');const u=db.prepare("SELECT * FROM cargo_units WHERE id=? AND shipment_id=? AND state='pending'").get(unitId,id);if(!u)throw fail(409,'Only an unscanned unit can be removed');db.prepare("UPDATE cargo_units SET state='removed',stop_id=NULL WHERE id=?").run(unitId);recordEvent(id,'Manifest unit removed: '+u.code,a);return {ok:true}}
export function scan(a,id,b={}){
 return db.transaction(()=>{
  const s=findVisible(a,id);if(a.role!=='driver'||s.driver_id!==a.id)throw fail(403,'Only the assigned driver scans custody');
  const code=normalizeCode(b.code),u=db.prepare('SELECT * FROM cargo_units WHERE shipment_id=? AND code=?').get(id,code);if(!u)throw fail(404,'Unexpected barcode: it is not on this manifest');
  const at=observedTime(b.observed_at);let state;
  if(b.kind==='pickup'&&s.status==='Assigned'&&u.state==='pending')state='loaded';
  if(b.kind==='delivery'&&s.status==='In transit'&&u.state==='loaded'&&u.custodian===a.id){
   if(u.stop_id){if(b.stop_id!==u.stop_id)throw fail(409,'This unit belongs at a different stop')}else if(b.stop_id)throw fail(409,'This unit belongs at the final destination');state='delivered';
  }
  if(b.kind==='return'&&s.status==='Returning'&&u.state==='loaded'&&u.custodian===a.id)state='returned';
  if(!state)throw fail(409,'Duplicate scan or an invalid custody step');
  db.prepare('UPDATE cargo_units SET state=?,custodian=? WHERE id=?').run(state,state==='loaded'?a.id:null,u.id);
  db.prepare('INSERT INTO custody_events(id,unit_id,kind,from_driver,to_driver,actor_id,note,observed_at) VALUES(?,?,?,?,?,?,?,?)').run(nanoid(),u.id,b.kind,u.custodian,state==='loaded'?a.id:null,a.id,String(b.note||'').slice(0,500),at);
  recordEvent(id,'Custody scan '+b.kind+': '+code,a);return manifest(a,id);
 }).immediate();
}
export function custodyGate(id,action,stopId=null){
 const units=db.prepare("SELECT * FROM cargo_units WHERE shipment_id=? AND state<>'removed'").all(id);if(!units.length)return;
 if(action==='pickup'&&units.some(u=>u.state!=='loaded'))throw fail(409,'Scan every manifest unit at pickup first');
 if(action==='deliver'&&units.some(u=>u.state!=='delivered'))throw fail(409,'Scan delivery of every manifest unit first');
 if(action==='stop'&&units.some(u=>u.stop_id===stopId&&u.state!=='delivered'))throw fail(409,'Scan the units for this stop before completing it');
 if(action==='confirm-return'&&units.some(u=>u.state==='loaded'))throw fail(409,'Scan all remaining units back at pickup before confirming the return');
}
export function handoverUnits(s,newDriver,a,reason,codes=[]){
 const units=db.prepare("SELECT * FROM cargo_units WHERE shipment_id=? AND state='loaded'").all(s.id);
 const scanned=(Array.isArray(codes)?codes:String(codes||'').split('\n')).filter(Boolean).map(normalizeCode);
 if(units.length&&(new Set(scanned).size!==units.length||units.some(u=>!scanned.includes(u.code))))throw fail(409,'Scan or enter every loaded unit code to confirm handover');
 db.transaction(()=>{
  for(const u of units){
   db.prepare('UPDATE cargo_units SET custodian=? WHERE id=?').run(newDriver,u.id);
   db.prepare("INSERT INTO custody_events(id,unit_id,kind,from_driver,to_driver,actor_id,note,observed_at) VALUES(?,?,'handover',?,?,?,?,?)").run(nanoid(),u.id,u.custodian,newDriver,a.id,reason,new Date().toISOString());
  }
 }).immediate();
}
export function labelSvg(a,id,unitId){findVisible(a,id);const u=db.prepare('SELECT * FROM cargo_units WHERE id=? AND shipment_id=?').get(unitId,id);if(!u)throw fail(404,'Unit not found');return bwipjs.toSVG({bcid:/^\d{18}$/.test(u.code)?'gs1-128':'code128',text:/^\d{18}$/.test(u.code)?'(00)'+u.code:u.code,height:16,includetext:true,textxalign:'center',padding:8})}

export function resetScan(a,id,b={}){return db.transaction(()=>{
 const s=findVisible(a,id);if(a.role!=='broker'||s.status!=='Assigned'||!String(b.reason||'').trim())throw fail(409,'A broker can reset a mistaken scan before pickup with a reason');
 const u=db.prepare("SELECT * FROM cargo_units WHERE shipment_id=? AND code=? AND state='loaded'").get(id,normalizeCode(b.code));if(!u)throw fail(409,'Choose a loaded unit');
 db.prepare("UPDATE cargo_units SET state='pending',custodian=NULL WHERE id=?").run(u.id);
 db.prepare("INSERT INTO custody_events(id,unit_id,kind,from_driver,actor_id,note,observed_at) VALUES(?,?,'reset',?,?,?,?)").run(nanoid(),u.id,u.custodian,a.id,b.reason,new Date().toISOString());recordEvent(id,'Mistaken pickup scan reset: '+u.code+' — '+b.reason,a);return manifest(a,id);
}).immediate()}

export function addUnit(...args){return db.transaction(()=>addUnitInner(...args)).immediate()}

export function removeUnit(...args){return db.transaction(()=>removeUnitInner(...args)).immediate()}
