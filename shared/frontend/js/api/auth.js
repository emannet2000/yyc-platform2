import {req} from './client.js';
export const auth={
  login:(p)=>req('/auth/login',{method:'POST',body:p}),
  register:(p)=>req('/auth/register',{method:'POST',body:p}),
  me:()=>req('/me'),
  updateMe:(p)=>req('/me',{method:'PATCH',body:p}),
  changePassword:(p)=>req('/me/password',{method:'POST',body:p})
};
/** Broker app: YYC team accounts. */
export const team={
  list:()=>req('/team'),
  add:(p)=>req('/team',{method:'POST',body:p}),
  disable:(id)=>req(`/team/${id}/disable`,{method:'POST'}),
  enable:(id)=>req(`/team/${id}/enable`,{method:'POST'})
};
