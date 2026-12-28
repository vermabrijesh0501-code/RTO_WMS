import {createClient} from 'npm:@supabase/supabase-js@2.120.1';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {backupWorkbook,verifyWorkbook} from './workbook.js';
const ACCOUNT='return.saidhara@emizainc.com';
const NATIVE='application/vnd.google-apps.spreadsheet',XLSX='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const sb=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const check=({data,error}:any)=>{if(error)throw Error('Sheet database request failed');return data;};
const secret=async(name:string)=>check(await sb.rpc('rto_drive_backup_secret',{p_name:name}));
const json=(o:any,status=200)=>new Response(JSON.stringify(o),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const base='https://www.googleapis.com/drive/v3';
const fields='id,name,mimeType,parents,trashed,shared,owners(emailAddress),permissions(type,role,emailAddress),appProperties';
async function request(token:string,path:string,init:RequestInit={},timeout=18000){
 const r=await fetch(path.startsWith('https://www.googleapis.com/')?path:base+path,{...init,headers:{Authorization:'Bearer '+token,...init.headers},signal:AbortSignal.timeout(timeout)});
 if(!r.ok)throw Error('Google Drive HTTP '+r.status);
 return r;
}
const drive=async(token:string,path:string,init:RequestInit={},timeout=18000)=>await(await request(token,path,init,timeout)).json();
async function tokenFor(run:any){
 const c=JSON.parse(await secret('rto_drive_backup_google')||'null');
 if(!c||c.account!==ACCOUNT||c.root_id!==run.root_id)throw Error('Backup Drive destination disconnected');
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.client_id,client_secret:c.client_secret,refresh_token:c.refresh_token,grant_type:'refresh_token'}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('Google Drive authorization expired');
 const t=(await r.json()).access_token;
 if(String((await drive(t,'/about?fields=user(emailAddress)')).user?.emailAddress).toLowerCase()!==ACCOUNT)throw Error('Backup Google account changed');
 return t;
}
function privateFile(f:any,parent?:string){
 if(!f?.id||f.trashed||!f.owners?.some((x:any)=>String(x.emailAddress).toLowerCase()===ACCOUNT)||parent&&!f.parents?.includes(parent))throw Error('Drive backup folder or file ownership or location invalid');
 const allowed=new Set([ACCOUNT,'brijesh.verma@emizainc.com']);
 if(f.shared!==false&&(!Array.isArray(f.permissions)||!f.permissions.length||f.permissions.some((p:any)=>p.type!=='user'||!allowed.has(String(p.emailAddress).toLowerCase())||!['owner','writer','reader','commenter'].includes(p.role))))throw Error('Drive backup folder or file has unapproved sharing');
}
async function info(token:string,id:string){return await drive(token,'/files/'+encodeURIComponent(id)+'?fields='+encodeURIComponent(fields));}
async function update(run:any,patch:any){
 const row=check(await sb.from('rto_drive_backup_runs').update(patch).eq('id',run.id).eq('sheet_lease',run.sheet_lease).select('id').maybeSingle());
 if(!row)throw Error('Sheet backup lease expired');Object.assign(run,patch);
}
async function metadata(run:any){
 const parts=[];for(let offset=0;;offset+=500){const rows=check(await sb.from('rto_drive_backup_parts').select('source,part_no,row_count,file_id,checksum,byte_count,uploaded').eq('run_id',run.id).order('source').order('part_no').range(offset,offset+499));parts.push(...rows);if(rows.length<500)break;}
 if(parts.length!==run.total_parts||parts.some(p=>!p.uploaded||!p.file_id||!p.checksum))throw Error('Recovery snapshot is incomplete');
 for(const [source,n] of Object.entries(run.counts))if(parts.filter(p=>p.source===source).reduce((a,p)=>a+Number(p.row_count),0)!==Number(n))throw Error('Recovery manifest count mismatch');
 return parts;
}
async function readParts(token:string,parts:any[]){
 const content:any[]=[];
 for(let i=0;i<parts.length;i+=8){
  const batch=await Promise.all(parts.slice(i,i+8).map(async p=>{
   const r=await request(token,'/files/'+encodeURIComponent(p.file_id)+'?alt=media');
   const bytes=new Uint8Array(await r.arrayBuffer());
   if(bytes.length!==p.byte_count||createHash('md5').update(bytes).digest('hex')!==p.checksum)throw Error('Recovery file checksum mismatch');
   const doc=JSON.parse(gunzipSync(bytes).toString());
   if(doc.table!==p.source||doc.part!==p.part_no||!Array.isArray(doc.rows)||doc.rows.length!==p.row_count)throw Error('Recovery part count mismatch');
   return doc.rows;
  }));
  for(const rows of batch)content.push(...rows);
 }
 return content;
}
const qescape=(v:string)=>v.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
async function locate(token:string,parent:string,k:string){
 const q="'"+qescape(parent)+"' in parents and trashed = false and appProperties has { key='rto_sheet_key' and value='"+qescape(k)+"' }";
 const data=await drive(token,'/files?'+new URLSearchParams({q,fields:'files('+fields+'),nextPageToken',pageSize:'100'}));
 if(data.files.length>1||data.nextPageToken)throw Error('Multiple matching Google Sheets; inspect folder');
 return data.files[0]||null;
}
async function convert(token:string,parent:string,k:string,name:string,bytes:Uint8Array){
 if(bytes.length>5_000_000)throw Error('Spreadsheet export exceeds safe size');
 const b='rto_sheet_'+crypto.randomUUID(),enc=new TextEncoder(),meta={name,mimeType:NATIVE,parents:[parent],appProperties:{rto_sheet_key:k}};
 const body=new Blob([enc.encode('--'+b+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+b+'\r\nContent-Type: '+XLSX+'\r\n\r\n'),bytes,enc.encode('\r\n--'+b+'--\r\n')]);
 return await drive(token,'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+b},body},40000);
}
async function tick(){
 const run=check(await sb.rpc('rto_sheet_backup_claim'))?.[0];if(!run)return json({ok:true,skipped:true});
 try{
  const token=await tokenFor(run);const root=await info(token,run.root_id),folder=await info(token,run.folder_id);privateFile(root);privateFile(folder,run.root_id);
  if(root.mimeType!=='application/vnd.google-apps.folder'||folder.mimeType!=='application/vnd.google-apps.folder')throw Error('Invalid recovery destination');
  const current=run.sheet_files||[],volume=current.length+1,parts=await metadata(run);
  const scanParts=parts.filter(p=>p.source==='public.rto_lite_scans'),volumes=Math.max(1,Math.ceil(scanParts.length/40));
  if(volume>volumes)throw Error('Spreadsheet progress mismatch');
  const k=run.id+'-'+volume,name='RTO WMS Sheet Backup - '+run.backup_date+(volumes>1?' - Part '+volume:'');
  let f=await locate(token,run.folder_id,k),expected=run.sheet_inflight?.expected;
  if(f&&!expected)throw Error('Untracked Google Sheet exists; inspect folder');
  if(!f){
   if(run.sheet_inflight)throw Error('Waiting for confirmation of previous Google Sheet creation');
   const batchParts=parts.filter(p=>p.source==='public.rto_lite_batches'),masterParts=parts.filter(p=>p.source==='public.rto_lite_masters');
   if(batchParts.reduce((n,p)=>n+p.row_count,0)>25000)throw Error('Batch master exceeds safe export size; use partitioned reporting');
   const [scans,batches,masters]=await Promise.all([readParts(token,scanParts.slice((volume-1)*40,volume*40)),readParts(token,batchParts),readParts(token,masterParts)]);
   const result=backupWorkbook(run,scans,batches,masters,volume,volumes);expected=result.expected;
   if(expected.find((e:any)=>e.name==='AWB Master')?.rows!==result.confirmed+1)throw Error('Confirmed AWB count mismatch');
   if(result.bytes.length>5_000_000)throw Error('Spreadsheet export exceeds safe size');
   // Do not blindly recreate on an ambiguous upload; next run searches the unique app property.
   await update(run,{sheet_inflight:{key:k,expected}});
   const created=await convert(token,run.folder_id,k,name,result.bytes);f=await info(token,created.id);
  }
  privateFile(f,run.folder_id);if(f.mimeType!==NATIVE||f.name!==name||f.appProperties?.rto_sheet_key!==k)throw Error('Google Sheet file metadata mismatch');
  // Verify native conversion by re-exporting, not merely receiving a Drive file ID.
  const exported=await request(token,'/files/'+encodeURIComponent(f.id)+'/export?'+new URLSearchParams({mimeType:XLSX}),{},35000);
  const bytes=new Uint8Array(await exported.arrayBuffer());verifyWorkbook(bytes,expected);
  const files=[...current,{id:f.id,name,volume,rows:expected.find((e:any)=>e.name==='AWB Master').rows-1}],all=files.length===volumes;
  if(all&&files.reduce((n,x)=>n+x.rows,0)>Number(run.counts['public.rto_lite_scans']))throw Error('Full Google Sheet AWB count mismatch');
  await update(run,{sheet_files:files,sheet_state:all?'success':'pending',sheet_detail:all?'Google Sheet verified: confirmed AWB rows and tabs match recovery snapshot.':'Google Sheet volume '+volume+' verified.',sheet_attempts:0,sheet_lease:null,sheet_lease_until:null,sheet_inflight:null});
  return json({ok:true,completed:all,volume,volumes});
 }catch(e){
  const message=e instanceof Error?e.message:'Spreadsheet export failed',detail=/^(Google Drive HTTP|Backup Drive|Google Drive authorization|Backup Google|Drive backup|Recovery |Multiple matching|Missing |Google Sheet |Batch master|Spreadsheet |Waiting for confirmation|Untracked |Full Google)/.test(message)?message:'Google Sheet preparation or verification failed';
  try{const attempts=run.sheet_attempts+1;await update(run,{sheet_state:attempts>=3?'failed':'pending',sheet_attempts:attempts,sheet_lease:null,sheet_lease_until:attempts>=3?null:new Date(Date.now()+60000).toISOString(),sheet_detail:detail});}catch{}
  return json({error:detail},502);
 }
}
Deno.serve(async req=>{
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 try{const key=req.headers.get('x-rto-backup-cron');if(!key||key!==await secret('rto_drive_backup_cron'))return json({error:'Unauthorized'},401);return await tick();}catch{return json({error:'Sheet backup worker failed'},500);}
});
