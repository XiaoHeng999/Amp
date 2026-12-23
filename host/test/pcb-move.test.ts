import assert from 'node:assert/strict'
import {test,type TestContext} from 'node:test'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {planFootprintMove} from '../src/domains/pcb/move-plan.js'

function setup(t:TestContext) {
  const folder=mkdtempSync(join(tmpdir(),'amp-move-'))
  t.after(()=>rmSync(folder,{force:true,recursive:true}))
  const input=join(folder,'data')
  execFileSync(process.env.PYTHON??'python3',[resolve(import.meta.dirname,'../../../scripts/pcb/rule_cases.py'),input],{timeout:10000})
  return {root:join(input,'base'),stem:'demo',outputRoot:join(folder,'out'),version:1,
    reference:'J1',dxMm:2,dyMm:0}
}

await test('17.26 movement scope, position, lock, ambiguity, collisions and revisions',t=>{
  const request=setup(t)
  const plan=planFootprintMove(request)
  assert.deepEqual(plan.to,{xMm:10,yMm:10})
  assert.deepEqual(plan.nets,['GND'])
  assert.throws(()=>planFootprintMove({...request,reference:'R1'}),/FOOTPRINT_LOCKED/)
  assert.throws(()=>planFootprintMove({...request,dxMm:16}),/FOOTPRINT_COLLISION/)
  assert.throws(()=>planFootprintMove({...request,dxMm:-8}),/OUTSIDE_BOARD/)
  assert.throws(()=>planFootprintMove({...request,dyMm:NaN}),/INVALID_MOVE/)
  assert.throws(()=>planFootprintMove({...request,reference:'U99'}),/TARGET_NOT_FOUND/)
  writeFileSync(join(request.root,'demo.kicad_pro'),'{"changed":true}')
  assert.notEqual(planFootprintMove(request).fingerprint,plan.fingerprint)
  const board=join(request.root,'demo.kicad_pcb')
  writeFileSync(board,readFileSync(board,'utf8').replace('"R1"','"J1"'))
  assert.throws(()=>planFootprintMove(request),/AMBIGUOUS_REFERENCE/)
})

import {existsSync} from 'node:fs'
import {createFootprintCandidate,MoveViolation} from '../src/domains/pcb/move.js'
import {readPcbProject} from '../src/domains/pcb/project.js'
import {inspectPcb,locateFootprint} from '../src/domains/pcb/inspection.js'
const cli=process.env.AMP_KICAD_CLI,python=process.env.AMP_PCB_PYTHON

await test('17.26 native save/reopen, clearance regression, track disconnection and approval',
  {skip:!(cli&&python)&&'Set AMP_KICAD_CLI and AMP_PCB_PYTHON'},async t=>{
    assert.ok(cli&&python)
    const tools={cli,python}
    const request=setup(t)
    const plan=planFootprintMove(request)
    await assert.rejects(createFootprintCandidate(tools,request,''),/STALE_OR_UNAPPROVED/)
    await assert.rejects(createFootprintCandidate({cli,python:process.execPath},request,plan.fingerprint),
      /PCB_EDIT_OR_REOPEN_FAILED/)
    assert.ok(!existsSync(join(request.outputRoot,'pcb-v1')))
    assert.equal(readPcbProject(request.root,'demo').digest,plan.sourceDigest)
    const result=await createFootprintCandidate(tools,request,plan.fingerprint)
    const reopened=readPcbProject(result.artifact.path,'demo')
    assert.equal(locateFootprint(inspectPcb(reopened),'J1').matches[0]?.xMm,10)
    assert.equal(result.delta.added.length,0)
    for(const [variant,dxMm,rule] of [['base',14.95,'clearance'],['routed',-2,'unconnected_items']] as const) {
      const input={...request,version:2,root:resolve(request.root,'..',variant),dxMm}
      const fp=planFootprintMove(input).fingerprint
      await assert.rejects(createFootprintCandidate(tools,input,fp),
        (error:unknown)=>error instanceof MoveViolation && error.delta.added.some(f=>f.rule===rule))
      assert.ok(!existsSync(join(input.outputRoot,'pcb-v2')))
      assert.equal(readPcbProject(reopened.root,'demo').digest,reopened.digest)
    }
    assert.equal(readPcbProject(request.root,'demo').digest,plan.sourceDigest)
  })

import {renderMoveOverlay} from '../src/domains/pcb/move-preview.js'

await test('17.26 overlays distinguish rejected proposals and use board coordinates',t=>{
  const request=setup(t)
  const plan=planFootprintMove(request)
  const svg=renderMoveOverlay(readPcbProject(request.root,'demo').board,plan,[],'rejected').toString()
  assert.match(svg,/M 8 10 L 10 10/)
  assert.match(svg,/rejected · Δ \(2.000, 0.000\) mm/)
  assert.ok(!svg.includes('DRC not run'))
})
