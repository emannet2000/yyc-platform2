import {suggestPrice} from './service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';
export default async function pricingRoutes(app){
  app.get('/shipments/:id/price-suggestion',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>
    suggestPrice(findVisible(currentActor(req),req.params.id))));
}
