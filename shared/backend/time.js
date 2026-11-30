// Environment and clock adapters for the deterministic date calculations.
import {TIMEZONE} from './config.js';
import * as time from '../domain/time.js';
export const ms=time.ms;
export const localToMs=(date,value='00:00',tz=TIMEZONE)=>time.localToMs(date,value,tz);
export const localDate=(ts=Date.now(),tz=TIMEZONE)=>time.localDate(ts,tz);
export const windowEnd=s=>time.windowEnd(s,TIMEZONE);
export const windowStart=s=>time.windowStart(s,TIMEZONE);
export const onTime=s=>time.onTime(s,TIMEZONE);
