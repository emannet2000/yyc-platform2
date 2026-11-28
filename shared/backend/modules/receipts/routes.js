import {buildReceipt,buildStatement,sendWeeklyStatements} from './service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {extraChecks} from '../alerts/service.js';
import {fail} from '../http.js';

/** Delivery receipt PDF (anyone who can see the delivery) and weekly pay statement PDF (driver: own; broker: any).
 *  opts.weeklyEmails: send drivers their statement every Monday (broker app only, so it runs once). */
export default async function receiptRoutes(app,{role,weeklyEmails=false}){
  const auth={preHandler:[app.auth]};
  const pdf=async(reply,name,make)=>{
    try{
      const buf=await make();
      return reply.type('application/pdf').header('Content-Disposition',`inline; filename="${name}"`)
        .header('Cache-Control','private, no-store').send(buf);
    }catch(e){
      if(!e.status)reply.log.error(e);
      return reply.code(e.status||500).send({error:e.status?e.message:'Server error'});
    }
  };

  app.get('/shipments/:id/receipt.pdf',auth,(req,reply)=>pdf(reply,`${req.params.id}-receipt.pdf`,()=>
    buildReceipt(findVisible(currentActor(req),req.params.id).id)));

  if(role==='driver'||role==='broker')
    app.get('/money/statement.pdf',auth,(req,reply)=>pdf(reply,`yyc-statement-${req.query.week||'this-week'}.pdf`,()=>{
      const actor=currentActor(req);
      if(req.query.week&&!/^\d{4}-\d\d-\d\d$/.test(req.query.week))throw fail(400,'Week must be a date like 2026-11-23');
      const driverId=actor.role==='driver'?actor.id:req.query.driver;
      if(!driverId)throw fail(400,'Choose a driver');
      return buildStatement(driverId,req.query.week);
    }));

  if(weeklyEmails)extraChecks.push(()=>sendWeeklyStatements());
}
