import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dateKey,hours,elapsed,parseSheets,summarize,clock,demoSheets} from '../src/data.js';
test('Excel serial date and Indonesian text dates are normalized; invalid dates rejected',()=>{
  assert.equal(dateKey(45931),'2025-10-01');
  assert.equal(dateKey('01/10/2026'),'2026-10-01');
  assert.equal(dateKey('2026-02-30'),null);
});
test('Excel fractions, durations and blank versus zero remain distinct',()=>{
  assert.equal(hours(.25,true),6);assert.equal(hours('26:30:00',true),26.5);
  assert.equal(hours('08:75'),null);assert.equal(hours(''),null);assert.equal(hours(0),0);
  assert.equal(elapsed(23,1),null);assert.equal(clock(26.5),'26:30:00');
});
const head=['DATE','START PICK','END PICK','PICK HOUR','START PACK','END PACK','PACK HOUR','MANPOWER PICKER','MANPOWER PACKER'];
test('time differences take precedence; blank rows never dilute duration mean',()=>{
  const result=parseSheets([{name:'Daily',grid:[head,['2026-10-01','08:00','14:00','05:00','08:30','15:30','07:00',7,2],['2026-10-02',null,null,null,null,null,null,7,2]]}]);
  assert.equal(result.rows[0].pick,6);assert.equal(result.rows[1].pick,null);
  assert.equal(result.rows[1].status,'Belum ada data');assert.equal(summarize(result.rows).pick,6);
  assert.equal(result.issues.length,1);
});
test('overnight uses explicit duration and reports ambiguous timestamps; duplicate dates reported',()=>{
  const r=parseSheets([{name:'Night',grid:[head,['2026-10-01','23:00','01:00','02:00'],['2026-10-01','08:00']]}]);
  assert.equal(r.rows[0].pick,2);assert.ok(r.issues.some(x=>x.includes('shift')));assert.ok(r.issues.some(x=>x.includes('lebih dari sekali')));
});
test('summary/attendance sheets skipped and synthetic demo has valid records',()=>{
  const r=parseSheets([...demoSheets(),{name:'Summary',grid:[['Month','Avg SKU/Hours'],['JANUARY',1666]]}]);
  assert.ok(r.rows.length>10);assert.equal(r.skipped[0],'Summary');assert.equal(r.issues.length,0);
  assert.equal(summarize(r.rows).complete,r.rows.length);
});
test('employee volume block below a monthly time table cannot become time/manpower',()=>{
  const r=parseSheets([{name:'Monthly',grid:[head,['2026-10-01','08:00','14:00'],[],['TARIKH/NAMA','ECO','HANNA'],['2026-10-01',2151,1200]]}]);
  assert.equal(r.rows.length,1);assert.equal(r.rows[0].pick,6);
});
