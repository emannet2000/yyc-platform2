import {register,login,currentActor,updateProfile,changePassword,createBroker,listBrokers,setDisabled,loadActor} from './service.js';
import {requestLink,redeem,assistedReset,makeLink,limit} from '../accounts/service.js';
import {db} from '../../db/index.js';
import {send,fail} from '../http.js';

/** opts.role: the only role this app's login accepts. opts.allowRegister: whether sign-up exists here.
 *  opts.allowTeam: brokers can add and disable broker accounts (broker app). */
export default async function authRoutes(app,{role,allowRegister=false,allowTeam=false}){
  const issue=actor=>({token:app.jwt.sign({sub:actor.user_id||actor.id,role:actor.role,ver:actor.auth_version}),actor});

  app.post('/auth/request-link',(req,reply)=>send(reply,()=>requestLink(role,req.body?.purpose,req.body?.email,req.ip)));
  app.post('/auth/redeem',(req,reply)=>send(reply,async()=>{limit('redeem:'+req.ip,20);return redeem(role,req.body)}));
  app.post('/auth/send-verification',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>{const a=currentActor(req);limit('verify:'+req.user.sub,3);return makeLink({id:req.user.sub,role,email:a.email},'verify')}));
  if(role==='broker'){
    app.get('/accounts',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>db.prepare('SELECT id,name,email,role,email_verified_at,disabled FROM users ORDER BY name').all()));
    app.post('/accounts/:id/reset',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>assistedReset(currentActor(req),req.params.id)));
  }
  app.post('/auth/login',(req,reply)=>send(reply,async()=>issue(await login({...req.body,role,ip:req.ip}))));
  if(allowRegister)
    app.post('/auth/register',(req,reply)=>send(reply,async()=>issue(await (async()=>{limit('register:'+req.ip,10);limit('register:global:'+role,100,24*3600e3);const actor=await register({...req.body,role});makeLink({id:actor.id,role,email:actor.email},'verify');return actor})())));
  app.get('/me',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>currentActor(req)));
  app.patch('/me',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>updateProfile(currentActor(req),req.body)));
  // Changing the password signs out other devices, so this device gets a fresh token.
  app.post('/me/password',{preHandler:[app.auth]},(req,reply)=>send(reply,async()=>issue(await changePassword(currentActor(req),req.body))));
  if(allowTeam){
    app.get('/team',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>listBrokers()));
    app.post('/team',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>createBroker(req.body,currentActor(req))));
    app.post('/team/:id/disable',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>setDisabled(currentActor(req),req.params.id,true)));
    app.post('/team/:id/enable',{preHandler:[app.auth]},(req,reply)=>send(reply,()=>setDisabled(currentActor(req),req.params.id,false)));
  }
}
