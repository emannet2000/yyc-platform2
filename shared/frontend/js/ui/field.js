import {E} from './badge.js';
export function field(name,label,type='text',placeholder='',value='',required=true){
  return `<div class="field"><label for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" ${required?'required':''} placeholder="${placeholder}" value="${E(value)}"></div>`;
}
export function select(name,label,opts,value=''){
  return `<div class="field"><label for="${name}">${label}</label><select id="${name}" name="${name}">${opts.map(x=>`<option ${x===value?'selected':''}>${x}</option>`).join('')}</select></div>`;
}

/** Truck types shared by store requests and driver sign-up, so loads and trucks match exactly. */
export const TRUCK_TYPES=['Box truck','Cube van','Flatbed','Refrigerated truck'];
export const UNLOADING=['Loading dock','Ground level, hand unload','Liftgate needed'];
