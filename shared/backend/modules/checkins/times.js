import {db} from '../../db/index.js';
import {normalizeObservedTime,checkinDurations} from './policy.js';
export const observedTime=(value,now=Date.now())=>normalizeObservedTime(value,now);
export function closeCheckins(id,place,at=new Date().toISOString(),driverId=null){
 const args=[at,id],where=[];if(place){where.push('place_key=?');args.push(place)}if(driverId){where.push('driver_id=?');args.push(driverId)}
 db.prepare("UPDATE shipment_checkins SET departed_at=MAX(arrived_at,?) WHERE shipment_id=? AND departed_at IS NULL"+(where.length?' AND '+where.join(' AND '):'')).run(...args);
}
export function checkinsFor(id,now=Date.now()){
 return checkinDurations(db.prepare('SELECT c.*,u.name AS driver_name FROM shipment_checkins c JOIN users u ON u.id=c.driver_id WHERE shipment_id=? ORDER BY c.arrived_at').all(id),now);
}
