// Live updates from the server (GET /api/live, Server-Sent Events read with fetch so the login token can be sent).
// Events: "position" {driverId, lat, lng, recorded_at, shipments:[ids]} and "shipment" {id, status, text, actorId}.
import {session} from './session.js';
import {API_BASE} from './api/client.js';

const handlers=new Map();   // type -> Set(fn)
let ctrl=null,retry=null,connected=false;

/** Listen for one event type. Returns a function that stops listening. */
export function on(type,fn){
  if(!handlers.has(type))handlers.set(type,new Set());
  handlers.get(type).add(fn);
  return()=>handlers.get(type).delete(fn);
}
const emit=(type,data)=>handlers.get(type)?.forEach(fn=>{try{fn(data)}catch(e){console.error(e)}});
export const isConnected=()=>connected;

export function start(){
  if(ctrl||!session.state.token)return;
  ctrl=new AbortController();
  const token=session.state.token,signal=ctrl.signal;
  (async()=>{
    try{
      const res=await fetch(API_BASE+'/live',{headers:{Authorization:'Bearer '+token},signal});
      if(res.status===401||res.status===403){stop();return}
      if(!res.ok||!res.body)throw new Error('live '+res.status);
      connected=true;emit('status',true);
      const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf='';
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        buf+=value;
        let i;
        while((i=buf.indexOf('\n\n'))>=0){
          const block=buf.slice(0,i);buf=buf.slice(i+2);
          let type='message',data='';
          for(const line of block.split('\n')){
            if(line.startsWith('event:'))type=line.slice(6).trim();
            else if(line.startsWith('data:'))data+=line.slice(5).trim();
          }
          if(data)try{emit(type,JSON.parse(data))}catch{}
        }
      }
      throw new Error('live stream ended');
    }catch{
      if(signal.aborted)return;
      connected=false;emit('status',false);
      ctrl=null;
      retry=setTimeout(start,3000);   // reconnect after a network drop or server restart
    }
  })();
}

export function stop(){
  clearTimeout(retry);
  ctrl?.abort();ctrl=null;
  if(connected){connected=false;emit('status',false)}
}
