import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {generateBoard,layout} from './pcb-layout.mjs'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {inspectPcb} from '../host/dist/src/domains/pcb/inspection.js'
import {runKiCad} from '../host/dist/src/domains/pcb/kicad.js'
import {summarizeCheck} from '../host/dist/src/domains/pcb/rule-report.js'

test('layout families, host inspection and reproducible native inputs',t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-layout-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  assert.throws(()=>layout(-1),/INVALID_SEED/)
  for (let i=0;i<12;i++) {
    const dir=join(root,String(i))
    const spec=generateBoard(dir,i)
    assert.deepEqual(generateBoard(dir+'-copy',i),spec)
    const board=inspectPcb(readPcbProject(dir,'demo'))
    assert.deepEqual(board.footprints.map(({reference,xMm,yMm,locked,pads})=>
      ({reference,xMm,yMm,locked,network:pads[0].net})),spec.parts)
  }
})
test('native layout DRC',{skip:!process.env.AMP_KICAD_CLI},async t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-layout-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  for (let i=0;i<3;i++) {
    const dir=join(root,String(i))
    generateBoard(dir,i)
    const p=readPcbProject(dir,'demo')
    const run=await runKiCad(process.env.AMP_KICAD_CLI,p,'drc')
    assert.equal(run.status,'completed')
    assert.equal(summarizeCheck(run,p).errors,0)
  }
})
