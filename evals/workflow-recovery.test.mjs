import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gradeRecovery,recoveryEnvironment,schedules} from './workflow-recovery.mjs'

const profile={read:'query',write:'edit'}
const task={id:'x',version:'amp.workflow.v1',sourceDigest:'a'.repeat(64),instruction:'probe',
  steps:[{id:'query',tool:'inspect',needs:[]},{id:'edit',tool:'apply',needs:['query']}]}
const expected=task.steps.map(({id})=>({id,args:{id},observation:true}))
for (const schedule of schedules) test('bounded recovery '+schedule.id,async()=>{
  const {trace,dispatch}=recoveryEnvironment(task,profile,schedule)
  const executed=[]
  async function run() {
    for (const e of expected) await dispatch(e.id,e.args,()=>{executed.push(e.id);return true})
  }
  if (schedule.stop) {
    await assert.rejects(run(),new RegExp(schedule.stop))
    await assert.rejects(run(),/RUN_STOPPED/)
  } else await run()
  assert.deepEqual(executed,schedule.stop?(schedule.write?['query']:[]):['query','edit'])
  const check=()=>gradeRecovery(task,trace,expected,profile,schedule)
  assert.equal(check(),'passed')
  if (schedule.faults.length) {
    trace.calls.find(c=>c.error).error='OTHER'
    assert.equal(check(),'invalid_fault')
  }
  trace.calls.push(trace.calls.at(-1))
  assert.notEqual(check(),'passed')
})
test('real exceptions with the same message cannot trigger a retry',async()=>{
  const {dispatch}=recoveryEnvironment(task,profile,schedules[0])
  let n=0
  await assert.rejects(dispatch('query',{},()=>{n++;throw Error('TIMEOUT')}),/TIMEOUT/)
  assert.equal(n,1)
})
