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

import {loadPackage,quality} from './recovery-quality.mjs'
test('package verification detects changed input and private traces after export',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-verify-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const root=join(tmp,'data'),run=join(tmp,'run')
  await runSuite([search],run,42,1)
  pack(run,root)
  const {groups}=loadPackage(root)
  assert.deepEqual(quality(groups).levels,{short:1})
  const file=join(root,'public/search-42',Object.keys(groups[0].entry.files)[0])
  const bytes=readFileSync(file)
  writeFileSync(file,'{}')
  assert.throws(()=>loadPackage(root),/SOURCE_CHANGED/)
  writeFileSync(file,bytes)
  writeFileSync(join(root,'private/trials.jsonl'),'')
  assert.throws(()=>loadPackage(root),/DATASET_CHANGED/)
})

import {stage} from './recovery-trial.mjs'
test('single-task staging excludes seed IDs, reference paths and fault metadata',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-stage-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const root=join(tmp,'data'),run=join(tmp,'run'),out=join(tmp,'agent')
  await runSuite([search],run,42,1)
  pack(run,root)
  const request=stage(root,'search-42',out)
  assert.deepEqual(Object.keys(request),['instruction','files','allowedTools'])
  assert.equal(request.files.length,7)
  assert.doesNotMatch(JSON.stringify(request),/search-42|oracle|steps|schedule|TIMEOUT/)
  assert.throws(()=>stage(root,'search-42',out),/EEXIST/)
  assert.throws(()=>stage(root,'../private',out),/UNKNOWN_TASK/)
})
