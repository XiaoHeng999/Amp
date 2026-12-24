import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync,writeFileSync,readFileSync,appendFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {publish,verifyRelease} from './control-release.mjs'

function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'amp-release-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return join(dir,'release')
}

test('failed builds clean up only their own new directory',t=>{
  const out=setup(t)
  assert.throws(()=>publish(out,out,'1.0.0'),/ENOENT/)
  assert.equal(existsSync(out),false)
  writeFileSync(out,'keep')
  assert.throws(()=>publish(out,out,'1.0.0'),/EEXIST/)
  assert.equal(readFileSync(out,'utf8'),'keep')
})

const input=process.env.AMP_CONTROL_DATASET
test('pinned release detects version, file, quality and manifest changes',{skip:!input},t=>{
  const out=setup(t)
  assert.throws(()=>publish(input,out,'01.0.0'),/INVALID_VERSION/)
  const pin=publish(input,out,'1.0.0')
  assert.equal(verifyRelease(out,pin).tag,'1.0.0')
  assert.throws(()=>verifyRelease(out,'bad'),/PIN_MISMATCH/)
  for (const name of ['manifest.json','summary.json','tasks.jsonl','quality.json']) {
    const path=join(out,name),bytes=readFileSync(path)
    appendFileSync(path,' ')
    assert.throws(()=>verifyRelease(out,pin),/PIN_MISMATCH|RELEASE_CHANGED/)
    rmSync(path)
    assert.throws(()=>verifyRelease(out,pin),/UNEXPECTED_FILES/)
    writeFileSync(path,bytes)
  }
  assert.equal(publish(input,setup(t),'1.0.0'),pin)
})

test('runner requires a pin for release directories and records it',{skip:!input},async t=>{
  const {runControls}=await import('./control-runner.mjs')
  const root=setup(t),out=setup(t)
  const pin=publish(input,root,'1.0.0')
  const run=p=>runControls(root,{},out,'reference','search',p)
  await assert.rejects(run(),/RELEASE_PIN_REQUIRED/)
  await assert.rejects(run('invalid'),/PIN_MISMATCH/)
  const summary=await run(pin)
  assert.deepEqual(summary.release,{tag:'1.0.0',pin})
  assert.equal(summary.passed,summary.total)
  await assert.rejects(run(pin),/OUTPUT_EXISTS/)
})
