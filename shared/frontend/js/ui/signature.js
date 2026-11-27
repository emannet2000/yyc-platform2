// Signature pad: <canvas data-signature> becomes drawable with finger, pen or mouse.
export const signaturePad=(id='signature')=>`<div class="field"><label for="${id}">Receiver's signature</label>
  <div class="sigwrap"><canvas id="${id}" class="sigpad" data-signature width="560" height="180" aria-label="Signature pad"></canvas>
  <button type="button" class="textbtn" onclick="window.__clearSignature('${id}')">Clear</button></div>
  <small class="muted">Ask the person receiving the goods to sign with their finger.</small></div>`;

function setup(c){
  c.dataset.ready='1';
  const ctx=c.getContext('2d');
  ctx.lineWidth=2.5;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#14263f';
  let drawing=false,last=null;
  const pt=e=>{const r=c.getBoundingClientRect();return [(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height]};
  c.addEventListener('pointerdown',e=>{drawing=true;last=pt(e);c.setPointerCapture(e.pointerId);e.preventDefault()});
  c.addEventListener('pointermove',e=>{
    if(!drawing)return;
    const p=pt(e);ctx.beginPath();ctx.moveTo(...last);ctx.lineTo(...p);ctx.stroke();last=p;
    c.dataset.strokes=String(Number(c.dataset.strokes||0)+1);
  });
  const end=()=>{drawing=false};
  c.addEventListener('pointerup',end);c.addEventListener('pointercancel',end);
}
window.__clearSignature=id=>{const c=document.getElementById(id);c.getContext('2d').clearRect(0,0,c.width,c.height);c.dataset.strokes='0'};

/** The signature as a PNG data URL, or null when nothing (or just a dot) was drawn. */
export function signatureFromForm(form){
  const c=form.querySelector('canvas[data-signature]');
  if(!c)return undefined;
  if(Number(c.dataset.strokes||0)<5)return null;
  // white background so it prints and displays well
  const out=document.createElement('canvas');out.width=c.width;out.height=c.height;
  const x=out.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,out.width,out.height);x.drawImage(c,0,0);
  return out.toDataURL('image/png');
}
const scan=root=>root.querySelectorAll?.('canvas[data-signature]:not([data-ready])').forEach(setup);
new MutationObserver(ms=>ms.forEach(m=>m.addedNodes.forEach(n=>n.nodeType===1&&scan(n.parentNode||n))))
  .observe(document.documentElement,{childList:true,subtree:true});
