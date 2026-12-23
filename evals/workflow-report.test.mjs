import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const cli=process.env.AMP_KICAD_CLI,python=process.env.AMP_PCB_PYTHON,binary=process.env.AMP_BLENDER_BIN
test('joint report regrades artifacts, missing traces and wrong arguments without shrinking denominator',
  {skip:!(cli&&python&&binary)&&'set KiCad and Blender executable paths'},async t=>{
    const {run:boards}=await import('./pcb-workflow.mjs')
    const {run:scenes}=await import('./blender-workflow.mjs')
    const {report}=await import('./workflow-report.mjs')
    const root=mkdtempSync(join(tmpdir(),'amp-joint-'))
    t.after(()=>rmSync(root,{recursive:true,force:true}))
    const pcb=join(root,'pcb'),blender=join(root,'blender')
    await boards(pcb,45,1,{cli,python})
    await scenes(binary,blender,45,1)
    const before=report(pcb,blender)
    assert.equal(before.overall.passed,18)
    assert.equal(before.byGoal.deliveries.passed,8)
    writeFileSync(join(blender,'B01-45/candidate.blend'),'changed')
    rmSync(join(pcb,'45-2/trace.json'))
    const file=join(blender,'B02-45/trace.json')
    const trace=JSON.parse(readFileSync(file,'utf8'))
    trace.calls.find(c=>c.id==='edit').args.slot=99
    writeFileSync(file,JSON.stringify(trace))
    const after=report(pcb,blender)
    assert.equal(after.overall.total,18)
    assert.equal(after.overall.required,before.overall.required)
    assert.deepEqual(after.overall.byStatus,{passed:15,evidence:2,arguments:1})
  })
