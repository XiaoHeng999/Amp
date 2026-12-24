import {test} from 'node:test'
import assert from 'node:assert/strict'
import {classify} from './control-failures.mjs'
import {measure} from './control-metrics.mjs'
import {challenge} from './search-chain.mjs'
import {normalize} from './control-dataset.mjs'
import {evaluate} from './control-runner.mjs'

const task=normalize('search',challenge(90000,2,true),'dev')
const source={dataset:'d',episodes:'a'}
const run=async complete=>measure(task,await evaluate(task,{},{complete,stopRejectedLoops:true}))
test('reject loops after takeover use original turn numbers',async()=>{
  const row=await run(async()=>({calls:[{id:'x',function:{name:'unknown',arguments:'{}'}}]}))
  const failure=classify(row,source)
  assert.equal(failure.stop,'MODEL_REJECTED_LOOP')
  assert.equal(failure.firstFeedback.turn,3)
  assert.equal(failure.category,'tool')
  assert.equal(failure.loops[0].first,3)
  assert.equal(failure.loops[0].last,5)
  assert.equal(failure.context.length,2)
  assert.equal(failure.actions.length,3)
  assert.notEqual(failure.key,classify(row,{...source,episodes:'b'}).key)
})
test('isolate empty behavior and inference errors even after actions',async()=>{
  const empty=await run(async()=>({calls:[]}))
  assert.equal(empty.reason,'MODEL_NO_TOOL_CALL')
  assert.equal(classify(empty,source).excluded,'no_action')
  let n=0
  const row=await run(async()=>{
    if (n++) throw Error('MODEL_TIMEOUT')
    return {calls:[{id:'x',function:{name:'unknown',arguments:'{}'}}]}
  })
  assert.equal(classify(row,source).excluded,'inference')
  assert.equal(classify({passed:true},source),null)
})
test('missing evidence is terminal feedback even for accepted calls',async()=>{
  const row=measure(task,await evaluate(task,{},'negative'))
  assert.equal(classify(row,source).category,'evidence')
})
