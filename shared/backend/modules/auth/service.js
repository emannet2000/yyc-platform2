import argon2 from 'argon2';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';

export function loadActor(id){
  const u=db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if(!u)return null;
  const base={id:u.id,role:u.role,email:u.email,name:u.name,phone:u.phone,notify_email:u.notify_email??1,notify_sms:u.notify_sms??0};
  if(u.role==='store')return{...base,...db.prepare('SELECT * FROM stores WHERE id=?').get(id)};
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
setInterval(()=>{for(const [k,v] of fails)if(!v.some(t=>Date.now()-t<WINDOW_MS))fails.delete(k)},WINDOW_MS).unref();

export async function login({email,password,role,ip='?'}={}){
  email=String(email||'').trim().toLowerCase();
  const key=`${ip}|${email}`,emailKey=`email|${email}`;
  const wait=tooMany(key,MAX_FAILS)||tooMany(ip,MAX_FAILS_PER_IP)||tooMany(emailKey,MAX_FAILS_PER_EMAIL);
  if(wait)throw fail(429,`Too many sign-in attempts. Try again in ${wait} minute${wait>1?'s':''}.`);
  const user=db.prepare('SELECT * FROM users WHERE lower(email)=? AND role=?').get(email,role);
  if(!user||!await argon2.verify(user.password_hash,String(password||''))){noteFail(key);noteFail(ip);noteFail(emailKey);throw fail(401,'Invalid email, password, or role')}
  if(user.disabled)throw fail(403,'This account has been disabled. Contact YYC.');
  fails.delete(key);fails.delete(emailKey);
  return loadActor(user.id);
}

export async function changePassword(actor,{current,next}={}){
  const u=db.prepare('SELECT password_hash FROM users WHERE id=?').get(actor.id);
  if(!await argon2.verify(u.password_hash,current||''))throw fail(400,'Current password is wrong');
  if(String(next||'').length<8)throw fail(400,'New password must be at least 8 characters');
  // Signing out every other device: tokens issued before this moment stop working.
  db.prepare("UPDATE users SET password_hash=?,password_changed_at=datetime('now') WHERE id=?").run(await argon2.hash(next),actor.id);
  return loadActor(actor.id);
}

/** Broker accounts are created by another broker (Team page) or with `npm run create-broker`. */
export async function createBroker({email,name,phone,password}={}){
  email=String(email||'').trim().toLowerCase();
  if(!EMAIL_RE.test(email)||!String(name||'').trim())throw fail(400,'Enter a name and a valid email');
  if(String(password||'').length<8)throw fail(400,'Password must be at least 8 characters');
  if(db.prepare('SELECT 1 FROM users WHERE lower(email)=?').get(email))throw fail(409,'Email already registered');
  const id=nanoid();
  db.prepare("INSERT INTO users(id,role,email,password_hash,name,phone) VALUES(?,'broker',?,?,?,?)")
    .run(id,email,await argon2.hash(password),name.trim(),phone||null);
  return loadActor(id);
}
export const listBrokers=()=>db.prepare("SELECT id,email,name,phone,disabled,created_at FROM users WHERE role='broker' ORDER BY name").all();
export function setDisabled(actor,id,disabled){
  if(id===actor.id)throw fail(400,"You can't disable your own account");
  const r=db.prepare("UPDATE users SET disabled=? WHERE id=? AND role='broker'").run(disabled?1:0,id);
  if(!r.changes)throw fail(404,'User not found');
  return {ok:true};
}

export function updateProfile(actor,{name,email,phone}={}){
  if(name!==undefined&&!String(name).trim())throw fail(400,'Name cannot be empty');
  email=email?String(email).trim().toLowerCase():null;
  if(email&&!EMAIL_RE.test(email))throw fail(400,'Enter a valid email');
  if(email&&db.prepare('SELECT 1 FROM users WHERE lower(email)=? AND id<>?').get(email,actor.id))throw fail(409,'Email already registered');
  db.prepare('UPDATE users SET name=COALESCE(?,name),email=COALESCE(?,email),phone=COALESCE(?,phone) WHERE id=?')
    .run(name?.trim()||null,email||null,phone??null,actor.id);
  return loadActor(actor.id);
}
