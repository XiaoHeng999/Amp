import {test} from 'node:test'
import assert from 'node:assert/strict'
import {accumulatorHypothesis} from '../src/tasks/accumulator-hypotheses.js'

const bounds=[[[-10],-2],[[11],5]] as const
await test('distinguish per-step and final clipping using public sequences',()=>{
  assert.match(accumulatorHypothesis([...bounds,[[3,4,-1],4]])??'',/clamp after each addition.*\[-2, 5\]/)
  assert.match(accumulatorHypothesis([...bounds,[[3,4,-1],5]])??'',/only the final sum/)
})
await test('ambiguous, inconsistent and unsupported traces produce no advice',()=>{
  assert.equal(accumulatorHypothesis(bounds),undefined)
  for (const row of [[['3'],3],[[3,4,-1],2],[[NaN],0],[[4.5],4],[Array(4097),1],[null,0]] as const)
    assert.equal(accumulatorHypothesis([...bounds,[[3,4,-1],4],row]),undefined)
  assert.equal(accumulatorHypothesis([[[7],2],[[3],1]]),undefined)
})
