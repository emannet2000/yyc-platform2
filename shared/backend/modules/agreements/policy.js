/** Cards must be ordered by specificity and recency by the repository adapter. */
export function calculateAgreementPrice(s,km,stops,cards){
 const c=cards.find(c=>(km!=null||c.per_km_cents===0)&&(!c.zone||s.destination.toLowerCase().includes(c.zone.toLowerCase())));if(!c)return null;
 const parts=[['Agreement base',c.base_cents/100],[`${(km||0).toFixed(1)} km`,km*c.per_km_cents/100],[`${s.pallets} pallets`,s.pallets*c.per_pallet_cents/100],[`${stops} extra stops`,stops*c.per_stop_cents/100]];
 const price=Math.max(c.minimum_cents/100,Math.round(parts.reduce((n,p)=>n+p[1],0)*100)/100),rate=Math.round(price*(1-c.margin_pct/100)*100)/100;
 return {available:true,agreement_id:c.id,price,rate,margin:c.margin_pct,km:km==null?null:Math.round(km),basis:'Customer agreement: '+c.name,breakdown:parts.map(([label,amount])=>({label,amount}))};
}
