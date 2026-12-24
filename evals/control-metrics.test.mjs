import {test} from 'node:test'
import assert from 'node:assert/strict'
import {challenge} from './search-chain.mjs'
import {normalize} from './control-dataset.mjs'
import {evaluate} from './control-runner.mjs'
import {measure,summarize} from './control-metrics.mjs'

const task=normalize('search',challenge(90000,2,true),'dev')
test('accepted wrong lookups do not count as evidence or success',async()=>{
  const rows=[]
  for (const policy of ['negative','reference']) rows.push(measure(task,await evaluate(task,{},policy)))
  assert.equal(rows[0].reason,'MISSING_EVIDENCE')
  assert.deepEqual(rows[0].metrics.evidence,[0,2])
  assert.deepEqual(rows[1].metrics.evidence,[2,2])
  const report=summarize(rows)
  assert.equal(report.recoveryRate,0.5)
  assert.equal(report.metrics.accepted.value,1)
  assert.equal(report.metrics.efficiency.count,1)
})
test('empty suffix keeps zero matches, undefined conditional accuracy and no prefix feedback',async()=>{
  const row=await evaluate(task,{},async()=>{})
  const result=measure(task,row)
  assert.equal(result.events.length,0)
  const {metrics}=summarize([result])
  assert.equal(metrics.toolMatch.value,0)
  assert.equal(metrics.argumentMatch.value,null)
  row.history[0].request.name='changed'
  assert.throws(()=>measure(task,row),/PREFIX_CHANGED/)
})
test('setup error stays in task denominator without inventing tool calls',async()=>{
  const changed=structuredClone(task)
  changed.initial.limit=1
  const row=measure(task,await evaluate(changed,{},'reference'))
  assert.equal(summarize([row]).recoveryRate,0)
  assert.deepEqual(row.metrics,{})
})
