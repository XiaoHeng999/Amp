import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {readPcbProject} from '../src/domains/pcb/project.js'
import {runKiCad} from '../src/domains/pcb/kicad.js'

function fixture(t:TestContext) {
  const root=mkdtempSync(join(tmpdir(),'amp-rule-test-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  writeFileSync(join(root,'demo.kicad_pro'),'{}')
  writeFileSync(join(root,'demo.kicad_pcb'),`(kicad_pcb (version 20240108) (generator "pcbnew")
    (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
    (net 0 "") (gr_rect (start 0 0) (end 40 25) (stroke (width 0.05) (type default)) (fill none) (layer "Edge.Cuts")))`)
  return root
}

await test('17.25 isolates failures, missing input and stale projects',async t=>{
  const root=fixture(t)
  const project=readPcbProject(root,'demo')
  const binary=join(root,'missing')
  assert.equal((await runKiCad(binary,project,'erc')).status,'not_applicable')
  assert.equal((await runKiCad(binary,project,'drc')).status,'unavailable')
  writeFileSync(join(root,'demo.kicad_pro'),'{"changed":true}')
  await assert.rejects(runKiCad(binary,project,'drc'),/PCB_CHANGED/)
})

await test('17.25 empty reports, bad output, process failures and timeouts stay distinct',
  {skip:process.platform==='win32'},async t=>{
    const root=fixture(t)
    const project=readPcbProject(root,'demo')
    const binary=join(root,'cli')
    for (const [code,expected] of [['exit 0','report_missing'],['touch "$8"','report_invalid'],
      ['echo "{}" > "$8"','report_invalid'],['exit 2','tool_error'],['sleep 3','timeout']]) {
      writeFileSync(binary,'#!/bin/sh\n'+code+'\n',{mode:0o700})
      assert.equal((await runKiCad(binary,project,'drc',undefined,300)).status,expected)
    }
  })

const cli=process.env.AMP_KICAD_CLI
await test('17.25 native KiCad DRC and ERC load independent copies',{skip:!cli && 'AMP_KICAD_CLI not configured'},async t=>{
  assert.ok(cli)
  const root=fixture(t)
  writeFileSync(join(root,'demo.kicad_sch'),`(kicad_sch (version 20231120) (generator "eeschema")
    (uuid "bf2577cb-f40f-4a01-9b6d-a39afd160a0c") (paper "A4") (lib_symbols)
    (sheet_instances (path "/" (page "1"))))`)
  const project=readPcbProject(root,'demo')
  for (const kind of ['drc','erc'] as const) {
    const result=await runKiCad(cli,project,kind)
    assert.equal(result.status,'completed',JSON.stringify(result))
    assert.ok(result.raw)
    assert.equal(readPcbProject(root,'demo').digest,project.digest)
  }
  assert.equal(readdirSync(root).length,3)
})

import {compareChecks,parseRuleReport,summarizeCheck} from '../src/domains/pcb/rule-report.js'

await test('17.25 matching survives coordinate changes but preserves multiplicity and rejects rule drift',t=>{
  const project=readPcbProject(fixture(t),'demo')
  const item=(x:number)=>({severity:'error',type:'unconnected_items',description:'Disconnected',
    items:[{uuid:'p1',pos:{x,y:1},description:'Pad 1'}]})
  const report={source:'demo.kicad_pcb',kicad_version:'9.0.9',coordinate_units:'mm',
    $schema:'https://schemas.kicad.org/drc.v1.json',included_severities:['error','warning'],
    violations:[],schematic_parity:[],unconnected_items:[item(1),item(1)]}
  const summary=(raw:string)=>summarizeCheck({kind:'drc',raw,exitCode:0,detail:'',status:'completed',projectDigest:project.digest},project)
  const before=summary(JSON.stringify(report))
  const after=summary(JSON.stringify({...report,unconnected_items:[item(5)]}))
  const delta=compareChecks(before,after)
  assert.equal(delta.added.length,0)
  assert.equal(delta.resolved.length,1)
  assert.equal(delta.persistent[0]?.items[0]?.xMm,5)
  assert.throws(()=>compareChecks(before,{...after,rulesDigest:'other'}),/INCOMPATIBLE/)
  assert.throws(()=>summary(JSON.stringify({...report,unconnected_items:null})),/INVALID_REPORT/)
  assert.throws(()=>parseRuleReport('drc',JSON.stringify({...report,included_severities:['warning']})),/INCOMPLETE/)
})
