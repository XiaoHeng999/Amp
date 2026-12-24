import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,cpSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {repo} from './repo-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'
import {pack} from './recovery-dataset.mjs'
import {collectCode} from './code-controls.mjs'
import {readBatch} from './model-pairs.mjs'
import {resumeCode} from './code-control-session.mjs'

test('failed patch prefix branches to blocked publication or verified repair',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-controls-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  for (const [i,split] of ['dev','test','confirm'].entries()) {
    const run=join(dir,'run'+i)
    await runSuite([repo],run,42+i,1)
    pack(run,join(dir,split))
  }
  const out=join(dir,'out')
  assert.equal(collectCode(dir,out).trials,9)
  for (const row of readBatch(out,'controls','amp.code.control.v1')) {
    const [direct,blocked,repaired]=row.trials
    const env=resumeCode(dir,row)
    assert.equal(env.initial.remaining,20)
    assert.equal(env.initial.history.length,4)
    assert.equal(env.initial.history.at(-1).response.passed,false)
    for (const {request,response} of repaired.history.slice(row.failedTurn))
      assert.deepEqual(env.step(request),response)
    assert.equal(env.score().status,'passed')
    const changed=structuredClone(row)
    changed.trials[1].history[0].response.passed=true
    assert.throws(()=>resumeCode(dir,changed),/PREFIX_CHANGED/)
    assert.deepEqual(blocked.history.slice(0,-1),repaired.history.slice(0,row.failedTurn))
    assert.equal(blocked.score.published,false)
    assert.equal(blocked.stop,'RETEST_REQUIRED')
    assert.equal(repaired.history[row.failedTurn].request.name,'restore_module')
    assert.equal(repaired.history.at(-1).response.artifactDigest,direct.history.at(-1).response.artifactDigest)
  }
  rmSync(join(dir,'test'),{recursive:true})
  cpSync(join(dir,'dev'),join(dir,'test'),{recursive:true})
  assert.throws(()=>collectCode(dir,join(dir,'duplicate')),/DUPLICATE_PROJECT/)
})
