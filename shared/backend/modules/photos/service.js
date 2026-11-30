// Photos of the goods: proof of pickup, proof of delivery, damage photos for issues, and any other photo.
// Files are stored on disk (UPLOAD_DIR, default data/uploads/<shipment>/<photo>.jpg); the database keeps who/when/where.
import fs from 'node:fs';
import path from 'node:path';
import {nanoid} from 'nanoid';
import {db,DATA_DIR} from '../../db/index.js';
import {fail} from '../http.js';
import {isPoint} from '../geo/service.js';

export const UPLOAD_DIR=path.resolve(process.env.UPLOAD_DIR||path.join(DATA_DIR,'uploads'));
export const KINDS=Object.freeze(['pickup','delivery','signature','issue','other','document']);
const MAX_BYTES=6*1024*1024;
const TYPES={'image/jpeg':{ext:'jpg',magic:b=>b[0]===0xff&&b[1]===0xd8&&b[2]===0xff},
  'image/png':{ext:'png',magic:b=>b.subarray(0,4).toString('hex')==='89504e47'},
  'image/webp':{ext:'webp',magic:b=>b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP'}};

/** Checks a photo sent as {dataUrl, lat?, lng?, note?}. Returns the decoded file, or throws a 400. */
export function decodePhoto(photo){
  const m=/^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(photo?.dataUrl||'');
  if(!m||!TYPES[m[1]])throw fail(400,'Attach a photo (JPEG, PNG or WebP)');
  const buf=Buffer.from(m[2],'base64');
  if(!buf.length||buf.length>MAX_BYTES)throw fail(400,'Photo must be smaller than 6 MB');
  if(!TYPES[m[1]].magic(buf))throw fail(400,'That file is not a valid image');
  return {mime:m[1],buf};
}

/** Save a photo for a shipment. Call inside the same database transaction as the action it proves. */
export function savePhoto(actor,s,kind,photo,{issueId=null}={}){
  if(!KINDS.includes(kind))throw fail(400,'Unknown photo type');
  const {mime,buf}=decodePhoto(photo);
  const id=nanoid(),file=path.join(s.id.replace(/[^\w-]/g,''),`${id}.${TYPES[mime].ext}`);
  const at=isPoint(photo)?{lat:Number(photo.lat),lng:Number(photo.lng)}:{lat:null,lng:null};
  fs.mkdirSync(path.join(UPLOAD_DIR,path.dirname(file)),{recursive:true});
  fs.writeFileSync(path.join(UPLOAD_DIR,file),buf);
  try{
    db.prepare(`INSERT INTO shipment_photos(id,shipment_id,kind,issue_id,file,mime,bytes,lat,lng,note,uploaded_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,s.id,kind,issueId,file,mime,buf.length,at.lat,at.lng,
        String(photo.note||'').trim().slice(0,300)||null,actor.user_id||actor.id);
  }catch(e){fs.rmSync(path.join(UPLOAD_DIR,file),{force:true});throw e}
  return id;
}

export const listPhotos=shipmentId=>db.prepare(
  `SELECT p.id,p.kind,p.issue_id,p.mime,p.bytes,p.lat,p.lng,p.note,p.created_at,u.name AS uploaded_by_name,u.role AS uploaded_by_role
   FROM shipment_photos p JOIN users u ON u.id=p.uploaded_by WHERE p.shipment_id=? ORDER BY p.created_at,p.rowid`).all(shipmentId);

export function getPhoto(id){
  const p=db.prepare('SELECT * FROM shipment_photos WHERE id=?').get(id);
  if(!p)throw fail(404,'Photo not found');
  return p;
}

/** Full path of a stored photo, refusing anything outside the upload folder. */
export function photoPath(p){
  const full=path.resolve(UPLOAD_DIR,p.file);
  if(!full.startsWith(UPLOAD_DIR+path.sep)||!fs.existsSync(full))throw fail(404,'Photo file missing');
  return full;
}
