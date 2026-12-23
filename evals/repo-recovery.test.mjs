import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {repo,designRepo} from './repo-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'
import {audit} from './recovery-audit.mjs'
import {pack} from './recovery-dataset.mjs'

test('three distinct Python modules are repaired without changing tests',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-repo-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const dir=join(tmp,'run')
  assert.deepEqual([42,43,44].map(n=>designRepo(n).file),['policy.py','convert.py','config.py'])
  const report=await runSuite([repo],dir,42,3)
  assert.deepEqual(report.overall,{total:18,passed:18})
  assert.equal(pack(dir,join(tmp,'data')).tasks,3)
  writeFileSync(join(dir,'code-43/repair/candidate/tests.json'),'{}')
  assert.equal(audit(dir).passed,17)
})
