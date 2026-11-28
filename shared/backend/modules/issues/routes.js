import {listIssues,reportIssue,resolveIssue,REASONS} from './service.js';
import {findVisible} from '../shipments/service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';

/** opts.allowResolve: whether this app can close issues (broker app only). */
export default async function issueRoutes(app,{allowResolve=false}){
  const auth={preHandler:[app.auth]};

  app.get('/issues/reasons',auth,()=>REASONS);
  app.get('/issues',auth,(req,reply)=>send(reply,()=>
    listIssues(currentActor(req),{openOnly:req.query.open==='1'})));
  if(allowResolve)
    app.post('/issues/:id/resolve',auth,(req,reply)=>send(reply,()=>
      resolveIssue(currentActor(req),req.params.id,req.body)));

  app.get('/shipments/:id/issues',auth,(req,reply)=>send(reply,()=>{
    const actor=currentActor(req);
    return listIssues(actor,{shipmentId:findVisible(actor,req.params.id).id});
  }));
  app.post('/shipments/:id/issues',auth,(req,reply)=>send(reply,()=>{
    const actor=currentActor(req);
    return reportIssue(actor,findVisible(actor,req.params.id),req.body);
  }));
}
