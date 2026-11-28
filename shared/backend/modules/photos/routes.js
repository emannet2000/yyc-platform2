import fs from 'node:fs';
import {listPhotos,getPhoto,photoPath,savePhoto} from './service.js';
import {findVisible} from '../shipments/service.js';
import {recordEvent} from '../events/service.js';
import {db} from '../../db/index.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';

/** Photo list, the image itself, and adding an extra photo. Pickup/delivery photos come with those actions. */
export default async function photoRoutes(app){
  const auth={preHandler:[app.auth]};

  app.get('/shipments/:id/photos',auth,(req,reply)=>send(reply,()=>
    listPhotos(findVisible(currentActor(req),req.params.id).id)));

  app.post('/shipments/:id/photos',auth,(req,reply)=>send(reply,()=>{
    const actor=currentActor(req),s=findVisible(actor,req.params.id);
    let id;
    db.transaction(()=>{id=savePhoto(actor,s,'other',req.body||{});recordEvent(s.id,'Photo added',actor)})();
    return {id};
  }));

  // Images are fetched with the login token like any API call, so photos never get a public URL.
  app.get('/photos/:id',auth,async(req,reply)=>{
    let p,full;
    try{
      p=getPhoto(req.params.id);
      findVisible(currentActor(req),p.shipment_id);
      full=photoPath(p);
    }catch(e){return reply.code(e.status||500).send({error:e.status?e.message:'Server error'})}
    reply.header('Cache-Control','private, max-age=86400').type(p.mime);
    return reply.send(fs.createReadStream(full));
  });
}
