import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
export function publishShipment(eventId,id){
 const s=db.prepare('SELECT * FROM shipments WHERE id=?').get(id);if(!s)return;
 const payload=JSON.stringify({id:eventId,type:'shipment.updated',created_at:new Date().toISOString(),data:{id:s.id,status:s.status,customer_ref:s.customer_ref,po_number:s.po_number,pickup:s.pickup,destination:s.destination,requested_date:s.requested_date,window:s.window}});
 for(const e of db.prepare('SELECT id FROM webhook_endpoints WHERE store_id=? AND active=1').all(s.store_id))db.prepare('INSERT OR IGNORE INTO webhook_deliveries(id,endpoint_id,event_id,payload) VALUES(?,?,?,?)').run(nanoid(),e.id,eventId,payload);
}
