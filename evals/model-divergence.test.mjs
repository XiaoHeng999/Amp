import {test} from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from './model-divergence.mjs'
const lookup=(turn,subject,field,records=[])=>({turn,request:{op:'call',name:'find_latest',args:{subject,field}},
  response:{ok:true,records}})
const first=lookup(1,'P','module',[{value:'M'}])
const reference={history:[first,lookup(2,'M','series')]}
const check=history=>analyze({reference,failure:{history,domain:'search',source:{}}})
test('accepted stale subject differs from a tool rejection',()=>{
  const row=check([first,lookup(2,'P','series')])
  assert.equal(row.firstRejection,null)
  assert.equal(row.divergence.kind,'arguments')
  assert.equal(row.staleSubject.expected,'M')
  assert.equal(check([lookup(1,'P','module'),lookup(2,'P','series')]).staleSubject,null)
})
test('preserve turns across discovery and handle truncation',()=>{
  const describe={turn:1,request:{op:'describe'},response:{ok:false,code:'UNKNOWN_TOOL'}}
  const row=check([describe,{...first,turn:2}])
  assert.equal(row.firstRejection.turn,1)
  assert.equal(row.divergence.kind,'missing_call')
  assert.equal(row.divergence.turn,null)
  assert.equal(check([describe,...reference.history]).divergence,null)
})
