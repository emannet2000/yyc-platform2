import {listShipments,searchShipments,findVisible,serialize,createShipment,transition} from './service.js';
import {ratingFor} from '../ratings/service.js';
import {stopsOf} from '../stops/service.js';
import {ACTIONS} from './policy.js';
import {listEvents} from '../events/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';
import {receiverNotices} from '../notifications/receiver.js';

/** opts.actions: which workflow actions this app exposes. opts.allowCreate: whether new requests can be made here. */
export default async function shipmentRoutes(app,{actions=ACTIONS,allowCreate=false}){
  const auth={preHandler:[app.auth]};

  app.get('/shipments',auth,(req,reply)=>send(reply,()=>listShipments(currentActor(req))));
  app.get('/shipments/search',auth,(req,reply)=>send(reply,()=>searchShipments(currentActor(req),req.query)));

  app.get('/shipments/:id',auth,(req,reply)=>send(reply,()=>{
    const actor=currentActor(req);
    const s=findVisible(actor,req.params.id);
    return {...serialize(s,actor),events:listEvents(s.id),rating:ratingFor(s.id),stops:stopsOf(s.id),
      receiver_notices:actor.role==='driver'?[]:receiverNotices(s.id)};
  }));

  if(allowCreate)
    app.post('/shipments',auth,(req,reply)=>send(reply,()=>createShipment(currentActor(req),req.body)));

  for(const action of actions){
    app.post('/shipments/:id/'+action,auth,(req,reply)=>send(reply,()=>
      transition(currentActor(req),req.params.id,action,req.body||{})));
  }
}
