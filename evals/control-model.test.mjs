import {test} from 'node:test'
import assert from 'node:assert/strict'
import {challenge} from './search-chain.mjs'
import {normalize} from './control-dataset.mjs'
import {evaluate} from './control-runner.mjs'
import {playModel} from './model-policy.mjs'

const task=normalize('search',challenge(90000,2,true),'dev')
test('send public prefix, retain usage and distinguish no action from provider failure',async()=>{
  let prompt
  const result=await evaluate(task,{},{complete:async messages=>{
    prompt=messages[1].content
    return {usage:{prompt:10},calls:[]}
  }})
  assert.ok(prompt.includes(JSON.stringify(task.trials[2].history.slice(0,2))))
  assert.ok(prompt.endsWith('剩余交互轮数 10'))
  assert.ok(!prompt.includes(task.origin.params.task.answer.citations.at(-1)))
  assert.equal(result.stop,'MODEL_NO_TOOL_CALL')
  assert.equal(result.error,undefined)
  assert.equal(result.newTurns,0)
  assert.equal(result.usage[0].prompt,10)
  const failed=await evaluate(task,{},{complete:async()=>{throw Error('MODEL_HTTP_503')}})
  assert.deepEqual(failed.error,{stage:'inference',code:'MODEL_HTTP_503'})
})
test('batch cannot consume more than the remaining turn budget',async()=>{
  let turns=0
  const call={id:'id',function:{name:'x',arguments:'{}'}}
  const initial={...task.initial,history:[],remaining:1}
  await assert.rejects(playModel({initial,step:()=>{turns++;return {ok:true}}},
    async()=>({calls:[call,call]})),/MODEL_TURN_LIMIT/)
  assert.equal(turns,1)
})
test('model tool responses can complete a real search task',async()=>{
  const steps=task.trials[2].history.slice(2)
  const row=await evaluate(task,{},{complete:async()=>{
    const {name,args}=steps.shift().request
    return {calls:[{id:'x',function:{name,arguments:JSON.stringify(args)}}],usage:{}}
  }})
  assert.ok(row.passed)
  assert.equal(row.newTurns,3)
})

test('takeover hides schemas without resetting evidence or refunding turns',async()=>{
  for (const disclosure of ['catalog','preview']) {
    let round=0
    const row=await evaluate(task,{},{mode:'progressive',disclosure,complete:async(messages,tools)=>{
      const names=tools.map(t=>t.function.name)
      let name,args
      if (!round) {
        if (disclosure==='catalog') {
          assert.deepEqual(names,['describe_tool'])
          name='describe_tool'
          args={name:'find_latest'}
        } else {
          assert.ok(names.includes('find_latest'))
          name='find_latest'
          args=task.trials[2].history[2].request.args
        }
      } else if (round===1) {
        assert.ok(names.includes('find_latest'))
        name='find_latest'
        args=task.trials[2].history[2].request.args
      } else return {calls:[]}
      round++
      return {calls:[{id:String(round),function:{name,arguments:JSON.stringify(args)}}],usage:{}}
    }})
    assert.equal(row.error,undefined)
    assert.equal(row.newTurns,2)
    assert.equal(row.history[2].request.op,'describe')
    assert.equal(row.score.disclosures,1)
    assert.equal(row.score.attempts,1)
    assert.equal(row.score.uniqueQueries,3)
    assert.equal(row.score.turns,4)
  }
})

test('guessing an undisclosed tool after takeover cannot execute it',async()=>{
  let first=true
  const row=await evaluate(task,{},{mode:'progressive',complete:async()=>{
    if (!first) return {calls:[]}
    first=false
    return {calls:[{id:'a',function:{name:'find_latest',arguments:'{}'}}]}
  }})
  assert.equal(row.history.at(-1).response.code,'SCHEMA_REQUIRED')
  assert.equal(row.score.uniqueQueries,2)
})
