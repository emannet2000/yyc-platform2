import {field,select,TRUCK_TYPES} from './field.js';
import {toast} from './toast.js';
import {api} from '../api.js';
import {session} from '../session.js';
import {E} from './badge.js';

export function authView({mode='login',step=1,data={}}={},app){
  const {role,label,tagline,allowRegister}=app;
  if(!allowRegister&&mode==='register')mode='login';
  return `<div class="auth">
    <section class="hero">
      <div>
        <div class="eyebrow" style="color:#a7bedb">YYC BROKERS · ${E(label.toUpperCase())} APP</div>
        <h1>From your warehouse.<br>To their doorstep.<br><span>Delivered together.</span></h1>
        <p>${E(tagline)}</p>
      </div>
      <div style="font-size:11px;color:#b5c8de">Calgary · Alberta</div>
    </section>
    <section class="authright"><div class="authbox">
      <div class="eyebrow muted">${E(label)}</div>
      <h1>${mode==='login'?'Welcome back.':mode==='register'?'Join the YYC network.':'Manage your account.'}</h1>
      <p class="muted">${mode==='login'?'Sign in to your '+E(label.toLowerCase())+' account.':'Create your account.'}</p>
      ${allowRegister?`<div class="switch">
        <button class="${mode==='login'?'selected':''}" onclick="window.__auth({mode:'login'})">Log in</button>
        <button class="${mode==='register'?'selected':''}" onclick="window.__auth({mode:'register',step:1})">Register</button>
      </div>`:`<p class="muted" style="font-size:12px">Accounts are created by YYC operations.</p>`}
      ${['forgot','reset','verify','invite'].includes(mode)?accountForm(mode,data):mode==='login'?loginForm(label):registerForm(role,step,data)}
      
    </div></section></div>`;
}

function loginForm(label){
  return `<form onsubmit="window.__login(event)">
    ${field('email','Email address','email','you@example.com')}
    ${field('password','Password','password','At least 8 characters')}
    <div class="error" id="formError" role="alert"></div>
    <button class="btn" style="width:100%">Sign in →</button><button type="button" class="textbtn" onclick="window.__auth({mode:'forgot'})">Forgot password?</button>
  </form>`;
}

function registerForm(role,step,data){
  const steps=role==='driver'?['Your details','Your truck','Review']:['Your store','Review'];
  return `<div class="steps">${steps.map((t,i)=>`<span class="${i+1<=step?'on':''}">${i+1}. ${t}</span>`).join('')}</div>
  <form onsubmit="window.__register(event,${step})">
    ${step===1?`
      <div class="grid2">${field('name',role==='store'?'Store / business name':'Full name','text','',data.name)}${field('phone','Contact phone','tel','',data.phone)}</div>
      ${field('email','Email address','email','',data.email)}
      <div class="grid2">${field('password','Password','password')}${field('confirm','Confirm password','password')}</div>
      ${role==='store'?field('address','Store delivery address','text','Street, city',data.address):''}`:
      step===2?`
      <div class="grid2">${field('truck','Truck make & model','text','Freightliner M2',data.truck)}${field('plate','Plate / unit','text','',data.plate)}
      ${field('kg','Payload (kg)','number','3500',data.kg)}${field('pallets','Pallets','number','8',data.pallets)}
      ${select('type','Truck type',TRUCK_TYPES,data.type)}${select('liftgate','Liftgate',['No','Yes'],data.liftgate)}${field('area','Service area','text','Calgary',data.area)}</div>`:
      `<h2>Check your profile</h2><div class="review">${Object.entries(data).filter(([k])=>!['password','confirm'].includes(k)).map(([k,v])=>`<div><span>${k}</span><b>${E(v)}</b></div>`).join('')}</div>`}
    <div class="error" id="formError"></div>
    <div class="wizardfoot" style="display:flex;justify-content:space-between;margin-top:20px">
      ${step>1?'<button type="button" class="btn light" onclick="window.__auth({mode:\'register\',step:'+(step-1)+'})">Back</button>':'<span></span>'}
      <button class="btn">${step===steps.length?'Create account':'Continue'} →</button>
    </div>
  </form>`;
}

export function loginHandler(e,role){
  e.preventDefault();
  const f=new FormData(e.target);
  api.auth.login({email:f.get('email'),password:f.get('password'),role})
    .then(({token,actor})=>{session.set(actor,token);toast('Signed in as '+actor.name);location.hash='';window.__mount()})
    .catch(err=>{document.querySelector('#formError').textContent=err.message||'Login failed'});
}
export function registerHandler(e,role,step){
  e.preventDefault();
  const f=new FormData(e.target);
  const data={...window.__regData,...Object.fromEntries(f)};
  window.__regData=data;
  if(data.password!==data.confirm){document.querySelector('#formError').textContent='Passwords must match';return}
  delete data.confirm;
  const maxSteps=role==='driver'?3:2;
  if(step<maxSteps){window.__auth({mode:'register',role,step:step+1,data});return}
  api.auth.register({role,...data})
    .then(({token,actor})=>{session.set(actor,token);toast('Account created');location.hash='';window.__mount()})
    .catch(err=>{document.querySelector('#formError').textContent=err.message||'Registration failed'});
}

function accountForm(mode,data){
 if(mode==='forgot')return `<form onsubmit="window.__requestReset(event)"><h2>Reset your password</h2>${field('email','Account email','email')}<button class="btn">Send reset link</button><div id="formError" role="status"></div></form>`;
 return `<form onsubmit="window.__redeemAccount(event)"><h2>${mode==='verify'?'Verify email':mode==='invite'?'Join your store team':'Choose a new password'}</h2><input type="hidden" name="purpose" value="${E(mode)}"><input type="hidden" name="token" value="${E(data.token)}">${mode==='invite'?field('name','Your name'):''}${mode!=='verify'?field('password','New password','password'):''}<button class="btn">${mode==='verify'?'Verify email':'Save and continue'}</button><div id="formError" role="alert"></div></form>`;
}
window.__requestReset=async e=>{e.preventDefault();const button=e.submitter||e.target.querySelector('button');if(button)button.disabled=true;try{const {req}=await import('../api/client.js');await req('/auth/request-link',{method:'POST',body:{purpose:'reset',email:new FormData(e.target).get('email')}});document.querySelector('#formError').textContent='If this account is eligible, a reset link will be emailed.'}catch(err){document.querySelector('#formError').textContent=err.message}finally{if(button)button.disabled=false}};
window.__redeemAccount=async e=>{e.preventDefault();const button=e.submitter||e.target.querySelector('button');if(button)button.disabled=true;try{const {req}=await import('../api/client.js');await req('/auth/redeem',{method:'POST',body:Object.fromEntries(new FormData(e.target))});session.clear();location.hash='';window.__auth({mode:'login',data:{}});toast('Account updated. Please sign in.')}catch(err){document.querySelector('#formError').textContent=err.message}finally{if(button)button.disabled=false}};
window.__sendVerification=async()=>{try{const {req}=await import('../api/client.js');await req('/auth/send-verification',{method:'POST'});toast('Verification email queued')}catch(e){toast(e.message)}};
