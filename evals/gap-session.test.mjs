import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {searchCase} from './search-gap.mjs'
import {loadControls,gapVersion} from './gap-session.mjs'
import {writeBatch} from './model-pairs.mjs'
import {runControls,evaluate} from './control-runner.mjs'
import {analyzeRun} from './control-metrics.mjs'

const report={version:'amp.gaps.v1',patterns:[
  {id:'a',domain:'search',tool:'find_similar',code:'TOOL_UNAVAILABLE',fields:[],hits:[{}]},
  {id:'b',domain:'search',tool:'submit_answer',code:'INVALID_ARGUMENT',fields:['citations'],hits:[{}]}
]}
test('gap batches resume after rejection and score remaining evidence only',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-gap-session-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const input=join(dir,'data')
  const rows=await Promise.all(['tool','citation'].map((p,i)=>searchCase(report,95000+i,p)))
  writeBatch(input,'controls',gapVersion,rows)
  for (const policy of ['reference','negative']) {
    const out=join(dir,policy)
    await runControls(input,{},out,policy)
    const {overall}=analyzeRun(input,out)
    assert.equal(overall.passed,policy==='reference'?2:0)
    assert.equal(overall.metrics.evidence.count,3)
  }
  const result=await evaluate(rows[0],{},async({initial})=>{
    assert.deepEqual(initial.history,rows[0].trials[1].history)
    assert.equal(initial.remaining,11)
    assert.equal(initial.trials,undefined)
  })
  assert.equal(result.error,undefined)
  rows[0].trials[1].history[0].response.code='CHANGED'
  const bad=join(dir,'bad')
  writeBatch(bad,'controls',gapVersion,rows)
  assert.throws(()=>loadControls(bad),/PREFIX_CHANGED/)
})
