import {session} from '../session.js';

export const API_BASE=`/${location.pathname.split('/')[1]}/api`;

async function request(path, options){
  try{
    return await fetch(API_BASE+path,{cache:'no-store',...options});
  }catch(cause){
    throw Object.assign(new Error('Could not connect to YYC. Check your connection and try again.',{cause}),{connection:true});
  }
}

/** One HTTP call to the backend. Adds the login token and turns error replies into thrown Errors. */
export async function req(path,{method='GET',body}={}){
  const headers={};
  if(body!==undefined)headers['Content-Type']='application/json';
  if(session.state.token)headers.Authorization='Bearer '+session.state.token;
  const res=await request(path,{method,headers,body:body!==undefined?JSON.stringify(body):undefined});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Object.assign(new Error(data.error||res.statusText),{status:res.status,data});
  return data;
}

/** Download a file (e.g. a photo) with the login token; returns a Blob. */
export async function reqBlob(path){
  const res=await request(path,{headers:session.state.token?{Authorization:'Bearer '+session.state.token}:{}});
  if(!res.ok)throw Object.assign(new Error(res.statusText),{status:res.status});
  return res.blob();
}
