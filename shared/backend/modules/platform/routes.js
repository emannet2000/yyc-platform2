import {previewImport,commitImport,importTemplate} from '../productivity/imports.js';
import {deliveryViews,saveView,deleteView,deliveryCsv} from '../productivity/views.js';
import {followups,saveFollowup} from '../productivity/followups.js';
import {arrive} from '../checkins/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';
import {team,invite,memberAccess,locations,saveLocation,deleteLocation} from '../customers/service.js';
import {attention,assignAttention,operationalReport} from '../operations/service.js';
import {agreements,saveAgreement} from '../agreements/service.js';
import {messages,postMessage,readMessages} from '../conversations/service.js';
import {trips,saveTrip,tripPlan} from '../trips/service.js';
import {checkout,verifyWebhook,processPayment,paymentEvents,reconcile,remindInvoices} from '../payments/service.js';
import {once} from '../../idempotency.js';
export default async function platformRoutes(app,{role}){
 const auth={preHandler:[app.auth]};
 const get=(path,fn)=>app.get(path,auth,(req,reply)=>send(reply,()=>fn(currentActor(req),req)));
 const post=(path,fn)=>app.post(path,auth,(req,reply)=>send(reply,()=>fn(currentActor(req),req)));
 get('/delivery-views',a=>deliveryViews(a));post('/delivery-views',(a,r)=>saveView(a,r.body));post('/delivery-views/:id/delete',(a,r)=>deleteView(a,r.params.id));
 app.get('/shipments.csv',auth,(req,reply)=>send(reply,()=>reply.type('text/csv; charset=utf-8').header('Content-Disposition','attachment; filename=deliveries.csv').send('\uFEFF'+deliveryCsv(currentActor(req),req.query))));
 if(role==='driver')post('/shipments/:id/check-in',(a,r)=>once(a,r.headers['idempotency-key'],r.url,r.body,()=>arrive(a,r.params.id,r.body)));
 get('/shipments/:id/messages',(a,r)=>messages(a,r.params.id));
 post('/shipments/:id/messages',(a,r)=>once(a,r.headers['idempotency-key'],r.url,r.body,()=>postMessage(a,r.params.id,r.body)));
 post('/shipments/:id/messages/read',(a,r)=>readMessages(a,r.params.id,r.body?.last_row));
 if(role==='store'){
  app.get('/booking-import/template.csv',auth,(req,reply)=>reply.type('text/csv; charset=utf-8').header('Content-Disposition','attachment; filename=booking-template.csv').send('\uFEFF'+importTemplate()));
  post('/booking-import/preview',(a,r)=>previewImport(a,r.body));post('/booking-import/commit',(a,r)=>commitImport(a,r.body));
  get('/customer-team',a=>team(a));post('/customer-team/invite',(a,r)=>invite(a,r.body));post('/customer-team/:id',(a,r)=>memberAccess(a,r.params.id,r.body));
  get('/locations',a=>locations(a));post('/locations',(a,r)=>saveLocation(a,r.body));post('/locations/:id/delete',(a,r)=>deleteLocation(a,r.params.id));
 }
 if(role==='broker'){
  get('/followups',(a,r)=>followups(a,r.query));post('/followups',(a,r)=>saveFollowup(a,r.body));
  get('/attention',a=>attention(a));post('/attention/assign',(a,r)=>assignAttention(a,r.body?.key,r.body));
  get('/operations-report',(a,r)=>operationalReport(a,r.query));
  get('/rate-agreements',a=>agreements(a));post('/rate-agreements',(a,r)=>saveAgreement(a,r.body));
  post('/trips',(a,r)=>saveTrip(a,r.body));
  get('/payment-events',a=>paymentEvents(a));post('/payment-events/:id/reconcile',(a,r)=>reconcile(a,r.params.id,r.body));
  post('/invoice-reminders',(a,r)=>remindInvoices(a));
 }
 if(role!=='store'){get('/trips',a=>trips(a));get('/trips/:id',(a,r)=>tripPlan(a,r.params.id))}
 if(role!=='driver')post('/invoices/:id/checkout',(a,r)=>checkout(a,r.params.id));
 if(role==='store')await app.register(async webhook=>{
  webhook.removeContentTypeParser('application/json');
  webhook.addContentTypeParser('application/json',{parseAs:'buffer'},(req,body,done)=>done(null,body));
  webhook.post('/payments/webhook',(req,reply)=>send(reply,()=>processPayment(verifyWebhook(req.body,req.headers['stripe-signature']))));
 });
}
