import {fail} from '../http.js';
export const REASONS=Object.freeze(['Delay','Damaged goods','Wrong address','Site access problem','Missing items','Other']);
export function issueReport(body={}){
 if(!body||typeof body!=='object'||Array.isArray(body))throw fail(400,'Send an issue object');
 const {reason,note,photo}=body;
 if(!REASONS.includes(reason))throw fail(400,'Choose a reason: '+REASONS.join(', '));
 if(typeof note!=='string'||!note.trim())throw fail(400,'Describe the problem');
 if(photo!=null&&(typeof photo!=='object'||Array.isArray(photo)||typeof photo.dataUrl!=='string'||!photo.dataUrl.trim()))throw fail(400,'Attach a photo (JPEG, PNG or WebP)');
 return {reason,note:note.trim(),photo};
}
export function issueResolution(body={}){
 if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.resolution!=='string'||!body.resolution.trim())throw fail(400,'Describe how it was resolved');
 return body.resolution.trim();
}
