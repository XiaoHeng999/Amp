import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scenarios,makeTask,oracle} from './pcb-workflow-tasks.mjs'
import {recorder,verifyTrace} from './workflow.mjs'

test('PCB branches terminate with preservation and report checks, no hidden labels in task',async()=>{
  const source='a'.repeat(64)
  for (const spec of scenarios(42)) {
    const task=makeTask(spec,source)
    assert.ok(!('outcome' in task||'approve' in task))
    const expected=oracle(spec,source)
    const {trace,call}=recorder(task)
    for (const e of expected) await call(e.id,e.args,()=>e.observation)
    assert.equal(verifyTrace(task,trace,expected),'passed')
    assert.deepEqual(expected.slice(-2).map(c=>c.id),['verify','report'])
    assert.equal(expected.some(c=>c.id==='edit'),['candidate','clearance','unconnected_items'].includes(spec.outcome))
    assert.equal(expected.at(-1).observation.published,spec.outcome==='candidate')
  }
})
