import {fail} from '../http.js';
export const userId=a=>a.user_id||a.id;
export function storeAdmin(a){if(a.role!=='store'||!['owner','admin'].includes(a.store_permission||'owner'))throw fail(403,'Store administrator access required')}
export function storeAccess(a,method,path){
 if(a.role!=='store'||!a.store_permission||['owner','admin'].includes(a.store_permission))return true;
 const p=a.store_permission,read=['GET','HEAD'].includes(method);
 if(/^\/api\/(auth|me|notifications|map-config|health)/.test(path))return true;
 if(path.startsWith('/api/delivery-views'))return true;
 if(path==='/api/live'&&read)return true;
 if(path.startsWith('/api/customer-team'))return false;
 if(path.startsWith('/api/locations'))return p==='booking'||p==='tracking';
 if(/^\/api\/(invoices|money)/.test(path))return p==='billing';
 if(path.startsWith('/api/integrations'))return false;
 if(path.startsWith('/api/claims'))return p==='billing';
 if(path.endsWith('/advanced')&&read)return true;
 if(p==='billing')return path.endsWith('/receipt.pdf')||path.startsWith('/api/photos/')||(read&&(/^\/api\/shipments/.test(path)||/^\/api\/(events|issues|ratings|stops|documents)\//.test(path)));
 if(path.startsWith('/api/templates'))return p==='booking';
 if(p==='tracking'&&!read)return path.endsWith('/messages/read')||path.endsWith('/messages');
 return p==='booking'||(p==='tracking'&&read);
}
