import {trackShipment,reportPosition,fleet} from './service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';

/**
 * opts.allowReport: drivers can send their phone's GPS position (driver app).
 * opts.allowFleet:  map of every truck (broker app).
 */
export default async function trackingRoutes(app,{allowReport=false,allowFleet=false}){
  const auth={preHandler:[app.auth]};
  app.get('/tracking/:id',auth,(req,reply)=>send(reply,()=>
    trackShipment(findVisible(currentActor(req),req.params.id))));
  if(allowReport)
    app.post('/tracking/position',auth,(req,reply)=>send(reply,()=>reportPosition(currentActor(req),req.body)));
  if(allowFleet)
    app.get('/tracking/fleet',auth,(req,reply)=>send(reply,()=>fleet()));
}
