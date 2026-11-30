import Anthropic from '@anthropic-ai/sdk';
import {RATE_CARD} from '../pricing/service.js';

function client(){
  if(!process.env.ANTHROPIC_API_KEY)return null;
  return new Anthropic({apiKey:process.env.ANTHROPIC_API_KEY});
}

/** Wraps a Claude API call: returns null (instead of throwing) on any network/API error.
 *  This keeps every AI feature optional — the rest of the app keeps working if Claude is down. */
async function safeCall(fn){
  try{return await fn()}
  catch(e){
    // Log transiently so ops can see outages without crashing the request.
    console.error('[AI] unavailable:',e?.status||e?.message||e);
    return null;
  }
}

const SYSTEM_PROMPT=`You are a dispatch coordinator assistant for YYC Brokers, a freight brokerage in Calgary, Alberta.
You speak plainly and briefly — your audience is experienced dispatchers, not executives.
Never invent data not given to you. Never recommend routes. Focus on useful flags and plain-language summaries.

Rate card for context:
- Box truck: $${RATE_CARD.base['Box truck']} base + $${RATE_CARD.perKm['Box truck']}/km
- Cube van: $${RATE_CARD.base['Cube van']} base + $${RATE_CARD.perKm['Cube van']}/km
- Flatbed: $${RATE_CARD.base['Flatbed']} base + $${RATE_CARD.perKm['Flatbed']}/km
- Refrigerated: $${RATE_CARD.base['Refrigerated truck']} base + $${RATE_CARD.perKm['Refrigerated truck']}/km
- Per pallet: $${RATE_CARD.perPallet} | Per tonne: $${RATE_CARD.perTonne} | Liftgate: $${RATE_CARD.liftgate} | Per stop: $${RATE_CARD.perStop}
- Target margin: ${Math.round(RATE_CARD.targetMargin*100)}%`;

/** Returns {explanation, confidence, flags[]} or null if AI is not configured. */
export async function aiQuoteSuggestion(shipment, suggest){
  const c=client();if(!c)return null;
  if(!suggest?.available)return null;
  const prompt=`Shipment to quote:
- Type: ${shipment.type||'Box truck'}, ${shipment.pallets} pallet(s), ${shipment.kg} kg
- Pickup: ${shipment.pickup}
- Destination: ${shipment.destination}
- Distance: ${suggest.km} km (${suggest.method})
- Unloading: ${shipment.unloading||'none'}
- Notes: ${shipment.notes||'none'}
- Extra stops: ${shipment.stops?.length||0}

Pricing system result:
- Suggested price: $${suggest.price} | Driver rate: $${suggest.rate}
- Basis: ${suggest.basis}
- Margin: ${suggest.margin}%
- Breakdown: ${suggest.breakdown?.map(b=>b.label+' $'+b.amount).join(', ')||'n/a'}

Write a one-sentence explanation of this quote that the broker can send to the customer or store internally.
Then on a new line write "Confidence: high|medium|low" based on how well the rate card fits this job.
Then on a new line list up to 3 flags starting with "Flags:" (write "Flags: none" if there are none). Flags are brief notes about anything unusual that the broker should double-check (e.g. very heavy load, tight window, liftgate with big truck, long distance vs. short distance markup).`;

  const msg=await safeCall(()=>c.messages.create({
    model:'claude-opus-4-7',
    max_tokens:300,
    thinking:{type:'adaptive'},
    system:SYSTEM_PROMPT,
    messages:[{role:'user',content:prompt}]
  }));
  if(!msg)return null;
  const text=msg.content.find(b=>b.type==='text')?.text||'';
  const lines=text.split('\n').map(l=>l.trim()).filter(Boolean);
  const explanation=lines[0]||'';
  const confLine=lines.find(l=>/^confidence:/i.test(l));
  const confidence=(confLine?.split(':')[1]?.trim().toLowerCase())||'medium';
  const flagLine=lines.find(l=>/^flags:/i.test(l));
  const rawFlags=flagLine?.replace(/^flags:\s*/i,'').trim()||'';
  const flags=rawFlags.toLowerCase()==='none'?[]:rawFlags.split(/[,;]/).map(f=>f.trim()).filter(Boolean);
  return {explanation,confidence,flags};
}

/** Returns plain-English narrative per route, or null if AI is not configured. */
export async function aiDispatchNarrative(plan, jobDetails){
  const c=client();if(!c)return null;
  if(!plan?.routes?.length)return null;

  const routeSummaries=plan.routes.map(r=>{
    const jobs=r.shipment_ids.map(id=>{
      const j=jobDetails.find(x=>x.id===id);
      return j?`${id}: ${j.pickup} → ${j.destination} (${j.pallets}pal, ${j.kg}kg, ${j.type})`:`${id}`;
    });
    return `${r.driver_name}: ${jobs.join(' | ')} | ${r.distance_km}km, ${r.minutes}min, $${r.estimated_cost}`;
  });
  const unassignedNote=plan.unassigned?.length
    ?`Unassigned jobs (${plan.unassigned.length}): ${plan.unassigned.map(u=>u.shipment_id+' — '+u.reasons?.slice(0,2).join('; ')).join(' | ')}`
    :'All jobs assigned.';

  const prompt=`Dispatch plan (${plan.mode} mode):
${routeSummaries.join('\n')}
${unassignedNote}
Total: ${plan.total_km}km, $${plan.total_cost}, max shift ${plan.max_minutes}min

Write a 2–4 sentence plain-English summary of this plan for the dispatcher. Mention any driver with an unusually long shift or high cost, and briefly explain why any jobs are unassigned if applicable. Be direct and practical.`;

  const msg=await safeCall(()=>c.messages.create({
    model:'claude-opus-4-7',
    max_tokens:300,
    thinking:{type:'adaptive'},
    system:SYSTEM_PROMPT,
    messages:[{role:'user',content:prompt}]
  }));
  return msg?.content.find(b=>b.type==='text')?.text||null;
}

/**
 * Given an issue (reason, note, photo count, past similar resolutions) draft a triage suggestion.
 * Returns {suggestion, creditHint, priority} or null if AI not configured.
 */
export async function aiIssueTriage(issue, shipment, pastResolutions){
  const c=client();if(!c)return null;
  const past=pastResolutions?.length
    ?pastResolutions.slice(0,5).map(r=>`- ${r.reason}: "${r.resolution}"${r.credit_cents?' (credit $'+(r.credit_cents/100).toFixed(0)+')':''}`).join('\n')
    :'None on record.';
  const prompt=`A problem was just reported on a YYC delivery.

Shipment: ${shipment.id} | ${shipment.pickup} → ${shipment.destination} | ${shipment.type||''} | ${shipment.pallets} pallet(s) ${shipment.kg}kg
Issue reason: ${issue.reason}
Driver's note: ${issue.note||'(no note)'}
Photos attached: ${issue.photo_count||0}
Shipment status: ${shipment.status}

Past resolutions for similar issues (${issue.reason}):
${past}

Write one sentence suggesting how to resolve this issue. If a credit is likely based on past resolutions, include a dollar estimate. Then on a new line write "Priority: high|medium|low" based on urgency (high = damaged goods or delivery at risk, low = minor/admin). Be brief and direct.`;

  const msg=await safeCall(()=>c.messages.create({
    model:'claude-opus-4-7',
    max_tokens:200,
    thinking:{type:'adaptive'},
    system:SYSTEM_PROMPT,
    messages:[{role:'user',content:prompt}]
  }));
  if(!msg)return null;
  const text=msg.content.find(b=>b.type==='text')?.text||'';
  const lines=text.split('\n').map(l=>l.trim()).filter(Boolean);
  const suggestion=lines[0]||'';
  const priLine=lines.find(l=>/^priority:/i.test(l));
  const priority=(priLine?.split(':')[1]?.trim().toLowerCase())||'medium';
  const creditMatch=suggestion.match(/\$(\d[\d,]*)/);
  const creditHint=creditMatch?Math.round(Number(creditMatch[1].replace(/,/g,''))):null;
  return {suggestion,priority,creditHint};
}

/**
 * Given a claim (title, description, evidence photos, past similar settlements) draft a review suggestion.
 * Returns {summary, recommendation, suggestedCents} or null.
 */
export async function aiClaimReview(claim, shipment, pastSettlements){
  const c=client();if(!c)return null;
  const past=pastSettlements?.length
    ?pastSettlements.slice(0,5).map(r=>`- "${r.title}" claimed $${(r.claimed_cents/100).toFixed(0)} → approved $${((r.approved_cents||0)/100).toFixed(0)} (${r.status})`).join('\n')
    :'No past claims on record.';
  const prompt=`A claim has been filed against a YYC delivery.

Shipment: ${shipment.id} | ${shipment.pickup} → ${shipment.destination} | Status: ${shipment.status}
Claim title: ${claim.title}
Description: ${claim.description}
Claimed amount: $${(claim.claimed_cents/100).toFixed(2)}
Evidence photos: ${claim.evidence?.length||0}
Current status: ${claim.status}

Past settled claims on this store:
${past}

Write 2 sentences: first summarize what the claimant is saying, then give a recommendation (approve at X%, reject, or escalate). Base the percentage on past settlements when available. Be direct.`;

  const msg=await safeCall(()=>c.messages.create({
    model:'claude-opus-4-7',
    max_tokens:200,
    thinking:{type:'adaptive'},
    system:SYSTEM_PROMPT,
    messages:[{role:'user',content:prompt}]
  }));
  if(!msg)return null;
  const text=msg.content.find(b=>b.type==='text')?.text||'';
  const pctMatch=text.match(/approve.*?(\d+)%/i);
  const suggestedCents=pctMatch?Math.round(claim.claimed_cents*Number(pctMatch[1])/100):null;
  return {summary:text,suggestedCents};
}

/**
 * Given a shipment running late, generate a personalized receiver message.
 * Returns {subject, body} or null.
 */
export async function aiReceiverMessage(shipment, kind, extra={}){
  const c=client();if(!c)return null;
  const context={
    'on-the-way':`The driver just picked up the goods and is on the way.`,
    late:`The delivery is running late. ${extra.eta?'New ETA: '+extra.eta+'.':''} ${extra.windowEnd?'Window ended at '+extra.windowEnd+'.':''}`,
    arriving:`The truck is about ${extra.minutes||15} minutes away.`
  }[kind];
  if(!context)return null;
  const prompt=`Write a short, friendly SMS/email message to tell a customer their delivery is updated.

Situation: ${context}
Store sending goods: ${shipment.store_name||'YYC Brokers'}
Destination: ${shipment.destination}
Receiver name: ${shipment.receiver_name||'(unknown)'}
Goods: ${shipment.goods||'your delivery'}
Tracking link: [TRACKING_LINK]

Rules: 2–3 sentences max. Mention the receiver by name if known. Be warm but concise — no corporate speak. Include [TRACKING_LINK] verbatim so it can be replaced. No subject line, just the body.`;

  const msg=await safeCall(()=>c.messages.create({
    model:'claude-opus-4-7',
    max_tokens:150,
    thinking:{type:'adaptive'},
    system:SYSTEM_PROMPT,
    messages:[{role:'user',content:prompt}]
  }));
  if(!msg)return null;
  const body=msg.content.find(b=>b.type==='text')?.text||'';
  const subjects={'on-the-way':`Your delivery from ${shipment.store_name} is on the way`,
    late:`Your delivery from ${shipment.store_name} is running late`,
    arriving:`Your delivery from ${shipment.store_name} arrives in ~${extra.minutes||15} min`};
  return {subject:subjects[kind],body};
}

/**
 * Given a list of open items (alerts, issues, overdue invoices, driver problems), return
 * a prioritized attention list: [{priority, category, title, body, action, shipmentId?}]
 * or null if AI not configured.
 */
export async function aiAttentionList(items){
  const c=client();if(!c)return null;
  if(!items?.length)return null;
  const summary=items.map((x,i)=>`${i+1}. [${x.category}] ${x.title}: ${x.body}`).join('\n');
  const prompt=`You are helping a freight broker triage their workload. Here are ${items.length} open items:

${summary}

Rank these by urgency and return JSON only — an array of objects with keys:
  "index" (1-based, matching the list above), "priority" ("critical"|"high"|"medium"|"low"), "reason" (one short phrase why this rank)

Return ONLY valid JSON, no other text.`;

  const msg=await safeCall(()=>c.messages.create({
    model:'claude-opus-4-7',
    max_tokens:600,
    thinking:{type:'adaptive'},
    system:SYSTEM_PROMPT,
    messages:[{role:'user',content:prompt}]
  }));
  if(!msg)return null;
  const text=msg.content.find(b=>b.type==='text')?.text||'';
  try{
    const ranked=JSON.parse(text.replace(/^[^[]*(\[[\s\S]*\])[^]]*$/,'$1'));
    return ranked.map(r=>({...items[r.index-1],priority:r.priority,reason:r.reason}));
  }catch{return null}
}

/**
 * Given a declined shipment and list of available drivers, suggest the best 3 for reassignment.
 * Returns [{driverId, name, reason}] or null.
 */
export async function aiReassignSuggestion(shipment, availableDrivers){
  const c=client();if(!c)return null;
  if(!availableDrivers?.length)return null;
  const driverList=availableDrivers.slice(0,10).map((d,i)=>{
    const rating=d.score?.count?', rating '+d.score.avg+'/5 ('+d.score.count+' jobs)':'';
    const problem=d.fits===false?' [PROBLEM: '+d.fitProblem+']':'';
    return `${i+1}. ${d.name} - ${d.type}, ${d.kg}kg, ${d.pallets}pal${d.liftgate?', liftgate':''}${rating}${problem}`;
  }).join('\n');
  const prompt=`A driver just declined a job. Suggest the best 3 drivers to offer it to next.

Job: ${shipment.id} | ${shipment.pickup} → ${shipment.destination}
Type needed: ${shipment.type||'Box truck'} | ${shipment.pallets} pallets, ${shipment.kg}kg${shipment.unloading?', '+shipment.unloading:''}
Date: ${shipment.requested_date}

Available drivers:
${driverList}

Return JSON only — an array of exactly up to 3 objects with keys:
  "index" (1-based from the driver list), "reason" (one brief phrase: why this driver fits well)

Only include drivers without a PROBLEM flag. Return ONLY valid JSON.`;

  const msg=await safeCall(()=>c.messages.create({
    model:'claude-opus-4-7',
    max_tokens:300,
    thinking:{type:'adaptive'},
    system:SYSTEM_PROMPT,
    messages:[{role:'user',content:prompt}]
  }));
  if(!msg)return null;
  const text=msg.content.find(b=>b.type==='text')?.text||'';
  try{
    const picks=JSON.parse(text.replace(/^[^[]*(\[[\s\S]*\])[^]]*$/,'$1'));
    return picks.slice(0,3).map(p=>({
      driverId:availableDrivers[p.index-1]?.id,
      name:availableDrivers[p.index-1]?.name,
      reason:p.reason
    })).filter(p=>p.driverId);
  }catch{return null}
}

/**
 * Broker copilot: answer a natural-language question about fleet/invoices/shipments.
 * Returns a plain-text answer or null.
 */
export async function aiBrokerCopilot(question, context){
  const c=client();if(!c)return null;
  const prompt=`The broker asks: "${question}"

Here is the current data to answer from:
${context}

Answer in 1–5 sentences. Be direct and factual. Only use the data above — do not invent facts. If the data doesn't contain enough information to answer, say so plainly.`;

  const msg=await safeCall(()=>c.messages.create({
    model:'claude-opus-4-7',
    max_tokens:400,
    thinking:{type:'adaptive'},
    system:SYSTEM_PROMPT,
    messages:[{role:'user',content:prompt}]
  }));
  return msg?.content.find(b=>b.type==='text')?.text||null;
}
