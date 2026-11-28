import {listTemplates,saveTemplate,updateTemplate,deleteTemplate,bookTemplate} from './service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';
export default async function templateRoutes(app){
  const auth={preHandler:[app.auth]};
  app.get('/templates',auth,(req,reply)=>send(reply,()=>listTemplates(currentActor(req))));
  app.post('/templates',auth,(req,reply)=>send(reply,()=>saveTemplate(currentActor(req),req.body)));
  app.patch('/templates/:id',auth,(req,reply)=>send(reply,()=>updateTemplate(currentActor(req),req.params.id,req.body)));
  app.delete('/templates/:id',auth,(req,reply)=>send(reply,()=>deleteTemplate(currentActor(req),req.params.id)));
  app.post('/templates/:id/book',auth,(req,reply)=>send(reply,()=>bookTemplate(currentActor(req),req.params.id,req.body)));
}
