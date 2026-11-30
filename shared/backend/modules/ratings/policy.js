import {fail} from '../http.js';
export function ratingInput(body={}){
 if(!body||typeof body!=='object'||Array.isArray(body))throw fail(400,'Send a rating object');
 if(!['number','string'].includes(typeof body.stars))throw fail(400,'Choose 1 to 5 stars');
 const stars=Number(body.stars);
 if(!Number.isInteger(stars)||stars<1||stars>5)throw fail(400,'Choose 1 to 5 stars');
 if(body.comment!=null&&typeof body.comment!=='string')throw fail(400,'Rating comment must be text');
 return {stars,comment:body.comment?.trim().slice(0,500)||null};
}
