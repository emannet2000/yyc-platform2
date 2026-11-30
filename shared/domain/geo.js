// Coordinates may be numbers or nonblank numeric strings. Never coerce missing
// values, booleans or containers into a real location such as (0, 0).
const coordinate=value=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value));
export const isPoint=point=>!!point&&coordinate(point.lat)&&coordinate(point.lng)&&Math.abs(Number(point.lat))<=90&&Math.abs(Number(point.lng))<=180;
