// Rate card in dollars. Tune these to YYC's real prices.
export const RATE_CARD=Object.freeze({
  base:Object.freeze({'Box truck':140,'Cube van':110,'Flatbed':190,'Refrigerated truck':210}),
  perKm:Object.freeze({'Box truck':2.1,'Cube van':1.7,'Flatbed':2.6,'Refrigerated truck':2.8}),
  perPallet:12, perTonne:20, liftgate:40, perStop:35, minimum:120,
  targetMargin:0.25          // driver rate = price × (1 − this)
});
const MIN_HISTORY=3;          // past jobs needed before history influences the price

const round5=n=>Math.round(n/5)*5;

/** Deterministic quote calculation. All external observations are supplied by the caller. */
export function calculatePrice(s,{km,method='road',stopCount=0,history=[],rateCard=RATE_CARD}){
  const hist=history;
  const C=rateCard,type=C.base[s.type]?s.type:'Box truck';
  const parts=[
    ['Base ('+type+')',C.base[type]],
    [`${km.toFixed(0)} km × $${C.perKm[type]}`,km*C.perKm[type]],
    [`${s.pallets} pallet(s)`,s.pallets*C.perPallet],
    [`${(s.kg/1000).toFixed(1)} t`,s.kg/1000*C.perTonne]];
  if(s.unloading?.includes('Liftgate'))parts.push(['Liftgate',C.liftgate]);
  if(stopCount)parts.push([`${stopCount} extra stop(s)`,stopCount*C.perStop]);
  const card=Math.max(C.minimum,parts.reduce((n,p)=>n+p[1],0));

  let price=card,basis='rate card';
  if(hist.length>=MIN_HISTORY){
    const perKm=hist.map(h=>h.price_cents/100/(h.route_distance_m/1000)).sort((a,b)=>a-b);
    const median=perKm[Math.floor((perKm.length-1)/2)];
    const fromHistory=Math.max(C.minimum,median*km+stopCount*C.perStop);
    const w=Math.min(0.6,hist.length/20);   // trust history more as it grows, up to 60%
    price=card*(1-w)+fromHistory*w;basis=`rate card + ${hist.length} past ${type} jobs`;
  }
  const validHist=hist.filter(h=>h.rate_cents!=null&&h.price_cents>0);
  const realMargin=validHist.length>=MIN_HISTORY?validHist.reduce((n,h)=>n+(h.price_cents-h.rate_cents)/h.price_cents,0)/validHist.length:null;
  const margin=realMargin!=null?Math.min(0.4,Math.max(0.15,realMargin)):C.targetMargin;
  price=round5(price);
  return {available:true,price,rate:round5(price*(1-margin)),km:Math.round(km),method,basis,margin:Math.round(margin*100),
    breakdown:parts.map(([label,v])=>({label,amount:Math.round(v)}))};
}
