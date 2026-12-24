import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {repo,designRepo,projectFiles} from './repo-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'
import {pack} from './recovery-dataset.mjs'
import {loadPackage} from './recovery-quality.mjs'
import {openCode,exportCode} from './code-session.mjs'

async function setup(t) {
  const tmp=mkdtempSync(join(tmpdir(),'amp-live-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const root=join(tmp,'data'),run=join(tmp,'run')
  await runSuite([repo],run,42,1)
  pack(run,root)
  const env=openCode(root,loadPackage(root).groups[0],'dev',{mode:'full'})
  const call=(name,args={})=>env.step({op:'call',name,args})
  return {env,tmp,root,call}
}
const file='policy.py',before='    return value, value < CAP',after='    return value, value <= CAP'
test('repair after a failed edit requires real tests on the current revision',async t=>{
  const {env,tmp,call}=await setup(t)
  const patch={file,before,after,revision:0}
  assert.equal(call('patch_module',patch).code,'BASELINE_REQUIRED')
  assert.equal(call('run_tests').passed,false)
  assert.equal(call('patch_module',patch).code,'READ_REQUIRED')
  call('read_project',{files:projectFiles})
  assert.equal(call('patch_module',{...patch,file:'tests.json'}).code,'INVALID_ARGUMENT')
  assert.equal(call('patch_module',{...patch,after:'    return True'}).code,'UNSUPPORTED_PATCH')
  const wrong=after.replace('<=','>')
  assert.equal(call('patch_module',{...patch,after:wrong}).revision,1)
  assert.equal(call('run_tests').passed,false)
  assert.equal(call('patch_module',patch).code,'STALE_REVISION')
  assert.equal(call('patch_module',{...patch,revision:1,before:wrong}).revision,2)
  assert.ok(call('probe_inputs',{values:[-1,20]}).passed)
  assert.equal(call('publish_project',{revision:2}).code,'RETEST_REQUIRED')
  assert.ok(call('run_tests').passed)
  assert.ok(call('publish_project',{revision:2}).done)
  assert.equal(env.evaluate().status,'passed')
  assert.deepEqual(env.artifact(),designRepo(42).fixed)
  const out=join(tmp,'output')
  exportCode(env,out)
  assert.throws(()=>exportCode(env,out),/EEXIST/)
  assert.equal(readFileSync(join(out,file),'utf8'),designRepo(42).fixed[file])
  env.reset()
  assert.equal(env.artifact(),null)
  assert.equal(env.evaluate().revision,0)
})
test('one-file scope, undo and external changes invalidate delivery',async t=>{
  const {root,call,env}=await setup(t)
  call('read_project',{files:projectFiles})
  call('run_tests')
  call('patch_module',{file,before,after,revision:0})
  assert.equal(call('patch_module',{file:'config.py',before:'FACTOR = 4',after:'FACTOR = 6',revision:1}).code,'RESTORE_FIRST')
  assert.equal(call('restore_module',{file,revision:1}).changedFile,null)
  call('patch_module',{file,before,after,revision:2})
  call('run_tests')
  writeFileSync(join(root,'public/code-42/config.py'),'external')
  assert.equal(call('publish_project',{revision:3}).code,'SOURCE_CHANGED')
  assert.equal(env.artifact(),null)
})
