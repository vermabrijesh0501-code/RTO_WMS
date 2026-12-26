import {esc} from './core.js';
import {authorizeGmail,verifyGmailSender,composeMime,sendGmailMessage,GMAIL_SEND_SCOPE} from './gmail.js';
import {clientMailContent,validateClientMail,reportWorkbook} from './mail-report.js';
import './mail-review.css';
export function showMailReview({date,plans,mode,oauth,config,download,canSend}){
 const dlg=document.createElement('dialog');dlg.className='panel mail-review-dialog';
 const senders=[...new Set(plans.map(p=>p.from).filter(Boolean))];
 let selected=0,running=false,closed=false;
 const fileName='SDH-RTO-'+date+'.xlsx';
 dlg.innerHTML=`<div class="mail-review-header"><div><h2>${mode==='bulk'?'Bulk client mail':'Single client mail'} · ${esc(date)}</h2><p class="sub">Review the recipients, report and Excel attachment for each client before sending.</p></div><button data-close>Done</button></div><label>From Gmail<select data-sender>${senders.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('')||'<option>No configured sender</option>'}</select></label><div class="mail-client-list"><table><thead><tr><th>Include</th><th>Account</th><th>AWBs</th><th>Status</th><th></th></tr></thead><tbody data-list></tbody></table></div><div class="mail-review-grid"><div data-editor></div><section class="mail-preview-wrap"><h3>Mail preview</h3><div data-preview class="mail-preview"></div><div class="mail-attachment"><span>📎 ${fileName}</span><button data-download>View Excel</button></div></section></div><div class="mail-review-footer"><p class="sub">Bulk sends one separate email per reviewed client using the selected From Gmail.</p><button class="primary" data-send disabled>Send reviewed mail</button><p role="status" data-status aria-live="polite"></p></div>`;
 document.body.append(dlg);
 const q=s=>dlg.querySelector(s),sender=q('[data-sender]'),list=q('[data-list]'),editor=q('[data-editor]'),preview=q('[data-preview]'),status=q('[data-status]'),send=q('[data-send]');
 const eligible=()=>plans.filter(p=>p.from===sender.value&&p.reviewed&&p.included&&!p.attempted);
 const sync=()=>{
  list.innerHTML=plans.map((p,i)=>`<tr class="${i===selected?'mail-selected':''}"><td><input aria-label="Include ${esc(p.name)}" type="checkbox" data-include="${i}" ${p.included?'checked':''} ${running||!p.reviewed||p.attempted||p.from!==sender.value?'disabled':''}></td><td>${esc(p.name)}</td><td>${p.rows.length}</td><td>${esc(p.result||(!p.from?'Sender setup required':p.reviewed?'Ready to send':'Review required'))}</td><td><button data-review="${i}" ${running?'disabled':''}>${i===selected?'Viewing':'Review'}</button></td></tr>`).join('');
  list.querySelectorAll('[data-review]').forEach(b=>b.onclick=()=>{selected=Number(b.dataset.review);renderEditor();sync();});
  list.querySelectorAll('[data-include]').forEach(c=>c.onchange=()=>{plans[Number(c.dataset.include)].included=c.checked;sync();});
  const count=eligible().length;send.disabled=running||!count;send.textContent=count?'Send '+count+' reviewed email'+(count===1?'':'s'):'Send reviewed mail';
  sender.disabled=running||!senders.length;q('[data-close]').disabled=running;
 };
 function renderPreview(){const p=plans[selected];preview.innerHTML=clientMailContent(p).html;}
 function renderEditor(){
  const p=plans[selected],disabled=running||p.attempted?'disabled':'';
  editor.innerHTML=`<h3>${esc(p.name)}</h3><p class="sub">From: ${esc(p.from||'Not configured — update Notification Master')}</p><label>To<input data-field="to" value="${esc(p.to)}" ${disabled}></label><label>CC<input data-field="cc" value="${esc(p.cc)}" ${disabled}></label><label>Subject<input data-field="subject" maxlength="300" value="${esc(p.subject)}" ${disabled}></label><label>Message<textarea data-field="intro" rows="3" maxlength="6000" ${disabled}>${esc(p.intro)}</textarea></label><label>Closing<textarea data-field="closing" rows="4" maxlength="6000" ${disabled}>${esc(p.closing)}</textarea></label><p data-validation class="mail-validation" role="status"></p><button data-approve class="primary" ${disabled||!p.from?'disabled':''}>${p.reviewed?'Reviewed — included':'Mark reviewed & include'}</button>`;
  editor.querySelectorAll('[data-field]').forEach(el=>el.oninput=()=>{p[el.dataset.field]=el.value;p.reviewed=false;p.included=false;p.result='';q('[data-approve]').textContent='Mark reviewed & include';q('[data-validation]').textContent='';renderPreview();sync();});
  q('[data-approve]').onclick=()=>{try{Object.assign(p,validateClientMail(p));p.reviewed=true;p.included=true;p.result='Ready to send';sender.value=p.from;renderEditor();sync();}catch(e){q('[data-validation]').textContent=e.message;}};
  renderPreview();
 }
 sender.onchange=()=>{const i=plans.findIndex(p=>p.from===sender.value);if(i>=0){selected=i;renderEditor();}sync();};
 q('[data-download]').onclick=()=>{try{download(reportWorkbook(date,plans[selected].rows),fileName);}catch(e){status.textContent=e.message;}};
 q('[data-close]').onclick=()=>dlg.close();
 dlg.addEventListener('cancel',e=>{if(running)e.preventDefault();});
 if(senders.length){selected=plans.findIndex(p=>p.from===sender.value);}
 renderEditor();sync();
 send.onclick=async()=>{
  const chosen=eligible(),from=sender.value;if(running||!chosen.length)return;
  if(!confirm('Send '+chosen.length+' email(s) from '+from+'?\n\n'+chosen.map(p=>p.name+'\nTo: '+p.to+'\nCC: '+(p.cc||'—')+'\nSubject: '+p.subject).join('\n\n')))return;
  running=true;sync();renderEditor();status.textContent='Authorize the configured Gmail account…';let sent=0,failed=false;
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
  finally{running=false;renderEditor();sync();}
 };
 return new Promise(resolve=>{dlg.addEventListener('close',()=>{closed=true;dlg.remove();resolve();},{once:true});dlg.showModal();});
}
