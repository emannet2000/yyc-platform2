import {invoiceEntry,reversePayout,settleException} from './service.js';
import {listInvoices,getInvoice,payInvoice,voidInvoice,listPayouts,payPayouts,statement,invoiceCsv,payoutCsv,METHODS} from './service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';

export default async function moneyRoutes(app,{role}){
  const auth={preHandler:[app.auth]};
  const csv=(reply,name,body)=>{reply.header('Content-Type','text/csv; charset=utf-8').header('Content-Disposition',`attachment; filename="${name}"`);return '\uFEFF'+body};  // BOM so Excel reads accents
  app.get('/money/methods',auth,(req,reply)=>send(reply,()=>METHODS));
  app.get('/money/statement',auth,(req,reply)=>send(reply,()=>statement(currentActor(req),req.query.week)));
  if(role!=='driver'){
    app.get('/invoices',auth,(req,reply)=>send(reply,()=>listInvoices(currentActor(req),req.query)));
    app.get('/invoices.csv',auth,(req,reply)=>send(reply,()=>csv(reply,'invoices.csv',invoiceCsv(listInvoices(currentActor(req),req.query)))));
    app.get('/invoices/:id',auth,(req,reply)=>send(reply,()=>getInvoice(currentActor(req),req.params.id)));
  }
  if(role!=='store'){
    app.get('/payouts',auth,(req,reply)=>send(reply,()=>listPayouts(currentActor(req),req.query)));
    app.get('/payouts.csv',auth,(req,reply)=>send(reply,()=>csv(reply,'payouts.csv',payoutCsv(listPayouts(currentActor(req),req.query)))));
  }
  if(role==='broker'){
    app.post('/invoices/:id/entries',auth,(req,reply)=>send(reply,()=>invoiceEntry(currentActor(req),req.params.id,req.body)));
    app.post('/payouts/:id/reverse',auth,(req,reply)=>send(reply,()=>reversePayout(currentActor(req),req.params.id,req.body)));
    app.post('/shipments/:id/settle',auth,(req,reply)=>send(reply,()=>settleException(currentActor(req),req.params.id,req.body)));
    app.post('/invoices/:id/pay',auth,(req,reply)=>send(reply,()=>payInvoice(currentActor(req),req.params.id,req.body)));
    app.post('/invoices/:id/void',auth,(req,reply)=>send(reply,()=>voidInvoice(currentActor(req),req.params.id,req.body)));
    app.post('/payouts/pay',auth,(req,reply)=>send(reply,()=>payPayouts(currentActor(req),req.body)));
  }
}
