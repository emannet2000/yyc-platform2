// PDFs: the delivery receipt (proof of delivery for the store) and the driver's weekly pay statement.
// Weekly statements are also emailed to each driver automatically (see sendWeeklyStatements).
import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import {checkinsFor} from '../checkins/times.js';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {TIMEZONE} from '../../config.js';
import {ms,localDate,onTime} from '../../time.js';
import {listPhotos,getPhoto,photoPath} from '../photos/service.js';
import {listEvents} from '../events/service.js';
import {stopsOf} from '../stops/service.js';
import {statement,listPayouts} from '../money/service.js';
import {loadActor} from '../auth/service.js';

const NAVY='#14263f',MUTED='#6b7a8c',LINE='#dde3ea';
// The built-in PDF fonts only have Western European characters: map the common others, replace the rest.
const WIN_ANSI=new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
export const t=v=>String(v??'').replace(/→/g,'->').replace(/[   ]/g,' ')
  .replace(/./gu,c=>{const n=c.codePointAt(0);return (n>=32&&n<127)||(n>=160&&n<256)||WIN_ANSI.has(c)?c:'?'});
const when=v=>v?new Date(ms(v)).toLocaleString('en-CA',{timeZone:TIMEZONE,dateStyle:'medium',timeStyle:'short'}):'-';
const dayOf=v=>v?new Date(ms(v)).toLocaleDateString('en-CA',{timeZone:TIMEZONE,dateStyle:'medium'}):'-';
const money=n=>'$'+Number(n||0).toLocaleString('en-CA',{minimumFractionDigits:2,maximumFractionDigits:2});
const gps=p=>p?.lat!=null?`${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)}`:null;

/** Collect a PDF document into a Buffer. */
function render(build){
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:'LETTER',margin:50,bufferPages:true,info:{Producer:'YYC Brokers',Creator:'YYC Brokers'}});
    const chunks=[];
    doc.on('data',c=>chunks.push(c));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);
    try{build(doc);doc.end()}catch(e){reject(e)}
  });
}
const bottom=doc=>doc.page.height-doc.page.margins.bottom;
const room=(doc,h)=>{if(doc.y+h>bottom(doc))doc.addPage()};
function header(doc,title,sub){
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(22).text(t(title),50,50);
  doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(t(sub),50,doc.y+2);
  doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY).text('YYC Brokers',350,50,{width:212,align:'right'});
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text('Calgary, Alberta',350,doc.y,{width:212,align:'right'});
  doc.moveTo(50,95).lineTo(562,95).strokeColor(LINE).stroke();
  doc.x=50;doc.y=110;
}
function section(doc,title){
  room(doc,40);
  doc.moveDown(0.8).font('Helvetica-Bold').fontSize(12).fillColor(NAVY).text(t(title),50);doc.moveDown(0.3);
}
/** Label/value rows. */
function rows(doc,pairs){
  for(const [k,v] of pairs.filter(p=>p[1]!=null&&p[1]!=='')){
    const h=Math.max(14,doc.heightOfString(t(v),{width:370})+4);
    room(doc,h);
    const y=doc.y;
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(t(k),50,y,{width:130});
    doc.fontSize(10).fillColor(NAVY).text(t(v),180,y,{width:370});
    doc.y=y+h;
  }
}
function footer(doc,text){
  const range=doc.bufferedPageRange();
  for(let i=0;i<range.count;i++){
    doc.switchToPage(range.start+i);
    // Writing below the bottom margin makes pdfkit start a new page, so lift the margin while drawing the footer.
    const m=doc.page.margins.bottom;doc.page.margins.bottom=0;
    doc.font('Helvetica').fontSize(8).fillColor(MUTED)
      .text(t(`${text} · Page ${i+1} of ${range.count}`),50,doc.page.height-35,{width:512,align:'center',lineBreak:false});
    doc.page.margins.bottom=m;
  }
}

// ---------- Delivery receipt ----------

const PHOTO_LABEL={pickup:'Pickup photo',delivery:'Delivery photo',signature:"Receiver's signature",other:'Photo',issue:'Problem photo'};

/** Everything the receipt shows, from the database. */
function receiptData(id){
  const s=db.prepare(`SELECT s.*,su.name AS store_name,st.address AS store_address,du.name AS driver_name,d.truck,d.plate,
      i.number AS invoice_number FROM shipments s JOIN users su ON su.id=s.store_id LEFT JOIN stores st ON st.id=s.store_id
      LEFT JOIN users du ON du.id=s.driver_id LEFT JOIN drivers d ON d.id=s.driver_id LEFT JOIN invoices i ON i.shipment_id=s.id
      WHERE s.id=?`).get(id);
  if(!s)throw fail(404,'Shipment not found');
  if(!['Delivered','Returned'].includes(s.status))throw fail(409,'The receipt is ready once the delivery is complete');
  const photos=listPhotos(id).filter(p=>['pickup','delivery','signature',...(s.status==='Returned'?['other']:[])].includes(p.kind));
  return {s,photos,stops:stopsOf(id),events:listEvents(id)};
}

export function buildReceipt(id){
  const {s,photos,stops,events}=receiptData(id);
  const proof=k=>photos.find(p=>p.kind===k);
  const ontime=onTime(s);
  return render(doc=>{
    header(doc,s.status==='Returned'?'Return receipt':'Delivery receipt',`${s.id} · delivered ${when(s.arrived_at)}`);
    rows(doc,[
      ['Customer',[s.store_name,s.store_address].filter(Boolean).join(', ')],
      ['Customer reference',s.customer_ref],['Purchase order',s.po_number],
      ['Goods',`${s.goods} · ${s.pallets} pallet(s) · ${s.kg} kg`],
      ['From',s.pickup],
      ...stops.map((x,i)=>[`Stop ${i+1}`,`${x.address}${x.completed_at?` · done ${when(x.completed_at)}`:''}${x.recipient?` · received by ${x.recipient}`:''}`]),
      ['To',s.destination],
      ['Requested',[s.requested_date,s.window].filter(Boolean).join(' · ')||null],
      ['Driver',s.driver_name?[s.driver_name,s.truck,s.plate].filter(Boolean).join(' · '):null],
      ['Picked up',`${when(s.picked_up_at)}${gps(proof('pickup'))?` · GPS ${gps(proof('pickup'))}`:''}`],
      ['Delivered',`${when(s.arrived_at)}${gps(proof('delivery'))?` · GPS ${gps(proof('delivery'))}`:''}`],
      ['On time',ontime==null?null:ontime?'Yes, within the delivery window':'No, after the delivery window'],
      ['Received by',s.recipient],
      ['Delivery note',s.pod],
      ['Alternative proof',s.proof_approved_by?`${s.proof_mode}: ${s.proof_reason} (approved by ${s.proof_approved_by})`:null],
      ['Invoice',s.invoice_number]
    ]);

    section(doc,'Proof of delivery');
    const shots=photos.filter(p=>p.kind!=='signature'),sig=proof('signature');
    const W=246,H=180,gap=20;
    shots.forEach((p,i)=>{
      const col=i%2;
      if(col===0)room(doc,H+44);
      const x=50+col*(W+gap),y=doc.y;
      image(doc,p,x,y,W,H);
      doc.font('Helvetica-Bold').fontSize(9).fillColor(NAVY).text(t(PHOTO_LABEL[p.kind]||'Photo'),x,y+H+4,{width:W});
      doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(t([when(p.created_at),gps(p)&&'GPS '+gps(p)].filter(Boolean).join(' · ')),x,doc.y,{width:W});
      if(col===1||i===shots.length-1)doc.y=y+H+40;else doc.y=y;
    });
    if(!shots.length)doc.font('Helvetica').fontSize(10).fillColor(MUTED).text('No photos on file.',50);
    if(sig){
      room(doc,130);
      const y=doc.y+6;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(NAVY).text(t(PHOTO_LABEL.signature),50,y);
      doc.rect(50,y+14,250,90).strokeColor(LINE).stroke();
      image(doc,sig,55,y+18,240,82);
      doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(t(`${s.recipient?`Signed by ${s.recipient} · `:''}${when(sig.created_at)}`),50,y+108);
      doc.y=y+124;
    }

    const visits=checkinsFor(s.id);if(visits.length){section(doc,'Time on site');rows(doc,visits.map(v=>[v.place_key,`${when(v.arrived_at)} → ${when(v.departed_at)} · ${v.minutes} min · ${v.driver_name}`]))}
    section(doc,'History');
    for(const e of events){
      room(doc,14);
      const y=doc.y;
      doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(t(when(e.recorded_at)),50,y,{width:120});
      doc.fontSize(9).fillColor(NAVY).text(t(`${e.text}${e.actor_label?` · ${e.actor_label}`:''}`),175,y,{width:387});
      doc.y=Math.max(doc.y,y+13);
    }
    footer(doc,`Delivery receipt ${s.id} · generated ${when(new Date().toISOString())}`);
  });
}

/** Draw a stored photo fitted into a box; JPEG and PNG only (the PDF format has no WebP). */
function image(doc,p,x,y,w,h){
  try{
    const ph=getPhoto(p.id);
    if(!['image/jpeg','image/png'].includes(ph.mime))throw new Error('format');
    doc.image(fs.readFileSync(photoPath(ph)),x,y,{fit:[w,h],align:'center',valign:'center'});
  }catch{
    doc.rect(x,y,w,h).strokeColor(LINE).stroke();
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text('Photo available in the YYC app',x,y+h/2-5,{width:w,align:'center'});
  }
}

// ---------- Driver pay statement ----------

export function buildStatement(driverId,week){
  const actor=loadActor(driverId);
  if(!actor||actor.role!=='driver')throw fail(404,'Driver not found');
  const st=statement(actor,week||localDate());
  const owedAll=listPayouts(actor,{status:'pending'}).reduce((n,p)=>n+p.amount,0);
  return render(doc=>{
    header(doc,'Pay statement',`Week of ${st.week} to ${st.weekEnd}`);
    rows(doc,[['Driver',actor.name],['Email',actor.email],['Truck',[actor.truck,actor.plate].filter(Boolean).join(' · ')||null]]);
    section(doc,'Jobs delivered this week');
    const cols=[[50,'Job',70],[122,'Delivered',80],[204,'Route',196],[402,'Amount',70,'right'],[480,'Status',82]];
    const line=(vals,bold=false,color=NAVY)=>{
      room(doc,16);
      const y=doc.y;
      cols.forEach(([x,,w,align],i)=>doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(9).fillColor(color)
        .text(t(vals[i]),x,y,{width:w,height:11,align:align||'left',ellipsis:true}));   // one line, cut with "..." 
      doc.y=y+16;
    };
    line(cols.map(c=>c[1]),true,MUTED);
    doc.moveTo(50,doc.y-3).lineTo(562,doc.y-3).strokeColor(LINE).stroke();
    for(const p of st.payouts)
      line([p.shipment_id,dayOf(p.arrived_at||p.created_at),`${p.pickup} -> ${p.destination}`,money(p.amount),
        p.status==='paid'?`Paid ${dayOf(p.paid_at)}`:'Owed']);
    if(!st.payouts.length)line(['','','No jobs delivered this week.','','']);
    doc.moveTo(50,doc.y+2).lineTo(562,doc.y+2).strokeColor(LINE).stroke();doc.y+=10;
    rows(doc,[['Earned this week',money(st.earned)],['Paid for this week',money(st.paidOut)],
      ['Still owed (this week)',money(st.earned-st.paidOut)],['Owed in total (all weeks)',money(owedAll)]]);
    doc.moveDown(1).font('Helvetica').fontSize(8).fillColor(MUTED)
      .text('Amounts are your driver rate for each delivered job. Questions? Reply to the email or contact YYC dispatch.',50,doc.y,{width:512});
    footer(doc,`Pay statement · ${actor.name} · week of ${st.week}`);
  });
}

/** Monday of the week before the one containing `date` (local), "YYYY-MM-DD". */
export function previousWeek(date=localDate()){
  const d=new Date(date+'T12:00:00Z'),dow=(d.getUTCDay()+6)%7;
  return new Date(d-(dow+7)*864e5).toISOString().slice(0,10);
}

/**
 * Email every driver who worked last week their statement, once per week, from 7am local time on.
 * Runs inside the broker app's every-minute checks. Claims the week first so it is never sent twice.
 */
export async function sendWeeklyStatements(now=Date.now()){
  const hour=Number(new Date(now).toLocaleString('en-CA',{timeZone:TIMEZONE,hour:'numeric',hourCycle:'h23'}));
  if(hour<7)return null;
  const week=previousWeek(localDate(now));
  if(!db.prepare('INSERT OR IGNORE INTO statement_runs(week) VALUES(?)').run(week).changes)return null;
  const {notify}=await import('../notifications/service.js');
  const pending=[];
  for(const {id} of db.prepare("SELECT id FROM users WHERE role='driver' AND disabled=0").all()){
    const st=statement(loadActor(id),week);
    if(!st.payouts.length)continue;
    pending.push({id,st});
  }
  db.prepare('UPDATE statement_runs SET drivers=? WHERE week=?').run(pending.length,week);
  setImmediate(()=>pending.forEach(({id,st})=>notify([id],{kind:'statement',title:`Your pay statement for the week of ${st.week}`,
    body:`${st.payouts.length} job(s), ${money(st.earned)} earned, ${money(st.paidOut)} paid so far. The PDF statement is attached and in the My pay page.`,
    attach:async()=>[{filename:`yyc-statement-${st.week}.pdf`,content:await buildStatement(id,week),contentType:'application/pdf'}]})));
  return {week,drivers:pending.length};
}
