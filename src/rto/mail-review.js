import {esc} from './core.js';
import {authorizeGmail,verifyGmailSender,composeMime,sendGmailMessage,GMAIL_SEND_SCOPE} from './gmail.js';
import {clientMailContent,validateClientMail,reportWorkbook} from './mail-report.js';
import './mail-review.css';
export function showMailReview({date,plans,mode,oauth,config,download,canSend}){
 const dlg=document.createElement('dialog');dlg.className='panel mail-review-dialog';
 const senders=[...new Set(plans.map(p=>p.from).filter(Boolean))];
 const bulk=mode==='bulk';
 let selected=0,running=false,closed=false,detailOpen=!bulk,editing=false,draft=null;
 const fileName='SDH-RTO-'+date.replace(' to ','_to_')+'.xlsx';
 const eyeIcon='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
 const editIcon='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 5 5 5M4 20l4-1 13-13-4-4L4 15z"/></svg>';
 dlg.innerHTML=`<div class="mail-review-header"><div><h2>${mode==='bulk'?'Bulk client mail':'Single client mail'} · ${esc(date)}</h2><p class="sub">${bulk?'Select clients, review the recipient list together and send selected emails in one action.':'Review the recipients, report and Excel attachment before sending.'}</p></div><button data-close>Done</button></div><label>From Gmail<select data-sender>${senders.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('')||'<option>No configured sender</option>'}</select></label><div class="mail-client-list"><table><thead><tr><th>${bulk?'<label class="mail-all"><input type="checkbox" data-all> All</label>':'Include'}</th><th>Account</th><th>AWBs</th>${bulk?'<th>To / CC</th>':''}<th>Actions</th><th>Status</th></tr></thead><tbody data-list></tbody></table></div>${bulk?'<div class="mail-bulk-actions"><button data-bulk-approve class="primary">Mark selected as reviewed</button><span data-bulk-count></span></div>':''}<div class="mail-review-grid" data-detail ${bulk?'hidden':''}><div data-editor></div><section class="mail-preview-wrap"><h3>Mail preview</h3><div data-preview class="mail-preview"></div><div class="mail-attachment"><span>📎 ${fileName}</span><button data-download>View Excel</button></div></section></div><div class="mail-review-footer"><p class="sub">Bulk sends one separate email per reviewed client using the selected From Gmail.</p><button class="primary" data-send disabled>Send reviewed mail</button><p role="status" data-status aria-live="polite"></p></div>`;
 document.body.append(dlg);
 const q=s=>dlg.querySelector(s),sender=q('[data-sender]'),list=q('[data-list]'),editor=q('[data-editor]'),preview=q('[data-preview]'),status=q('[data-status]'),send=q('[data-send]');
 const detail=q('[data-detail]');
 const selectable=p=>p.from===sender.value&&!p.attempted&&!!p.from;
 const eligible=()=>plans.filter(p=>selectable(p)&&p.reviewed&&p.included);
 const selection=()=>plans.filter(p=>selectable(p)&&p.included);
 const approve=p=>{Object.assign(p,validateClientMail(p));p.reviewed=true;p.included=true;p.result='Reviewed ✓';};
 const sync=()=>{
  const scroll=list.closest('.mail-client-list').scrollTop;
  list.innerHTML=plans.map((p,i)=>`<tr class="${detailOpen&&i===selected?'mail-selected':''}"><td><input aria-label="Include ${esc(p.name)}" type="checkbox" data-include="${i}" ${p.included?'checked':''} ${running||editing||!selectable(p)||(!bulk&&!p.reviewed)?'disabled':''}></td><td>${esc(p.name)}</td><td>${p.rows.length}</td>${bulk?`<td class="mail-addresses">To: ${esc(p.to||'Not configured')}<br>CC: ${esc(p.cc||'—')}</td>`:''}<td><div class="mail-row-actions"><button type="button" data-view="${i}" aria-label="View ${esc(p.name)}" title="View mail details" ${running||editing?'disabled':''}>${eyeIcon}</button><button type="button" data-edit="${i}" aria-label="Edit ${esc(p.name)}" title="Edit mail details" ${running||editing||p.attempted?'disabled':''}>${editIcon}</button></div></td><td class="${p.reviewed&&!p.attempted?'mail-reviewed':''}">${esc(p.result||(!p.from?'Sender setup required':'Review required'))}</td></tr>`).join('');
  list.closest('.mail-client-list').scrollTop=scroll;
  list.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>openDetail(Number(b.dataset.view),false));
  list.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openDetail(Number(b.dataset.edit),true));
  list.querySelectorAll('[data-include]').forEach(c=>c.onchange=()=>{const p=plans[Number(c.dataset.include)];p.included=c.checked;if(bulk&&!p.included){p.reviewed=false;p.result='';}renderEditor();sync();});
  if(bulk){
   const all=q('[data-all]'),available=plans.filter(selectable),chosen=selection();
   all.checked=available.length>0&&chosen.length===available.length;all.indeterminate=chosen.length>0&&chosen.length<available.length;all.disabled=running||editing||!available.length;
   q('[data-bulk-approve]').disabled=running||editing||!chosen.some(p=>!p.reviewed);
   q('[data-bulk-count]').textContent=chosen.length+' selected · '+eligible().length+' reviewed';
  }
  const count=eligible().length;send.disabled=running||editing||!count||(bulk&&count!==selection().length);send.textContent=count?'Send '+count+' reviewed email'+(count===1?'':'s'):'Send reviewed mail';
  sender.disabled=running||editing||!senders.length;q('[data-close]').disabled=running||editing;
 };
 function renderPreview(){preview.innerHTML=clientMailContent(editing?draft:plans[selected]).html;}
 function openDetail(i,edit=false){
  if(running||editing)return;
  selected=i;detailOpen=true;editing=edit&&!plans[i].attempted;draft=editing?{...plans[i]}:null;
  renderEditor();sync();detail.scrollIntoView({block:'nearest',behavior:'smooth'});
 }
 function renderEditor(){
  detail.hidden=!detailOpen;
  if(!detailOpen)return;
  const p=plans[selected];
  const field=(key,label,multiline=false)=>editing
   ?`<label>${label}${multiline?`<textarea data-field="${key}" rows="${key==='intro'?3:4}" maxlength="6000">${esc(draft[key])}</textarea>`:`<input data-field="${key}" value="${esc(draft[key])}" ${key==='subject'?'maxlength="300"':''}>`}</label>`
   :`<div class="mail-view-field"><strong>${label}</strong><span>${esc(p[key]||'—')}</span></div>`;
  editor.innerHTML=`<div class="mail-detail-heading"><h3>${esc(p.name)}</h3><button type="button" data-hide-detail ${editing?'disabled':''}>Close details</button></div><p class="sub">From: ${esc(p.from||'Not configured — update Notification Master')}</p>${field('to','To')}${field('cc','CC')}${field('subject','Subject')}${editing?field('intro','Message',true)+field('closing','Closing',true):''}<p data-validation class="mail-validation" role="status"></p><div class="mail-detail-actions">${editing?'<button type="button" data-save-edit class="primary">Save changes</button><button type="button" data-cancel-edit>Cancel</button>':`<button type="button" data-edit-detail ${running||p.attempted?'disabled':''}>${editIcon} Edit</button><button type="button" data-approve class="primary" ${running||p.attempted||!p.from||p.reviewed?'disabled':''}>${p.reviewed?'Reviewed ✓':'Mark reviewed & include'}</button>`}</div>`;
  q('[data-hide-detail]').onclick=()=>{detailOpen=false;renderEditor();sync();};
  if(editing){
   editor.querySelectorAll('[data-field]').forEach(el=>el.oninput=()=>{draft[el.dataset.field]=el.value;q('[data-validation]').textContent='';renderPreview();});
   q('[data-cancel-edit]').onclick=()=>{editing=false;draft=null;renderEditor();sync();};
   q('[data-save-edit]').onclick=()=>{try{
    const validated=validateClientMail(draft);
    const changed=['to','cc','subject','intro','closing'].some(k=>(validated[k]??draft[k])!==p[k]);
    if(changed){Object.assign(p,validated,{intro:draft.intro,closing:draft.closing,reviewed:false,result:'Review required (edited)'});if(!bulk)p.included=false;}
    editing=false;draft=null;renderEditor();sync();
   }catch(e){q('[data-validation]').textContent=e.message;}};
  }else{
   q('[data-edit-detail]').onclick=()=>openDetail(selected,true);
   q('[data-approve]').onclick=()=>{try{approve(p);sender.value=p.from;renderEditor();sync();}catch(e){q('[data-validation]').textContent=e.message;}};
  }
  renderPreview();
 }
 if(bulk){
  q('[data-all]').onchange=()=>{const checked=q('[data-all]').checked;for(const p of plans.filter(selectable)){p.included=checked;if(!checked){p.reviewed=false;p.result='';}}renderEditor();sync();};
  q('[data-bulk-approve]').onclick=()=>{let approved=0,invalid=0;for(const p of selection()){try{approve(p);approved++;}catch(e){p.reviewed=false;p.included=false;p.result='Needs setup: '+e.message;invalid++;}}status.textContent=approved+' reviewed.'+(invalid?' '+invalid+' excluded — correct recipients using the Edit icon or Notification Master.':'');renderEditor();sync();};
 }
 sender.onchange=()=>{const i=plans.findIndex(p=>p.from===sender.value);if(i>=0){selected=i;if(bulk)detailOpen=false;renderEditor();}sync();};
 q('[data-download]').onclick=()=>{try{download(reportWorkbook(date,plans[selected].rows),fileName);}catch(e){status.textContent=e.message;}};
 q('[data-close]').onclick=()=>dlg.close();
 dlg.addEventListener('cancel',e=>{if(running||editing)e.preventDefault();});
 if(senders.length){selected=plans.findIndex(p=>p.from===sender.value);}
 renderEditor();sync();
 send.onclick=async()=>{
  const chosen=eligible(),from=sender.value;if(running||editing||!chosen.length)return;
  if(!confirm('Send '+chosen.length+' email(s) from '+from+'?\n\n'+chosen.map(p=>p.name+'\nTo: '+p.to+'\nCC: '+(p.cc||'—')+'\nSubject: '+p.subject).join('\n\n')))return;
  running=true;sync();renderEditor();status.textContent='Authorize the configured Gmail account…';let sent=0,failed=false;
  try{
   const token=await authorizeGmail(oauth,config,true,from,GMAIL_SEND_SCOPE);
   await verifyGmailSender(token,from);
   for(const p of chosen){
    if(closed||!await canSend(p))throw Error('Client is no longer active or client mail access is unavailable.');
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
