import { test } from 'node:test'
import assert from 'node:assert/strict'
import { trainingRate } from '../src/tools/patch-policy.js'

const original='batch_size = 32\nlearning_rate = 0.01\n'
const correct=original.replace('0.01','0.001')
const evaluate=(a:string,b:string)=>trainingRate.evaluate(Buffer.from(a),Buffer.from(b))

await test('17.14a accept only the rate token and preserve unrelated bytes',()=>{
  assert.equal(evaluate(original,correct).passed,true)
  for(const bad of [original,correct.replace('32','64'),correct.trim(),correct+'print(1)\n',correct.replace('0.001','0.0010')]) {
    assert.equal(evaluate(original,bad).passed,false)
  }
  const mixed='\uFEFFlearning_rate=0.1 # rate\r\nbatch_size=8\neval_learning_rate=0.1'
  assert.equal(evaluate(mixed,mixed.replace('0.1','0.001')).passed,true)
  assert.equal(evaluate(mixed,mixed.replaceAll('0.1','0.001')).passed,false)
})

await test('17.14a reject unsupported sources without evaluating expressions',()=>{
  for (const source of ['',original+'learning_rate=0.2',original+'print(1)','learning_rate=1','batch_size=32']) {
    assert.throws(()=>evaluate(source,correct),/CHECK_UNAVAILABLE/)
  }
})

import { parseSteps } from '../src/conversations/plans.js'
await test('17.14a only the declared Host check and target can opt in',()=>{
  const plan={target:trainingRate.target,goal:'check',after:0,patchDraft:true,checkId:trainingRate.id}
  assert.deepEqual(parseSteps([plan]),[plan])
  for(const override of [{checkId:'shell'},{target:'other.py'},{patchDraft:false}]) {
    assert.throws(()=>parseSteps([{...plan,...override}]),/INVALID_PLAN/)
  }
})
