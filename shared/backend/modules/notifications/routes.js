import {listNotifications,markRead,setPreferences} from './service.js';
import {currentActor} from '../auth/service.js';
import {send} from '../http.js';

export default async function notificationRoutes(app){
  const auth={preHandler:[app.auth]};
  app.get('/notifications',auth,(req,reply)=>send(reply,()=>listNotifications(currentActor(req))));
  app.post('/notifications/read',auth,(req,reply)=>send(reply,()=>markRead(currentActor(req),req.body)));
  app.patch('/me/notifications',auth,(req,reply)=>send(reply,()=>setPreferences(currentActor(req),req.body)));
}
