import {listDrivers,approveDriver,rejectDriver,getAvailability,setAvailability} from './service.js';
import {driverScore} from '../ratings/service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {send,fail} from '../http.js';

const brokerOnly=req=>{if(req.user.role!=='broker')throw fail(403,'Broker only')};

/** Broker app: list and approve. Driver app (opts.self): own availability and score. */
export default async function driverRoutes(app,{self=false}={}){
  if(self){
    app.get('/drivers/me/availability',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>getAvailability(req.user.sub)));
    app.put('/drivers/me/availability',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>setAvailability(req.user.sub,req.body)));
    app.get('/drivers/me/score',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>driverScore(req.user.sub)));
    return;
  }
  // ?shipment=<id> marks which drivers' trucks fit that load.
  app.get('/drivers',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>{
    brokerOnly(req);
    return listDrivers(req.query.shipment?findVisible(currentActor(req),req.query.shipment):null);
  }));
  app.post('/drivers/:id/approve',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>{brokerOnly(req);return approveDriver(req.params.id)}));
  app.post('/drivers/:id/reject',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>{brokerOnly(req);return rejectDriver(req.params.id,req.body)}));
}
