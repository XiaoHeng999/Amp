import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectPcb, locateFootprint } from '../src/domains/pcb/inspection.js'
import { readPcbProject, snapshotPcbProject } from '../src/domains/pcb/pcb-workflow.js'

// Parser fixture only. Not a production board or a DRC receipt.
const board = `(kicad_pcb (version 20240108)
 (net 0 "") (net 1 "GND") (net 2 "VCC (3V3)")
 (gr_rect (start 0 0) (end 30 20) (layer "Edge.Cuts"))
 (footprint "Connector:J" (layer "F.Cu") (at 5 10 90)
   (property "Reference" "J1" (at 0 1))
   (pad "1" smd rect (net 1 "GND"))
   (pad "2" smd rect (net 2 "VCC (3V3)")))
 (footprint "Resistor:R" (locked yes) (layer "B.Cu") (at 20 10)
   (fp_text reference "R1") (pad "1" smd rect (net 1 "GND")))
 (segment (start 5 10) (end 20 10) (net 1)))`

await test('17.24a identifies locked footprints and scoped pad networks after snapshot', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-board-'))
  try {
    const path = join(root, 'demo.kicad_pcb')
    writeFileSync(join(root, 'demo.kicad_pro'), '{}')
    writeFileSync(path, board)
    const project = readPcbProject(root, 'demo')
    const snapshot = snapshotPcbProject(project, join(root, 'copies'), 1)
    const report = inspectPcb(readPcbProject(snapshot.path, 'demo'))
    assert.deepEqual(report, inspectPcb(project))
    assert.equal(readFileSync(path, 'utf8'), board)
    assert.partialDeepStrictEqual(locateFootprint(report, 'J1'), {status:'found', matches:[
      {layer:'F.Cu', locked:false, xMm:5, yMm:10, angleDeg:90, pads:[{number:'1',net:'GND'},{number:'2',net:'VCC (3V3)'}]}
    ]})
    assert.equal(locateFootprint(report, 'R1').matches[0]?.locked, true)
    assert.equal(locateFootprint(report, 'U1').status, 'not_found')
    writeFileSync(path, board.replace('"R1"', '"J1"'))
    assert.equal(locateFootprint(inspectPcb(readPcbProject(root, "demo")), 'J1').status, 'ambiguous')
    writeFileSync(path, board.slice(0,-1))
    assert.throws(() => inspectPcb(readPcbProject(root, "demo")), /INVALID_KICAD_BOARD/)
    writeFileSync(path, board.replace('(net 1 "GND")', '(net 1 "VCC")'))
    assert.throws(() => inspectPcb(readPcbProject(root, "demo")), /INVALID_PAD_NET/)
  } finally { rmSync(root, {recursive:true, force:true}) }
})

import { inspectNetwork, modelReferences } from '../src/domains/pcb/inspection.js'

await test('17.24 version, layers, pads, model references and named network query',()=>{
  const source=board.replace('(net 0 "")','(layers (0 "F.Cu" signal) (31 "B.Cu" signal)) (net 0 "")')
    .replace('(pad "1" smd rect','(model "models/J1.step") (uuid uid1) (pad "1" smd rect (at -2 3)')
  const report=inspectPcb({board:source})
  assert.equal(report.version,'20240108')
  assert.deepEqual(report.layers.map(l=>l.name),['F.Cu','B.Cu'])
  assert.deepEqual(report.footprints[0]?.pads[0]?.localMm,[-2,3])
  assert.deepEqual(inspectNetwork(report,'GND').pads,[
    {reference:'J1',id:'uid1',number:'1'},{reference:'R1',id:null,number:'1'}])
  assert.equal(inspectNetwork(report,'OTHER').status,'not_found')
  assert.deepEqual(modelReferences(source),['models/J1.step'])
  assert.throws(()=>inspectPcb({board:source.replace('5 10 90','0xff 10 90')}),/INVALID_PCB_POSITION/)
})

import { assertSnapshot } from '../src/domains/pcb/project.js'

await test('17.24 project dependency changes invalidate a snapshot and missing models stay visible',t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-manifest-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  writeFileSync(join(root,'试板.kicad_pro'),'{}')
  writeFileSync(join(root,'试板.kicad_dru'),'(version 1)')
  writeFileSync(join(root,'试板.kicad_pcb'),board.replace('(net 0 "")',
    '(model "${KIPRJMOD}/j.step") (model "missing.wrl") (model "../private.step") (net 0 "")'))
  writeFileSync(join(root,'j.step'),'part')
  const p=readPcbProject(root,'试板')
  assert.deepEqual(p.files,['试板.kicad_pcb','试板.kicad_pro','试板.kicad_dru','j.step'])
  assert.equal(p.manifest.find(m=>m.path==='missing.wrl')?.status,'missing')
  assert.equal(p.manifest.find(m=>m.path==='../private.step')?.status,'external')
  const copy=snapshotPcbProject(p,root,1)
  assert.equal(assertSnapshot(copy),p.board)
  writeFileSync(join(copy.path,'j.step'),'changed')
  assert.throws(()=>assertSnapshot(copy),/STALE_PCB_SNAPSHOT/)
  writeFileSync(join(root,'试板.kicad_sch'),'new')
  assert.throws(()=>snapshotPcbProject(p,root,2),/PCB_CHANGED/)
})
