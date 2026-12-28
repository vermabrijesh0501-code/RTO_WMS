import assert from 'node:assert/strict';
import { normalizeAWB, istDate, formatBatch, csvCell, summarize, dayEmail } from '../src/rto/core.js';
import {dateRange,dashboardStats} from '../src/rto/dashboard.js';
assert.equal(normalizeAWB(' 00abc '),'00ABC');
assert.equal(istDate(new Date('2026-12-18T19:30:00Z')),'2026-12-19');
assert.equal(formatBatch({batch_no:17}),'RTO-000017');
assert.equal(csvCell('=1+1'),'"\'=1+1"');
const rows=[{client_name:'A',courier_name:'X',receipt_date:'2026-12-19',received:900,expected:900,status:'closed'},{client_name:'A',courier_name:'Y',receipt_date:'2026-12-19',received:1600,expected:1620,status:'awaiting_pod'},{client_name:'B',courier_name:'X',receipt_date:'2026-12-19',received:50,expected:50,status:'closed'}];
assert.deepEqual(summarize(rows.slice(0,2)),{received:2500,open:0,pending:1,closed:1});
const mail=dayEmail('2026-12-19','A',rows);assert.match(mail.body,/Total received: 2500 shipments/);assert.doesNotMatch(mail.body,/2550/);assert.match(mail.body,/X: 900/);assert.match(mail.body,/Y: 1600/);
console.log('RTO core checks passed.');
assert.deepEqual(dateRange('yesterday','2026-01-01'),{start:'2025-12-31',end:'2025-12-31'});
assert.deepEqual(dateRange('last7','2026-12-21'),{start:'2026-12-15',end:'2026-12-21'});
assert.deepEqual(dateRange('custom','2026-12-21','2026-12-01','2026-12-15'),{start:'2026-12-01',end:'2026-12-15'});
assert.deepEqual(dateRange('all','2026-12-21'),{start:null,end:null});
const stats=dashboardStats([{client_id:'a',client_name:'A',received:2}],[{remark:'Good',scanned_at:'2026-12-20T19:00:00Z'},{remark:'Damage',scanned_at:'2026-12-21T06:30:00Z'}],[{id:'a',name:'A'},{id:'b',name:'B'}]);
assert.equal(stats.received,2);assert.equal(stats.goodPct,50);assert.equal(stats.hours[0],1);assert.equal(stats.hours[12],1);assert.equal(stats.accounts[1].received,0);
const courierStats=dashboardStats([
 {client_id:'a',client_name:'A',courier_id:'x',courier_name:'X',received:4},
 {client_id:'b',client_name:'B',courier_id:'x',courier_name:'X',received:3},
 {client_id:'b',client_name:'B',courier_id:'y',courier_name:'Y',received:2}
],[],[]);
assert.deepEqual(courierStats.couriers,[{name:'X',received:7,batches:2},{name:'Y',received:2,batches:1}]);
const {createPOD}=await import('../src/rto/pod.js');
const pod=await createPOD({batch_no:4,client_name:'Gem & Pei',courier_name:'Delivery',receipt_date:'2026-12-21',representative:'Anil'},Array.from({length:6},(_,i)=>({awb:'TEST'+i,remark:i===0?'Other Brand':'Good'})),null);
assert.equal(pod.type,'application/pdf');
assert.match(await pod.slice(0,5).text(),/^%PDF-/);
const {parseCSV}=await import('../src/rto/masters.js');
assert.deepEqual(parseCSV('name,category\r\n"Gem, Pei","Apparel"\r\n"Quoted ""Brand""",Other'),[['name','category'],['Gem, Pei','Apparel'],['Quoted "Brand"','Other']]);
assert.throws(()=>parseCSV('"unclosed'),/unclosed/);

// User admin endpoint: no real user or password is created by these mocked tests.
const {makeHandler}=await import('../supabase/functions/rto-user-admin/handler.mjs');
const fakeId='12345678-1234-1234-1234-123456789012';let createCalls=0,approveCalls=0,resetCalls=0;
const handler=makeHandler({
 authorize:async t=>t==='admin'?{admin:true}:t==='operator'?{admin:false}:null,
 createAuthUser:async()=>{createCalls++;return {id:fakeId};},
 approve:async()=>{approveCalls++;return {id:fakeId};},
 findMember:async()=>({role:'operator'}),
 resetPassword:async()=>{resetCalls++;return {};}
});
const request=(token,body,origin='https://rto-wms.pages.dev')=>new Request('https://example.invalid',{method:'POST',headers:{Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
const createBody={action:'create',name:'Mock employee',email:'example@example.invalid',password:'not-a-real-password-123',role:'operator',status:'Active'};
assert.equal((await handler(request('bad',createBody))).status,401);
assert.equal((await handler(request('operator',createBody))).status,403);
assert.equal((await handler(request('admin',createBody,'https://other.invalid'))).status,403);
assert.equal((await handler(request('admin',{...createBody,password:'short'}))).status,400);
assert.equal(createCalls,0);
assert.equal((await handler(request('admin',createBody))).status,201);
assert.equal(createCalls,1);assert.equal(approveCalls,1);
assert.equal((await handler(request('operator',{action:'reset',user_id:fakeId,password:createBody.password}))).status,403);
assert.equal((await handler(request('admin',{action:'reset',user_id:fakeId,password:createBody.password}))).status,200);
assert.equal(resetCalls,1);
assert.equal((await handler(request('admin',{...createBody,role:'warehouse_admin'}))).status,201);
assert.equal((await handler(request('admin',{...createBody,role:'unknown'}))).status,400);

// Large grouped dashboard must exactly match the original per-AWB calculation.
const {decodeDashboard}=await import('../src/rto/dashboard.js');
const {makeSessionFetch}=await import('../src/rto/session-fetch.js');
const volume=10000;
const manyScans=Array.from({length:volume},(_,i)=>({remark:['Good','Damage','Open Box','Other Brand'][i%4],scanned_at:new Date(Date.UTC(2026,11,23,i%24,30)).toISOString()}));
const manyBatches=[{client_id:'a',client_name:'A',courier_id:'x',courier_name:'X',received:volume,status:'closed'}];
const manyClients=[{id:'a',name:'A'},{id:'b',name:'B'}];
const reference=dashboardStats(manyBatches,manyScans,manyClients);
const grouped=new Map();
for(const row of manyScans){const hour=(new Date(row.scanned_at).getUTCHours()+6)%24;const key=row.remark+hour;const g=grouped.get(key)||{remark:row.remark,hour,n:0};g.n++;grouped.set(key,g);}
const compact={summary:{received:volume,open:0,pending:0,closed:1,balance:0,batch_count:1},accounts:reference.accounts,couriers:reference.couriers,qc_hours:[...grouped.values()],recent:manyBatches};
assert.deepEqual(decodeDashboard(compact).stats,reference);
assert.throws(()=>decodeDashboard(null),/unavailable/);
console.log('10,000 AWB dashboard equivalence passed.');

// Only explicitly rejected expired JWTs are replayed, concurrently refreshed once.
let refreshCalls=0, requests=0;
const expired=()=>new Response(JSON.stringify({message:'JWT expired'}),{status:401});
const wrapped=makeSessionFetch(async(u,init)=>{requests++;return new Headers(init.headers).get('Authorization')==='Bearer fresh'?new Response('OK'):expired();},async()=>{refreshCalls++;await new Promise(r=>setTimeout(r,10));return 'fresh';});
const init={method:'POST',headers:{Authorization:'Bearer old'},body:'{"awb":"TEST"}'};
assert.deepEqual((await Promise.all([wrapped('https://test.invalid/rest/v1/rpc/scan',init),wrapped('https://test.invalid/rest/v1/rpc/scan',init)])).map(r=>r.status),[200,200]);
assert.equal(refreshCalls,1);assert.equal(requests,4);
const denied=makeSessionFetch(async()=>new Response(JSON.stringify({message:'Forbidden'}),{status:401}),async()=>{throw Error('refresh should not run');});
assert.equal((await denied('https://test.invalid/rest/v1/rpc/scan',init)).status,401);
assert.equal((await wrapped('https://test.invalid/auth/v1/token',init)).status,401);
assert.equal(refreshCalls,1);
console.log('Expired JWT retry and single-flight refresh checks passed.');

// Gmail: use a synthetic PDF and mock authorization/API; never contact Gmail in tests.
const {validClientId,emailAddresses,composeMime,gmailRaw,authorizeGmail,createGmailDraft,GMAIL_SCOPE}=await import('../src/rto/gmail.js');
assert.equal(validClientId('123456789-test.apps.googleusercontent.com'),true);
assert.equal(validClientId('not-a-client-id'),false);
assert.equal(emailAddresses('a@example.invalid; b@example.invalid, a@example.invalid',true),'a@example.invalid, b@example.invalid');
assert.throws(()=>emailAddresses('',true),/Notification Master/);
assert.throws(()=>emailAddresses('a@example.invalid\r\nBcc: bad@example.invalid',true),/Notification Master/);
const sampleMime=await composeMime({to:'test@example.invalid',cc:'ops@example.invalid',subject:'RTO report – टेस्ट',body:'Total received: 6',attachments:[{name:'RTO-000004-POD.pdf',blob:pod}],boundary:'rto-test'});
assert.match(sampleMime,/To: test@example.invalid\r\nCc: ops@example.invalid/);
assert.match(sampleMime,/filename="RTO-000004-POD.pdf"/);
const part=sampleMime.split('Content-Disposition: attachment; filename="RTO-000004-POD.pdf"\r\n\r\n')[1].split('\r\n--rto-test--')[0];
assert.deepEqual(Buffer.from(part.replace(/\r\n/g,''),'base64'),Buffer.from(await pod.arrayBuffer()));
assert.equal(Buffer.from(gmailRaw(sampleMime),'base64url').toString(),sampleMime);
await assert.rejects(composeMime({to:'test@example.invalid',subject:'test',body:'test',attachments:[{name:'bad.pdf',blob:new Blob(['not pdf'])}]}),/Invalid POD PDF/);
let mockScope,apiCalls=0;
const mockOAuth={initTokenClient:opts=>{mockScope=opts.scope;return {requestAccessToken:()=>opts.callback({access_token:'synthetic-token'})};},hasGrantedAllScopes:()=>true};
assert.equal(await authorizeGmail(mockOAuth,'123456789-test.apps.googleusercontent.com'),'synthetic-token');
assert.equal(mockScope,GMAIL_SCOPE);
await assert.rejects(authorizeGmail({...mockOAuth,hasGrantedAllScopes:()=>false},'123456789-test.apps.googleusercontent.com'),/permission was not granted/);
assert.equal(await createGmailDraft(sampleMime,'synthetic-token',async(url,init)=>{
 apiCalls++;assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/drafts');assert.equal(init.method,'POST');assert.equal(init.headers.Authorization,'Bearer synthetic-token');assert.equal(Buffer.from(JSON.parse(init.body).message.raw,'base64url').toString(),sampleMime);return new Response(JSON.stringify({id:'mock-draft'}),{status:200});
}), 'mock-draft');
assert.equal(apiCalls,1);
await assert.rejects(createGmailDraft(sampleMime,'synthetic-token',async()=>new Response('',{status:403})),/permission/);
console.log('Gmail MIME, binary PDF, OAuth scope, draft-only API and error checks passed.');

// Native XLSX workbook. AWBs retain leading zeros, and formula-like text is not evaluated.
const {reportWorkbook,mailPlan,reportRows}=await import('../src/rto/mail-report.js');
const {unzipSync,strFromU8}=await import('fflate');
const {verifyGmailSender}=await import('../src/rto/gmail.js');
const dailyRows=Array.from({length:10000},(_,i)=>({id:String(i),client_id:i<5000?'A':'B',client_name:i<5000?'Brand A':'Brand B',courier_name:'Bluedart',batch_no:1,dock_no:'1',receipt_date:'2026-12-22',status:'awaiting_pod',awb:i===0?'000123':i===1?'=1+1':'TEST'+i,remark:'Good',operator_name:'Mock',scanned_at:'2026-12-23T06:00:00Z'}));
const configs=[{id:'A',kind:'client',name:'Brand A',from_email:'sender@example.invalid',email:'one@example.invalid; two@example.invalid',cc:'cc@example.invalid'},{id:'B',kind:'client',name:'Brand B',from_email:'sender@example.invalid',email:'b@example.invalid',cc:''}];
const plans=mailPlan('2026-12-23',dailyRows,configs);
assert.equal(plans.length,2);assert.equal(plans[0].rows.length,5000);assert.equal(plans[1].rows.length,5000);
assert.ok(plans[0].rows.every(r=>r.client_id==='A'));assert.ok(plans[1].rows.every(r=>r.client_id==='B'));
assert.match(plans[0].subject,/5000 AWBs/);
assert.equal(plans[0].to,'one@example.invalid, two@example.invalid');
assert.equal(mailPlan('2026-12-23',dailyRows,configs,['B']).length,1);
const workbook=reportWorkbook('2026-12-23',dailyRows);
const zip=unzipSync(new Uint8Array(await workbook.arrayBuffer()));
const xmlDetail=strFromU8(zip['xl/worksheets/sheet2.xml']);
assert.equal((xmlDetail.match(/<row r=/g)||[]).length,10001);
assert.match(xmlDetail,/<t xml:space="preserve">000123<\/t>/);
assert.match(xmlDetail,/<t xml:space="preserve">=1\+1<\/t>/);
assert.doesNotMatch(xmlDetail,/<f>/);
const excelMime=await composeMime({from:plans[0].from,to:plans[0].to,cc:plans[0].cc,subject:plans[0].subject,body:plans[0].body,attachments:[{name:'RTO.xlsx',blob:reportWorkbook('2026-12-23',plans[0].rows)}]});
assert.match(excelMime,/From: sender@example.invalid/);
assert.match(excelMime,/application\/vnd.openxmlformats-officedocument.spreadsheetml.sheet/);
assert.equal(await verifyGmailSender('fake','sender@example.invalid',async()=>new Response(JSON.stringify({email:'sender@example.invalid',email_verified:true}))), 'sender@example.invalid');
await assert.rejects(verifyGmailSender('fake','sender@example.invalid',async()=>new Response(JSON.stringify({email:'other@example.invalid',email_verified:true}))),/configured From Gmail/);
console.log('10,000 AWB Excel workbook, isolated per-client drafts and verified From account passed.');

// Activity permissions: preserve old role defaults and distinguish explicit empty access.
const {activityKeys,defaultAccess,hasActivity,validateAccess}=await import('../src/rto/access.js');
assert.equal(activityKeys.length,14);
assert.equal(hasActivity({role:'operator',active:true},'scan_awb'),true);
assert.equal(hasActivity({role:'operator',active:true},'masters'),false);
assert.equal(hasActivity({role:'warehouse_admin',active:true},'client_mail'),true);
assert.equal(hasActivity({role:'operator',active:true,activity_access:[]},'scan_awb'),false);
assert.equal(hasActivity({role:'admin',active:true,activity_access:[]},'masters'),true);
assert.equal(hasActivity({role:'admin',active:false},'masters'),false);
assert.equal(validateAccess(['scan_awb'])!=='',true);
assert.equal(validateAccess(['client_mail'])!=='',true);
assert.equal(validateAccess(['rto_view','scan_awb']),'');
assert.equal(validateAccess(defaultAccess('warehouse_admin')),'');
console.log('Activity permissions and module dependency checks passed.');

assert.equal(hasActivity({role:'warehouse_admin',active:true},'delete_batch'),true);
assert.equal(hasActivity({role:'warehouse_admin',active:true,activity_access:['rto_view']},'delete_batch'),false);
assert.equal(hasActivity({role:'warehouse_admin',active:true,activity_access:['rto_view','delete_batch']},'delete_batch'),true);
assert.equal(hasActivity({role:'operator',active:true,activity_access:['rto_view','delete_batch']},'delete_batch'),false);
assert.equal(validateAccess(['delete_batch'])!=='',true);
console.log('Admin batch deletion checkbox checks passed.');

// Scheduled and test email use the same bordered five-column account-level template.
const {reportEmail,reportWorkbook:dailyWorkbook}=await import('../supabase/functions/rto-daily-mail/mail-report.js');
const {composeMime:dailyMime}=await import('../supabase/functions/rto-daily-mail/gmail.js');
const mailRows=[
 {...dailyRows[0],client_id:'A',client_name:'Sproutlife Foods Private Limited',courier_name:'Elastic Run',remark:'Good'},
 {...dailyRows[0],client_id:'A',client_name:'Sproutlife Foods Private Limited',courier_name:'Bluedart',remark:'Damage'},
 {...dailyRows[0],client_id:'B',client_name:'Client <&>',courier_name:'India post',remark:'Open Box'},
 {...dailyRows[0],client_id:'B',client_name:'Client <&>',courier_name:'India post',remark:'Good'}
];
const sampleReport=reportEmail('2026-12-26',mailRows,{test:true});
assert.deepEqual(sampleReport.total,{count:4,damage:1,open:1});
for(const heading of ['Sr No','Account Name','Total Scan','Damage','Open Count','Grand Total'])assert.ok(sampleReport.html.includes(heading));
assert.ok(sampleReport.html.includes('border-collapse:collapse'));
assert.ok(sampleReport.html.includes('Client &lt;&amp;&gt;'));
assert.ok(sampleReport.body.includes('Sproutlife Foods Private Limited | 2 | 1 | 0'));
assert.ok(sampleReport.html.includes('TEST | SDH RTO Daily Scan Report'));
assert.ok(!sampleReport.html.includes('Courier'));
assert.ok(!sampleReport.html.includes('Elastic Run'));
assert.ok(!sampleReport.html.includes('Bluedart'));
assert.equal((sampleReport.html.match(/Sproutlife Foods Private Limited/g)||[]).length,1);
assert.ok(!reportEmail('2026-12-26',mailRows).html.includes('TEST |'));
assert.deepEqual(reportEmail('2026-12-26',[]).total,{count:0,damage:0,open:0});
const sampleAttachment=dailyWorkbook('2026-12-26',mailRows);
const scheduledMime=await dailyMime({to:'test@example.invalid',subject:'Test report',body:sampleReport.body,html:sampleReport.html,attachments:[{name:'report.xlsx',blob:sampleAttachment}],boundary:'daily-report-test'});
assert.match(scheduledMime,/multipart\/alternative; boundary="daily-report-test-alternative"/);
assert.match(scheduledMime,/Content-Type: text\/html; charset=UTF-8/);
assert.match(scheduledMime,/Content-Disposition: attachment; filename="report.xlsx"/);
console.log('Bordered daily email, damage and open counts, escaping and Excel attachment MIME checks passed.');

// Direct client email: all network calls are synthetic.
const {clientMailContent,validateClientMail}=await import('../src/rto/mail-report.js');
const {sendGmailMessage,GMAIL_SEND_SCOPE,EMAIL_SCOPE}=await import('../src/rto/gmail.js');
const samplePlan={...plans[0],name:'Brand <script> A',intro:'Dear Team\n<script>alert(1)</script>',rows:[{remark:'Good'},{remark:'Damage'},{remark:'Open Box'},{remark:'Damage Box'},{remark:'Damage Box'}]};
const content=clientMailContent(samplePlan);
assert.equal(content.count,5);assert.equal(content.damage,1);assert.equal(content.open,1);assert.equal(content.damageBox,2);assert.match(content.html,/Damage Box Count/);assert.match(content.html,/Open Box Count/);assert.match(content.html,/Total Count/);
assert.match(content.html,/Subject to Verification/);assert.match(content.html,/actual product condition will be shared once the RTO is marked closed/);assert.doesNotMatch(content.html,/Open Count = shipments/);assert.match(content.body,/Subject to Verification/);
assert.match(content.html,/border:1px solid/);assert.match(content.html,/Grand Total/);
assert.doesNotMatch(content.html,/<script>|Courier/);assert.match(content.html,/&lt;script&gt;/);
assert.throws(()=>validateClientMail({...samplePlan,to:'not-an-email'}));
assert.throws(()=>validateClientMail({...samplePlan,subject:'Hello\nBcc: bad@example.invalid'}));
const directMime=await composeMime({...validateClientMail(samplePlan),...content,attachments:[{name:'RTO.xlsx',blob:workbook}],boundary:'direct-test'});
assert.match(directMime,/multipart\/alternative/);assert.match(directMime,/Content-Type: text\/html/);
let directScope;
const mockSendOAuth={initTokenClient:o=>{directScope=o.scope;return {requestAccessToken:()=>o.callback({access_token:'synthetic-token'})};},hasGrantedAllScopes:()=>true};
assert.equal(await authorizeGmail(mockSendOAuth,'123456789-test.apps.googleusercontent.com',true,'sender@example.invalid',GMAIL_SEND_SCOPE),'synthetic-token');
assert.equal(directScope,GMAIL_SEND_SCOPE+' '+EMAIL_SCOPE);
assert.equal(await sendGmailMessage(directMime,'synthetic-token',async(url,init)=>{
 assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');assert.equal(init.method,'POST');
 assert.equal(JSON.parse(init.body).raw,gmailRaw(directMime));return new Response(JSON.stringify({id:'fake-sent-id'}));
}),'fake-sent-id');
await assert.rejects(sendGmailMessage(directMime,'synthetic-token',async()=>new Response('',{status:403})),e=>e.sendUnknown===false);
await assert.rejects(sendGmailMessage(directMime,'synthetic-token',async()=>new Response('',{status:500})),e=>e.sendUnknown===true);
console.log('Client bordered preview, safe edits, send-only scope, direct Gmail API and ambiguous-send checks passed (mocked).');

const {dockNumbers,normalizeVehicle,validVehicle}=await import('../src/rto/core.js');
assert.deepEqual(dockNumbers,['4','5','7','8','9','10']);
for(const v of ['', 'MH04AB1234','mh 04-ab 1234','DL01AB1234','GJ12CD5678','mh05s2048','MH04A1234','MH 05 S 2048'])assert.ok(validVehicle(v),v);
for(const v of ['ABC','1234','MH04AB12','MH04AB12345','MH04@AB1234','---','TEST-01','DL1CAB1234','23BH1234AA','MH041234','MH04ABC1234'])assert.ok(!validVehicle(v),v);
assert.equal(normalizeVehicle('mh 04-ab 1234'),'MH04AB1234');
console.log('Dock list and vehicle registration syntax checks passed.');

const {latestCourierVehicle}=await import('../src/rto/core.js');
const vehicleDay='2026-12-26',makeBatch=(batch_no,courier_id,receipt_date,vehicle,status='closed')=>({batch_no,courier_id,receipt_date,vehicle,status});
const history=[makeBatch(1,'delhivery',vehicleDay,'MH04DN1876'),makeBatch(5,'delhivery',vehicleDay,'MH04DN1877'),makeBatch(9,'delhivery',vehicleDay,'wrong'),makeBatch(10,'delhivery',vehicleDay,''),makeBatch(11,'delhivery',vehicleDay,'MH04DN9999','deleted'),makeBatch(12,'other',vehicleDay,'MH04AB1234'),makeBatch(13,'delhivery','2026-12-25','MH04XY1234')];
assert.equal(latestCourierVehicle(history,'delhivery',vehicleDay),'MH04DN1877');
assert.equal(latestCourierVehicle([...history,makeBatch(14,'delhivery',vehicleDay,'mh05s2048')],'delhivery',vehicleDay),'MH05S2048');
assert.equal(latestCourierVehicle(history,'other',vehicleDay),'MH04AB1234');
assert.equal(latestCourierVehicle(history,'delhivery','2026-12-27'),'');
assert.equal(latestCourierVehicle(history,'delhivery','2026-12-25'),'MH04XY1234');
console.log('Courier vehicle suggestions: latest valid confirmed batch, date isolation, deleted/invalid entries excluded.');


const {weekRanges,stripStats}=await import('../src/rto/weekly-strip.js');
const dec=weekRanges('2026-12');
assert.deepEqual(dec.map(r=>[r.start.slice(8),r.end.slice(8)]),[['01','05'],['06','12'],['13','19'],['20','26'],['27','31']]);
assert.equal(dec.flatMap(r=>r.dates).length,31);
assert.equal(weekRanges('2028-02').flatMap(r=>r.dates).length,29);
assert.equal(weekRanges('2026-08').length,6);
const data={'2026-12-25':1500,'2026-12-26':1700,'2026-12-27':3999};
const monthStrip=stripStats(dec,data,0,'2026-12-28');
assert.equal(monthStrip.total,7199);assert.equal(monthStrip.average,7199/5);
const week4=stripStats(dec,data,4,'2026-12-28');
assert.equal(week4.total,3200);assert.equal(week4.average,3200/7);
const week5=stripStats(dec,data,5,'2026-12-28');
assert.equal(week5.average,3999/2);assert.equal(week5.bars.length,5);assert.equal(week5.bars[2].elapsed,false);
assert.equal(stripStats(dec,{},5,'2026-12-26').average,null);
console.log('Month and week scan strip: Sunday–Saturday, short weeks, totals, elapsed averages and future dates passed.');

const {reportSelection,reportGroups}=await import('../src/rto/report-filters.js');
assert.deepEqual(reportSelection('multiple','','',['2026-12-28','2026-12-25','2026-12-28'],'client','courier','closed'),{start:'2026-12-25',end:'2026-12-28',dates:['2026-12-25','2026-12-28'],client:'client',courier:'courier',status:'closed'});
assert.throws(()=>reportSelection('range','2026-12-28','2026-12-25',[]));
assert.throws(()=>reportSelection('range','2026-01-01','2026-12-28',[]));
assert.throws(()=>reportSelection('multiple','','',[]));
const groupStats=reportGroups([{id:'a',receipt_date:'2026-12-25',client_id:'x',client_name:'Account X',courier_id:'y',courier_name:'Courier Y',status:'closed',received:2},{id:'b',receipt_date:'2026-12-28',client_id:'x',client_name:'Account X',courier_id:'z',courier_name:'Courier Z',status:'awaiting_pod',received:3}],{a:{Good:1,Damage:1},b:{Good:2,'Open Box':1}});
assert.equal(groupStats.total.received,5);assert.equal(groupStats.total.conditions.Good,3);assert.equal(groupStats.total.pending,1);assert.equal(groupStats.account[0].received,5);assert.equal(groupStats.courier.length,2);assert.equal(groupStats.accountDate.length,2);assert.equal(groupStats.courierDate.length,2);
console.log('Report filter validation and date/account/courier QC breakdown passed.');

const {validRange}=await import('../src/rto/range-picker.js');
assert.deepEqual(dateRange('thismonth','2026-12-28'),{start:'2026-12-01',end:'2026-12-28'});
assert.deepEqual(dateRange('lastmonth','2027-01-01'),{start:'2026-12-01',end:'2026-12-31'});
assert.deepEqual(dateRange('lastmonth','2028-03-01'),{start:'2028-02-01',end:'2028-02-29'});
assert.equal(validRange('2026-12-25','2026-12-25','2026-12-28'),true);
assert.equal(validRange('2026-12-29','2026-12-29','2026-12-28'),false);
assert.equal(validRange('2026-01-01','2026-12-28','2026-12-28'),false);
console.log('Unified calendar presets, leap month and custom range validation passed.');

const {collectMailRows}=await import('../src/rto/mail-report.js');
const mailRangeRows=await collectMailRows({start:'2026-12-25',end:'2026-12-27'},async d=>[{...dailyRows[0],scanned_at:d+'T06:00:00Z'},{...dailyRows.at(-1),scanned_at:d+'T06:00:00Z'}],'A');
assert.equal(mailRangeRows.length,3);
const period=reportRows('2026-12-25 to 2026-12-27',mailRangeRows);
assert.deepEqual(period.detail.slice(1).map(r=>r[0]),['2026-12-25','2026-12-26','2026-12-27']);
assert.equal(period.summary.length,5);
assert.match(mailPlan('2026-12-25 to 2026-12-27',mailRangeRows,configs)[0].subject,/Period Report.*2026-12-25 to 2026-12-27/);
assert.deepEqual(dateRange('last30','2026-12-28'),{start:'2026-11-29',end:'2026-12-28'});
await assert.rejects(collectMailRows({start:'2026-12-25',end:'2026-12-26'},async()=>null),/access denied/);
console.log('Mail period collection, client isolation, actual AWB dates and Last 30 Days passed.');

const {activeClients}=await import('../src/rto/core.js');
const selectableMasterRows=[{id:'active',kind:'client',active:true},{id:'inactive',kind:'client',active:false},{id:'hold',kind:'client',active:false,on_hold:true},{id:'courier',kind:'courier',active:true}];
assert.deepEqual(activeClients(selectableMasterRows).map(m=>m.id),['active']);
selectableMasterRows[1].active=true;
assert.deepEqual(activeClients(selectableMasterRows).map(m=>m.id),['active','inactive']);

// Courier format masks: strict lengths, literals, alternate shapes, no truncation.
const {awbIssue,parseAWBMasks,validAWBMask}=await import('../src/rto/awb-validation.js');
assert.equal(awbIssue('mysr1234567890',['AAAA9999999999']),'');
assert.equal(awbIssue('GS1234567890',['GS:9999999999']),'');
assert.match(awbIssue('GS123456789012345678901234567890',['GS:9999999999']),/8–20/);
assert.match(awbIssue('GS1234-67890',['GS:9999999999']),/Only letters/);
assert.match(awbIssue('FMPC1234567890',['GS:9999999999']),/selected courier/);
assert.equal(awbIssue('00000000000',['99999999999']),'');
assert.equal(awbIssue('00000000000',[]),'');
assert.equal(awbIssue('KEKKA123456',['999999999999999','KEKKA:999999']),'');
assert.deepEqual(parseAWBMasks('gs:9999999999\nGS:9999999999'),['GS:9999999999']);
assert.equal(validAWBMask('(.+)+'),false);
assert.throws(()=>parseAWBMasks('A{999}'),/Maximum 40/);
console.log('Courier AWB validation tests passed.');

// Audio envelopes: normal short beep, two louder error pulses, supported-device haptic feedback.
const {createScanFeedback}=await import('../src/rto/scan-feedback.js');
const tones=[],vibrations=[],gains=[];
const audioMock={state:'running',currentTime:10,destination:{},createOscillator(){const o={frequency:{value:0},connect(){},disconnect(){},start(at){this.started=at;tones.push(this)},stop(at){this.stopped=at}};return o;},createGain(){return {connect(){},disconnect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(value){gains.push(value)}}}}};
const feedback=createScanFeedback({audioContext:()=>audioMock,vibrate:p=>vibrations.push(p)});
feedback.prime();feedback.play(true);assert.equal(tones[0].frequency.value,1047);assert.equal(tones.length,1);assert.equal(vibrations.length,0);
feedback.play(false);assert.equal(tones.length,3);assert.deepEqual(tones.slice(1).map(o=>o.frequency.value),[660,480]);assert.ok(Math.abs(tones[1].stopped-tones[1].started-.35)<1e-6);assert.ok(Math.abs(tones[2].started-tones[1].stopped-.12)<1e-6);assert.deepEqual(vibrations,[[350,120,350]]);assert.ok(gains.includes(.48));
const unsupported=createScanFeedback({audioContext:()=>{throw Error('unavailable')},vibrate:()=>{throw Error('unavailable')}});assert.doesNotThrow(()=>unsupported.play(false));
console.log('Scan feedback double beep duration, louder envelope and vibration fallback passed.');
