import {publishShipment} from '../integrations/outbox.js';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';

/** Append a line to a shipment's history. `actor` may be null for system events. */
export function recordEvent(shipmentId,text,actor=null,source='api',audience='all'){
  const eventId=nanoid();
  db.prepare('INSERT INTO shipment_events(id,shipment_id,text,actor_id,actor_label,source,audience) VALUES(?,?,?,?,?,?,?)')
    .run(eventId,shipmentId,text,actor?.user_id??actor?.id??null,actor?(actor.name||actor.email):'system',source,audience);
  if(audience==='all')publishShipment(eventId,shipmentId);
}

export function canReadEvent(actor,event){
 if(event.audience==='all'||!event.audience||actor?.role==='broker')return true;
 if(event.audience==='billing')return actor?.role==='store'&&['owner','admin','billing'].includes(actor.store_permission||'owner');
 if(event.audience==='pay')return actor?.role==='driver';
 return false;
}
export const listEvents=(shipmentId,actor)=>db.prepare(
 'SELECT id,text,actor_label,source,audience,recorded_at FROM shipment_events WHERE shipment_id=? ORDER BY recorded_at,rowid').all(shipmentId).filter(e=>canReadEvent(actor,e));
