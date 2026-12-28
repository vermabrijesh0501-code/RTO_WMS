import {esc} from './core.js';
import {validClientId,loadGoogleIdentity} from './gmail.js';
import './backup-settings.css';
const ACCOUNT='Return.saidhara@emizainc.com',SCOPE='https://www.googleapis.com/auth/drive.file';
const time=v=>v?new Date(v).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'—';
export async function showBackupSettings(sb){
 const dlg=document.createElement('dialog');dlg.className='panel backup-dialog';
 dlg.innerHTML=`<div class="sectionhead"><h2>Google Drive Auto Backup</h2><button data-close>Done</button></div>
 <div class="backup-summary"><div><small>Daily schedule</small><strong>8:00 PM IST</strong></div><div><small>Backup type</small><strong>Recovery + Google Sheet</strong></div><div><small>Last successful run</small><strong data-last>—</strong></div></div>
 <div class="backup-fields"><label>Google account<input readonly value="${ACCOUNT}"></label><label>Private Drive folder<input readonly value="RTO WMS Backup"></label></div>
 <div class="backup-actions"><span data-connected class="badge">Loading…</span><a data-folder hidden target="_blank" rel="noopener noreferrer">Open Drive folder</a><button data-manual disabled>Backup Now / Test</button></div>
 <label class="master-check"><input data-enabled type="checkbox" disabled> Enable daily 8 PM backup</label>
 <div class="backup-actions"><button class="primary" data-save disabled>Save settings</button><button data-refresh>Refresh history</button></div>
 <p role="status" data-status class="sub" aria-live="polite"></p><hr>
 <details open data-setup><summary>Connect separate Google Drive OAuth client</summary><p class="sub">Enable Google Drive API and create a separate Web OAuth client with authorized JavaScript origin https://rto-wms.pages.dev. Use the warehouse Google account. The authorization is stored securely on the server; Gmail setup stays unchanged.</p>
 <div class="backup-fields"><label>Drive OAuth Client ID<input data-client autocomplete="off" placeholder="Google Web Client ID"></label><label>Drive OAuth Client Secret<input data-secret type="password" autocomplete="off" placeholder="Enter only here, never in chat"></label></div>
 <button type="button" data-connect disabled>Connect Google Drive</button></details>
 <hr><h3>Backup history</h3><div class="tablewrap"><table><thead><tr><th>Snapshot (IST)</th><th>Type</th><th>AWB rows</th><th>Progress</th><th>Recovery status</th><th>Google Sheet</th></tr></thead><tbody data-history><tr><td colspan="6">Loading…</td></tr></tbody></table></div>
 <details><summary>Backup coverage &amp; recovery</summary><p class="sub">Includes all batches, AWBs (including voided rows), inactive and active masters, member roles and audit history. Each dated folder contains compressed JSON parts and a verified manifest.json; only Successful folders are complete. A separate readable Google Sheet is generated from the same verified snapshot. Editing the Sheet does not change WMS data. No automatic file deletion. Auth passwords, OAuth secrets, schema and stored PDF binaries are excluded. Restore requires an authorized administrator and matching schema/auth IDs; test recovery in an isolated database first.</p></details>`;
 document.body.append(dlg);const q=s=>dlg.querySelector(s),status=q('[data-status]');let busy=false,loaded=false,dirty=false,cfg=null,oauth=null,closed=false,requestId=0;
 const buttons=()=>{q('[data-manual]').disabled=busy||!cfg?.root_id||!loaded;q('[data-save]').disabled=busy||!cfg?.root_id||!loaded;q('[data-enabled]').disabled=busy||!cfg?.root_id||!loaded;q('[data-connect]').disabled=busy||!oauth||!loaded;q('[data-close]').disabled=busy;};
 const invoke=async body=>{const {data,error}=await sb.functions.invoke('rto-drive-backup',{body,headers:{'x-rto-backup-request':'wms'}});if(error){let msg='Backup request failed. Check authorization.';try{msg=(await error.context.json()).error||msg;}catch{}throw Error(msg);}if(!data?.ok)throw Error('Backup request not confirmed.');return data;};
 async function load(){
  const gen=++requestId;
  const [c,r,last]=await Promise.all([sb.from('rto_drive_backup_config').select('*').eq('id',1).single(),sb.from('rto_drive_backup_runs').select('id,backup_date,kind,snapshot_at,state,counts,total_parts,completed_parts,detail,folder_id,sheet_state,sheet_files,sheet_detail').order('snapshot_at',{ascending:false}).limit(10),sb.from('rto_drive_backup_runs').select('snapshot_at').eq('state','success').order('snapshot_at',{ascending:false}).limit(1)]);
  if(closed||gen!==requestId)return;if(c.error||r.error||last.error)throw Error('Could not read backup status. Check Super Admin access.');
  const first=!loaded;cfg=c.data;loaded=true;q('[data-connected]').textContent=cfg.connected_email?'Connected · '+(cfg.enabled?'Automatic enabled':'Automatic disabled'):'Not connected';q('[data-folder]').hidden=!cfg.root_id;if(cfg.root_id)q('[data-folder]').href='https://drive.google.com/drive/folders/'+encodeURIComponent(cfg.root_id);
  if(!dirty)q('[data-enabled]').checked=cfg.enabled;q('[data-last]').textContent=time(last.data?.[0]?.snapshot_at);if(first&&cfg.root_id)q('[data-setup]').open=false;
  q('[data-history]').innerHTML=r.data.length?r.data.map(x=>`<tr><td>${esc(time(x.snapshot_at))}</td><td>${esc(x.kind)}</td><td>${Number(x.counts?.['public.rto_lite_scans']||0).toLocaleString('en-IN')}</td><td>${Number(x.completed_parts)} / ${Number(x.total_parts)}</td><td><span class="badge" title="${esc(x.detail)}">${esc(x.state)}</span><small class="backup-detail">${esc(x.detail)}</small>${x.folder_id?`<a href="https://drive.google.com/drive/folders/${encodeURIComponent(x.folder_id)}" target="_blank" rel="noopener noreferrer">Open</a>`:''}</td><td><span class="badge">${esc(x.sheet_state)}</span><small class="backup-detail">${esc(x.sheet_detail)}</small>${(x.sheet_files||[]).map(f=>`<a href="https://docs.google.com/spreadsheets/d/${encodeURIComponent(f.id)}/edit" target="_blank" rel="noopener noreferrer">Open Sheet${x.sheet_files.length>1?' '+Number(f.volume):''}</a>`).join(' ')}</td></tr>`).join(''):'<tr><td colspan="6">No backup completed yet.</td></tr>';
  buttons();
 }
 async function run(fn){if(busy)return;busy=true;buttons();try{await fn();await load();}catch(e){status.textContent=e.message;}finally{busy=false;buttons();}}
 q('[data-enabled]').onchange=()=>{dirty=true;};
 q('[data-save]').onclick=()=>run(async()=>{await invoke({action:'enable',enabled:q('[data-enabled]').checked});dirty=false;status.textContent='Backup settings saved.';});
 q('[data-manual]').onclick=()=>run(async()=>{if(!confirm('Create a full backup of operational data in the private warehouse Drive?'))return;await invoke({action:'manual'});status.textContent='Snapshot queued. Progress updates automatically; wait for Success before enabling daily backup.';});
 q('[data-refresh]').onclick=()=>load().catch(e=>status.textContent=e.message);
 q('[data-close]').onclick=()=>dlg.close();dlg.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 const poll=setInterval(()=>{if(!busy&&!closed)load().catch(()=>{});},10000);
 dlg.addEventListener('close',()=>{closed=true;clearInterval(poll);q('[data-secret]').value='';dlg.remove();},{once:true});dlg.showModal();
 try{await load();oauth=await loadGoogleIdentity();if(closed)return;buttons();}catch(e){status.textContent=e.message;}
 q('[data-connect]').onclick=()=>{
  if(busy||!oauth)return;const clientId=q('[data-client]').value.trim(),clientSecret=q('[data-secret]').value.trim();
  if(!validClientId(clientId)||!clientSecret){status.textContent='Enter separate Drive OAuth client ID and secret.';return;}
  busy=true;buttons();status.textContent='Waiting for Google authorization…';let alive=true;
  const finish=()=>{alive=false;clearTimeout(timer);q('[data-secret]').value='';busy=false;buttons();};
  const timer=setTimeout(()=>{status.textContent='Authorization timed out. Try again.';finish();},120000);
  try{const client=oauth.initCodeClient({client_id:clientId,scope:SCOPE,include_granted_scopes:false,ux_mode:'popup',select_account:true,login_hint:ACCOUNT,callback:async r=>{
    if(!alive||closed)return;clearTimeout(timer);try{if(r.error||!r.code)throw Error('Google authorization was not completed.');await invoke({action:'connect',client_id:clientId,client_secret:clientSecret,code:r.code});dirty=false;await load();status.textContent='Drive connected. Run a manual test and confirm Success before enabling 8 PM backup.';}catch(e){status.textContent=e.message;}finally{finish();}
   },error_callback:()=>{if(!alive)return;status.textContent='Google popup closed or blocked.';finish();}});client.requestCode();}
  catch(e){status.textContent='Could not start Google authorization.';finish();}
 };
}
