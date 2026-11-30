// Booking rules use explicit inputs and return errors before any database work.
export function loadQuantity(value){
 if(!['number','string'].includes(typeof value))return null;
 const n=Number(value);
 return Number.isFinite(n)&&n>0&&n<=Number.MAX_SAFE_INTEGER?n:null;
}
export function serviceDate(value){
 return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
}
export function bookingError(body){
 if(!body||typeof body!=='object'||Array.isArray(body))return 'Send a booking object';
 if(['pickup','destination','goods'].some(key=>typeof body[key]!=='string'||!body[key].trim()))return 'Pickup, destination and goods are required';
 if(loadQuantity(body.pallets)==null||loadQuantity(body.kg)==null)return 'Pallets and weight must be finite positive numbers within the supported range';
 if(['type','window','unloading','notes'].some(key=>body[key]!=null&&typeof body[key]!=='string'))return 'Truck type, window, unloading and notes must be text';
 if(body.requested_date!=null&&body.requested_date!==''&&!serviceDate(body.requested_date))return 'Choose a valid service date';
 return null;
}
