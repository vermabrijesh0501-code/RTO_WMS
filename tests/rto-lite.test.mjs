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
