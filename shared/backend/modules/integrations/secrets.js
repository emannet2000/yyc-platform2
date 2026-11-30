import crypto from 'node:crypto';
import {fail} from '../http.js';
export function master(){const s=process.env.INTEGRATION_MASTER_KEY||'';if(!/^[a-f0-9]{64}$/i.test(s))throw fail(503,'Configure a 32-byte INTEGRATION_MASTER_KEY as 64 hex characters');return Buffer.from(s,'hex')}
export const digest=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
export function encrypt(s){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',master(),iv),body=Buffer.concat([c.update(String(s),'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),body]).toString('base64')}
export function decrypt(s){const b=Buffer.from(s,'base64'),d=crypto.createDecipheriv('aes-256-gcm',master(),b.subarray(0,12));d.setAuthTag(b.subarray(12,28));return Buffer.concat([d.update(b.subarray(28)),d.final()]).toString('utf8')}
export const webhookSecret=(id,version)=>crypto.createHmac('sha256',master()).update('webhook:'+id+':'+version).digest('hex');
