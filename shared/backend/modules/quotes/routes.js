import {quoteHistory} from './service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';

export default async function quoteRoutes(app){
  app.get('/shipments/:id/quotes',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>{
    const actor=currentActor(req);
    return quoteHistory(findVisible(actor,req.params.id),actor);
  }));
}
