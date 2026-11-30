import argon2 from 'argon2';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {auditLog} from '../audit/service.js';
import {notify,notifyBrokers} from '../notifications/service.js';

export function loadActor(id){
  const u=db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if(!u)return null;
  const base={id:u.id,role:u.role,email:u.email,name:u.name,phone:u.phone,user_id:u.id,auth_version:u.auth_version,email_verified_at:u.email_verified_at,notify_email:u.notify_email??1,notify_sms:u.notify_sms??0};
  if(u.role==='store'){const member=db.prepare('SELECT * FROM store_members WHERE user_id=?').get(id);if(member&&(!member.active||db.prepare('SELECT disabled FROM users WHERE id=?').get(member.store_id)?.disabled))return null;const storeId=member?.store_id||id;return {...db.prepare('SELECT * FROM stores WHERE id=?').get(storeId),...base,id:storeId,store_permission:member?.permission||'owner'}};
  if(u.role==='driver')return{...base,...db.prepare('SELECT * FROM drivers WHERE id=?').get(id)};
  return base;
}

/** The logged-in user for a request (after app.auth has verified the token). */
export function currentActor(req){
  const actor=loadActor(req.user.sub);
  if(!actor)throw fail(401,'Account no longer exists');
  return actor;
}

export async function register(body){
  const {role,password,name,phone,address,truck,plate,type,kg,pallets,area,liftgate}=body||{};
  const email=String(body?.email||'').trim().toLowerCase();
  if(!role||!email||!password||!String(name||'').trim())throw fail(400,'Missing fields');
  if(!['store','driver'].includes(role))throw fail(403,'Broker registration is invite-only');
  if(!EMAIL_RE.test(email))throw fail(400,'Enter a valid email');
  if(String(password).length<8)throw fail(400,'Password must be at least 8 characters');
  if(db.prepare('SELECT 1 FROM users WHERE lower(email)=lower(?)').get(email))throw fail(409,'Email already registered');
  const id=nanoid();const hash=await argon2.hash(password);
  db.transaction(()=>{
    db.prepare('INSERT INTO users(id,role,email,password_hash,name,phone) VALUES(?,?,?,?,?,?)').run(id,role,email,hash,name,phone||null);
    if(role==='store')db.prepare('INSERT INTO stores(id,address) VALUES(?,?)').run(id,address||'');
    else db.prepare('INSERT INTO drivers(id,truck,plate,type,kg,pallets,area,liftgate,approved) VALUES(?,?,?,?,?,?,?,?,0)')
      .run(id,truck||'',plate||'',type||'Box truck',Number(kg)||0,Number(pallets)||0,area||'',liftgate==='Yes'||liftgate===true?1:0);
  })();
  setImmediate(()=>notifyBrokers({kind:'account',title:`New ${role} registered`,body:`${String(name).trim()} (${email}) just created an account.`}));
  return loadActor(id);
}

// Login attempt limit: 5 wrong passwords for one email from one address = locked for 15 minutes.
// The client IP can be spoofed through X-Forwarded-For when behind proxies, so each email also has
// its own limit across all addresses. (Kept in memory per app process; resets on restart.)
const WINDOW_MS=15*60e3,MAX_FAILS=5,MAX_FAILS_PER_IP=30,MAX_FAILS_PER_EMAIL=20;
const EMAIL_RE=/^\S+@\S+\.\S+$/;
const fails=new Map();
function tooMany(key,max){
  const now=Date.now(),list=(fails.get(key)||[]).filter(t=>now-t<WINDOW_MS);
  fails.set(key,list);
  return list.length>=max?Math.ceil((WINDOW_MS-(now-list[0]))/60e3):0;
}
const noteFail=key=>fails.set(key,[...(fails.get(key)||[]),Date.now()]);
const logFailedLogin=(email,ip)=>{try{db.prepare('INSERT INTO auth_failed_logins(email,ip) VALUES(?,?)').run(email,ip)}catch{}};
setInterval(()=>{for(const [k,v] of fails)if(!v.some(t=>Date.now()-t<WINDOW_MS))fails.delete(k)},WINDOW_MS).unref();

export async function login({email,password,role,ip='?'}={}){
  email=String(email||'').trim().toLowerCase();
  const key=`${ip}|${email}`,emailKey=`email|${email}`;
  const wait=tooMany(key,MAX_FAILS)||tooMany(ip,MAX_FAILS_PER_IP)||tooMany(emailKey,MAX_FAILS_PER_EMAIL);
  if(wait)throw fail(429,`Too many sign-in attempts. Try again in ${wait} minute${wait>1?'s':''}.`);
  const user=db.prepare('SELECT * FROM users WHERE lower(email)=? AND role=?').get(email,role);
  if(user?.disabled)throw fail(401,'Invalid email, password, or role');
  if(!user||!await argon2.verify(user.password_hash,String(password||''))){noteFail(key);noteFail(ip);noteFail(emailKey);logFailedLogin(email,ip);throw fail(401,'Invalid email, password, or role')}
  if(user.disabled||db.prepare('SELECT active FROM store_members WHERE user_id=?').get(user.id)?.active===0)throw fail(403,'This account has been disabled. Contact YYC.');
  fails.delete(key);fails.delete(emailKey);
  const actor=loadActor(user.id);if(!actor)throw fail(403,'Store access is disabled');return actor;
}

export async function changePassword(actor,{current,next}={}){
  const u=db.prepare('SELECT password_hash FROM users WHERE id=?').get(actor.user_id||actor.id);
  if(!await argon2.verify(u.password_hash,current||''))throw fail(400,'Current password is wrong');
  if(String(next||'').length<8)throw fail(400,'New password must be at least 8 characters');
  // Signing out every other device: tokens issued before this moment stop working.
  db.prepare("UPDATE users SET password_hash=?,password_changed_at=datetime('now'),auth_version=auth_version+1 WHERE id=?").run(await argon2.hash(next),actor.user_id||actor.id);
  setImmediate(()=>notify([actor.user_id||actor.id],{kind:'account',title:'Password changed',body:'Your password was just changed. If this was not you, contact YYC immediately.'}));
  return loadActor(actor.user_id||actor.id);
}

/** Broker accounts are created by another broker (Team page) or with `npm run create-broker`. */
export async function createBroker({email,name,phone,password}={},actor=null){
  email=String(email||'').trim().toLowerCase();
  if(!EMAIL_RE.test(email)||!String(name||'').trim())throw fail(400,'Enter a name and a valid email');
  if(String(password||'').length<8)throw fail(400,'Password must be at least 8 characters');
  if(db.prepare('SELECT 1 FROM users WHERE lower(email)=?').get(email))throw fail(409,'Email already registered');
  const id=nanoid();
  db.prepare("INSERT INTO users(id,role,email,password_hash,name,phone) VALUES(?,'broker',?,?,?,?)")
    .run(id,email,await argon2.hash(password),name.trim(),phone||null);
  if(actor)auditLog(actor,'broker-created',{targetId:id,targetName:String(name).trim(),detail:`email=${email}`});
  return loadActor(id);
}
export const listBrokers=()=>db.prepare("SELECT id,email,name,phone,disabled,created_at FROM users WHERE role='broker' AND id<>'system-payments' ORDER BY name").all();
export function setDisabled(actor,id,disabled){
  if(id==='system-payments')throw fail(400,'The payment service account cannot be enabled');
  if(id===actor.id)throw fail(400,"You can't disable your own account");
  const r=db.prepare('UPDATE users SET disabled=? WHERE id=?').run(disabled?1:0,id);
  if(!r.changes)throw fail(404,'User not found');
  const target=db.prepare('SELECT name,email,role FROM users WHERE id=?').get(id);
  auditLog(actor, disabled?'account-disabled':'account-enabled', {targetId:id, targetName:target?.name??id, detail:`role=${target?.role??'?'} email=${target?.email??'?'}`});
  return {ok:true};
}

export function updateProfile(actor,{name,email,phone}={}){
  if(name!==undefined&&!String(name).trim())throw fail(400,'Name cannot be empty');
  email=email?String(email).trim().toLowerCase():null;
  if(email&&!EMAIL_RE.test(email))throw fail(400,'Enter a valid email');
  if(email&&db.prepare('SELECT 1 FROM users WHERE lower(email)=? AND id<>?').get(email,actor.user_id||actor.id))throw fail(409,'Email already registered');
  const emailChanged=email&&email!==actor.email;
  if(emailChanged)db.prepare('UPDATE users SET email_verified_at=NULL WHERE id=?').run(actor.user_id||actor.id);
  db.prepare('UPDATE users SET name=COALESCE(?,name),email=COALESCE(?,email),phone=COALESCE(?,phone) WHERE id=?')
    .run(name?.trim()||null,email||null,phone??null,actor.user_id||actor.id);
  if(emailChanged)setImmediate(()=>notify([actor.user_id||actor.id],{kind:'account',title:'Email address changed',body:`Your login email was changed to ${email}. If this was not you, contact YYC immediately.`}));
  return loadActor(actor.user_id||actor.id);
}
