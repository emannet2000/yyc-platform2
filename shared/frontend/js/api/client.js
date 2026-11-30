// Each app's API is on the same server as its page, under /api.
const API_BASE='/api';
function assertSession(identity){
  if(session.state!==identity)throw new Error('Your account changed while this request was in progress. Open this screen again.');
}
import {cacheResponse,cachedResponse,overlay} from '../offline.js';
import {session} from '../session.js';

/** One HTTP call to the backend. Adds the login token and turns error replies into thrown Errors. */
export async function req(path,{method='GET',body}={}){
  const identity=session.state;
  const driverData=async data=>{assertSession(identity);const result=await overlay(data);assertSession(identity);return result;};
  const fallback=async()=>{assertSession(identity);return driverData(await cachedResponse(path));};
  const headers={};
  if(body!==undefined)headers['Content-Type']='application/json';
  if(session.state.token)headers.Authorization='Bearer '+session.state.token;
  let res;
  try{res=await fetch(API_BASE+path,{method,headers,body:body!==undefined?JSON.stringify(body):undefined})}
  catch(err){assertSession(identity);if(method==='GET'&&identity.actor?.role==='driver')return fallback();throw err}
  const data=await res.json().catch(()=>({}));
  assertSession(identity);
  if(!res.ok&&res.status>=500&&method==='GET'&&session.state.actor?.role==='driver'){try{return await fallback()}catch{assertSession(identity);}}
  if(!res.ok)throw Object.assign(new Error(data.error||res.statusText),{status:res.status,data});
  if(method==='GET'&&session.state.actor?.role==='driver'){await cacheResponse(path,data).catch(()=>{});return driverData(data)}
  return data;
}

/** Download a file (e.g. a photo) with the login token; returns a Blob. */
export async function reqBlob(path){
  const identity=session.state;
  const res=await fetch(API_BASE+path,{headers:session.state.token?{Authorization:'Bearer '+session.state.token}:{}});
  assertSession(identity);
  if(!res.ok){const data=await res.json().catch(()=>({}));assertSession(identity);throw Object.assign(new Error(data.error||res.statusText),{status:res.status,data})}
  const blob=await res.blob();
  assertSession(identity);
  return blob;
}
