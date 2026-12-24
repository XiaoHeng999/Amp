import {test} from 'node:test'
import assert from 'node:assert/strict'
import {separate} from './gap-holdout.mjs'
import {fingerprint} from './native-duplicates.mjs'

const board=(source,xMm)=>({source,id:source,domain:'pcb',split:'dev',
  trials:[{history:[{request:{name:'inspect_footprint'},response:{matches:[{xMm,yMm:8}]}}]}]})
test('reject renamed boards and within-batch reuse, preserve originals',()=>{
  const old=board('old',6),next=board('new',7)
  assert.throws(()=>separate([board('copy',6)],[old]),/SOURCE_OVERLAP/)
  assert.throws(()=>separate([board('old',9)],[old]),/SOURCE_OVERLAP/)
  assert.throws(()=>separate([next,board('copy',7)],[old]),/SOURCE_OVERLAP/)
  assert.throws(()=>separate([next],[]),/EMPTY_COMPARISON/)
  const [row]=separate([next],[old])
  assert.equal(next.split,'dev')
  assert.equal(row.split,'holdout')
  assert.equal(row.key,fingerprint({id:'new',domain:'pcb',source:'new',split:'holdout'}))
})
