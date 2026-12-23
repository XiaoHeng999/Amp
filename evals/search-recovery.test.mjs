import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {search,design,lookup} from './search-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'

test('only exact current records count and ambiguous or empty results stop',()=>{
  const {docs,module,answer}=design(42)
  const record=docs.find(d=>d.id===answer.citations[1])
  assert.equal(lookup(docs,'delay_ms',module).value,answer.delayMs)
  assert.throws(()=>lookup(docs,'delay_ms','missing'),/EMPTY_RESULT/)
  assert.throws(()=>lookup([...docs,record],'delay_ms',module),/AMBIGUOUS_RECORD/)
})
test('second hop uses the first result and cites both records after recovery',async t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-search-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const out=join(root,'run')
  const report=await runSuite([search],out,42,1)
  assert.deepEqual(report.overall,{passed:6,total:6})
  const folder=join(out,'search-42')
  const answer=JSON.parse(readFileSync(join(folder,'transient/answer.json'),'utf8'))
  assert.deepEqual(answer,design(42).answer)
  assert.ok(!existsSync(join(folder,'exhausted/answer.json')))
})
