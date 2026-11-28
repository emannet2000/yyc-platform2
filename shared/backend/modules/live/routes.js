import {subscribe} from './service.js';
import {currentActor} from '../auth/service.js';

/** GET /live — an event stream: "position" (a truck moved) and "shipment" (a delivery changed). */
export default async function liveRoutes(app){
  app.get('/live',{preHandler:[app.auth]},(req,reply)=>{
    const actor=currentActor(req);
    reply.hijack();
    reply.raw.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform',
      Connection:'keep-alive','X-Accel-Buffering':'no'});
    subscribe(actor,reply.raw,fn=>req.raw.on('close',fn));
  });
}
