import {render} from './episode-report.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runSuite} from './recovery-suite.mjs'
import {repo} from './repo-recovery.mjs'
import {evidenceSearch} from './evidence-recovery.mjs'
import {pack} from './recovery-dataset.mjs'
import {runInteractive} from './interactive-benchmark.mjs'
import {splits} from './agent-prompts.mjs'

test('scripted recovery and custom policy errors share the same denominator',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-interactive-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  for (const [index,split] of splits.entries()) {
    const run=join(tmp,'run-'+split)
    await runSuite([repo,evidenceSearch],run,42+index,1)
    pack(run,join(tmp,split))
  }
  const control=await runInteractive(tmp,join(tmp,'retry'),{recover:true})
  assert.equal(control.overall.passed,6)
  const html=render(join(tmp,'retry'))
  assert.equal(html.match(/恢复后通过/g).length,3)
  assert.equal(html.match(/PATCH_TEST_FAILED/g).length,3)
  const failed=await runInteractive(tmp,join(tmp,'failed'),{policy(api){
    assert.deepEqual(Object.keys(api),['initial','step'])
    throw Error('POLICY_FAILED')
  }})
  assert.equal(failed.overall.total,6)
  assert.equal(failed.overall.passed,0)
  assert.ok(failed.rows.every(row=>row.error==='POLICY_FAILED'))
})
