// Live updates from the server (GET /api/live, Server-Sent Events read with fetch so the login token can be sent).
// Events: "position" {driverId, lat, lng, recorded_at, shipments:[ids]} and "shipment" {id, status, text, actorId}.
import {session} from './session.js';
import {parseEvents} from './live-policy.js';

const handlers=new Map();   // type -> Set(fn)
let ctrl=null,retry=null,connected=false,activeSession=null;

/** Listen for one event type. Returns a function that stops listening. */
export function on(type,fn){
  if(!handlers.has(type))handlers.set(type,new Set());
  handlers.get(type).add(fn);
  return()=>handlers.get(type).delete(fn);
}
const emit=(type,data)=>handlers.get(type)?.forEach(fn=>{try{fn(data)}catch(e){console.error(e)}});
export const isConnected=()=>connected;

export function start(){
  if(ctrl&&activeSession===session.state)return;
  if(ctrl)stop();
  if(!session.state.token)return;
  clearTimeout(retry);retry=null;
  const connection=new AbortController(),login=session.state;
  ctrl=connection;activeSession=login;
  const {signal}=connection;
  const active=()=>ctrl===connection&&!signal.aborted&&session.state===login;
  (async()=>{
    let reader;
    const cancel=()=>{reader?.cancel().catch(()=>{})};
    try{
      const res=await fetch('/api/live',{headers:{Authorization:'Bearer '+login.token},signal});
      if(!active()){await res.body?.cancel().catch(()=>{});return}
      if(res.status===401||res.status===403){stop();return}
      if(!res.ok||!res.body)throw new Error('live '+res.status);
      connected=true;emit('status',true);
      reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
      signal.addEventListener('abort',cancel,{once:true});
      if(!active()){cancel();return}
      let buf='';
      for(;;){
        const {value,done}=await reader.read();
        if(!active())return;
        if(done)break;
        const parsed=parseEvents(buf+value);buf=parsed.buffer;
        for(const event of parsed.events){if(!active())return;emit(event.type,event.data)}
      }
      throw new Error('live stream ended');
    }catch{
      if(!active())return;
      connected=false;emit('status',false);
      if(!active())return;
      ctrl=null;activeSession=null;
      retry=setTimeout(()=>{retry=null;if(session.state===login)start()},3000);
    }finally{
      signal.removeEventListener('abort',cancel);
      if(reader){await reader.cancel().catch(()=>{});reader.releaseLock()}
    }
  })();
}

export function stop(){
  clearTimeout(retry);retry=null;
  ctrl?.abort();ctrl=null;activeSession=null;
  if(connected){connected=false;emit('status',false)}
}
