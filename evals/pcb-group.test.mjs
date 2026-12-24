import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {generateBoard} from './pcb-layout.mjs'
import {select,groupTask,moveGroup} from './pcb-group.mjs'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'

test('reject ambiguous, locked and repeated targets',()=>{
  const part={reference:'J1',pads:[{net:'A'},{net:'B'}]}
  assert.throws(()=>select([part],['A','B']),/DUPLICATE_TARGET/)
  assert.throws(()=>select([part,part],['A','B']),/NON_UNIQUE/)
  assert.throws(()=>select([{...part,locked:true}],['A','B']),/NON_UNIQUE/)
})
test('only export verified group, rollback after second move exits board',
  {skip:!(process.env.AMP_KICAD_CLI&&process.env.AMP_PCB_PYTHON)},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'group-test-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const src=join(dir,'input'),out=join(dir,'output')
    const spec=generateBoard(src,0),task=groupTask(spec)
    await assert.rejects(moveGroup(src,out,task,['J1','J3']),/WRONG_GROUP/)
    // J2 moves from 13 to 7.4 mm with a 0.4 mm gap. J1 would end at 0.4 mm.
    const bad={...task,networks:['N2','N1'],dxMm:-5.6,dyMm:0}
    await assert.rejects(moveGroup(src,out,bad,['J2','J1']),/OUTSIDE_BOARD/)
    assert.equal(existsSync(out),false)
    assert.equal(readPcbProject(src,'demo').digest,spec.sourceDigest)
    const result=await moveGroup(src,out,task,['J2','J1'])
    assert.equal(result.steps.length,2)
    assert.ok(result.steps.every(s=>s.added.length===0))
  })
