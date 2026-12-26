import {esc} from './core.js';
import {authorizeGmail,verifyGmailSender,composeMime,sendGmailMessage,GMAIL_SEND_SCOPE} from './gmail.js';
import {clientMailContent,validateClientMail,reportWorkbook} from './mail-report.js';
import './mail-review.css';
export function showMailReview({date,plans,mode,oauth,config,download,canSend}){
 const dlg=document.createElement('dialog');dlg.className='panel mail-review-dialog';
 const senders=[...new Set(plans.map(p=>p.from).filter(Boolean))];
 const bulk=mode==='bulk';
 let selected=0,running=false,closed=false;
 const fileName='SDH-RTO-'+date+'.xlsx';
 dlg.innerHTML=`<div class="mail-review-header"><div><h2>${mode==='bulk'?'Bulk client mail':'Single client mail'} · ${esc(date)}</h2><p class="sub">${bulk?'Select clients, review the recipient list together and send selected emails in one action.':'Review the recipients, report and Excel attachment before sending.'}</p></div><button data-close>Done</button></div><label>From Gmail<select data-sender>${senders.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('')||'<option>No configured sender</option>'}</select></label><div class="mail-client-list"><table><thead><tr><th>${bulk?'<label class="mail-all"><input type="checkbox" data-all> All</label>':'Include'}</th><th>Account</th><th>AWBs</th>${bulk?'<th>To / CC</th>':''}<th>Status</th>${bulk?'':'<th></th>'}</tr></thead><tbody data-list></tbody></table></div>${bulk?'<div class="mail-bulk-actions"><button data-bulk-approve class="primary">Mark selected as reviewed</button><span data-bulk-count></span></div>':''}<div class="mail-review-grid" ${bulk?'hidden':''}><div data-editor></div><section class="mail-preview-wrap"><h3>Mail preview</h3><div data-preview class="mail-preview"></div><div class="mail-attachment"><span>📎 ${fileName}</span><button data-download>View Excel</button></div></section></div><div class="mail-review-footer"><p class="sub">Bulk sends one separate email per reviewed client using the selected From Gmail.</p><button class="primary" data-send disabled>Send reviewed mail</button><p role="status" data-status aria-live="polite"></p></div>`;
 document.body.append(dlg);
 const q=s=>dlg.querySelector(s),sender=q('[data-sender]'),list=q('[data-list]'),editor=q('[data-editor]'),preview=q('[data-preview]'),status=q('[data-status]'),send=q('[data-send]');
 const selectable=p=>p.from===sender.value&&!p.attempted&&!!p.from;
 const eligible=()=>plans.filter(p=>selectable(p)&&p.reviewed&&p.included);
 const selection=()=>plans.filter(p=>selectable(p)&&p.included);
 const approve=p=>{Object.assign(p,validateClientMail(p));p.reviewed=true;p.included=true;p.result='Reviewed ✓';};
 const sync=()=>{
  list.innerHTML=plans.map((p,i)=>`<tr class="${!bulk&&i===selected?'mail-selected':''}"><td><input aria-label="Include ${esc(p.name)}" type="checkbox" data-include="${i}" ${p.included?'checked':''} ${running||!selectable(p)||(!bulk&&!p.reviewed)?'disabled':''}></td><td>${esc(p.name)}</td><td>${p.rows.length}</td>${bulk?`<td class="mail-addresses">To: ${esc(p.to||'Not configured')}<br>CC: ${esc(p.cc||'—')}</td>`:''}<td class="${p.reviewed&&!p.attempted?'mail-reviewed':''}">${esc(p.result||(!p.from?'Sender setup required':'Review required'))}</td>${bulk?'':`<td><button data-review="${i}" ${running?'disabled':''}>${p.reviewed?'Reviewed ✓':i===selected?'Viewing':'Review'}</button></td>`}</tr>`).join('');
  list.querySelectorAll('[data-review]').forEach(b=>b.onclick=()=>{selected=Number(b.dataset.review);renderEditor();sync();});
  list.querySelectorAll('[data-include]').forEach(c=>c.onchange=()=>{const p=plans[Number(c.dataset.include)];p.included=c.checked;if(bulk&&!p.included){p.reviewed=false;p.result='';}sync();});
  if(bulk){
   const all=q('[data-all]'),available=plans.filter(selectable),chosen=selection();
   all.checked=available.length>0&&chosen.length===available.length;all.indeterminate=chosen.length>0&&chosen.length<available.length;all.disabled=running||!available.length;
   q('[data-bulk-approve]').disabled=running||!chosen.some(p=>!p.reviewed);
   q('[data-bulk-count]').textContent=chosen.length+' selected · '+eligible().length+' reviewed';
  }
  const count=eligible().length;send.disabled=running||!count||(bulk&&count!==selection().length);send.textContent=count?'Send '+count+' reviewed email'+(count===1?'':'s'):'Send reviewed mail';
  sender.disabled=running||!senders.length;q('[data-close]').disabled=running;
 };
 function renderPreview(){const p=plans[selected];preview.innerHTML=clientMailContent(p).html;}
 function renderEditor(){
  const p=plans[selected],disabled=running||p.attempted?'disabled':'';
  editor.innerHTML=`<h3>${esc(p.name)}</h3><p class="sub">From: ${esc(p.from||'Not configured — update Notification Master')}</p><label>To<input data-field="to" value="${esc(p.to)}" ${disabled}></label><label>CC<input data-field="cc" value="${esc(p.cc)}" ${disabled}></label><label>Subject<input data-field="subject" maxlength="300" value="${esc(p.subject)}" ${disabled}></label><label>Message<textarea data-field="intro" rows="3" maxlength="6000" ${disabled}>${esc(p.intro)}</textarea></label><label>Closing<textarea data-field="closing" rows="4" maxlength="6000" ${disabled}>${esc(p.closing)}</textarea></label><p data-validation class="mail-validation" role="status"></p><button data-approve class="primary" ${disabled||!p.from||p.reviewed?'disabled':''}>${p.reviewed?'Reviewed ✓':'Mark reviewed & include'}</button>`;
  editor.querySelectorAll('[data-field]').forEach(el=>el.oninput=()=>{p[el.dataset.field]=el.value;p.reviewed=false;p.included=false;p.result='';q('[data-approve]').textContent='Mark reviewed & include';q('[data-approve]').disabled=!p.from;q('[data-validation]').textContent='';renderPreview();sync();});
  q('[data-approve]').onclick=()=>{try{approve(p);sender.value=p.from;renderEditor();sync();}catch(e){q('[data-validation]').textContent=e.message;}};
  renderPreview();
 }
 if(bulk){
  q('[data-all]').onchange=()=>{const checked=q('[data-all]').checked;for(const p of plans.filter(selectable)){p.included=checked;if(!checked){p.reviewed=false;p.result='';}}sync();};
  q('[data-bulk-approve]').onclick=()=>{let approved=0,invalid=0;for(const p of selection()){try{approve(p);approved++;}catch(e){p.reviewed=false;p.included=false;p.result='Needs setup: '+e.message;invalid++;}}status.textContent=approved+' reviewed.'+(invalid?' '+invalid+' excluded — correct recipients in Notification Master or Single Mail.':'');sync();};
 }
 sender.onchange=()=>{const i=plans.findIndex(p=>p.from===sender.value);if(i>=0){selected=i;if(!bulk)renderEditor();}sync();};
 q('[data-download]').onclick=()=>{try{download(reportWorkbook(date,plans[selected].rows),fileName);}catch(e){status.textContent=e.message;}};
 q('[data-close]').onclick=()=>dlg.close();
 dlg.addEventListener('cancel',e=>{if(running)e.preventDefault();});
 if(senders.length){selected=plans.findIndex(p=>p.from===sender.value);}
 if(!bulk)renderEditor();sync();
 send.onclick=async()=>{
  const chosen=eligible(),from=sender.value;if(running||!chosen.length)return;
  if(!confirm('Send '+chosen.length+' email(s) from '+from+'?\n\n'+chosen.map(p=>p.name+'\nTo: '+p.to+'\nCC: '+(p.cc||'—')+'\nSubject: '+p.subject).join('\n\n')))return;
  running=true;sync();if(!bulk)renderEditor();status.textContent='Authorize the configured Gmail account…';let sent=0,failed=false;
  try{
   const token=await authorizeGmail(oauth,config,true,from,GMAIL_SEND_SCOPE);
   await verifyGmailSender(token,from);
   for(const p of chosen){
    if(closed||!await canSend())throw Error('Client mail access is no longer available.');
    status.textContent='Preparing '+p.name+'…';
    const fields=validateClientMail(p),content=clientMailContent(p);
    const mime=await composeMime({...fields,...content,attachments:[{name:fileName,blob:reportWorkbook(date,p.rows)}]});
    p.attempted=true;p.result='Sending…';sync();
    try{await sendGmailMessage(mime,token);p.result='Sent';sent++;}
    catch(e){p.result=e.sendUnknown===false?'Rejected by Gmail':'Send not confirmed — check Sent';status.textContent=e.message+' '+(e.sendUnknown===false?'':'Check Gmail Sent before attempting again.');failed=true;break;}
    finally{sync();}
   }
   if(!failed)status.textContent=sent+' email(s) sent successfully.';
   else status.textContent=sent+' sent. '+status.textContent+' Remaining emails not sent.';
  }catch(e){status.textContent=sent+' sent. '+e.message;}
  finally{running=false;if(!bulk)renderEditor();sync();}
 };
 return new Promise(resolve=>{dlg.addEventListener('close',()=>{closed=true;dlg.remove();resolve();},{once:true});dlg.showModal();});
}
