import {test} from 'node:test'
import assert from 'node:assert/strict'
import {replay} from './agent-benchmark.mjs'
const group={entry:{domain:'search',task:{steps:[{tool:'find_latest'},{tool:'write_cited_answer'}]}},
  runs:[{trace:{calls:[{tool:'find_latest',args:{},error:'INVALID_ARGUMENT'},
    {tool:'find_latest',args:{subject:'P',field:'module'}}]}}]}
test('replay measures cached disclosures, validates fault labels and excludes challenge calls',()=>{
  const progress=replay(group,'progressive',true)
  assert.equal(progress.disclosures,1)
  assert.equal(progress.valid,1)
  assert.equal(progress.invalid,1)
  assert.equal(progress.blocked,2)
  assert.ok(progress.totalBytes>progress.initialBytes)
  const full=replay(group,'full',true)
  assert.equal(full.initialBytes,full.totalBytes)
  assert.ok(full.initialBytes>progress.initialBytes)
  const bad=structuredClone(group)
  delete bad.runs[0].trace.calls[0].error
  assert.throws(()=>replay(bad,'full',false))
})
