import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {istDate} from '../src/rto/core.js';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1366,height:768}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const uid='11111111-1111-4111-8111-111111111111',client='22222222-2222-4222-8222-222222222222',courier='33333333-3333-4333-8333-333333333333',id='44444444-4444-4444-8444-444444444444';
 const today=istDate(),token=[{alg:'HS256',typ:'JWT'},{sub:uid,role:'authenticated',exp:Math.floor(Date.now()/1000)+3600}].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')+'.test';
 const user={id:uid,email:'test@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:new Date().toISOString()};
 const batch={id,batch_no:17,client_id:client,courier_id:courier,client_name:'Test Client',courier_name:'Bluedart',receipt_date:today,status:'open',received:0,expected:5000,vehicle:'MH04DN1876',dock_no:'8'};
 const courierRow={id:courier,kind:'courier',name:'Bluedart',active:true,awb_validation_active:true,awb_patterns:['99999999999']};
 let scans=[],scanCalls=0;
 await page.addInitScript(({token,user})=>{
  localStorage.setItem('sb-eedwyalkdzodoualfjlq-auth-token',JSON.stringify({access_token:token,refresh_token:'mock',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:'bearer',user}));
  window.__tones=[];window.AudioContext=class{constructor(){this.destination={};this.currentTime=0;}createOscillator(){return {frequency:{value:0},connect(){},start(){window.__tones.push(this.frequency.value)},stop(){this.onended?.()}}}createGain(){return {gain:{value:0,setValueAtTime(){},linearRampToValueAtTime(){}},connect(){},disconnect(){}}}close(){}};
 },{token,user});
 await page.route('https://eedwyalkdzodoualfjlq.supabase.co/**',async route=>{
  const u=new URL(route.request().url()),path=u.pathname;let data;
  if(path.endsWith('/rto_lite_members'))data=u.searchParams.has('user_id')?{display_name:'Test Admin',role:'admin',active:true}:[{user_id:uid,activity_access:null}];
  else if(path.endsWith('/rto_lite_masters'))data=u.searchParams.has('id')?courierRow:[{id:client,kind:'client',name:'Test Client',active:true},courierRow];
  else if(path.endsWith('/rto_lite_batches'))data=u.searchParams.has('id')?batch:[batch];
  else if(path.endsWith('/rto_lite_scans'))data=scans;
  else if(path.endsWith('/rpc/rto_lite_scan')){scanCalls++;const p=route.request().postDataJSON();if(p.p_awb==='12345678901')data={result:'rejected',reason:'Test server rejection after rule change',received:batch.received};else{const scan={id:p.p_id,awb:p.p_awb,remark:'Good',operator_name:'Test Admin',scanned_at:new Date().toISOString()};scans.push(scan);batch.received++;data={result:'saved',scan,received:batch.received};}}
  else if(path.endsWith('/rpc/rto_lite_awb_suspects'))data={total:1,rows:[{awb:'INVALID',batch_no:1,client_name:'Test Client',reason:'Test exception'}]};
  else if(path.endsWith('/rpc/rto_lite_set_awb_rules'))data=null;
  else if(path.endsWith('/user'))data=user;
  else data=[];
  await route.fulfill({json:data});
 });
 await page.goto('http://127.0.0.1:5173/');
 await page.locator('#navScan').click();
 await page.locator('[data-open]').first().click();
 await page.locator('#awb').waitFor();
 const submit=async code=>{await page.fill('#awb',code);await page.press('#awb','Enter');};
 await submit('123456789012345678901234567890');
 await page.waitForFunction(()=>document.getElementById('scanFeedback')?.textContent.includes('Scan rejected'));
 assert.equal(scanCalls,0);assert.equal(await page.locator('#serverCount').innerText(),'0');assert.equal(await page.locator('#awb').inputValue(),'');
 await submit('12345678901');
 await page.waitForFunction(()=>document.getElementById('scanFeedback')?.textContent.includes('Test server rejection'));
 assert.equal(scanCalls,1);assert.equal(await page.locator('#serverCount').innerText(),'0');assert.equal(await page.locator('#awb').inputValue(),'');
 await submit('00000000001');
 await page.waitForFunction(()=>document.getElementById('serverCount')?.textContent==='1');
 assert.equal(scanCalls,2);assert.deepEqual(await page.evaluate(()=>window.__tones),[660,480,660,480,1047]);
 await page.locator('#back').click();await page.locator('#navAdmin').click();await page.locator('[data-tab="courier"]').click();await page.locator('[data-awb-rule]').click();
 await page.locator('[name="sample"]').fill('00000000001');assert.equal(await page.locator('[data-test]').textContent(),'Accepted format');
 await page.locator('[data-review]').click();await page.getByText('1 suspicious historical scans').waitFor();
 assert.deepEqual(errors,[]);console.log('PASS: browser rejects overlong and server-denied AWBs, keeps counter unchanged, plays error tones, accepts valid AWB, and opens admin review.');
}finally{await browser.close();}
