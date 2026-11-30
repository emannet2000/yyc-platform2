import {req} from '/shared/js/api/client.js';
import {E} from '/shared/js/ui/badge.js';

const SUGGESTIONS=[
  'Which drivers are free Thursday?',
  'Summarize all overdue invoices',
  'Any open issues I should know about?',
  'Which documents are expiring soon?',
  'How many deliveries are in transit today?',
  'Any claims pending a decision?'
];

export async function render(){
  return `<div class="heading"><div><h1>AI Copilot</h1><p>Ask anything about your fleet, shipments, invoices, issues, or claims. Answers come from live data.</p></div></div>
  <div class="card" id="copilot-box">
    <div id="copilot-history" style="min-height:80px;margin-bottom:12px"></div>
    <form onsubmit="window.__copilotAsk(event)" style="display:flex;gap:8px;align-items:flex-end">
      <div class="field" style="flex:1;margin:0"><label for="copilot-q">Your question</label>
        <input id="copilot-q" name="question" type="text" placeholder="e.g. Which drivers are free Thursday?" autocomplete="off" required style="width:100%"></div>
      <button class="btn small" id="copilot-btn" style="margin-bottom:0">Ask →</button>
    </form>
    <div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:6px">
      ${SUGGESTIONS.map(s=>`<button class="textbtn" style="font-size:12px" onclick="document.getElementById('copilot-q').value=${JSON.stringify(s)};document.getElementById('copilot-q').focus()">${E(s)}</button>`).join('')}
    </div>
  </div>`;
}

window.__copilotAsk=async e=>{
  e.preventDefault();
  const input=document.getElementById('copilot-q');
  const btn=document.getElementById('copilot-btn');
  const history=document.getElementById('copilot-history');
  const question=input.value.trim();if(!question)return;
  btn.disabled=true;input.disabled=true;
  const qEl=document.createElement('div');
  qEl.className='activity';
  qEl.innerHTML=`<b>You</b><br>${E(question)}`;
  history.appendChild(qEl);
  const aEl=document.createElement('div');
  aEl.className='activity';
  aEl.innerHTML='<b>AI</b><br><span class="muted">Thinking…</span>';
  history.appendChild(aEl);
  aEl.scrollIntoView({behavior:'smooth',block:'nearest'});
  try{
    const r=await req('/ai/copilot',{method:'POST',body:{question}});
    if(r?.unavailable||!r?.answer){
      aEl.innerHTML='<b>AI</b><br><span class="muted">AI is temporarily unavailable. Try again in a moment.</span>';
    }else{
      aEl.innerHTML=`<b>AI</b><br>${E(r.answer)}`;
    }
  }catch(err){
    aEl.innerHTML=`<b>AI</b><br><span class="muted">AI is temporarily unavailable: ${E(err.message||'connection error')}. Try again in a moment.</span>`;
  }finally{
    btn.disabled=false;input.disabled=false;input.value='';input.focus();
  }
};
