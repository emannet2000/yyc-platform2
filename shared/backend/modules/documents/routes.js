import fs from 'node:fs';
import {listDocs,uploadDoc,verifyDoc,docFile,missingDocs,checkDocuments,KINDS} from './service.js';
import {raise,clear,extraChecks} from '../alerts/service.js';
import {currentActor} from '../auth/service.js';
import {send,fail} from '../http.js';

/** Driver app (allowUpload): own documents. Broker app (allowVerify): any driver's, verify, and expiry checks. */
export default async function documentRoutes(app,{allowUpload=false,allowVerify=false}){
  const auth={preHandler:[app.auth]};
  app.get('/documents/kinds',auth,()=>KINDS);
  if(allowUpload){
    app.get('/documents',auth,(req,reply)=>send(reply,()=>({items:listDocs(req.user.sub),missing:missingDocs(req.user.sub)})));
    app.post('/documents',auth,(req,reply)=>send(reply,()=>uploadDoc(currentActor(req),req.body)));
  }
  if(allowVerify){
    extraChecks.push(()=>checkDocuments({raise,clear}));
    app.get('/drivers/:id/documents',auth,(req,reply)=>send(reply,()=>({items:listDocs(req.params.id),missing:missingDocs(req.params.id)})));
    app.post('/documents/:id/verify',auth,(req,reply)=>send(reply,()=>verifyDoc(currentActor(req),req.params.id)));
  }
  app.get('/documents/:id/file',auth,async(req,reply)=>{
    let f;
    try{f=docFile(currentActor(req),req.params.id)}catch(e){return reply.code(e.status||500).send({error:e.message})}
    reply.header('Cache-Control','private, max-age=3600').type(f.mime);
    return reply.send(fs.createReadStream(f.full));
  });
}
