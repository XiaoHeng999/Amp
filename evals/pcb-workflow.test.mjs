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

import {mkdtempSync,rmSync,existsSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const cli=process.env.AMP_KICAD_CLI,python=process.env.AMP_PCB_PYTHON
test('scripted PCB branches verify native evidence and publish only allowed copies',
  {skip:!(cli&&python)&&'requires KiCad CLI and pcbnew'},async t=>{
    const {run}=await import('./pcb-workflow.mjs')
    const tmp=mkdtempSync(join(tmpdir(),'amp-workflow-'))
    t.after(()=>rmSync(tmp,{force:true,recursive:true}))
    const root=join(tmp,'run')
    const result=await run(root,47,1,{cli,python})
    assert.deepEqual(result.overall,{total:8,passed:8})
    assert.deepEqual(result.deliveries,{total:2,passed:2})
    assert.ok(existsSync(join(root,'47-1/artifacts/pcb-v1/demo.kicad_pcb')))
    assert.ok(!existsSync(join(root,'47-6/after.raw.json')))
    assert.ok(existsSync(join(root,'47-8/after.raw.json')))
    assert.ok(!existsSync(join(root,'47-8/artifacts/pcb-v1')))
    await assert.rejects(run(root,47,1,{cli,python}),/EEXIST/)
    const {audit}=await import('./pcb-workflow-audit.mjs')
    const report=audit(root)
    assert.equal(report.passed,8)
    assert.equal(report.rejected,48)
    writeFileSync(join(root,'47-1/after.raw.json'),'{}')
    rmSync(join(root,'47-8'),{recursive:true})
    const bad=audit(root)
    assert.equal(bad.total,8)
    assert.equal(bad.passed,6)
    assert.equal(bad.rows[0].status,'evidence')
    assert.equal(bad.rows[7].status,'binding')
  })
