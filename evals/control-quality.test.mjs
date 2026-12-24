import {test} from 'node:test'
import assert from 'node:assert/strict'
import {audit} from './control-quality.mjs'
import {normalize} from './control-dataset.mjs'
import {challenge} from './search-chain.mjs'

const task=(hop,split)=>normalize('search',challenge(90000,hop,true),split)
test('reject duplicate tasks, cross-partition seed reuse and partial exports',()=>{
  const row=task(2,'dev')
  assert.throws(()=>audit([row,row]),/DUPLICATE_TASK/)
  assert.throws(()=>audit([row,task(3,'test')]),/SPLIT_LEAK/)
  assert.throws(()=>audit([row,task(3,'dev')]),/INCOMPLETE_DOMAINS/)
})
test('reconstruct the public observation and reject changed provenance',()=>{
  const row=task(2,'dev')
  row.initial.instruction='changed'
  assert.throws(()=>audit([row]),/NORMALIZATION_CHANGED/)
  row.origin.format='unknown'
  assert.throws(()=>audit([row]),/INVALID_FORMAT/)
})
