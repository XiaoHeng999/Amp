import {test} from 'node:test'
import assert from 'node:assert/strict'
import {recorder,verifyTrace,validateWorkflow} from './workflow.mjs'

const task={version:'amp.workflow.v1',id:'sample',instruction:'check',sourceDigest:'a'.repeat(64),
  steps:[{id:'a',tool:'read',needs:[]},{id:'b',tool:'inspect',needs:['a']}]}
test('workflow blocks malformed dependencies and calls before side effects',async()=>{
  assert.throws(()=>validateWorkflow({...task,steps:task.steps.toReversed()}),/DEPENDENCY/)
  assert.throws(()=>validateWorkflow({...task,steps:task.steps.concat(task.steps)}),/DEPENDENCY/)
  const {call}=recorder(task)
  await assert.rejects(call('b',{},()=>assert.fail()),/CALL_ORDER/)
  await assert.rejects(call('a',{},()=>{throw Error('offline')}),/offline/)
  await assert.rejects(call('b',{},()=>assert.fail()),/CALL_ORDER/)
})
test('trace grading detects tampered arguments, order, observations, tools and stale tasks',async()=>{
  const {call,trace}=recorder(task)
  const expected=[{id:'a',args:{},observation:1},{id:'b',args:{x:1},observation:2}]
  for (const e of expected) await call(e.id,e.args,()=>e.observation)
  const check=t=>verifyTrace(task,t,expected)
  assert.equal(check(trace),'passed')
  assert.equal(check({...trace,calls:[]}), 'length')
  assert.equal(check({...trace,calls:trace.calls.toReversed()}),'order')
  assert.equal(check({...trace,taskDigest:''}),'binding')
  for (const [field,reason] of [['args','arguments'],['tool','tool'],['observation','observation']]) {
    const bad=structuredClone(trace)
    bad.calls[1][field]=null
    assert.equal(check(bad),reason)
  }
})
