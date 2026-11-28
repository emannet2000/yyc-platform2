import {rate,ratingFor} from './service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';
export default async function ratingRoutes(app,{allowRate=false}){
  const auth={preHandler:[app.auth]};
  app.get('/shipments/:id/rating',auth,(req,reply)=>send(reply,()=>({rating:ratingFor(findVisible(currentActor(req),req.params.id).id)})));
  if(allowRate)app.post('/shipments/:id/rating',auth,(req,reply)=>send(reply,()=>{
    const actor=currentActor(req);return rate(actor,findVisible(actor,req.params.id),req.body);
  }));
}
