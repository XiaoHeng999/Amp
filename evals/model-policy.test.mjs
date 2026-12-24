import {test} from 'node:test'
import assert from 'node:assert/strict'
import {environment} from './agent-environment.mjs'
import {playModel} from './model-policy.mjs'

const call=(id,name,args)=>({type:'function',id,function:{name,arguments:JSON.stringify(args)}})
const mock=mode=>environment('search_live','find',()=>({call:name=>name==='find_latest'?
  {ok:true,records:[]}:{ok:true,outcome:'passed'}}),{mode,distractors:false,limit:6})
test('progressive disclosure, exact tool IDs and stop mid-batch at terminal result',async()=>{
  const env=mock('progressive'),usage=[]
  let round=0
  await playModel(env,async(messages,tools)=>{
    const names=tools.map(t=>t.function.name)
    if (!round++) {
      assert.deepEqual(names,['describe_tool'])
      assert.ok(!JSON.stringify(messages).includes('inputSchema'))
      return {calls:[call('a','describe_tool',{name:'submit_answer'})],usage:{}}
    }
    assert.ok(names.includes('submit_answer'))
    assert.equal(messages.at(-1).tool_call_id,'a')
    return {calls:[call('b','submit_answer',{state:'insufficient',citations:[],delayMs:null}),
      call('c','find_latest',{})],usage:{}}
  },usage)
  assert.equal(env.evaluate().status,'passed')
  assert.equal(env.trace().length,2)
  assert.equal(usage.length,2)
})
test('invalid arguments reach validation, text-only output cannot simulate delivery',async()=>{
  const env=mock('full')
  let round=0
  await assert.rejects(playModel(env,async(messages,tools)=>{
    assert.equal(tools.length,2)
    if (round++) {
      assert.equal(JSON.parse(messages.at(-1).content).code,'INVALID_ARGUMENT')
      return {calls:[]}
    }
    return {calls:[{id:'x',function:{name:'submit_answer',arguments:'{bad'}}]}
  }),/MODEL_NO_TOOL_CALL/)
  assert.equal(env.evaluate().turns,1)
  env.close()
})
test('invalid calls cannot exceed the session budget',async()=>{
  const env=mock('full')
  await playModel(env,async()=>({calls:[call('a','missing',{})]}))
  assert.equal(env.evaluate().status,'budget_exhausted')
  assert.equal(env.trace().length,6)
})

test('previews disclose only, even with actionable arguments and duplicate calls in a batch',async()=>{
  const env=mock('progressive')
  const args={state:'insufficient',citations:[],delayMs:null}
  let round=0
  await playModel(env,async(messages,tools)=>{
    const schema=tools.find(t=>t.function.name==='submit_answer').function.parameters
    if (!round++) {
      assert.deepEqual(schema.properties,{})
      return {calls:[call('a','submit_answer',args),call('b','submit_answer',{})]}
    }
    assert.equal(JSON.parse(messages.at(-1).content).executed,false)
    assert.ok(schema.properties.citations)
    return {calls:[call('c','submit_answer',args)]}
  },[],{disclosure:'preview'})
  assert.deepEqual(env.trace().map(e=>e.request.op),['describe','describe','call'])
  assert.deepEqual(env.trace()[0].request.previewArgs,args)
  assert.equal(env.evaluate().status,'passed')
})
