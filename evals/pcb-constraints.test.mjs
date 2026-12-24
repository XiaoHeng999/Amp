import {test} from 'node:test'
import assert from 'node:assert/strict'
import {layout} from './pcb-layout.mjs'
import {constrainedCases} from './pcb-constraints.mjs'

test('ordered alternatives encode pad clearance and separate reference outcomes',()=>{
  for (let seed=0;seed<12;seed++) {
    const spec={...layout(seed),seed,sourceDigest:'fixture'}
    const cases=constrainedCases(spec)
    assert.equal(new Set(cases.map(c=>c.task.id)).size,7)
    const {task,oracle}=cases[1]
    assert.equal(task.oracle,undefined)
    assert.equal(task.sourceDigest,spec.sourceDigest)
    assert.deepEqual(oracle.reasons,['clearance','passed'])
    const [bad,good]=task.alternatives
    const gap=spec.parts[2].xMm-spec.parts[1].xMm-1
    assert.ok(Math.abs(gap-bad.dxMm-0.05)<1e-6)
    assert.equal(gap-good.dxMm,1)
    assert.ok(spec.parts.find(p=>p.network===cases[2].task.networks[0]).locked)
    assert.equal(cases.filter(c=>c.oracle.status==='refused').length,5)
  }
})
