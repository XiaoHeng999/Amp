import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeTask,scenarios,oracle} from './blender-workflow-tasks.mjs'
import {grade} from './workflow-score.mjs'
import {recorder} from './workflow.mjs'

test('ten Blender paths allow reversed reads but require publication checks',async()=>{
  assert.equal(scenarios(42).length,10)
  for (const spec of scenarios(42)) {
    const task=makeTask(spec,'a'.repeat(64))
    const expected=oracle(spec,task)
    const {trace,call}=recorder(task)
    for (const e of [expected[1],expected[0],...expected.slice(2)]) await call(e.id,e.args,()=>e.observation)
    assert.equal(grade(task,trace,expected).status,'passed')
    assert.equal(trace.calls.some(r=>r.id==='reopen'),spec.outcome==='edited')
    trace.calls.splice(-2,1)
    assert.notEqual(grade(task,trace,expected).status,'passed')
  }
})

import {mkdtempSync,rmSync,existsSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const binary=process.env.AMP_BLENDER_BIN
test('native Blender edits, early exits, stale source and repeat proof',
  {skip:!binary&&'set AMP_BLENDER_BIN'},async t=>{
    const {run,verify}=await import('./blender-workflow.mjs')
    const dir=mkdtempSync(join(tmpdir(),'amp-blender-flow-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const out=join(dir,'result')
    const summary=await run(binary,out,47,1)
    assert.equal(summary.overall.passed,10)
    assert.equal(summary.deliveries.passed,6)
    assert.equal(summary.rejections.passed,4)
    for (const spec of scenarios(47)) {
      assert.equal(existsSync(join(out,spec.id,'candidate.blend')),spec.outcome==='edited')
    }
    const get=(id,file)=>JSON.parse(readFileSync(join(out,id+'-47',file+'.json'),'utf8'))
    for (const code of ['B02','B03','B06']) {
      const after=get(code,'after')
      if (code==='B06') after.table[2]+=0.05
      else if (code==='B02') after.protected[0]='changed'
      else after.materials[0].name='changed'
      assert.throws(()=>verify(get(code,'task').edit,get(code,'before'),after))
    }
    await assert.rejects(run(binary,out,47,1),/EEXIST/)
  })
