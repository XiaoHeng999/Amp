import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {code,design} from './code-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'
test('two boundary defects are reproduced, fixed and independently checked',async t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-code-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const out=join(root,'run')
  const report=await runSuite([code],out,42,2)
  assert.deepEqual(report.overall,{passed:12,total:12})
  for (const seed of [42,43]) {
    const folder=join(out,'code-'+seed)
    assert.equal(readFileSync(join(folder,'repair/candidate/limits.py'),'utf8'),design(seed).fixed)
    assert.ok(!existsSync(join(folder,'write_timeout/work')))
  }
})
