// Each app's API is on the same server as its page, under /api.
const API_BASE='/api';
import {session} from '../session.js';

/** One HTTP call to the backend. Adds the login token and turns error replies into thrown Errors. */
export async function req(path,{method='GET',body}={}){
  const headers={};
  if(body!==undefined)headers['Content-Type']='application/json';
  if(session.state.token)headers.Authorization='Bearer '+session.state.token;
  const res=await fetch(API_BASE+path,{method,headers,body:body!==undefined?JSON.stringify(body):undefined});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Object.assign(new Error(data.error||res.statusText),{status:res.status,data});
  return data;
}

/** Download a file (e.g. a photo) with the login token; returns a Blob. */
export async function reqBlob(path){
  const res=await fetch(API_BASE+path,{headers:session.state.token?{Authorization:'Bearer '+session.state.token}:{}});
  if(!res.ok)throw Object.assign(new Error(res.statusText),{status:res.status});
  return res.blob();
}
