import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aggregate,eligibleRows,individualStats,measure,DEFAULT_TYPES} from '../src/accuracy/model.js';
test('accuracy complements error rate and invalid or unavailable denominators never imply 100 percent',()=>{
  assert.equal(measure(5,1000).accuracy,99.5);
  assert.equal(measure(5,1000).errorRate,0.5);
  for(const value of ['',null,0,-1,4,2.5,'abc'])assert.equal(measure(5,value).accuracy,null);
  assert.equal(measure(0,100).accuracy,100);
});
test('stock shortage, damaged goods, non-individual attribution and exclusions are handled independently',()=>{
  const rows=[{id:1,person:'IMAM',type:'Short Delivery',status:'SETTLED'},{id:2,person:'IMAM',type:'Short Delivery',status:'STOCK DI GUDANG HABIS'},{id:3,person:'IMAM',type:'Rusak/Rembes',status:'SETTLED'},{id:4,person:'OUTBOUND',type:'Extra Delivery',status:'SETTLED'}];
  assert.equal(eligibleRows(rows,DEFAULT_TYPES,false).length,2);
  assert.equal(individualStats(eligibleRows(rows,DEFAULT_TYPES,false),{IMAM:100})[0].errors,1);
  assert.equal(eligibleRows(rows,DEFAULT_TYPES,true,[1]).length,2);
});
test('team accuracy uses weighted totals and waits for every individual denominator',()=>{
  const stats=[{errors:1,total:100,state:'ready'},{errors:9,total:9900,state:'ready'}];
  assert.equal(aggregate(stats).accuracy,99.9);
  assert.equal(aggregate([...stats,{errors:0,total:'',state:'missing'}]).accuracy,null);
  assert.equal(aggregate([]).accuracy,null);
});
test('synthetic account attribution preserves excluded identities without shipping company data',()=>{
  const rows=[
    {id:1,date:'2026-10-01',person:'PICKER A',type:'Short Delivery',status:'SETTLED'},
    {id:2,date:'2026-10-01',person:'PICKER B',type:'Extra Delivery',status:'SETTLED'},
    {id:3,date:'2026-10-01',person:'OUTBOUND',type:'Short Delivery',status:'SETTLED'},
    {id:4,date:'2026-10-01',person:'FILING',type:'Short Delivery',status:'SETTLED'},
  ];
  const stats=individualStats(eligibleRows(rows,DEFAULT_TYPES,false),{},['PICKER A','PICKER B','OUTBOUND','FILING']);
  assert.equal(stats.length,2);
  assert.ok(stats.every(row=>row.accuracy===null));
  assert.ok(!stats.some(row=>['OUTBOUND','FILING'].includes(row.name)));
});
