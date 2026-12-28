import {createClient} from 'npm:@supabase/supabase-js@2.120.1';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
const origin='https://rto-wms.pages.dev',ACCOUNT='return.saidhara@emizainc.com',SCOPE='https://www.googleapis.com/auth/drive.file';
const url=Deno.env.get('SUPABASE_URL')!,key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!;
const service=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-rto-backup-request','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,'Content-Type':'application/json'}});
const check=({data,error}:any)=>{if(error)throw Error('Database backup operation failed');return data;};
const rpc=async(name:string,args:any={})=>check(await service.rpc('rto_drive_backup_'+name,args));
const config=async()=>check(await service.from('rto_drive_backup_config').select('*').eq('id',1).single());
const secret=(name:string)=>rpc('secret',{p_name:name});
const fields='id,name,mimeType,parents,trashed,shared,owners(emailAddress),size,md5Checksum';
const base='https://www.googleapis.com/drive/v3';
async function googleToken(fields:Record<string,string>){
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields),signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error('Google authorization failed. Check OAuth settings or reconnect Drive.');
 return await r.json();
}
async function drive(token:string,path:string,options:RequestInit={}){
 const r=await fetch(path.startsWith('https://www.googleapis.com/')?path:base+path,{...options,headers:{Authorization:'Bearer '+token,...options.headers},signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error('Drive request failed (HTTP '+r.status+'). Check Drive API, account and storage.');
 return await r.json();
}
const getFile=(token:string,id:string)=>drive(token,'/files/'+encodeURIComponent(id)+'?fields='+encodeURIComponent(fields));
const createId=async(token:string)=>(await drive(token,'/files/generateIds?count=1&space=drive')).ids[0];
async function verifyAccount(token:string){
 const data=await drive(token,'/about?fields=user(emailAddress)');
 if(String(data.user?.emailAddress).toLowerCase()!==ACCOUNT)throw Error('Choose the warehouse Google account '+ACCOUNT);
}
function verifyPrivate(f:any,parent?:string){
 if(!f?.id||f.trashed||f.shared!==false||!f.owners?.some((x:any)=>String(x.emailAddress).toLowerCase()===ACCOUNT)||parent&&!f.parents?.includes(parent))throw Error('Backup folder or file is not private and owned by the warehouse account.');
}
async function folder(token:string,id:string,name:string,parent?:string){
 const metadata={id,name,mimeType:'application/vnd.google-apps.folder',...(parent?{parents:[parent]}:{})};
 try{await drive(token,'/files?fields=id',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(metadata)});}
 catch(e){if(!(e instanceof Error&&e.message.includes('HTTP 409')))throw e;}
 const f=await getFile(token,id);verifyPrivate(f,parent);if(f.mimeType!==metadata.mimeType||f.name!==name)throw Error('Drive folder verification failed');
 return f;
}
async function file(token:string,id:string,parent:string,name:string,bytes:Uint8Array,type:string){
 if(bytes.length>5_000_000)throw Error('Backup part exceeds the safe upload size.');
 const md5=createHash('md5').update(bytes).digest('hex'),boundary='rto_'+crypto.randomUUID(),enc=new TextEncoder();
 const meta={id,name,parents:[parent],mimeType:type};
 const body=new Blob([enc.encode('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+boundary+'\r\nContent-Type: '+type+'\r\n\r\n'),bytes,enc.encode('\r\n--'+boundary+'--\r\n')]);
 try{await drive(token,'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});}
 catch(e){if(!(e instanceof Error&&e.message.includes('HTTP 409')))throw e;}
 const f=await getFile(token,id);verifyPrivate(f,parent);
 if(f.name!==name||f.md5Checksum!==md5||Number(f.size)!==bytes.length)throw Error('Drive upload checksum or size mismatch');
 return {checksum:md5,byte_count:bytes.length};
}
const filename=(p:any)=>p.source.replace('.','_')+'_'+String(p.part_no).padStart(5,'0')+'.json.gz';
async function admin(req:Request){
 if(req.headers.get('origin')!==origin||req.headers.get('x-rto-backup-request')!=='wms')return false;
 const token=req.headers.get('authorization')?.replace(/^Bearer /i,'')||'';
 if(!token)return false;
 const scoped=createClient(url,anon,{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}});
 const a=await scoped.auth.getUser(token);if(a.error||!a.data.user)return false;
 const r=await scoped.rpc('rto_lite_role');return !r.error&&r.data==='admin';
}
async function updateRun(run:any,patch:any){
 const row=check(await service.from('rto_drive_backup_runs').update({...patch,updated_at:new Date().toISOString()}).eq('id',run.id).eq('lease_token',run.lease_token).select('id').maybeSingle());
 if(!row)throw Error('Backup lease expired');
 Object.assign(run,patch);
}
async function connect(body:any){
 if(!/^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(body.client_id||'')||typeof body.client_secret!=='string'||!body.client_secret||body.client_secret.length>512||typeof body.code!=='string'||!body.code||body.code.length>4096)throw Error('Enter a valid separate Drive OAuth client and secret.');
 const mail=check(await service.from('rto_lite_gmail_config').select('client_id').eq('id',1).maybeSingle());
 if(mail?.client_id===body.client_id)throw Error('Use a separate OAuth client for Drive so Gmail authorization remains unchanged.');
 const active=check(await service.from('rto_drive_backup_runs').select('id').in('state',['queued','running']).limit(1));
 if(active.length)throw Error('A backup is running. Wait before reconnecting.');
 const auth=await googleToken({client_id:body.client_id,client_secret:body.client_secret,code:body.code,grant_type:'authorization_code',redirect_uri:origin});
 if(!auth.refresh_token||!String(auth.scope||'').split(' ').includes(SCOPE))throw Error('Google did not grant offline Drive access. Check consent and reconnect using the separate client.');
 await verifyAccount(auth.access_token);
 const cfg=await config();
 let root=cfg.root_id;
 if(root){try{const f=await getFile(auth.access_token,root);verifyPrivate(f);if(f.mimeType!=='application/vnd.google-apps.folder')throw Error('Not a folder');}catch{root='';}}
 if(!root){root=await createId(auth.access_token);await folder(auth.access_token,root,'RTO WMS Backup');}
 await rpc('connect',{p_root:root,p_credentials:{account:ACCOUNT,root_id:root,client_id:body.client_id,client_secret:body.client_secret,refresh_token:auth.refresh_token}});
 return {ok:true};
}
async function tick(req:Request){
 const supplied=req.headers.get('x-rto-backup-cron');
 if(!supplied||supplied!==await secret('rto_drive_backup_cron'))return json({error:'Unauthorized'},401);
 await rpc('start',{p_kind:'scheduled'});
 const run=(await rpc('claim'))?.[0];if(!run)return json({ok:true,skipped:true});
 const start=Date.now();
 try{
  const credentials=JSON.parse(await secret('rto_drive_backup_google')||'null');
  if(!credentials||credentials.account!==ACCOUNT||credentials.root_id!==run.root_id)throw Error('Backup destination disconnected. Reconnect Drive.');
  const auth=await googleToken({client_id:credentials.client_id,client_secret:credentials.client_secret,refresh_token:credentials.refresh_token,grant_type:'refresh_token'});
  const token=auth.access_token;
  await verifyAccount(token);const root=await getFile(token,run.root_id);verifyPrivate(root);
  if(root.mimeType!=='application/vnd.google-apps.folder')throw Error('Backup destination is not a folder.');
  const folderName='RTO_WMS_Backup_'+run.backup_date+'_'+run.id.slice(0,8);
  if(!run.folder_id)await updateRun(run,{folder_id:await createId(token)});
  await folder(token,run.folder_id,folderName,run.root_id);
  const parts=check(await service.from('rto_drive_backup_parts').select('*').eq('run_id',run.id).eq('uploaded',false).order('source').order('part_no').limit(5));
  for(const p of parts){
   if(Date.now()-start>48000)break;
   const match={run_id:run.id,source:p.source,part_no:p.part_no};
   if(!p.file_id){p.file_id=await createId(token);check(await service.from('rto_drive_backup_parts').update({file_id:p.file_id}).match(match));}
   if(!Array.isArray(p.payload)||p.payload.length!==p.row_count)throw Error('Backup snapshot row count mismatch');
   const bytes=gzipSync(JSON.stringify({table:p.source,part:p.part_no,rows:p.payload}),{level:5});
   const uploaded=await file(token,p.file_id,run.folder_id,filename(p),bytes,'application/gzip');
   check(await service.from('rto_drive_backup_parts').update({...uploaded,uploaded:true}).match(match));
   await updateRun(run,{attempts:0});
  }
  const {count,error}=await service.from('rto_drive_backup_parts').select('part_no',{count:'exact',head:true}).eq('run_id',run.id).eq('uploaded',true);if(error)throw Error('Could not verify backup count');
  await updateRun(run,{completed_parts:count});
  if(count===run.total_parts&&Date.now()-start<35000){
   const all=[];for(let i=0;;i+=500){const rows=check(await service.from('rto_drive_backup_parts').select('source,part_no,row_count,file_id,checksum,byte_count,uploaded').eq('run_id',run.id).order('source').order('part_no').range(i,i+499));all.push(...rows);if(rows.length<500)break;}
   if(all.length!==run.total_parts||all.some(p=>!p.uploaded||!p.file_id||!p.checksum))throw Error('Backup part verification incomplete');
   for(const [source,total] of Object.entries(run.counts))if(all.filter(p=>p.source===source).reduce((n,p)=>n+p.row_count,0)!==total)throw Error('Backup manifest count mismatch');
   const manifest={format:'EMIZA_RTO_LOGICAL_BACKUP_V1',run_id:run.id,backup_date:run.backup_date,snapshot_at:run.snapshot_at,counts:run.counts,parts:all.map(p=>({...p,name:filename(p)})),excludes:['auth credentials','OAuth secrets','database schema','POD binary files']};
   if(!run.manifest_id)await updateRun(run,{manifest_id:await createId(token)});
   await file(token,run.manifest_id,run.folder_id,'manifest.json',new TextEncoder().encode(JSON.stringify(manifest,null,2)),'application/json');
   if(!await rpc('finish',{p_run:run.id,p_lease:run.lease_token,p_success:true,p_detail:'All files verified in private Drive. Manifest complete.'}))throw Error('Unable to finalize backup');
   return json({ok:true,complete:true});
  }
  await updateRun(run,{lease_until:null,lease_token:null,attempts:0,detail:'Uploading verified parts…'});
  return json({ok:true,complete:false});
 }catch(e){
  const raw=e instanceof Error?e.message:'Backup failed',detail=/^(Google authorization failed|Drive request failed|Choose the warehouse|Backup |Drive folder|Drive upload|Could not verify|Unable to finalize)/.test(raw)?raw:'Backup preparation or upload failed.';
  try{
   const attempts=run.attempts+1;
   if(attempts>=3)await rpc('finish',{p_run:run.id,p_lease:run.lease_token,p_success:false,p_detail:detail+' Incomplete Drive folder is not a usable backup.'});
   else await updateRun(run,{attempts,lease_token:null,lease_until:null,detail:'Retry '+attempts+'/3: '+detail});
  }catch{}
  return json({error:detail},502);
 }
}
Deno.serve(async(req)=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors});
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 try{
  const body=await req.json();
  if(body.action==='tick')return await tick(req);
  if(!await admin(req))return json({error:'Super Admin access required'},403);
  if(body.action==='connect')return json(await connect(body));
  if(body.action==='manual'){
   const rid=await rpc('start',{p_kind:'manual'});if(!rid)return json({error:'Connect Drive first, or wait for the current backup.'},409);
   return json({ok:true,run_id:rid});
  }
  if(body.action==='enable'){
   if(typeof body.enabled!=='boolean')return json({error:'Invalid settings'},400);
   const cfg=await config();
   if(body.enabled){const successful=check(await service.from('rto_drive_backup_runs').select('id').eq('root_id',cfg.root_id).eq('state','success').limit(1));if(!cfg.root_id||!successful.length)return json({error:'Complete a successful manual backup before enabling.'},400);}
   check(await service.from('rto_drive_backup_config').update({enabled:body.enabled}).eq('id',1).eq('root_id',cfg.root_id).select('id').single());
   return json({ok:true});
  }
  return json({error:'Invalid action'},400);
 }catch(e){const message=e instanceof Error?e.message:'Request failed';return json({error:/^(Google authorization failed|Google did not grant|Enter a valid|Use a separate|A backup is running|Choose the warehouse|Drive request failed|Backup folder)/.test(message)?message:'Backup request failed. Check configuration.'},400);}
});
