import {test} from 'node:test'
import assert from 'node:assert/strict'
import {challenge} from './search-chain.mjs'
import {normalize} from './control-dataset.mjs'
import {evaluate} from './control-runner.mjs'

const make=()=>normalize('search',challenge(90000,2,true),'dev')
test('reference and negative paths resume the same accepted stale lookup',async()=>{
  const task=make()
  for (const [policy,index] of [['reference',2],['negative',1]]) {
    const result=await evaluate(task,{},policy)
    assert.equal(result.error,undefined)
    assert.deepEqual(result.history,task.trials[index].history)
    assert.equal(result.newTurns,result.history.length-2)
    assert.equal(result.passed,index===2)
  }
})
test('policy sees only public history and cannot change recorded observations',async()=>{
  const result=await evaluate(make(),{},async api=>{
    assert.deepEqual(Object.keys(api).sort(),['initial','step'])
    assert.deepEqual(Object.keys(api.initial).sort(),['history','instruction','limit','remaining','tools'])
    assert.equal(api.initial.remaining,10)
    api.initial.history.length=0
    throw Error('untrusted text')
  })
  assert.deepEqual(result.error,{stage:'policy',code:'Error'})
  assert.equal(result.history.length,2)
  assert.equal(result.passed,false)
})
test('setup and replay errors stay in the denominator',async()=>{
  const task=make()
  task.initial.limit++
  assert.equal((await evaluate(task,{},'reference')).error.stage,'setup')
  const changed=make()
  changed.trials[2].history.at(-1).response.ok=false
  const row=await evaluate(changed,{},'reference')
  assert.equal(row.error.stage,'policy')
  assert.equal(row.passed,false)
})
