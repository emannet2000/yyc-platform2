import {listEvents} from './service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';

export default async function eventRoutes(app){
  app.get('/shipments/:id/events',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>{
    const s=findVisible(currentActor(req),req.params.id);
    return listEvents(s.id);
  }));
}
