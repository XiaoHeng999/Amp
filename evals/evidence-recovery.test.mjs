import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {evidenceSearch,designEvidence,latest,conclude} from './evidence-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'
import {audit} from './recovery-audit.mjs'
import {pack} from './recovery-dataset.mjs'

test('newest active evidence wins and equal-version disagreements require abstention',()=>{
  for (const seed of [42,43,44]) {
    const {docs,series,answer}=designEvidence(seed)
    const records=latest(docs.toReversed(),series,'delay_ms')
    assert.equal(docs.length,9)
    assert.deepEqual(conclude(answer.citations.slice(0,2),records),answer)
    assert.equal(answer.delayMs===null,seed!==42)
  }
})
test('third-hop recovery preserves citations and rejects a fabricated value',async t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-evidence-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const run=join(root,'run')
  assert.equal((await runSuite([evidenceSearch],run,42,3)).overall.passed,18)
  assert.equal(pack(run,join(root,'data')).tasks,3)
  const file=join(run,'search-43/transient/answer.json')
  const row=JSON.parse(readFileSync(file,'utf8'))
  assert.equal(row.state,'conflict')
  writeFileSync(file,JSON.stringify({...row,delayMs:42}))
  assert.equal(audit(run).passed,17)
})
