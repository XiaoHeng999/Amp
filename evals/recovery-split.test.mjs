import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {evidenceSearch} from './evidence-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'
import {pack} from './recovery-dataset.mjs'
import {partition,split} from './recovery-split.mjs'
import {loadPackage} from './recovery-quality.mjs'

test('disjoint outputs retain every branch and all schedules, never split small strata',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-split-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const root=join(tmp,'data'),run=join(tmp,'run')
  await runSuite([evidenceSearch],run,42,9)
  pack(run,root)
  const {groups}=loadPackage(root)
  assert.throws(()=>partition(groups.slice(1)),/INSUFFICIENT/)
  const {parts}=split(root,join(tmp,'out'))
  const all=Object.values(parts)
  assert.equal(new Set(all.flatMap(p=>p.seeds)).size,9)
  for (const p of all) {
    assert.equal(p.trials,18)
    assert.equal(Object.keys(p.branches).length,3)
  }
})
