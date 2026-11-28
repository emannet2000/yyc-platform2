// Who may do what to a shipment, and in which state. Pure functions, no database access.

export const TRANSITIONS={
  'Awaiting quote':{quote:'Quote ready',cancel:'Cancelled'},
  'Quote ready':{accept:'Ready to assign',requote:'Quote ready',cancel:'Cancelled'},
  'Ready to assign':{offer:'Offered',cancel:'Cancelled'},
  'Offered':{'accept-job':'Assigned',decline:'Ready to assign'},
  'Assigned':{pickup:'In transit'},
  'In transit':{deliver:'Delivered'}
};
export const ACTIONS=Object.freeze(['quote','requote','accept','cancel','offer','accept-job','decline','pickup','deliver']);

export function canView(actor,s){
  if(actor.role==='broker')return true;
  if(actor.role==='store')return s.store_id===actor.id;
  if(actor.role==='driver')return s.driver_id===actor.id||(s.status==='Offered'&&s.offered_to===actor.id);
  return false;
}

export function canFit(s,driver){
  return !!driver&&!!driver.approved&&s.type===driver.type&&
    Number(driver.kg)>=Number(s.kg)&&Number(driver.pallets)>=Number(s.pallets)&&
    (!s.unloading?.includes('Liftgate')||!!driver.liftgate);
}

/** Role + state check, used to decide which buttons to show. `ownDriver` is the
 *  driver record of the actor when the actor is a driver. */
export function canAttempt(actor,s,action,ownDriver=null){
  if(!TRANSITIONS[s.status]?.[action])return false;
  switch(action){
    case 'quote': case 'requote': case 'offer':
      return actor.role==='broker';
    case 'accept': case 'cancel':
      return actor.role==='store'&&s.store_id===actor.id;
    case 'accept-job':
      return actor.role==='driver'&&s.offered_to===actor.id&&canFit(s,ownDriver);
    case 'decline':
      return actor.role==='driver'&&s.offered_to===actor.id;
    case 'pickup': case 'deliver':
      return actor.role==='driver'&&s.driver_id===actor.id&&!!ownDriver?.approved;
    default: return false;
  }
}

/** Checks the data sent with an action. Returns an error message, or null when valid. */
export function payloadError(action,s,payload,targetDriver){
  if(action==='quote'||action==='requote'){
    const p=Number(payload.priceCents),r=Number(payload.rateCents);
    if(!(p>0&&r>0))return 'Enter a customer price and a driver rate';
    if(r>p)return 'Driver rate cannot be higher than the customer price';
  }
  if(action==='offer'){
    if(!targetDriver)return 'Choose a driver';
    if(!canFit(s,targetDriver))return 'That driver is not approved or their truck does not fit this load';
  }
  if(action==='deliver'&&!(payload.pod?.trim()&&payload.recipient?.trim()))
    return 'Enter the proof-of-delivery note and who received it';
  // Proof photos: the goods when loaded, and the goods at the destination.
  if(action==='pickup'&&!payload.photo?.dataUrl)return 'Take a photo of the loaded goods as proof of pickup';
  if(action==='deliver'&&!payload.photo?.dataUrl)return 'Take a photo of the delivered goods as proof of delivery';
  if(action==='deliver'&&!payload.signature?.dataUrl)return 'Ask the receiver to sign on the screen';
  return null;
}
