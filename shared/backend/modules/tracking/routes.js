import {trackShipment,reportPosition,fleet,simulateMove} from './service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';

/**
 * opts.allowReport: drivers can send their phone's GPS position (driver app).
 * opts.allowFleet:  map of every truck (broker app).
 * opts.allowDemo:   simulate a driver moving along the route, for demos without a phone (broker app).
 */
export default async function trackingRoutes(app,{allowReport=false,allowFleet=false,allowDemo=false}){
  const auth={preHandler:[app.auth]};
  app.get('/tracking/:id',auth,(req,reply)=>send(reply,()=>
    trackShipment(findVisible(currentActor(req),req.params.id))));
  if(allowReport)
    app.post('/tracking/position',auth,(req,reply)=>send(reply,()=>reportPosition(currentActor(req),req.body)));
  if(allowFleet)
    app.get('/tracking/fleet',auth,(req,reply)=>send(reply,()=>fleet()));
  if(allowDemo)
    app.post('/demo/advance',auth,(req,reply)=>send(reply,()=>simulateMove(req.body?.shipmentId)));
}
