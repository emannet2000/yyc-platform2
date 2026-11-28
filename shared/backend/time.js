// Dates and delivery windows in local (Calgary) time.
import {TIMEZONE} from './config.js';

/** "2026-11-27 09:14:06" (SQLite, UTC) or ISO → milliseconds. */
export const ms=t=>t?Date.parse(String(t).replace(' ','T')+(/Z|[+-]\d\d:?\d\d$/.test(t)?'':'Z')):NaN;

function offsetMs(ts,tz=TIMEZONE){
  const d=new Date(ts);
  return Date.parse(d.toLocaleString('en-US',{timeZone:tz}))-Date.parse(d.toLocaleString('en-US',{timeZone:'UTC'}));
}
/** Local date "YYYY-MM-DD" + time "HH:MM" in TIMEZONE → UTC milliseconds. */
export function localToMs(date,time='00:00',tz=TIMEZONE){
  const [y,m,d]=date.split('-').map(Number),[h,mi]=time.split(':').map(Number);
  const guess=Date.UTC(y,m-1,d,h,mi);
  return guess-offsetMs(guess-offsetMs(guess,tz),tz);
}
/** Today's date in TIMEZONE, "YYYY-MM-DD". */
export const localDate=(ts=Date.now(),tz=TIMEZONE)=>new Date(ts).toLocaleDateString('en-CA',{timeZone:tz});

/** End of a shipment's delivery window (ms), or null when it has no date. "Flexible" = end of that day. */
export function windowEnd(s){
  if(!s.requested_date)return null;
  const m=/(\d\d:\d\d)\s*[–-]\s*(\d\d:\d\d)/.exec(s.window||'');
  return localToMs(s.requested_date,m?m[2]:'23:59');
}
export function windowStart(s){
  if(!s.requested_date)return null;
  const m=/(\d\d:\d\d)\s*[–-]/.exec(s.window||'');
  return localToMs(s.requested_date,m?m[1]:'00:00');
}
/** Delivered on time? null when there's no window to compare with. */
export function onTime(s){
  const end=windowEnd(s);
  return end==null||!s.arrived_at?null:ms(s.arrived_at)<=end;
}
