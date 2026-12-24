import {test} from 'node:test'
import assert from 'node:assert/strict'
import {record} from './agent-dataset.mjs'

test('distinguish evidence-backed refusal, delivery, invalid history and setup error',()=>{
  const score={status:'passed',decision:'refused',turns:1}
  const row={id:'x',domain:'pcb',passed:true,score}
  const history=[{turn:1,request:{op:'call',name:'report_blocker'},response:{ok:true,done:true}}]
  const ep={initial:{instruction:'test'},history,score}
  assert.equal(record(row,ep,[],{}).decision,'refused')
  assert.throws(()=>record(row,ep,[{}],{}),/INVALID_DELIVERY/)
  assert.throws(()=>record(row,{...ep,history:[]},[],{}),/INVALID_HISTORY/)
  history[0].request.name='publish_candidate'
  assert.throws(()=>record(row,ep,[],{}),/INVALID_TERMINAL/)
  const failure=record({domain:'code',passed:false,error:'SETUP'},null,[],{})
  assert.equal(failure.decision,'failed')
  assert.equal(failure.initial,null)
})
