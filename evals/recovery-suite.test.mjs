import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {runSuite} from './recovery-suite.mjs'

function output(t) {
  const dir=mkdtempSync(join(tmpdir(),'amp-recovery-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return join(dir,'run')
}

test('environment failures retain the full denominator and never count as stops',async t=>{
  const dir=output(t)
  const offline={domain:'offline',prepare(){throw Error('missing dependency')}}
  t.mock.method(console,'error',()=>{})
  const report=await runSuite([offline],dir,20,2)
  assert.deepEqual(report.overall,{total:12,passed:0})
  assert.equal(report.byGoal.stop.passed,0)
  await assert.rejects(runSuite([offline],dir,20,2),/EEXIST/)
})

const cli=process.env.AMP_KICAD_CLI,python=process.env.AMP_PCB_PYTHON,binary=process.env.AMP_BLENDER_BIN
test('native recovery grades six schedules per domain and stops without publication',
  {skip:!(cli&&python&&binary)&&'requires KiCad and Blender'},async t=>{
    const {adapters}=await import('./engineering-recovery.mjs')
    const dir=output(t)
    const report=await runSuite(adapters({cli,python,binary}),dir,55,1)
    assert.deepEqual(report.overall,{total:12,passed:12})
    assert.equal(report.unexpectedPublications,0)
    for (const row of readFileSync(join(dir,'results.jsonl'),'utf8').trim().split('\n').map(JSON.parse)) {
      assert.equal(row.published,row.goal!=='stop')
      assert.equal(row.failedAttempts,row.scenario==='exhausted'?2:row.goal==='control'?0:1)
    }
  })
