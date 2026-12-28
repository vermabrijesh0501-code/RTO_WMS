import {activityGroups,defaultAccess,validateAccess,activityAllowedForRole} from './access.js';
import {esc,csvCell} from './core.js';
import {awbIssue,parseAWBMasks} from './awb-validation.js';
const tabs=[
 ['client','♧','Client / Brand Master'],['courier','▱','Courier Master'],['user','♢','User Master & Access Control'],['sku','◇','SKU / Item Master'],['warehouse','▣','Warehouse Master'],['condition','☷','Return Conditions'],['notification','✉','Notification Master']
];
const quick=['Bella Vita Organic','Nykaa E-Retail','Honasa (Mamaearth)','Imagine Marketing (boAt)','SUGAR Cosmetics','Wow Skin Science','Minimalist (Be Minimalist)','Plum Goodness','Snitch Menswear','Noise Electronics','Fire-Boltt','The Man Company'];
const statusOf=r=>r.active?'Active':r.on_hold?'On Hold':'Inactive';
const statusOptions=['Active','On Hold','Inactive'];
const roleLabel=r=>r==='admin'?'Super Admin':r==='warehouse_admin'?'Admin':'RTO Operator';
const access=r=>r==='admin'?'Dashboard · RTO · Reports · All Masters':r==='warehouse_admin'?'Dashboard · RTO · Reports · Masters (except User Master)':'Dashboard · RTO · Reports';
const fields={
 client:[['code','Client code'],['name','Brand name'],['category','Category'],['email','Email (TO)'],['contact','Phone / Contact']],
 courier:[['code','Courier code'],['name','Courier name'],['category','Service / Category'],['email','Email'],['contact','Phone / Contact']],
 sku:[['code','SKU code'],['name','Item name'],['category','Category / Client'],['contact','Reference / Barcode']],
 warehouse:[['code','Warehouse code'],['name','Warehouse name'],['category','Location'],['contact','Address / Contact']],
 condition:[['code','Condition code'],['name','Condition'],['category','Classification']],
 notification:[['code','Client code'],['name','Client / Brand'],['from_email','From Gmail'],['email','TO email(s)'],['cc','CC email(s)']],
 user:[['display_name','Name'],['email','Login email'],['role','Role']]
};
function mailList(value){if(!value)return '';const items=value.split(/[,;]/).map(s=>s.trim()).filter(Boolean);if(items.some(s=>!/^[-+.\w]+@[-.\w]+\.[a-zA-Z]{2,}$/.test(s)))throw Error('Enter valid email addresses separated by comma.');return items.join(', ');}
export function parseCSV(text){
 const data=[];let row=[],field='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(field);field='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(v=>v.trim()))data.push(row);row=[];field='';}else field+=c;}
 if(quoted)throw Error('CSV contains an unclosed quote.');row.push(field);if(row.some(v=>v.trim()))data.push(row);return data;
}
export async function renderMasters({container,sb,rpc,note,download,loadMasters,initial='client',canManageUsers=false,onBackup=null,busy}){
 let type=initial==='user'&&!canManageUsers?'client':initial,filter='All',search='',rows=[],members=[];
 container.innerHTML='<div class="master-screen"><div class="sectionhead"><div><h1>Master Data Management &amp; RBAC Access Control</h1><p class="muted">Configure clients, couriers, user roles, SKUs, warehouse facilities, return conditions and notifications.</p></div><div class="master-actions"><button data-export>↓ Export CSV</button><button data-import>↑ Import Data</button><button class="primary" data-add>+ Add New</button></div></div><div class="master-tabs" role="tablist"></div><section class="panel master-search"><input data-search aria-label="Search master" placeholder="Search master…"><div class="master-status" aria-label="Filter by status"></div></section><div data-quick></div><section class="panel master-table-wrap"><div data-table>Loading master data…</div></section><input type="file" accept=".csv,text/csv" data-file hidden></div>';
 const screen=container.firstElementChild, q=s=>screen.querySelector(s), alive=()=>screen.isConnected;
 if(onBackup){const b=document.createElement('button');b.textContent='Google Drive Backup';b.onclick=onBackup;q('.master-actions').prepend(b);}
 async function load(){const all=[];for(let i=0;;i+=500){const m=await sb.from('rto_lite_masters').select('*').order('name').order('id').range(i,i+499);if(m.error)throw Error(m.error.message);all.push(...m.data);if(m.data.length<500)break;}rows=all;members=canManageUsers?(await rpc('list_members',{})||[]):[];if(canManageUsers){const a=await sb.from('rto_lite_members').select('user_id,activity_access');if(a.error)throw Error(a.error.message);const byId=new Map(a.data.map(r=>[r.user_id,r.activity_access]));members=members.map(r=>({...r,activity_access:byId.get(r.user_id)??null}));}if(alive())draw();}
 const dataset=()=>type==='user'?members:rows.filter(r=>r.kind===(type==='notification'?'client':type));
 const visible=()=>dataset().filter(r=>(filter==='All'||statusOf(r)===filter)&&Object.values(r).some(v=>String(v??'').toLowerCase().includes(search.toLowerCase())));
 const name=()=>tabs.find(r=>r[0]===type)[2];
 function draw(){
  q('.master-tabs').innerHTML=tabs.filter(([id])=>canManageUsers||id!=='user').map(([id,icon,label],i)=>`<button role="tab" aria-selected="${id===type}" data-tab="${id}" class="${id===type?'active':''}">${icon} &nbsp; ${i+1}. ${label} <span>${(id==='user'?members:rows.filter(r=>r.kind===(id==='notification'?'client':id))).length}</span></button>`).join('');
  q('.master-tabs').querySelectorAll('[data-tab]').forEach(btn=>btn.onclick=()=>{type=btn.dataset.tab;search='';q('[data-search]').value='';filter='All';draw();});
  q('[data-search]').placeholder='Search in '+name()+'…';
  q('[data-add]').textContent=type==='user'?'+ Create User':'+ Add New '+name();
  q('[data-add]').hidden=['condition','notification'].includes(type);q('[data-import]').hidden=type==='user';
  q('.master-status').innerHTML='<span>Status:</span>'+['All',...statusOptions].map(s=>`<button class="${s===filter?'active':''}" data-status="${s}">${s}</button>`).join('');
  q('.master-status').querySelectorAll('button').forEach(b=>b.onclick=()=>{filter=b.dataset.status;drawTable();q('.master-status').querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===b));});
  q('[data-quick]').innerHTML=type==='client'?`<section class="panel master-quick"><strong>✦ Quick Add Popular Brands &amp; Accounts</strong><div>${quick.map(n=>`<button data-quick-name="${esc(n)}">＋ ${esc(n)}</button>`).join('')}</div></section>`:type==='user'?'<p class="muted master-note">Create login IDs, then use Activity access to select which tasks each user can perform. Existing role defaults are preserved until customized.</p>':type==='condition'?'<p class="muted master-note">Standard POD conditions. Enable or disable exceptions; Good remains active. Existing signed records stay unchanged.</p>':type==='warehouse'||type==='sku'?'<p class="muted master-note">Reference master. Current RTO receiving remains configured for Saidhara Warehouse.</p>':'';
  q('[data-quick]').querySelectorAll('[data-quick-name]').forEach(b=>b.onclick=()=>edit({name:b.dataset.quickName}));
  drawTable();
 }
 function drawTable(){
  const data=visible(),cols=fields[type];q('[data-table]').innerHTML=`<table class="master-table"><thead><tr>${cols.map(([k,l])=>`<th>${esc(l)}</th>`).join('')}${type==='user'?'<th>Activity access</th>':type==='courier'?'<th>AWB validation</th>':''}<th>Status</th><th>Actions</th></tr></thead><tbody>${data.map((r,i)=>`<tr>${cols.map(([k])=>`<td class="${k==='name'||k==='display_name'?'master-name':k==='code'?'master-code':''}">${esc(k==='role'?roleLabel(r[k]):r[k]||'—')}</td>`).join('')}${type==='user'?'<td>'+esc(r.role==='admin'?'Full access':r.activity_access===null?'Role defaults':r.activity_access.length+' custom activities')+'</td>':type==='courier'?'<td>'+esc(r.awb_validation_active?(r.awb_patterns?.length?r.awb_patterns.length+' rules':'General only'):'Disabled')+'</td>':''}<td><span class="master-badge ${statusOf(r).toLowerCase().replace(' ','-')}">${esc(statusOf(r))}</span></td><td><div class="master-row-actions"><button title="Put on hold / reactivate" data-hold="${i}">${r.active?'Ⅱ':'↻'}</button><button title="Edit" data-edit="${i}">✎</button>${type==='courier'&&canManageUsers?`<button data-awb-rule="${i}">AWB rules</button>`:''}${type==='user'&&r.role!=='admin'?`<button class="primary" data-activity="${i}">Activity access</button><button title="Reset user password" data-reset="${i}">Reset password</button>`:''}<button title="Deactivate (preserves history)" data-off="${i}">⊘</button></div></td></tr>`).join('')||`<tr><td colspan="${cols.length+3}">No matching records.</td></tr>`}</tbody></table>`;
  for(const [key,fn] of [['edit',r=>edit(r)],['awb-rule',r=>awbRules(r)],['activity',r=>activityDialog(r)],['reset',r=>resetDialog(r)],['hold',r=>changeStatus(r,r.active?'On Hold':'Active')],['off',r=>changeStatus(r,'Inactive')]])q('[data-table]').querySelectorAll('[data-'+key+']').forEach(b=>{if(type==='notification'&&key!=='edit'){b.hidden=true;return;}b.onclick=()=>fn(data[Number(b.dataset[key])]);});
 }
 function masterPayload(r){const from=mailList(r.from_email||'');if(from.includes(','))throw Error('Enter one From Gmail address.');return {...(type==='notification'?{from_email:from}:{}),id:r.id||null,kind:type==='notification'?'client':r.kind||type,code:r.code||'',name:r.name||'',category:r.category||'',email:mailList(r.email||''),cc:mailList(r.cc||''),contact:r.contact||'',status:r.status||statusOf(r)};}
 async function adminRequest(body){
  const {data,error}=await sb.functions.invoke('rto-user-admin',{body});
  if(error){let message='User management request failed. Sign in again or retry.';try{const response=await error.context?.json();if(typeof response?.error==='string')message=response.error;}catch{}throw Error(message);}
  if(!data?.ok)throw Error(data?.error||'User management response was incomplete.');return data;
 }
 async function save(r){
  if(type==='user'){
   if(!r.user_id&&!r.existing_login){await adminRequest({action:'create',name:r.display_name,email:r.email,password:r.password,role:r.role,status:r.status||'Active'});}
   else {try{await rpc('manage_member',{p_user:r.user_id||null,p_email:r.email||'',p_name:r.display_name,p_role:r.role,p_status:r.status||statusOf(r)});}catch(e){if(!r.user_id&&String(e.message).includes('Create or invite this email'))throw Error('No existing login found. Uncheck Approve existing login and set an initial password.');throw e;}}
  }else await rpc('manage_masters',{p_rows:[masterPayload(r)]});
  await loadMasters();await load();
 }
 function activityDialog(r){
  if(r.role==='admin')return;
  const dlg=document.createElement('dialog');dlg.className='panel master-dialog activity-dialog';
  const selected=(r.activity_access??defaultAccess(r.role)).filter(key=>activityAllowedForRole(r.role,key));
  dlg.innerHTML=`<form><div class="sectionhead"><h2>Activity Access Master</h2><button type="button" data-cancel>Close</button></div><p class="muted">${esc(r.display_name)} · ${esc(r.email)} · ${roleLabel(r.role)}</p><div class="actions"><button type="button" data-all>Select all</button><button type="button" data-none>Clear all</button><button type="button" data-defaults>Restore role defaults</button></div><p class="muted" data-mode>${r.activity_access===null?'Role defaults — change any checkbox to customize.':'Custom access'}</p><div class="activity-groups">${activityGroups.map(([group,items])=>`<fieldset><legend>${esc(group)}</legend>${items.map(([key,label])=>`<label class="master-check"><input type="checkbox" name="activity" value="${key}" ${selected.includes(key)?'checked':''} ${activityAllowedForRole(r.role,key)?'':'disabled'}> ${esc(label)}</label>`).join('')}</fieldset>`).join('')}</div><p class="muted">Only Super Admin can manage users, re-open closed batches and configure scheduled mail. Batch deletion can be assigned to Admin only. Reports and RTO share shipment viewing data.</p><p class="error" role="alert" data-error></p><div class="actions"><button class="primary" type="submit">Save access</button></div></form>`;
  document.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.querySelector('[data-cancel]').onclick=()=>dlg.close();
  const form=dlg.querySelector('form'),boxes=[...form.querySelectorAll('[name=activity]')];let inherit=r.activity_access===null;const mode=dlg.querySelector('[data-mode]');
  const customize=()=>{inherit=false;mode.textContent='Custom access';};
  const setBoxes=keys=>{for(const box of boxes)box.checked=!box.disabled&&keys.includes(box.value);};
  for(const box of boxes)box.onchange=()=>{customize();};
  dlg.querySelector('[data-all]').onclick=()=>{setBoxes(boxes.map(b=>b.value));customize();};
  dlg.querySelector('[data-none]').onclick=()=>{setBoxes([]);customize();};
  dlg.querySelector('[data-defaults]').onclick=()=>{setBoxes(defaultAccess(r.role));inherit=true;mode.textContent='Role defaults — change any checkbox to customize.';};
  form.onsubmit=async e=>{e.preventDefault();const btn=form.querySelector('[type=submit]'),error=dlg.querySelector('[data-error]'),keys=boxes.filter(b=>b.checked&&!b.disabled).map(b=>b.value);error.textContent=inherit?'':validateAccess(keys);if(error.textContent)return;btn.disabled=true;try{await busy(async()=>{await rpc('set_activity_access',{p_user:r.user_id,p_access:inherit?null:keys});await load();dlg.close();note('Activity access saved. User should refresh or sign in again.','ok');},true);}catch(e){error.textContent=e.message;}finally{btn.disabled=false;}};
  dlg.showModal();
 }
 function awbRules(r){
  const dlg=document.createElement('dialog');dlg.className='panel master-dialog awb-rule-dialog';
  dlg.innerHTML=`<form><div class="sectionhead"><h2>AWB validation · ${esc(r.name)}</h2><button type="button" data-cancel>Close</button></div>
  <label class="master-check"><input type="checkbox" name="enabled" ${r.awb_validation_active?'checked':''}> Enforce AWB validation</label>
  <label>Accepted formats (one mask per line)<textarea name="patterns" rows="7" spellcheck="false">${esc((r.awb_patterns||[]).join('\n'))}</textarea></label>
  <p class="muted">A = letter · 9 = digit · X = letter or digit. Optional literal prefix before colon, e.g. GS:9999999999. Total length 8–20. Empty list = general 8–20 alphanumeric check only.</p>
  <label>Test sample<input name="sample" autocomplete="off" placeholder="Enter or scan sample AWB"></label><p data-test role="status" class="muted"></p>
  <div class="actions"><button type="button" data-review>Review historical exceptions</button><button class="primary" type="submit">Save rules</button></div><p role="alert" class="error" data-error></p>
  <div data-suspects></div></form>`;
  document.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.querySelector('[data-cancel]').onclick=()=>dlg.close();
  const form=dlg.querySelector('form'),test=dlg.querySelector('[data-test]'),error=dlg.querySelector('[data-error]'),review=dlg.querySelector('[data-review]');
  function checkSample(){try{const p=parseAWBMasks(form.elements.patterns.value),value=form.elements.sample.value;if(!value){test.textContent='';return;}const msg=awbIssue(value,p);test.textContent=msg?'Rejected: '+msg:'Accepted format';test.className=msg?'error':'muted';}catch(e){test.textContent=e.message;test.className='error';}}
  form.elements.sample.oninput=checkSample;form.elements.patterns.oninput=checkSample;form.elements.sample.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();checkSample();}};
  review.onclick=async()=>{review.disabled=true;error.textContent='';try{const result=await rpc('awb_suspects',{p_courier:r.id});const list=result.rows||[];dlg.querySelector('[data-suspects]').innerHTML=`<p><strong>${Number(result.total||0)} suspicious historical scans</strong> · saved rule · no records changed</p>${list.length?`<div class="tablewrap"><table><thead><tr><th>AWB</th><th>Batch</th><th>Account</th><th>Reason</th></tr></thead><tbody>${list.map(x=>`<tr><td>${esc(x.awb)}</td><td>RTO-${String(x.batch_no).padStart(6,'0')}</td><td>${esc(x.client_name)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table></div>`:''}${Number(result.total)>list.length?'<p class="muted">Showing latest 500.</p>':''}`;}catch(e){error.textContent=e.message;}finally{review.disabled=false;}};
  form.onsubmit=async e=>{e.preventDefault();const btn=form.querySelector('[type=submit]');error.textContent='';try{const masks=parseAWBMasks(form.elements.patterns.value);btn.disabled=true;await busy(async()=>{await rpc('set_awb_rules',{p_courier:r.id,p_patterns:masks,p_enabled:form.elements.enabled.checked});await loadMasters();await load();dlg.close();note('Courier AWB validation saved.','ok');},true);}catch(e){error.textContent=e.message;}finally{btn.disabled=false;}};
  dlg.showModal();
 }
 function resetDialog(r){
  const dlg=document.createElement('dialog');dlg.className='panel master-dialog';
  dlg.innerHTML=`<form><div class="sectionhead"><h2>Reset user password</h2><button type="button" data-cancel>Close</button></div><p class="muted">${esc(r.display_name)} · ${esc(r.email)}</p><label>New password<input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="72" required></label><label>Confirm password<input type="password" name="confirm_password" autocomplete="new-password" minlength="12" maxlength="72" required></label><p class="error" role="alert" data-error></p><button class="primary" type="submit">Reset password</button></form>`;
  document.body.append(dlg);dlg.querySelector('[data-cancel]').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();
  const form=dlg.querySelector('form');form.onsubmit=async e=>{e.preventDefault();const btn=form.querySelector('[type=submit]'),pw=form.elements.password.value;if(pw!==form.elements.confirm_password.value){dlg.querySelector('[data-error]').textContent='Passwords do not match.';return;}if(!confirm('Reset the password for '+r.display_name+'? Share the new password privately.'))return;btn.disabled=true;try{await busy(async()=>{await adminRequest({action:'reset',user_id:r.user_id,password:pw});form.reset();dlg.close();note('Password reset. Ask the user to sign in with the new password.','ok');},true);}catch(e){dlg.querySelector('[data-error]').textContent=e.message;}finally{btn.disabled=false;}};dlg.showModal();
 }

 async function changeStatus(r,status){if(!confirm('Set '+(r.name||r.display_name)+' to '+status+'? Existing records will be kept.'))return;await busy(async()=>{await save({...r,status});note('Master status saved.','ok');});}
 function edit(r={}){
  const dlg=document.createElement('dialog');dlg.className='panel master-dialog';
  const isUser=type==='user',isExisting=!!(r.id||r.user_id),cols=fields[type],isCondition=type==='condition';
  dlg.innerHTML=`<form><div class="sectionhead"><h2>${isUser?(isExisting?'Edit User':'Create User'):((isExisting?'Edit ':'Add ')+esc(name()))}</h2><button type="button" data-cancel>Close</button></div><div class="grid">${cols.map(([k,l])=>`<label>${esc(l)}${k==='role'?'<select name="role"><option value="operator">RTO Operator</option><option value="warehouse_admin">Admin</option><option value="admin">Super Admin</option></select>':`<input name="${k}" ${k==='email'&&isUser?'type="email" autocomplete="off"':''} maxlength="${k==='email'||k==='cc'?500:200}" value="${esc(r[k]||'')}" ${['name','display_name'].includes(k)||(isUser&&k==='email')?'required':''} ${(isUser&&isExisting&&k==='email')||((isCondition||type==='notification')&&['name','code'].includes(k))?'readonly':''}>`}</label>`).join('')}<label>Status<select name="status">${statusOptions.map(s=>`<option>${s}</option>`).join('')}</select></label>${isUser&&!isExisting?`<label>Initial password<input type="password" name="password" minlength="12" maxlength="72" autocomplete="new-password" required></label><label>Confirm password<input type="password" name="confirm_password" minlength="12" maxlength="72" autocomplete="new-password" required></label>`:''}</div>${isUser&&!isExisting?`<label class="master-check"><input type="checkbox" name="existing_login"> Approve an existing login instead (no password change)</label><p class="muted">Verify the employee email and share the initial password privately. Minimum 12 characters. No credentials are displayed or emailed by the app.</p>`:''}${isUser?'<p class="muted" data-access></p>':''}<p role="alert" class="error" data-error></p><div class="actions"><button class="primary" type="submit">${isUser&&!isExisting?'Create user':'Save changes'}</button></div></form>`;
  document.body.append(dlg);const form=dlg.querySelector('form');form.elements.status.value=isExisting?statusOf(r):'Active';if(type==='notification')form.elements.status.closest('label').hidden=true;
  if(isUser){form.elements.role.value=r.role||'operator';const update=()=>dlg.querySelector('[data-access]').textContent='Approved modules: '+access(form.elements.role.value);form.elements.role.onchange=update;update();if(!isExisting){form.elements.existing_login.onchange=()=>{const existing=form.elements.existing_login.checked;for(const k of ['password','confirm_password']){form.elements[k].required=!existing;form.elements[k].disabled=existing;form.elements[k].value='';form.elements[k].closest('label').hidden=existing;}form.querySelector('[type=submit]').textContent=existing?'Approve login':'Create user';};}}
  dlg.querySelector('[data-cancel]').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();
  form.onsubmit=async e=>{e.preventDefault();const btn=form.querySelector('[type=submit]');btn.disabled=true;try{await busy(async()=>{const values=Object.fromEntries(new FormData(form));if(isUser&&!isExisting&&!values.existing_login&&values.password!==values.confirm_password)throw Error('Passwords do not match.');if(isUser&&values.role==='admin'&&(!isExisting||r.role!=='admin')&&!confirm('Grant Super Admin access to '+values.display_name+'? This user can manage all masters and user permissions.'))return;await save({...r,...values});form.reset();note(isUser&&!isExisting?'User login saved. The account can sign in if Active.':'Master saved to cloud.','ok');dlg.close();},true);}catch(err){dlg.querySelector('[data-error]').textContent=err.message;}finally{btn.disabled=false;}};
  dlg.showModal();
 }
 q('[data-add]').onclick=()=>edit();q('[data-search]').oninput=e=>{search=e.target.value;drawTable();};
 q('[data-export]').onclick=()=>{const keys=[...fields[type].map(([k])=>k),'status'];const csv=[keys,...visible().map(r=>keys.map(k=>k==='status'?statusOf(r):r[k]||''))].map(r=>r.map(csvCell).join(',')).join('\r\n');download(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}),type+'-master.csv');};
 q('[data-import]').onclick=()=>q('[data-file]').click();
 q('[data-file]').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;try{
  const data=parseCSV((await f.text()).replace(/^\ufeff/,''));if(data.length<2)throw Error('CSV must contain a header and data. Export this master to get the format.');
  const header=data.shift().map(v=>{const k=v.trim().toLowerCase().replace(/\s+/g,'_');return ({from:'from_email',from_mail:'from_email',to:'email',to_email:'email',to_mail:'email',cc_email:'cc',cc_mail:'cc',client:'name',client_name:'name',client_code:'code'})[k]||k;});if(!header.includes('name'))throw Error('CSV needs the name column. Use Export CSV for the template.');if(data.length>1000)throw Error('Maximum 1000 rows per import.');
  const payload=data.map(row=>{const raw=Object.fromEntries(header.map((h,i)=>[h,row[i]||'']));const existing=dataset().find(r=>raw.code&&String(r.code||'').toLowerCase()===raw.code.toLowerCase()||String(r.name||'').toLowerCase()===String(raw.name||'').toLowerCase());if(['notification','condition'].includes(type)&&!existing)throw Error('Unknown record: '+raw.name);if(type==='notification')return masterPayload({...existing,...Object.fromEntries(['from_email','email','cc'].filter(k=>Object.hasOwn(raw,k)).map(k=>[k,raw[k]])),status:statusOf(existing)});return masterPayload({...existing,...raw,status:raw.status||(existing?statusOf(existing):'Active')});});
  if(!confirm('Import '+payload.length+' records into '+name()+'? Matching codes or names will be updated.'))return;
  await busy(async()=>{await rpc('manage_masters',{p_rows:payload});await loadMasters();await load();note('CSV import completed.','ok');});
 }catch(err){note(err.message,'error');}};
 try{await load();}catch(e){if(alive())q('[data-table]').textContent=e.message;}
}
