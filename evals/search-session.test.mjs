import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {evidenceSearch} from './evidence-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'
import {pack} from './recovery-dataset.mjs'
import {loadPackage} from './recovery-quality.mjs'
import {openSearch} from './search-session.mjs'

test('interactive grading permits reordered queries but requires actual evidence, including empty results',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-interactive-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const root=join(tmp,'package'),run=join(tmp,'run')
  await runSuite([evidenceSearch],run,42,3)
  pack(run,root)
  for (const group of loadPackage(root).groups) {
    const expected=group.runs[0].oracle.expected
    const submit={op:'call',name:'submit_answer',args:expected.at(-1).observation}
    const blind=openSearch(root,group,'dev',{mode:'full'})
    blind.step(submit)
    assert.equal(blind.score().status,'missing_evidence')
    assert.equal(blind.step(submit).code,'CLOSED')
    for (const wrong of [true,false]) {
      const env=openSearch(root,group,'test')
      assert.equal(env.step(submit).code,'SCHEMA_REQUIRED')
      for (const name of ['find_latest','submit_answer']) env.step({op:'describe',name})
      assert.equal(env.step({op:'call',name:'find_latest',args:{}}).code,'INVALID_ARGUMENT')
      for (const e of expected.slice(0,-1).toReversed()) {
        const msg=env.step({op:'call',name:'find_latest',args:e.args})
        assert.deepEqual(msg.records,e.observation)
      }
      const request=structuredClone(submit)
      if (wrong) request.args.citations.reverse()
      assert.ok(env.step(request).done)
      assert.equal(env.score().status,wrong?'wrong_answer':'passed')
    }
    const limited=openSearch(root,group,'confirm',{limit:1})
    limited.step(null)
    assert.equal(limited.score().status,'budget_exhausted')
  }
})

import {play} from './search-baselines.mjs'
test('fixed policy follows returned links, seeded selection is reproducible',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-policy-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const root=join(tmp,'package'),run=join(tmp,'run')
  await runSuite([evidenceSearch],run,42,3)
  pack(run,root)
  for (const group of loadPackage(root).groups) {
    const env=()=>openSearch(root,group,'confirm')
    const fixed=env()
    assert.equal(play(fixed).length,6)
    assert.equal(fixed.score().status,'passed')
    assert.deepEqual(play(env(),1234),play(env(),1234))
  }
})
