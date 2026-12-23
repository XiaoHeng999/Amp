import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeTask,scenarios,oracle} from './blender-workflow-tasks.mjs'
import {grade} from './workflow-score.mjs'
import {recorder} from './workflow.mjs'

test('ten Blender paths allow reversed reads but require publication checks',async()=>{
  assert.equal(scenarios(42).length,10)
  for (const spec of scenarios(42)) {
    const task=makeTask(spec,'a'.repeat(64))
    const expected=oracle(spec,task)
    const {trace,call}=recorder(task)
    for (const e of [expected[1],expected[0],...expected.slice(2)]) await call(e.id,e.args,()=>e.observation)
    assert.equal(grade(task,trace,expected).status,'passed')
    assert.equal(trace.calls.some(r=>r.id==='reopen'),spec.outcome==='edited')
    trace.calls.splice(-2,1)
    assert.notEqual(grade(task,trace,expected).status,'passed')
  }
})
