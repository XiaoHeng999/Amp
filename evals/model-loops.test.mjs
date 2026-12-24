import {test} from 'node:test'
import assert from 'node:assert/strict'
import {cycles,rejectedLoop} from './model-loops.mjs'
import {playModel} from './model-policy.mjs'
import {environment} from './agent-environment.mjs'

const event=(name,revision=1,ok=false)=>({request:{op:'call',name},response:{revision,ok}})
test('disjoint single and two-step cycles do not count changed observations',()=>{
  const a=event('a'),b=event('b')
  assert.deepEqual(cycles([a,a,a,b,a,b,a,b,a]).map(s=>[s.period,s.repeatedTurns]),[[1,2],[2,4]])
  assert.deepEqual(cycles([a,a,event('a',2)]),[])
  assert.ok(rejectedLoop([a,b,a,b,a,b]))
  assert.ok(!rejectedLoop(Array(3).fill(event('read',1,true))))
})
test('opt-in stop requires repeated identical rejections',async()=>{
  const env=environment('search_live','query',()=>({}),{limit:8,mode:'full'})
  const complete=async()=>({calls:[{id:'x',function:{name:'missing',arguments:'{}'}}]})
  await assert.rejects(playModel(env,complete,[],{stopRejectedLoops:true}),/MODEL_REJECTED_LOOP/)
  assert.equal(env.evaluate().turns,3)
  env.close()
})
