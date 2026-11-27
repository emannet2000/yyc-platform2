import {req} from './client.js';
export const geo={search:(q)=>req('/geo/search?q='+encodeURIComponent(q))};
