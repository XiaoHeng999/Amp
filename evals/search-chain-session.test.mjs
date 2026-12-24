import {test} from 'node:test'
import assert from 'node:assert/strict'
import {openChain} from './search-chain-session.mjs'
import {challenge} from './search-chain.mjs'
import {play} from './search-baselines.mjs'

test('public policy can solve regenerated traps under either disclosure mode',()=>{
  for (const mode of ['progressive','full']) for (const seed of [30,31,32]) {
    const row=challenge(seed,2,true)
    const env=openChain(row,mode)
    assert.deepEqual(Object.keys(env.initial).sort(),['instruction','limit','tools'])
    assert.ok(!JSON.stringify(env.initial).includes(row.task.required[1].subject))
    play(env)
    assert.equal(env.score().status,'passed')
    assert.throws(()=>openChain({...row,trap:false}),/CHAIN_CHANGED/)
  }
})
