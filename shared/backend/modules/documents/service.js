// Driver documents: licence, insurance, registration. Drivers upload a photo or PDF with the expiry date;
// YYC verifies them. An expired licence or insurance stops the driver getting or accepting jobs,
// and the alert worker warns 30 days before anything expires.
import fs from 'node:fs';
import path from 'node:path';
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {UPLOAD_DIR} from '../photos/service.js';
import {localDate} from '../../time.js';
import {notify} from '../notifications/service.js';

export const KINDS={licence:"Driver's licence",insurance:'Insurance',registration:'Vehicle registration',other:'Other'};
export const REQUIRED=['licence','insurance'];
const WARN_DAYS=30,MAX_BYTES=8*1024*1024;
const TYPES={'image/jpeg':['jpg',b=>b[0]===0xff&&b[1]===0xd8],'image/png':['png',b=>b.subarray(0,4).toString('hex')==='89504e47'],
  'image/webp':['webp',b=>b.subarray(8,12).toString()==='WEBP'],'application/pdf':['pdf',b=>b.subarray(0,4).toString()==='%PDF']};

const daysLeft=d=>d?Math.floor((Date.parse(d+'T00:00:00Z')-Date.parse(localDate()+'T00:00:00Z'))/864e5):null;
function shape(d){
  const left=daysLeft(d.expires_on);
  return {...d,label:KINDS[d.kind],days_left:left,
    state:left==null?'no-expiry':left<0?'expired':left<=WARN_DAYS?'expiring':'valid',verified:!!d.verified_at};
}
export const listDocs=driverId=>db.prepare('SELECT id,driver_id,kind,number,expires_on,mime,bytes,uploaded_at,verified_at FROM driver_documents WHERE driver_id=? ORDER BY kind,uploaded_at DESC,rowid DESC').all(driverId).map(shape);
/** The newest document of each kind (older uploads are history). */
export const currentDocs=driverId=>Object.values(listDocs(driverId).reduce((m,d)=>{m[d.kind]??=d;return m},{}));

/** Why this driver can't work right now because of documents, or null. Missing documents only warn. */
export function docProblem(driverId){
  const cur=currentDocs(driverId);
  const missing=REQUIRED.find(k=>!cur.some(d=>d.kind===k));
  if(missing)return `${KINDS[missing]} is required before dispatch`;
  const bad=cur.find(d=>REQUIRED.includes(d.kind)&&d.verified&&d.state==='expired');
  if(bad)return `${bad.label} expired on ${bad.expires_on}`;
  const unverified=cur.find(d=>REQUIRED.includes(d.kind)&&!d.verified);
  return unverified?`${unverified.label} needs broker verification`:null;
}
export const missingDocs=driverId=>{const have=new Set(currentDocs(driverId).map(d=>d.kind));return REQUIRED.filter(k=>!have.has(k)).map(k=>KINDS[k])};

export function uploadDoc(actor,{kind,number,expires_on,file}={}){
  if(actor.role!=='driver')throw fail(403,'Drivers upload their own documents');
  if(!KINDS[kind])throw fail(400,'Choose the document type');
  if(expires_on&&!/^\d{4}-\d\d-\d\d$/.test(expires_on))throw fail(400,'Expiry must be a date');
  if(REQUIRED.includes(kind)&&!expires_on)throw fail(400,'Enter the expiry date');
  const m=/^data:([a-z]+\/[a-z.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(file?.dataUrl||'');
  if(!m||!TYPES[m[1]])throw fail(400,'Attach a photo or PDF of the document');
  const buf=Buffer.from(m[2],'base64');
  if(!buf.length||buf.length>MAX_BYTES)throw fail(400,'File must be smaller than 8 MB');
  if(!TYPES[m[1]][1](buf))throw fail(400,'That file does not look like a '+m[1]);
  const id=nanoid(),rel=path.join('drivers',actor.id.replace(/[^\w-]/g,''),`${id}.${TYPES[m[1]][0]}`);
  fs.mkdirSync(path.join(UPLOAD_DIR,path.dirname(rel)),{recursive:true});
  fs.writeFileSync(path.join(UPLOAD_DIR,rel),buf);
  db.prepare('INSERT INTO driver_documents(id,driver_id,kind,number,expires_on,file,mime,bytes) VALUES(?,?,?,?,?,?,?,?)')
    .run(id,actor.id,kind,String(number||'').trim().slice(0,60)||null,expires_on||null,rel,m[1],buf.length);
  const brokers=db.prepare("SELECT id FROM users WHERE role='broker' AND disabled=0").all().map(u=>u.id);
  notify(brokers,{kind:'document',title:`${actor.name} uploaded ${KINDS[kind].toLowerCase()}`,body:`Expires ${expires_on||'—'}. Check and verify it on the Approvals page.`});
  return listDocs(actor.id);
}

export function verifyDoc(actor,id){
  if(actor.role!=='broker')throw fail(403,'Only YYC verifies documents');
  const doc=db.prepare('SELECT * FROM driver_documents WHERE id=?').get(id);
  if(!doc)throw fail(404,'Document not found');
  const r=db.prepare("UPDATE driver_documents SET verified_at=datetime('now'),verified_by=? WHERE id=?").run(actor.id,id);
  if(!r.changes)throw fail(404,'Document not found');
  const cleared=!docProblem(doc.driver_id);
  notify([doc.driver_id],{kind:'document',title:`${KINDS[doc.kind]||doc.kind} verified`,body:cleared?'Your document has been verified by YYC. You are cleared to accept jobs.':'Your document has been verified by YYC.',sms:true});
  return {ok:true};
}

export function docFile(actor,id){
  const d=db.prepare('SELECT * FROM driver_documents WHERE id=?').get(id);
  if(!d||(actor.role==='driver'&&d.driver_id!==actor.id)||actor.role==='store')throw fail(404,'Document not found');
  const full=path.resolve(UPLOAD_DIR,d.file);
  if(!full.startsWith(UPLOAD_DIR+path.sep)||!fs.existsSync(full))throw fail(404,'File missing');
  return {full,mime:d.mime};
}

/** Every-minute check (broker app's worker): warn before documents expire, flag expired ones. */
export async function checkDocuments({raise,clear}){
  const drivers=db.prepare('SELECT d.id,u.name FROM drivers d JOIN users u ON u.id=d.id WHERE d.approved=1').all();
  for(const d of drivers){
    const cur=currentDocs(d.id);
    const expired=cur.filter(x=>x.state==='expired'),soon=cur.filter(x=>x.state==='expiring');
    if(expired.length){
      if(raise({driverId:d.id,kind:'doc-expired',message:`${d.name}: ${expired.map(x=>`${x.label} expired ${x.expires_on}`).join(', ')}. No new jobs until renewed.`}))
        notify([d.id],{kind:'document',title:'Document expired',body:`${expired.map(x=>x.label).join(', ')} expired. Upload the renewed one under My truck to keep getting jobs.`,sms:true});
    }else clear(null,d.id,'doc-expired');
    if(soon.length){
      if(raise({driverId:d.id,kind:'doc-expiring',message:`${d.name}: ${soon.map(x=>`${x.label} expires in ${x.days_left} day(s)`).join(', ')}.`}))
        notify([d.id],{kind:'document',title:'Document expiring soon',body:`${soon.map(x=>`${x.label} expires ${x.expires_on}`).join(', ')}. Upload the renewed one under My truck.`});
    }else clear(null,d.id,'doc-expiring');
  }
}
