import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runSuite} from './recovery-suite.mjs'
import {repo} from './repo-recovery.mjs'
import {evidenceSearch} from './evidence-recovery.mjs'
import {pack} from './recovery-dataset.mjs'
import {benchmark} from './agent-session.mjs'

test('one package supports separate Code and Search environments without session state leakage',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-shared-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const run=join(tmp,'run')
  await runSuite([repo,evidenceSearch],run,42,1)
  pack(run,join(tmp,'test'))
  const b=benchmark(tmp,'test')
  assert.equal(b.tasks().length,2)
  assert.throws(()=>benchmark(tmp,'../other'),/UNKNOWN_SPLIT/)
  assert.throws(()=>b.create('missing'),/UNKNOWN_OR_UNSUPPORTED_TASK/)
  const code=b.create('code-42'),search=b.create('search-42')
  code.describeTool('run_tests')
  assert.equal(search.describeTool('run_tests').code,'UNKNOWN_TOOL')
  assert.equal(b.create('code-42').evaluate().disclosures,0)
  assert.ok(!JSON.stringify(code.initial).includes('sourceDigest'))
})

import {playCode} from './code-baselines.mjs'
test('feedback policy recovers from an unsuccessful patch for each defect type',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-policy-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const run=join(tmp,'run')
  await runSuite([repo],run,42,3)
  pack(run,join(tmp,'confirm'))
  const suite=benchmark(tmp,'confirm')
  for (const {id} of suite.tasks()) {
    const direct=suite.create(id,{mode:'full'}),retry=suite.create(id)
    playCode(direct)
    playCode(retry,true)
    assert.equal(retry.evaluate().status,'passed')
    assert.deepEqual(retry.artifact(),direct.artifact())
    assert.deepEqual(retry.trace().filter(r=>r.request.name==='run_tests'&&r.request.op==='call')
      .map(r=>r.response.passed),[false,false,true])
  }
})
