import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';

/** Append a line to a shipment's history. `actor` may be null for system events. */
export function recordEvent(shipmentId,text,actor=null,source='api'){
  db.prepare('INSERT INTO shipment_events(id,shipment_id,text,actor_id,actor_label,source) VALUES(?,?,?,?,?,?)')
    .run(nanoid(),shipmentId,text,actor?.id??null,actor?(actor.name||actor.email):'system',source);
}

export const listEvents=shipmentId=>db.prepare(
  'SELECT id,text,actor_label,source,recorded_at FROM shipment_events WHERE shipment_id=? ORDER BY recorded_at,rowid').all(shipmentId);
