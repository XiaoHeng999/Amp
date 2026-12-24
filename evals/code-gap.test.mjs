import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {repo} from './repo-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'
import {pack} from './recovery-dataset.mjs'
import {generateCode} from './code-gap.mjs'
import {readBatch} from './model-pairs.mjs'

test('code controls preserve revision through rejected patches then restore and retest',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-gap-code-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const run=join(dir,'run'),out=join(dir,'out')
  await runSuite([repo],run,42,3)
  pack(run,join(dir,'dev'))
  const codes=['LINE_MISMATCH','STALE_REVISION','RESTORE_FIRST']
  const patterns=codes.map(code=>({id:code,code,tool:'patch_module',domain:'code',hits:[{}]}))
  const report={version:'amp.gaps.v1',patterns}
  assert.equal((await generateCode(report,dir,out)).retained,3)
  for (const row of readBatch(out,'controls','amp.gap.control.v1')) {
    const [direct,blocked,recovered]=row.trials
    assert.equal(blocked.score.revision,1)
    assert.equal(blocked.score.published,false)
    assert.deepEqual(blocked.history.slice(-3).map(h=>h.response.code),codes)
    assert.equal(recovered.history[row.failedTurn].request.name,'restore_module')
    assert.equal(recovered.score.passedRevision,3)
    assert.equal(recovered.history.at(-1).response.artifactDigest,direct.history.at(-1).response.artifactDigest)
  }
})
