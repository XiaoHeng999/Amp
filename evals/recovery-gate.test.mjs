import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compare} from './recovery-gate.mjs'
import {partition} from './recovery-split.mjs'

function sample() {
  const groups=[]
  for (let seed=0;seed<9;seed++) for (const domain of ['code','search','blender','pcb']) {
    const tool=domain==='pcb'?'create_footprint_candidate':'create_material_candidate'
    const task={instruction:'task '+seed,steps:[{id:'edit',tool,needs:[]}]}
    const expected=[{id:'edit',args:{file:['policy.py','config.py','convert.py'][seed%3]},
      observation:{state:['resolved','conflict','insufficient'][seed%3]}}]
    groups.push({seed,entry:{id:domain+seed,domain,task},runs:[{oracle:{expected}}]})
  }
  return groups
}

test('reject missing, duplicated, altered, or cross-seed assignments',()=>{
  const groups=sample()
  const run=change=>{
    const parts=structuredClone(partition(groups))
    change(parts)
    return compare(groups,groups,parts)
  }
  assert.equal(run(()=>{}).passed,true)
  assert.ok(run(p=>p.test.shift()).errors.some(e=>e.reason==='unassigned'))
  assert.ok(run(p=>p.test.push(p.dev[0])).errors.some(e=>e.reason==='duplicate_or_changed'))
  assert.ok(run(p=>p.confirm.push(p.dev.pop())).errors.some(e=>e.reason==='shared_seed'))
  assert.ok(run(p=>p.dev[0].entry.task.instruction='other').errors.some(e=>e.reason==='duplicate_or_changed'))
  assert.ok(run(p=>p.dev.shift()).errors.some(e=>e.reason==='missing_branch'))
})
