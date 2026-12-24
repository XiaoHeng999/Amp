import {test} from 'node:test'
import assert from 'node:assert/strict'
import {attribute} from './agent-attribution.mjs'
const event=(name,response)=>({request:{op:'call',name},response})
test('expected constraints are distinct from failing the task',()=>{
  const history=[event('execute_plan',{ok:false,code:'clearance'})]
  const r=attribute({history,decision:'refused',passed:true})
  assert.equal(r.disposition,'correct_refusal')
  assert.equal(r.events[0].category,'constraint')
  assert.equal(attribute({history,passed:true}).disposition,'passed_after_feedback')
})
test('inspect terminal outcomes even when the tool accepted the answer',()=>{
  for (const [status,category] of [['wrong_answer','answer'],['missing_evidence','evidence'],['budget_exhausted','budget']]) {
    const r=attribute({history:[event('submit_answer',{ok:true})],passed:false,score:{status}})
    assert.equal(r.events[0].category,category)
  }
  assert.equal(attribute({history:[],passed:false}).events[0].category,'pipeline')
})
test('initial failures are diagnostic, subsequent failed patch is counted',()=>{
  const failed=event('run_tests',{ok:true,passed:false})
  const r=attribute({history:[failed,event('patch_module',{ok:true}),failed],passed:true})
  assert.deepEqual(r.events.map(e=>e.turn),[3])
})
