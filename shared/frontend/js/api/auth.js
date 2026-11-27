import {req} from './client.js';
export const auth={
  login:(p)=>req('/auth/login',{method:'POST',body:p}),
  register:(p)=>req('/auth/register',{method:'POST',body:p}),
  me:()=>req('/me'),
  updateMe:(p)=>req('/me',{method:'PATCH',body:p})
};
