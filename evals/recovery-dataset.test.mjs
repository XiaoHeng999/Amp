import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {runSuite} from './recovery-suite.mjs'
import {code} from './code-recovery.mjs'
import {search} from './search-recovery.mjs'
import {pack} from './recovery-dataset.mjs'

test('six schedules share one public task, reject extra files and corrupt evidence',async t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-pack-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const run=join(root,'run'),out=join(root,'out')
  await runSuite([code,search],run,42,1)
  const manifest=pack(run,out)
  assert.equal(manifest.tasks,2)
  assert.equal(manifest.trials,12)
  assert.doesNotMatch(readFileSync(join(out,'public/tasks.jsonl'),'utf8'),/oracle|schedule|transient|TIMEOUT/)
  assert.throws(()=>pack(run,out),/EEXIST/)
  const extra=join(run,'code-42/control/input/answers.json')
  writeFileSync(extra,'{}')
  const bad=join(root,'bad')
  assert.throws(()=>pack(run,bad),/UNEXPECTED_FILE/)
  assert.ok(!existsSync(bad))
  rmSync(extra)
  rmSync(join(run,'search-42/repair/trace.json'))
  assert.throws(()=>pack(run,bad),/FAILED_AUDIT/)
})
