import {register,login,currentActor,updateProfile,changePassword,createBroker,listBrokers,setDisabled} from './service.js';
import {send,fail} from '../http.js';

/** opts.role: the only role this app's login accepts. opts.allowRegister: whether sign-up exists here.
 *  opts.allowTeam: brokers can add and disable broker accounts (broker app). */
export default async function authRoutes(app,{role,allowRegister=false,allowTeam=false}){
  const issue=actor=>({token:app.jwt.sign({sub:actor.id,role:actor.role}),actor});

  app.post('/auth/login',(req,reply)=>send(reply,async()=>issue(await login({...req.body,role,ip:req.ip}))));
  if(allowRegister)
    app.post('/auth/register',(req,reply)=>send(reply,async()=>issue(await register({...req.body,role}))));
  app.get('/me',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>currentActor(req)));
  app.patch('/me',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>updateProfile(currentActor(req),req.body)));
  // Changing the password signs out other devices, so this device gets a fresh token.
  app.post('/me/password',{preHandler:[app.auth]},(req,reply)=>send(reply,async()=>issue(await changePassword(currentActor(req),req.body))));
  if(allowTeam){
    app.get('/team',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>listBrokers()));
    app.post('/team',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>createBroker(req.body)));
    app.post('/team/:id/disable',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>setDisabled(currentActor(req),req.params.id,true)));
    app.post('/team/:id/enable',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>setDisabled(currentActor(req),req.params.id,false)));
  }
}
