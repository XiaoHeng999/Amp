import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compare} from './agent-pairs.mjs'

function rows() {
  const task={id:'b',domain:'blender',split:'dev',passed:true,decision:'delivered',initial:{instruction:'edit'}}
  const history=names=>names.map((name,i)=>({turn:i+1,request:{op:'call',name},
    response:name==='bad'?{ok:false,code:'MATERIAL_MISMATCH'}:{ok:true}}))
  return [{...task,policy:'scripted-direct',history:history(['plan_material_edit','verify_candidate'])},
    {...task,policy:'scripted-recovery',history:history(['plan_material_edit','bad','plan_material_edit','verify_candidate'])}]
}
test('feedback is paired with a later verified edit, independent of row order',()=>{
  const r=rows()
  const report=compare(r.reverse())
  assert.equal(report.overall.meanExtraTurns,2)
  assert.equal(report.pairs[0].examples[0].positive.turn,3)
  r[0].history.pop()
  assert.equal(compare(r).pairs[0].outcome,'unresolved')
  r[0].passed=false
  assert.equal(compare(r).pairs[0].outcome,'failed')
})
test('missing, duplicate or mismatched controls cannot be paired',()=>{
  const [a,b]=rows()
  assert.throws(()=>compare([a]),/UNPAIRED/)
  assert.throws(()=>compare([a,a,b]),/UNPAIRED/)
  assert.throws(()=>compare([a,{...b,initial:null}]),/INPUT_DRIFT/)
})
