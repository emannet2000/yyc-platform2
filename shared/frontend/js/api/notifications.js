import {req} from './client.js';
export const notifications={
  list:()=>req('/notifications'),
  read:(p)=>req('/notifications/read',{method:'POST',body:p}),
  preferences:(p)=>req('/me/notifications',{method:'PATCH',body:p})
};
