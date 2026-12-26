import {createClient} from 'npm:@supabase/supabase-js@2.120.1';
import {composeMime,gmailRaw,emailAddresses,verifyGmailSender} from './gmail.js';
import {reportWorkbook,reportRows,senderAddress} from './mail-report.js';
const origin='https://rto-wms.pages.dev';
const url=Deno.env.get('SUPABASE_URL')!,key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!;
const service=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'};
function json(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:{...cors,'Content-Type':'application/json'}});}
function unwrap<T>({data,error}:{data:T,error:any}){if(error)throw Error('Database request failed');return data;}
const sendScope='https://www.googleapis.com/auth/gmail.send';
const emailScope='https://www.googleapis.com/auth/userinfo.email';
const tokenURL='https://oauth2.googleapis.com/token';
async function googleToken(fields:Record<string,string>){
 const r=await fetch(tokenURL,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields)});
 if(!r.ok)throw Error('Google authorization failed. Check client secret, authorized origin and consent.');
 return await r.json();
}
async function readConfig(){return unwrap(await service.from('rto_lite_daily_mail').select('*').eq('id',1).single());}
async function isAdmin(req:Request){
 if(req.headers.get('origin')!==origin)return false;
 const token=req.headers.get('authorization')?.replace(/^Bearer /i,'')||'';
 if(!token)return false;
 const scoped=createClient(url,anon,{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}});
 const a=await scoped.auth.getUser(token);if(a.error||!a.data.user)return false;
 const r=await scoped.rpc('rto_lite_role');return !r.error&&r.data==='admin';
}
async function saveSecret(value:string){unwrap(await service.rpc('rto_daily_secret',{p_name:'rto_daily_google_credentials',p_value:value}));}
async function secret(name:string){return unwrap(await service.rpc('rto_daily_secret',{p_name:name}));}
async function log(date:string,state:string,count:number,detail:string){await service.from('rto_lite_daily_mail_log').update({state,count,detail,updated_at:new Date().toISOString()}).eq('report_date',date);}
async function testReport(req:Request,body:any){
 const cronKey=req.headers.get('x-rto-cron-key');
 if(!(await isAdmin(req))&&(!cronKey||cronKey!==await secret('rto_daily_cron_key')))return json({error:'Super Admin access required'},403);
 const cfg=await readConfig(),from=senderAddress(cfg.sender_email);
 if(from!==String(cfg.connected_sender).toLowerCase())return json({error:'Connect the configured sender first'},400);
 const configuredTo=emailAddresses(cfg.to_emails,true),configuredCc=emailAddresses(cfg.cc_emails);
 let to=configuredTo,cc=configuredCc;
 if(body.recipient!=='all'){
  const selected=senderAddress(body.recipient);
  if(!configuredTo.split(', ').some(x=>x.toLowerCase()===selected))return json({error:'Select a configured To recipient'},400);
  to=selected;cc='';
 }
 const credentials=JSON.parse(await secret('rto_daily_google_credentials')||'null');
 if(!credentials||credentials.sender!==from)return json({error:'Google sender authorization missing'},400);
 const auth=await googleToken({client_id:credentials.client_id,client_secret:credentials.client_secret,refresh_token:credentials.refresh_token,grant_type:'refresh_token'});
 await verifyGmailSender(auth.access_token,from);
 const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const rows=unwrap(await service.rpc('rto_daily_warehouse_report',{p_date:date}));
 if(!Array.isArray(rows))throw Error('Report data unavailable');
 const count=rows.length,{groups}=reportRows(date,rows);
 const reportBody='Dear Team,\n\nThis is a TEST of the automatic Saidhara Warehouse RTO daily report for '+date+' (confirmed scans available so far, cutoff 10 PM IST).\n\n'+groups.map(g=>g.client+' | '+g.courier+': '+g.count).join('\n')+'\n\nTotal confirmed scans: '+count+'\n\nComplete AWB details attached in Excel. This test does not replace the scheduled 10 PM report.\n\nRegards,\nSaidhara Warehouse Team';
 const mime=await composeMime({from,to,cc,subject:'TEST | SDH RTO Daily Scan Report | '+date+' | '+count+' AWBs',body:reportBody,attachments:[{name:'TEST-SDH-RTO-'+date+'.xlsx',blob:reportWorkbook(date,rows)}]});
 // No scheduled-date claim: this is a deliberately requested separate test.
 const r=await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+auth.access_token,'Content-Type':'application/json'},body:JSON.stringify({raw:gmailRaw(mime)})});
 if(!r.ok)return json({error:'Gmail test send returned HTTP '+r.status+'. Check Sent before retrying.'},502);
 const reply=await r.json();
 if(!reply.id)return json({error:'Gmail did not confirm delivery. Check Sent before retrying.'},502);
 return json({ok:true,count,date,message_id:reply.id});
}
async function scheduled(req:Request){
 const supplied=req.headers.get('x-rto-cron-key');
 if(!supplied||supplied!==await secret('rto_daily_cron_key'))return json({error:'Unauthorized'},401);
 const cfg=await readConfig();if(!cfg.enabled)return json({ok:true,skipped:'disabled'});
 const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
 if(hour<22)return json({ok:true,skipped:'before cutoff'});
 const claim=await service.from('rto_lite_daily_mail_log').insert({report_date:date,state:'processing'});
 if(claim.error){if(claim.error.code==='23505')return json({ok:true,skipped:'already attempted'});throw Error('Could not claim daily report');}
 let count=0,attempted=false;
 try{
  const from=senderAddress(cfg.sender_email),to=emailAddresses(cfg.to_emails,true),cc=emailAddresses(cfg.cc_emails);
  if(from!==String(cfg.connected_sender).toLowerCase())throw Error('Sender changed, reconnect required');
  const credentials=JSON.parse(await secret('rto_daily_google_credentials')||'null');
  if(!credentials||credentials.sender!==from)throw Error('Google sender authorization missing');
  const auth=await googleToken({client_id:credentials.client_id,client_secret:credentials.client_secret,refresh_token:credentials.refresh_token,grant_type:'refresh_token'});
  await verifyGmailSender(auth.access_token,from);
  const rows=unwrap(await service.rpc('rto_daily_warehouse_report',{p_date:date}));if(!Array.isArray(rows))throw Error('Report data unavailable');count=rows.length;
  const {groups}=reportRows(date,rows);
  const body='Dear Team,\n\nSaidhara Warehouse RTO scan report for '+date+' (up to 10:00 PM IST).\n\n'+groups.map(g=>g.client+' | '+g.courier+': '+g.count).join('\n')+'\n\nTotal confirmed scans: '+count+'\n\nComplete AWB details attached in Excel.\n\nRegards,\nSaidhara Warehouse Team';
  const mime=await composeMime({from,to,cc,subject:'SDH RTO Daily Scan Report | '+date+' | '+count+' AWBs',body,attachments:[{name:'SDH-RTO-'+date+'.xlsx',blob:reportWorkbook(date,rows)}]});
  attempted=true;
  const r=await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+auth.access_token,'Content-Type':'application/json'},body:JSON.stringify({raw:gmailRaw(mime)})});
  if(!r.ok){await log(date,r.status>=500?'unknown':'failed',count,'Gmail returned HTTP '+r.status);return json({error:'Gmail send failed'},502);}
  const reply=await r.json();if(!reply.id)throw Error('Gmail did not confirm the message');
  await log(date,'sent',count,'Gmail confirmed delivery request');
  return json({ok:true,count});
 }catch(e){await log(date,attempted?'unknown':'failed',count,attempted?'Check Sent folder before retrying':'Report preparation or sender authorization failed');return json({error:'Daily report failed; check report status'},500);}
}
Deno.serve(async(req)=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors});
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 try{
  const body=await req.json();
  if(body.action==='scheduled')return await scheduled(req);
  if(body.action==='test')return await testReport(req,body);
  if(!await isAdmin(req))return json({error:'Super Admin access required'},403);
  if(body.action!=='connect')return json({error:'Invalid action'},400);
  const cfg=await readConfig(),sender=senderAddress(cfg.sender_email);
  const clientId=unwrap(await service.from('rto_lite_gmail_config').select('client_id').eq('id',1).single()).client_id;
  if(!clientId||typeof body.code!=='string'||!body.code||typeof body.client_secret!=='string'||!body.client_secret)return json({error:'Client secret, authorization code and Client ID required'},400);
  const auth=await googleToken({client_id:clientId,client_secret:body.client_secret,code:body.code,grant_type:'authorization_code',redirect_uri:origin});
  if(!auth.refresh_token)throw Error('Google did not grant offline access. Revoke existing app access and connect again.');
  const scopes=String(auth.scope||'').split(' ');
  if(!scopes.includes(sendScope)||!scopes.includes(emailScope))throw Error('Google send and email identity permissions are required.');
  await verifyGmailSender(auth.access_token,sender);
  await saveSecret(JSON.stringify({client_id:clientId,client_secret:body.client_secret,refresh_token:auth.refresh_token,sender}));
  unwrap(await service.from('rto_lite_daily_mail').update({connected_sender:sender,enabled:false}).eq('id',1));
  return json({ok:true});
 }catch(e){return json({error:e instanceof Error?e.message:'Request failed'},400);}
});
