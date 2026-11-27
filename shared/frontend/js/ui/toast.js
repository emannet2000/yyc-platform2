let timer;
export function toast(t){
  const el=document.querySelector('#toast');
  if(!el) return;
  clearTimeout(timer);el.textContent=t;el.hidden=false;
  timer=setTimeout(()=>el.hidden=true,3800);
}
