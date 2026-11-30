import {once} from '../../idempotency.js';
import {completeStop,stopsOf} from './service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';
/** opts.allowComplete: the driver app completes stops. */
export default async function stopRoutes(app,{allowComplete=false}){
  const auth={preHandler:[app.auth]};
  app.get('/shipments/:id/stops',auth,(req,reply)=>send(reply,()=>stopsOf(findVisible(currentActor(req),req.params.id).id)));
  if(allowComplete)app.post('/shipments/:id/stops/:stopId/complete',auth,(req,reply)=>send(reply,()=>{
    const actor=currentActor(req);return once(actor,req.headers['idempotency-key'],req.url,req.body,()=>completeStop(actor,findVisible(actor,req.params.id),req.params.stopId,req.body));
  }));
}
