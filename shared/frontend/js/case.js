import {badge,money,E} from './ui/badge.js';
import {field,select} from './ui/field.js';
import {icon} from './ui/icon.js';
import {mapBox} from './ui/map.js';
import {signaturePad} from './ui/signature.js';

export const ACTION_LABELS={quote:'Send quote',requote:'Revise quote',accept:'Accept quote',cancel:'Cancel request',
  offer:'Offer to driver','accept-job':'Accept job',decline:'Decline',pickup:'Confirm pickup',deliver:'Record delivery'};
/** Actions that need extra details, so they are shown as small forms instead of plain buttons. */
export const NEEDS_INPUT=['quote','requote','offer','pickup','deliver'];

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

function suggestionBox(g){
  if(!g)return '';
  if(!g.available)return `<p class="muted" style="font-size:12px">No price suggestion: ${E(g.reason)}</p>`;
  return `<div class="notice" style="margin:4px 0 12px"><b>Suggested: ${money(g.price)} price · ${money(g.rate)} driver</b> (${g.margin}% margin)
    <button type="button" class="textbtn" onclick="window.__useSuggestion(this,${g.price},${g.rate})">Use these</button>
    <br>${g.km} km${g.method==='road'?'':' (estimate)'} · based on ${E(g.basis)}
    <details><summary>How it's worked out</summary>${g.breakdown.map(b=>`${E(b.label)}: ${money(b.amount)}`).join('<br>')}</details></div>`;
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
  const submit=`<button class="btn small" style="margin-top:4px">${ACTION_LABELS[a]} →</button>`;
  const open=`<form class="card" style="margin:10px 0 0" onsubmit="window.__act('${s.id}','${a}',event)"><h3>${ACTION_LABELS[a]}</h3>`;
  if(a==='quote'||a==='requote') return open.replace('<form ','<form oninput="window.__margin(this)" ')+`<div class="grid2">
      ${field('price','Customer price (CAD)','number','450',s.price??'')}${field('rate','Driver rate (CAD)','number','320',s.rate??'')}</div>
      <p class="margin-line">${marginText(s.price,s.rate)}</p>
      ${suggestionBox(ctx.suggestion)}
      ${a==='requote'?field('reason','Reason for change','text','e.g. Fuel discount','',false):''}${submit}</form>`;
  if(a==='offer'){
    const all=ctx.drivers||[],fit=all.filter(d=>d.fits),other=all.filter(d=>!d.fits);
    const why=other.length?`<details style="margin-top:8px"><summary class="muted">${other.length} driver(s) can't take this load</summary>
      ${other.map(d=>`<div class="activity"><b>${E(d.name)}</b><small class="muted">${E(d.fitProblem)}</small></div>`).join('')}</details>`:'';
    if(!fit.length)return open+`<p class="muted">No approved driver can take this load (${E(s.type)}, ${s.kg} kg, ${s.pallets} pallets${s.requested_date?' on '+E(s.requested_date):''}). The reasons are below.</p>${why}</form>`;
    return open+`<div class="field"><label for="driverId">Driver whose truck fits (${fit.length})</label><select id="driverId" name="driverId">${fit.map(d=>
      `<option value="${E(d.id)}">${E(d.name)}${d.score?.count?` ★${d.score.avg}`:''} · ${E(d.type||'')} · ${d.kg||0} kg · ${d.pallets||0} pallets${d.area?' · '+E(d.area):''}</option>`).join('')}</select></div>
      ${s.rate!=null?`<p class="muted">Driver will be offered ${money(s.rate)}.</p>`:''}${submit}${why}</form>`;
  }
  if(a==='pickup') return open+`<p class="muted" style="margin-bottom:12px">Take a photo of the goods loaded in the truck. It is your proof of what you picked up.</p>
      ${photoInput('photo-pickup','Photo of the loaded goods')}
      ${field('pickup_note','Note (optional)','text','e.g. 4 pallets, shrink-wrapped, no damage','',false)}${submit}</form>`;
  if(a==='deliver') return open+`<div class="grid2">${field('recipient','Received by','text','Name of person')}
      ${field('pod','Proof of delivery note','text','e.g. Signed, 4 pallets OK')}</div>
      ${photoInput('photo-deliver','Photo of the goods at the destination')}
      ${signaturePad('signature')}${submit}</form>`;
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
      <img data-photo="${E(p.id)}" alt="${E(KIND_LABEL[p.kind])}${p.note?': '+E(p.note):''}"></a>
    <figcaption><b>${KIND_LABEL[p.kind]}</b><br>${E(p.uploaded_by_name||'')} · ${when(p.created_at)}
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

const NOTICE={'on-the-way':'On the way',late:'Running late',arriving:'Arriving soon'};
/** What the receiver was sent by text/email (store and broker see this). */
const receiverLog=list=>list?.length?`<details style="margin-top:8px"><summary class="muted">Messages to the receiver (${list.length})</summary>
  ${list.map(n=>`<div class="activity"><span>${E(NOTICE[n.kind]||n.kind)} · ${n.channel==='sms'?'text':'email'} to ${E(n.sent_to)}
    <small class="muted"> · ${E(n.status||'')} · ${when(n.created_at)}</small></span></div>`).join('')}</details>`:'';

/** Full detail drawer for one shipment. ctx = {quotes, issues, reasons, drivers} loaded by window.__open. */
export function caseView(s,actor,ctx={}){
  const actions=s.allowedActions||[];
  const simple=actions.filter(a=>!NEEDS_INPUT.includes(a));
  const forms=actions.filter(a=>NEEDS_INPUT.includes(a));
  return `<div class="drawer" onclick="if(event.target===this)window.__close()"><section class="drawerbody" role="dialog" aria-modal="true">
    <div class="row between"><div><div class="eyebrow muted">DELIVERY</div><h1>${E(s.id)}</h1></div>
      <button class="close" onclick="window.__close()" aria-label="Close">×</button></div>
    <div class="row between" style="margin-top:16px"><span>${E(s.customer||'')}</span>${badge(s.status)}</div>
    <div class="card"><h2>${E(s.goods)}</h2><p class="muted">${E(s.pickup)} → ${E(s.destination)}</p>
      ${(s.stops||[]).length?`<p class="muted">+ ${s.stops.length} stop(s) on the way: ${s.stops.map(x=>E(x.address)).join(' → ')}</p>`:''}
      <p class="muted">${s.pallets} pallets · ${s.kg} kg · ${E(s.type||'')}${s.requested_date?' · '+E(s.requested_date):''}${s.window?' · '+E(s.window):''}</p>
      ${s.price!=null?`<p>Customer price: <b>${money(s.price)}</b></p>`:''}${s.rate!=null?`<p>Driver rate: <b>${money(s.rate)}</b></p>`:''}${s.price!=null&&s.rate!=null?`<p>${marginText(s.price,s.rate)}</p>`:''}
      ${s.receiver_name||s.receiver_phone||s.receiver_email?`<p>Receiver: <b>${E(s.receiver_name||'')}</b>${[s.receiver_phone,s.receiver_email].filter(Boolean).map(x=>' · '+E(x)).join('')}</p>`:''}
      ${s.recipient?`<p>Delivered to <b>${E(s.recipient)}</b> · ${E(s.pod)}</p>`:''}
      ${s.status==='Delivered'?`<button class="btn small light" style="margin-top:10px" onclick="window.__openPdf('/shipments/${E(s.id)}/receipt.pdf')">Delivery receipt (PDF)</button>`:''}
      ${receiverLog(s.receiver_notices)}</div>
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
    ${stopsCard(s,actor)}
    ${ratingCard(s,actor)}
    ${photosCard(s,ctx.photos||[])}
    ${quotesCard(ctx.quotes)}
    ${issuesCard(s,actor,ctx.issues||[],ctx.reasons||['Other'])}
    <div class="card"><h2>History</h2>${(s.events||[]).map(e=>`<div class="activity">${icon('check')}<span>${E(e.text)}
      <small class="muted"> · ${E(e.actor_label||'')} · ${when(e.recorded_at)}</small></span></div>`).join('')}</div>
  </section></div>`;
}
