// Photos: shrink a camera picture before upload, and show stored photos (fetched with the login token).
import {api} from './api.js';

/** Resize to at most `max` px on the long side and encode as JPEG. Returns a data: URL. */
export async function compressImage(file,max=1600,quality=.8){
  if(!file||!file.size)return null;
  if(!/^image\//.test(file.type))throw new Error('Choose an image file');
  let img;
  try{img=await createImageBitmap(file,{imageOrientation:'from-image'})}
  catch{
    img=await new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>bad(new Error('Could not read that photo'));i.src=URL.createObjectURL(file)});
  }
  const scale=Math.min(1,max/Math.max(img.width,img.height));
  const c=document.createElement('canvas');
  c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);
  c.getContext('2d').drawImage(img,0,0,c.width,c.height);
  return c.toDataURL('image/jpeg',quality);
}

/** Read the photo input of a submitted form: {dataUrl, lat, lng} or null when no photo was chosen. */
export async function photoFromForm(form,where={}){
  const file=form.querySelector('input[type=file][name=photo]')?.files?.[0];
  if(!file)return null;
  return {dataUrl:await compressImage(file),...where};
}

// <img data-photo="ID"> elements are filled in automatically when they appear on the page.
const cache=new Map();
async function fill(img){
  img.dataset.loaded='1';
  const id=img.dataset.photo;
  try{
    if(!cache.has(id))cache.set(id,api.photos.blob(id).then(b=>URL.createObjectURL(b)));
    const url=await cache.get(id);
    img.src=url;
    img.closest('a')?.setAttribute('href',url);
  }catch{cache.delete(id);img.alt='Photo could not be loaded'}
}
const scan=root=>root.querySelectorAll?.('img[data-photo]:not([data-loaded])').forEach(fill);
new MutationObserver(ms=>ms.forEach(m=>m.addedNodes.forEach(n=>n.nodeType===1&&scan(n.parentNode||n))))
  .observe(document.documentElement,{childList:true,subtree:true});
document.addEventListener('yyc:logout',()=>{cache.forEach(p=>p.then(URL.revokeObjectURL,()=>{}));cache.clear()});
