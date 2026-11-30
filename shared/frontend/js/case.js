import {advancedCase} from './advanced-case.js';
import {badge,money,E} from './ui/badge.js';
import {field,select} from './ui/field.js';
import {icon} from './ui/icon.js';
import {mapBox} from './ui/map.js';
import {signaturePad} from './ui/signature.js';

export const RECOVERY_LABELS={reroute:'Correct destination / instructions',withdraw:'Withdraw offer','request-release':'Request release',release:'Release driver',handover:'Handover to another driver','request-cancel':'Request cancellation','approve-cancel':'Cancel shipment','reject-request':'Decline pending requests',edit:'Correct booking','fail-delivery':'Record failed attempt','retry-delivery':'Arrange retry',return:'Return to pickup','confirm-return':'Confirm goods returned','approve-proof':'Approve alternative proof'};
export const ACTION_LABELS={...RECOVERY_LABELS,quote:'Send quote',requote:'Revise quote',accept:'Accept quote',cancel:'Cancel request',
  offer:'Offer to driver','accept-job':'Accept job',decline:'Decline',pickup:'Confirm pickup',deliver:'Record delivery'};
/** Actions that need extra details, so they are shown as small forms instead of plain buttons. */
export const NEEDS_INPUT=[...Object.keys(RECOVERY_LABELS),'quote','requote','offer','pickup','deliver'];

const when=t=>t?new Date(t.replace(' ','T')+(t.includes('Z')||t.includes('+')?'':'Z')).toLocaleString('en-CA',{dateStyle:'medium',timeStyle:'short'}):'';

/** "Margin $130 (29%)" — what YYC keeps between the customer price and the driver rate. */
export function marginText(price,rate){
  const p=Number(price),r=Number(rate);
  if(!(p>0&&r>0))return '<span class="muted">Margin appears when both amounts are entered.</span>';
  const m=p-r,pct=Math.round(m/p*100);
  if(m<0)return `<b style="color:#b14932">Loss of ${money(-m)}: rate is higher than price</b>`;
  return `YYC margin: <b>${money(m)}</b> (${pct}%)${pct<15?' <span class="tag amber">Low</span>':''}`;
}
if(typeof window!=='undefined')window.__margin=form=>{
  form.querySelector('.margin-line').innerHTML=marginText(form.price.value,form.rate.value);
};

/** Photo input. On phones `capture` opens the camera directly. */
const photoInput=(id,label,required=true,camera=true)=>`<div class="field"><label for="${id}">${label}</label>
  <input id="${id}" name="photo" type="file" accept="image/*" ${camera?'capture="environment"':''} ${required?'required':''}></div>`;

function suggestionBox(g,shipmentId){
  if(!g)return '';
  if(!g.available)return `<p class="muted" style="font-size:12px">No price suggestion: ${E(g.reason)}</p>`;
  const aiId='ai-quote-'+shipmentId;
  return `<div class="notice" style="margin:4px 0 12px"><b>Suggested: ${money(g.price)} price · ${money(g.rate)} driver</b> (${g.margin}% margin)
    <button type="button" class="textbtn" onclick="window.__useSuggestion(this,${g.price},${g.rate})">Use these</button>
    <br>${g.km==null?'Zone rate':g.km+' km'}${g.method==='road'?'':' (estimate)'} · based on ${E(g.basis)}
    <details><summary>How it's worked out</summary>${g.breakdown.map(b=>`${E(b.label)}: ${money(b.amount)}`).join('<br>')}</details></div>
  <div id="${aiId}"><button type="button" class="textbtn" style="font-size:12px" onclick="window.__aiQuote('${E(shipmentId)}','${aiId}');this.remove()">Ask AI for insight →</button></div>`;
}

function stopsCard(s,actor){
  const st=s.stops||[];
  if(!st.length)return '';
  const canDo=actor.role==='driver'&&s.status==='In transit'&&s.driver_id===actor.id;
  return `<div class="card"><h2>Stops (${st.filter(x=>x.completed_at).length} of ${st.length} done)</h2>
    <p class="muted">Drop-offs on the way, before the final delivery to ${E(s.destination)}.</p>
    ${st.map(x=>`<div class="activity" style="display:block"><div class="row between"><b>${x.seq}. ${E(x.address)}</b>
      <span class="tag ${x.completed_at?'':'amber'}">${x.completed_at?'Done':'To do'}</span></div>
      ${x.completed_at?`<small class="muted">Received by ${E(x.recipient)} · ${when(x.completed_at)}${x.note?' · '+E(x.note):''}</small>`:''}
      ${canDo&&!x.completed_at?`<form style="margin-top:8px" onsubmit="window.__completeStop('${s.id}','${x.id}',event)">
        <div class="grid2">${field('recipient','Received by','text','Name','',true).replace(/id="recipient"/,`id="recipient-${x.seq}"`).replace(/for="recipient"/,`for="recipient-${x.seq}"`)}
          ${photoInput('photo-stop-'+x.seq,'Photo of the goods left here')}</div>
        <button class="btn small">Complete stop ${x.seq}</button></form>`:''}</div>`).join('')}</div>`;
}

function actionForm(s,a,ctx){
  const moneyField=(...args)=>field(...args).replace('type="number"','type="number" step="0.01" min="0"');
  const submit=`<button class="btn small" style="margin-top:4px">${ACTION_LABELS[a]} →</button>`;
  const open=`<form class="card" style="margin:10px 0 0" onsubmit="window.__act('${s.id}','${a}',event)"><h3>${ACTION_LABELS[a]}</h3>`;
  if(RECOVERY_LABELS[a]){
    let fields=`<input type="hidden" name="expectedUpdatedAt" value="${E(s.updated_at)}">`+field('reason','Reason / instructions','text','Explain the change','',true);
    if(a==='reroute'){for(const [k,label,type] of [['destination','Corrected destination','text'],['requested_date','Service date','date'],['window','Delivery window','text'],['receiver_name','Receiver','text'],['receiver_phone','Receiver phone','text'],['receiver_email','Receiver email','email']])fields+=field(k==='window'?'timeWindow':k,label,type,'',s[k]??'',false)}
    if(a==='edit'){fields+=`<p class="muted">Changing load, route or schedule withdraws dispatch and requires a fresh quote and customer acceptance.</p>`;
      for(const [k,label,type] of [['customer_ref','Customer reference','text'],['po_number','Purchase order','text'],['pickup','Pickup','text'],['destination','Destination','text'],['goods','Goods','text'],['pallets','Pallets','number'],['kg','Weight (kg)','number'],['type','Truck type','text'],['requested_date','Service date','date'],['window','Delivery window','text'],['unloading','Unloading','text'],['notes','Notes','text'],['receiver_name','Receiver','text'],['receiver_phone','Receiver phone','text'],['receiver_email','Receiver email','email']])fields+=field(k==='window'?'timeWindow':k,label,type,'',s[k]??'',false);
    }
    if(a==='edit')fields+=`<label>Extra stops (one per line)<textarea name="stops">${E((s.stops||[]).map(x=>x.address).join('\n'))}</textarea></label>`;
    if(a==='retry-delivery')fields+=field('requested_date','Retry date','date','',s.requested_date||'',true)+field('timeWindow','Delivery window','text','',s.window||'',false);
    if(a==='handover')fields+=`<select name="driverId" required>${(ctx.drivers||[]).filter(d=>d.fits&&d.id!==s.driver_id).map(d=>`<option value="${E(d.id)}">${E(d.name)}</option>`).join('')}</select><label><input type="checkbox" name="handover" required> Custody of the goods has been handed over to this driver</label><label>Loaded unit codes (one per line, when manifest exists)<textarea name="handover_codes"></textarea></label>`;
    if(a==='approve-proof')fields+=`<select name="proof_mode"><option value="unattended">Authorized unattended delivery</option><option value="refused-signature">Receiver refuses to sign</option></select>`;
    if(a==='confirm-return')fields+=field('recipient','Returned to (person)','text','','',true)+photoInput('photo-return','Photo of returned goods');
    return `<details style="margin-top:12px" ${(a==='release'&&s.release_requested)||(a==='approve-cancel'&&s.cancel_requested)?'open':''}><summary>${ACTION_LABELS[a]}</summary>`+open+fields+submit+'</form></details>';
  }
  if(a==='quote'||a==='requote') return open.replace('<form ','<form oninput="window.__margin(this)" ')+`<div class="grid2">
      ${moneyField('price','Customer price (CAD)','number','450',s.price??'')}${moneyField('rate','Driver rate (CAD)','number','320',s.rate??'')}</div>
      <p class="margin-line">${marginText(s.price,s.rate)}</p>
      ${suggestionBox(ctx.suggestion,s.id)}
      ${a==='requote'?field('reason','Reason for change','text','e.g. Fuel discount','',false):''}${submit}</form>`;
  if(a==='offer'){
    const all=ctx.drivers||[],fit=all.filter(d=>d.fits),other=all.filter(d=>!d.fits);
    const why=other.length?`<details style="margin-top:8px"><summary class="muted">${other.length} driver(s) can't take this load</summary>
      ${other.map(d=>`<div class="activity"><b>${E(d.name)}</b><small class="muted">${E(d.fitProblem)}</small></div>`).join('')}</details>`:'';
    if(!fit.length)return open+`<p class="muted">No approved driver can take this load (${E(s.type)}, ${s.kg} kg, ${s.pallets} pallets${s.requested_date?' on '+E(s.requested_date):''}). The reasons are below.</p>${why}</form>`;
    // AI reassignment suggestions — pre-select the top pick in the dropdown
    const suggestions=ctx.reassign?.suggestions||[];
    const topPick=suggestions[0]?.driverId;
    const aiNote=suggestions.length&&!ctx.reassign?.unavailable
      ?`<div class="notice" style="margin:4px 0 8px"><b>AI suggestions</b><br>${suggestions.map(s=>`<button type="button" class="textbtn" style="font-size:12px" onclick="document.getElementById('driverId').value='${E(s.driverId)}'"><b>${E(s.name)}</b> — ${E(s.reason)}</button>`).join('<br>')}</div>`:'';
    return open+aiNote+`<div class="field"><label for="driverId">Driver whose truck fits (${fit.length})</label><select id="driverId" name="driverId">${fit.map(d=>
      `<option value="${E(d.id)}"${topPick===d.id?' selected':''}>${E(d.name)}${d.score?.count?` ★${d.score.avg}`:''} · ${E(d.type||'')} · ${d.kg||0} kg · ${d.pallets||0} pallets${d.area?' · '+E(d.area):''}</option>`).join('')}</select></div>
      ${s.rate!=null?`<p class="muted">Driver will be offered ${money(s.rate)}.</p>`:''}${submit}${why}</form>`;
  }
  if(a==='pickup') return open+`<p class="muted" style="margin-bottom:12px">Take a photo of the goods loaded in the truck. It is your proof of what you picked up.</p>
      ${photoInput('photo-pickup','Photo of the loaded goods')}
      ${field('pickup_note','Note (optional)','text','e.g. 4 pallets, shrink-wrapped, no damage','',false)}${submit}</form>`;
  if(a==='deliver') return open+`<div class="grid2">${field('recipient','Received by','text','Name of person')}
      ${field('pod','Proof of delivery note','text','e.g. Signed, 4 pallets OK')}</div>
      ${photoInput('photo-deliver','Photo of the goods at the destination')}
      ${s.proof_approved_by?`<p class="notice">Alternative proof approved: ${E(s.proof_mode)} — ${E(s.proof_reason)}. Enter the recipient or authorized drop location; photo and note are still required.</p>`:signaturePad('signature')}${submit}</form>`;
  return '';
}

function quotesCard(q){
  if(!q||(!q.current&&!q.history.length))return '';
  const line=x=>`<div class="activity"><b>v${x.version}</b>
    ${x.price!==undefined?`<span>Price ${money(x.price)}</span>`:''}${x.rate!==undefined?`<span>Rate ${money(x.rate)}</span>`:''}
    <small class="muted">${x.reason?E(x.reason)+' · '+when(x.archived_at):'Current'}</small></div>`;
  return `<div class="card"><h2>Quote history</h2>${q.current?line(q.current):''}${q.history.map(line).join('')}</div>`;
}

function ratingCard(s,actor){
  if(s.status!=='Delivered'||!s.driver_id)return '';
  if(s.rating)return `<div class="card"><h2>Rating</h2><div class="stars">${'★'.repeat(s.rating.stars)}<span style="color:#d5dbe3">${'★'.repeat(5-s.rating.stars)}</span></div>
    ${s.rating.comment?`<p>"${E(s.rating.comment)}"</p>`:''}</div>`;
  if(actor.role!=='store')return '';
  return `<form class="card" onsubmit="window.__rate('${s.id}',event)"><h2>How did it go?</h2><p class="muted">Rate the delivery. It helps YYC send you the best drivers.</p>
    <input type="hidden" name="stars"><div class="stars" style="margin:8px 0">${[1,2,3,4,5].map(n=>`<button type="button" aria-label="${n} stars" onclick="window.__pickStars(${n},this)">★</button>`).join('')}</div>
    ${field('comment','Comment (optional)','text','e.g. On time, very careful with the pallets','',false)}<button class="btn small">Send rating</button></form>`;
}

const KIND_LABEL={pickup:'Proof of pickup',delivery:'Proof of delivery',signature:'Receiver signature',issue:'Problem photo',other:'Photo',document:'Document'};

function photosCard(s,photos){
  const fig=p=>`<figure><a href="#" target="_blank" rel="noopener" onclick="if(this.getAttribute('href')==='#')event.preventDefault()">
      <img data-photo="${E(p.id)}" alt="${E(KIND_LABEL[p.kind]||p.kind)}${p.note?': '+E(p.note):''}"></a>
    <figcaption><b>${KIND_LABEL[p.kind]||E(p.kind)}</b><br>${E(p.uploaded_by_name||'')} · ${when(p.created_at)}
      ${p.note?'<br>'+E(p.note):''}${p.lat!=null?`<br><a href="https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=17/${p.lat}/${p.lng}" target="_blank" rel="noopener">📍 where taken</a>`:''}</figcaption></figure>`;
  return `<div class="card"><h2>Photos (${photos.length})</h2>
    ${photos.length?`<div class="photos">${photos.map(fig).join('')}</div>`:'<p class="muted">No photos yet. Pickup and delivery photos appear here.</p>'}
    <form style="margin-top:14px" onsubmit="window.__addPhoto('${s.id}',event)"><h3>Add a photo</h3>
      <div class="grid2">${photoInput('photo-extra','Photo',true,false)}${field('caption','Caption (optional)','text','e.g. Pallet label','',false)}</div>
      <button class="btn small light">Upload photo</button></form></div>`;
}

function issuesCard(s,actor,issues,reasons){
  const item=i=>`<div class="activity" style="display:block">
    <div class="row between"><b>${icon('alert')} ${E(i.reason)}</b><span class="tag ${i.resolved?'':'amber'}">${i.resolved?'Resolved':'Open'}</span></div>
    <p>${E(i.note)}</p><small class="muted">Reported by ${E(i.reported_by_name||'')} · ${when(i.created_at)}</small>
    ${i.resolved?`<p style="margin-top:6px">✓ ${E(i.resolution)} <small class="muted">— ${E(i.resolved_by_name||'')}</small></p>`:
      actor.role==='broker'?`<form class="row" style="margin-top:8px;gap:8px" onsubmit="window.__resolveIssue('${i.id}','${s.id}',event)">
        <input name="resolution" required placeholder="How was it resolved?" style="flex:1"><button class="btn small">Resolve</button></form>`:''}
  </div>`;
  return `<div class="card"><h2>Issues</h2>${issues.map(item).join('')||'<p class="muted">No problems reported.</p>'}
    <form style="margin-top:14px" onsubmit="window.__reportIssue('${s.id}',event)"><h3>Report a problem</h3>
      <div class="grid2">${select('reason','Reason',reasons)}${field('note','What happened?','text','Describe the problem')}</div>
      ${photoInput('photo-issue','Photo (optional, e.g. the damage)',false,false)}
      <button class="btn small light">Report problem</button></form></div>`;
}

const NOTICE={'on-the-way':'On the way',late:'Running late',arriving:'Arriving soon',delivered:'Delivered',rejected:'Delivery rejected'};
/** What the receiver was sent by text/email (store and broker see this). */
const receiverLog=(list,s,actor)=>list?.length?`<details style="margin-top:8px"><summary class="muted">Messages to the receiver (${list.length})</summary>
  ${list.map(n=>`<div class="activity"><span>${E(NOTICE[n.kind]||n.kind)} · ${n.channel==='sms'?'text':'email'} to ${E(n.sent_to)}
    <small class="muted"> · ${E(n.status||'')} · ${when(n.created_at)}</small>${actor.role==='broker'&&n.status!=='sent'?`<button class="textbtn" onclick="window.__retryNotice('${s.id}','${E(n.id)}')">Retry message</button>`:''}</span></div>`).join('')}</details>`:'';

/** Full detail drawer for one shipment. ctx = {quotes, issues, reasons, drivers} loaded by window.__open. */
export function caseView(s,actor,ctx={}){
  const actions=s.allowedActions||[];
  const simple=actions.filter(a=>!NEEDS_INPUT.includes(a));
  const forms=actions.filter(a=>NEEDS_INPUT.includes(a));
  return `<div class="drawer" onclick="if(event.target===this)window.__close()"><section class="drawerbody" role="dialog" aria-modal="true">
    <div class="row between"><div><div class="eyebrow muted">DELIVERY</div><h1>${E(s.id)}</h1></div>
      <button class="close" onclick="window.__close()" aria-label="Close">×</button></div>
    <div class="row between" style="margin-top:16px"><span>${E(s.customer||'')}</span>${badge(s.status)}</div>
    <div class="card"><h2>${E(s.goods)}</h2><p>${s.customer_ref?'Reference: '+E(s.customer_ref):''} ${s.po_number?'PO: '+E(s.po_number):''}</p><p class="muted">${E(s.pickup)} → ${E(s.destination)}</p>
      ${(s.stops||[]).length?`<p class="muted">+ ${s.stops.length} stop(s) on the way: ${s.stops.map(x=>E(x.address)).join(' → ')}</p>`:''}
      <p class="muted">${s.pallets} pallets · ${s.kg} kg · ${E(s.type||'')}${s.requested_date?' · '+E(s.requested_date):''}${s.window?' · '+E(s.window):''}</p>
      ${s.price!=null?`<p>Customer price: <b>${money(s.price)}</b></p>`:''}${s.rate!=null?`<p>Driver rate: <b>${money(s.rate)}</b></p>`:''}${s.price!=null&&s.rate!=null?`<p>${marginText(s.price,s.rate)}</p>`:''}
      ${s.receiver_name||s.receiver_phone||s.receiver_email?`<p>Receiver: <b>${E(s.receiver_name||'')}</b>${[s.receiver_phone,s.receiver_email].filter(Boolean).map(x=>' · '+E(x)).join('')}</p>`:''}
      ${s.recipient?`<p>Delivered to <b>${E(s.recipient)}</b> · ${E(s.pod)}</p>`:''}
      ${['Delivered','Returned'].includes(s.status)?`<button class="btn small light" style="margin-top:10px" onclick="window.__openPdf('/shipments/${E(s.id)}/receipt.pdf')">Delivery receipt (PDF)</button>`:''}
      ${receiverLog(s.receiver_notices,s,actor)}
      ${s.cancel_requested?`<p class="notice">Cancellation requested: ${E(s.cancel_requested)}</p>`:''}
      ${s.release_requested?`<p class="notice">Driver release requested: ${E(s.release_requested)}</p>`:''}
      ${actor.role==='broker'&&['Cancelled','Returned'].includes(s.status)?`<form onsubmit="window.__settleException('${s.id}',event)"><h3>Agreed cancellation / return charges</h3>${field('price','Customer charge (CAD)','number','','',true).replace('type="number"','type="number" step="0.01" min="0"')}${field('rate','Driver pay (CAD)','number','','0',true).replace('type="number"','type="number" step="0.01" min="0"')}${field('reason','Agreement / reason','text','','',true)}<button class="btn small">Record settlement</button></form>`:''}</div>
    <div class="card"><h2>Map</h2>${mapBox({shipment:s.id,navigate:actor.role==='driver',height:260})}
      ${s.track_url&&!['Cancelled'].includes(s.status)?`<div class="row wrap" style="margin-top:10px;gap:8px"><small class="muted">Tracking page for the receiver (no login):</small>
        <button class="btn small light" onclick="window.__copyLink('${E(s.track_url)}')">Copy tracking link</button>
        <a class="textbtn" href="${E(s.track_url)}" target="_blank" rel="noopener">Open ↗</a></div>`:''}
      ${actor.role==='broker'&&['Assigned','In transit'].includes(s.status)?`<button class="btn small light" style="margin-top:10px" onclick="window.__simulate('${s.id}',event)">Demo: move driver along route</button>`:''}</div>
    <div class="card"><h2>Next step</h2>
      ${simple.length?`<div class="row wrap" style="margin-top:12px">${simple.map(a=>
        `<button class="btn ${a==='cancel'||a==='decline'?'light':''}" onclick="window.__act('${s.id}','${a}')">${ACTION_LABELS[a]||a}</button>`).join('')}</div>`:''}
      ${forms.map(a=>actionForm(s,a,ctx)).join('')}
      ${actions.length?'':'<p class="muted">Nothing for you to do right now.</p>'}
      ${actor.role==='store'?`<button class="btn small light" style="margin-top:12px" onclick="window.__bookAgain('${s.id}')">Book again ↻</button>`:''}</div>
    ${checkinsCard(s,actor)}
    ${advancedCase(s,actor,ctx.advanced,ctx.photos||[])}
    ${conversationCard(s,ctx.messages)}
    ${stopsCard(s,actor)}
    ${ratingCard(s,actor)}
    ${photosCard(s,ctx.photos||[])}
    ${quotesCard(ctx.quotes)}
    ${issuesCard(s,actor,ctx.issues||[],ctx.reasons||['Other'])}
    <div class="card"><h2>History</h2>${(s.events||[]).map(e=>`<div class="activity">${icon('check')}<span>${E(e.text)}
      <small class="muted"> · ${E(e.actor_label||'')} · ${when(e.recorded_at)}</small></span></div>`).join('')}</div>
  </section></div>`;
}

function conversationCard(s,m){if(!m)return '';return `<div class="card"><h2>Conversation ${m.unread?`(${m.unread} unread)`:''}</h2>${m.items.map(x=>`<div class="activity" style="display:block"><b>${E(x.author)} · ${E(x.role)}</b><small> ${when(x.created_at)}</small><p style="white-space:pre-wrap">${E(x.body)}</p>${x.attachment_id?`<img data-photo="${E(x.attachment_id)}" alt="Message attachment" style="max-width:100%">`:''}</div>`).join('')||'<p class="muted">No messages yet.</p>'}${m.unread?`<button class="textbtn" onclick="window.__readMessages('${s.id}',${m.items.at(-1)?.seq||0})">Mark conversation read</button>`:''}<form onsubmit="window.__postMessage('${s.id}',event)"><label>Message<textarea name="body" maxlength="4000"></textarea></label><label>Attach a photo<input name="attachment" type="file" accept="image/*"></label><button class="btn small">Post message</button></form></div>`}

function checkinsCard(s,actor){
 const visits=s.checkins||[];let place=s.status==='Assigned'?'pickup':s.status==='Returning'?'return':s.status==='In transit'?(s.stops||[]).find(x=>!x.completed_at)?'stop:'+(s.stops||[]).find(x=>!x.completed_at).id:'destination':null;
 const open=visits.some(c=>!c.departed_at),label=place?.startsWith('stop:')?'next stop':place==='return'?'return pickup':place;
 return `<div class="card"><h2>Arrival and time on site</h2><p class="muted">Device-reported times are recorded for review. Waiting time does not create an automatic charge.</p>
 ${visits.map(c=>`<div class="activity"><span><b>${E(c.place_key.startsWith('stop:')?'Stop '+((s.stops||[]).find(x=>x.id===c.place_key.slice(5))?.seq||''):c.place_key==='return'?'Return pickup':c.place_key)}</b> · ${E(c.driver_name)}<br>${when(c.arrived_at)} → ${c.departed_at?when(c.departed_at):'Still on site'} · <span ${!c.departed_at?`data-site-start="${E(c.arrived_at)}"`:''}>${Math.max(0,Math.round(((c.departed_at?Date.parse(c.departed_at):Date.now())-Date.parse(c.arrived_at))/60000))} min</span></span></div>`).join('')||'<p class="muted">No arrivals recorded.</p>'}
 ${actor.role==='driver'&&s.driver_id===actor.id&&place&&!open?`<button class="btn small" onclick="window.__arrive('${s.id}','${E(place)}')">Arrived at ${E(label)}</button>`:''}
 ${actor.role==='broker'?`<button class="textbtn" onclick="window.__newShipmentFollowup('${s.id}')">Create a follow-up for this delivery</button>`:''}</div>`;
}

if(typeof window.addEventListener==='function')setInterval(()=>document.querySelectorAll('[data-site-start]').forEach(el=>{el.textContent=Math.max(0,Math.round((Date.now()-Date.parse(el.dataset.siteStart))/60000))+' min'}),60000);
