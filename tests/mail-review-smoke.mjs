import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage();
 await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:5173/')?r.continue():r.abort());
 await page.goto('http://127.0.0.1:5173/');
 await page.evaluate(async()=>{
  const {showMailReview}=await import('/src/rto/mail-review.js');
  const make=(id,from,to)=>({id,name:'Client '+id,from,to,cc:'',subject:'RTO report '+id,date:'2026-12-26',intro:'Dear Team',closing:'Regards',rows:[{remark:'Damage Box'}]});
  window.mockMailPlans=[make('A','sender@example.invalid','a@example.invalid'),make('B','sender@example.invalid','b@example.invalid'),make('C','sender@example.invalid','bad'),make('D','other@example.invalid','d@example.invalid')];
  window.reviewOptions={date:'2026-12-26',plans:window.mockMailPlans,mode:'bulk',oauth:{},config:'',download:()=>{},canSend:async()=>false};
  showMailReview(window.reviewOptions);
 });
 const dialog=page.locator('.mail-review-dialog');
 await dialog.locator('[data-all]').check();
 assert.equal(await dialog.locator('[data-include]:checked').count(),3);
 await dialog.locator('[data-bulk-approve]').click();
 assert.equal(await dialog.locator('[data-send]').innerText(),'Send 2 reviewed emails');
 assert.equal(await dialog.locator('.mail-reviewed').count(),2);
 assert.match(await dialog.locator('[data-list]').innerText(),/Needs setup/);
 await dialog.locator('[data-include="0"]').uncheck();
 assert.equal(await dialog.locator('[data-send]').innerText(),'Send 1 reviewed email');
 await dialog.locator('[data-close]').click();
 await page.evaluate(async()=>{const {showMailReview}=await import('/src/rto/mail-review.js');showMailReview({...window.reviewOptions,mode:'single',plans:[{...window.mockMailPlans[0],included:false,reviewed:false,result:''}]});});
 await dialog.locator('[data-approve]').click();
 assert.equal(await dialog.locator('[data-approve]').innerText(),'Reviewed ✓');
 assert.equal(await dialog.locator('[data-review="0"]').innerText(),'Reviewed ✓');
 await dialog.locator('[data-field="subject"]').fill('Updated');
 assert.ok(await dialog.locator('[data-send]').isDisabled());
 await dialog.locator('[data-approve]').click();
 assert.ok(await dialog.locator('[data-send]').isEnabled());
 console.log('Bulk select-all, one-click review, invalid-address exclusion, single reviewed indicator and edit reset passed.');
}finally{await browser.close();}
