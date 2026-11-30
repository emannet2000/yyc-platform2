import {ms} from '../../../domain/time.js';
import {fail} from '../http.js';
export function normalizeObservedTime(value,now){
 if(value===undefined)return new Date(now).toISOString();
 const n=typeof value==='string'&&/Z$/.test(value)?Date.parse(value):NaN;
 if(!Number.isFinite(n)||n>now+5*60e3||n<now-7*864e5)throw fail(400,'Device time must be within the last seven days and no more than five minutes ahead');return new Date(n).toISOString();
}
export function checkinDurations(rows,now){
 return rows.map(c=>({...c,minutes:Math.max(0,Math.round(((c.departed_at?ms(c.departed_at):now)-ms(c.arrived_at))/60000))}));
}
