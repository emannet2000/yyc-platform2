// Public tracking page data for the person receiving the goods. No login: the link's random token is the key.
// Shows only what a recipient needs: status, destination, ETA and the truck while it's on the way.
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {trackShipment} from '../tracking/service.js';
import {ms} from '../../time.js';

const LINK_DAYS_AFTER_DELIVERY=7;

export async function publicTracking(token){
  if(!/^[a-f0-9]{24}$/.test(String(token)))throw fail(404,'Tracking link not found');
  const s=db.prepare('SELECT s.*,u.name AS store_name FROM shipments s JOIN users u ON u.id=s.store_id WHERE s.track_token=?').get(token);
  if(!s||s.status==='Cancelled')throw fail(404,'Tracking link not found');
  if(['Delivered','Returned'].includes(s.status)&&(!s.arrived_at||Date.now()-ms(s.arrived_at)>LINK_DAYS_AFTER_DELIVERY*864e5))throw fail(410,'This delivery was completed and the link has expired');
  const t=await trackShipment(s);
  const live=['Assigned','In transit'].includes(s.status);
  return {id:s.id,status:s.status,from:s.store_name,destination:s.destination,date:s.requested_date,window:s.window,
    destinationPin:t.destination,pickupPin:s.status==='Assigned'?t.pickup:null,
    position:live&&t.position?{lat:t.position.lat,lng:t.position.lng,recorded_at:t.position.recorded_at,fresh:t.position.fresh}:null,
    eta:live&&t.eta?{to:t.eta.to,arrive_at:t.eta.arrive_at,duration_s:t.eta.duration_s,distance_m:t.eta.distance_m,stale:t.eta.stale}:null,
    remaining:live?t.eta?.remaining||null:null,
    picked_up_at:s.picked_up_at,arrived_at:s.arrived_at,recipient:s.status==='Delivered'?s.recipient:null};
}
