import {geocode} from './service.js';
import {fail,send} from '../http.js';

/** Address search, used to show an address on a map before a delivery is requested. */
export default async function geoRoutes(app){
  app.get('/geo/search',{preHandler:[app.auth]},(req,reply)=>send(reply,async()=>{
    const q=String(req.query.q||'').slice(0,200);
    if(q.trim().length<3)throw fail(400,'Type an address');
    const hit=await geocode(q);
    if(!hit)throw fail(404,'Address not found on the map. Drag the pin to the right spot.');
    return hit;
  }));
}
