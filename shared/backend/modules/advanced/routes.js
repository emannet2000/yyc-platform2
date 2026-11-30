import {limit} from '../accounts/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';
import {once} from '../../idempotency.js';
import {manifest,addUnit,removeUnit,scan,resetScan,labelSvg} from '../custody/service.js';
import {receiverPortal,receiverUpdate,receiverRequests,decideReceiver} from '../receiver/service.js';
import {fleet,saveFleet,fleetEvent,maintenance} from '../fleet/service.js';
import {planDispatch,planningRuns,planningRun,applyPlan} from '../planning/service.js';
import {exceptionRisks} from '../risk/service.js';
import {charges,proposeCharges,decideCharge} from '../surcharges/service.js';
import {claimOptions,claimPhotos,claims,claimDetail,openClaim,updateClaim,settleClaim} from '../claims/service.js';
import {integrations,createClient,revokeClient,createEndpoint,changeEndpoint,retryWebhook,apiActor,apiBook,apiShipments,apiShipment} from '../integrations/service.js';
import {accounting,authorizeAccounting,connectAccounting,disconnectAccounting,queueAccounting,resolveAccounting} from '../accounting/service.js';
export default async function advancedRoutes(app,{role}){
 const auth={preHandler:[app.auth]},get=(p,f)=>app.get(p,auth,(r,q)=>send(q,()=>f(currentActor(r),r))),post=(p,f)=>app.post(p,auth,(r,q)=>send(q,()=>f(currentActor(r),r)));
 get('/shipments/:id/advanced',(a,r)=>({manifest:manifest(a,r.params.id),receiver:receiverRequests(a,r.params.id),charges:a.role==='broker'||a.role==='store'&&['owner','admin','billing'].includes(a.store_permission||'owner')?charges(a,r.params.id):[]}));
 get('/shipments/:id/manifest',(a,r)=>manifest(a,r.params.id));
 app.get('/shipments/:id/units/:unit/label.svg',auth,(r,q)=>send(q,()=>q.type('image/svg+xml').header('Content-Disposition','attachment; filename=cargo-label.svg').send(labelSvg(currentActor(r),r.params.id,r.params.unit))));
 if(role!=='driver'){
  post('/shipments/:id/units',(a,r)=>addUnit(a,r.params.id,r.body));post('/shipments/:id/units/:unit/delete',(a,r)=>removeUnit(a,r.params.id,r.params.unit));
  get('/claims/options',a=>claimOptions(a));get('/claims/options/:id',(a,r)=>claimPhotos(a,r.params.id));
  get('/claims',(a,r)=>claims(a,r.query));get('/claims/:id',(a,r)=>claimDetail(a,r.params.id));post('/claims',(a,r)=>openClaim(a,r.body));post('/claims/:id',(a,r)=>updateClaim(a,r.params.id,r.body));
  get('/integrations',(a,r)=>integrations(a,r.query.store_id));post('/integrations/clients',(a,r)=>createClient(a,r.body));post('/integrations/clients/:id/revoke',(a,r)=>revokeClient(a,r.params.id,r.body?.store_id));
  post('/integrations/endpoints',(a,r)=>createEndpoint(a,r.body));post('/integrations/endpoints/:id',(a,r)=>changeEndpoint(a,r.params.id,r.body));post('/integrations/deliveries/:id/retry',(a,r)=>retryWebhook(a,r.params.id,r.body?.store_id));
 }
 if(role!=='store'){get('/fleet',a=>fleet(a));post('/fleet/events',(a,r)=>fleetEvent(a,r.body))}
 if(role==='driver')post('/shipments/:id/custody',(a,r)=>once(a,r.headers['idempotency-key'],r.url,r.body,()=>scan(a,r.params.id,r.body)));
 if(role==='broker'){
  post('/shipments/:id/custody/reset',(a,r)=>resetScan(a,r.params.id,r.body));post('/shipments/:id/receiver/decision',(a,r)=>decideReceiver(a,r.params.id,r.body));
  post('/shipments/:id/surcharges',(a,r)=>proposeCharges(a,r.params.id));post('/shipments/:id/surcharges/decision',(a,r)=>decideCharge(a,r.params.id,r.body));
  post('/claims/:id/settle',(a,r)=>settleClaim(a,r.params.id,r.body));
  post('/fleet',(a,r)=>saveFleet(a,r.body));post('/fleet/maintenance',(a,r)=>maintenance(a,r.body));
  get('/planning',a=>planningRuns(a));post('/planning',(a,r)=>planDispatch(a,r.body));get('/planning/:id',(a,r)=>planningRun(a,r.params.id));post('/planning/:id/apply',(a,r)=>applyPlan(a,r.params.id,r.body?.index));
  get('/risk',a=>exceptionRisks(a));get('/accounting',a=>accounting(a));post('/accounting/authorize',a=>authorizeAccounting(a));post('/accounting/disconnect',a=>disconnectAccounting(a));post('/accounting/queue',a=>queueAccounting(a));post('/accounting/jobs/:id',(a,r)=>resolveAccounting(a,r.params.id,r.body));
  app.get('/accounting/callback',(r,q)=>send(q,async()=>{await connectAccounting(r.query);return q.redirect('/#/accounting')}));
 }
 if(role==='store'){
  app.get('/public/receiver/:token',(r,q)=>send(q,()=>{limit('receiver-read:'+r.ip,60,60000);q.header('Cache-Control','no-store');return receiverPortal(r.params.token)}));
  app.post('/public/receiver/:token',(r,q)=>send(q,()=>receiverUpdate(r.params.token,r.body,r.ip)));
  app.get('/customer-api/v1/shipments',(r,q)=>send(q,()=>apiShipments(apiActor(r.headers.authorization,'shipments:read'),r.query)));
  app.get('/customer-api/v1/shipments/:id',(r,q)=>send(q,()=>apiShipment(apiActor(r.headers.authorization,'shipments:read'),r.params.id)));
  app.post('/customer-api/v1/shipments',(r,q)=>send(q,()=>apiBook(apiActor(r.headers.authorization,'bookings:write'),r.headers['idempotency-key'],r.body)));
 }
}
