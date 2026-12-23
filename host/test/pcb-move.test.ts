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
  execFileSync(process.env.PYTHON??'python3',[resolve('../scripts/pcb/rule_cases.py'),input],{timeout:10000})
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
