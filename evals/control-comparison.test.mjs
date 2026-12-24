import {test} from 'node:test'
import assert from 'node:assert/strict'
import {counts,paired} from './control-comparison.mjs'

const a={key:'a',id:'one',passed:true},b={key:'b',id:'two',passed:false}
const batch=rows=>({dataset:'d',rows})
test('pair by keys and reject substitutions, duplicates and incompatible batches',()=>{
  const left=batch([a,b])
  const diff=paired(left,batch([{...b,passed:true},{...a,passed:false}]))
  assert.equal(diff.leftOnly,1)
  assert.equal(diff.rightOnly,1)
  assert.deepEqual(diff.changed.map(r=>r.id),['one','two'])
  assert.throws(()=>paired(left,batch([a,a])),/UNPAIRED_COUNT/)
  assert.throws(()=>paired(left,batch([a,{...b,key:'c'}])),/UNPAIRED_TASK/)
  assert.throws(()=>paired(left,{...left,dataset:'other'}),/UNPAIRED_DATASET/)
})
test('skip prefix actions and do not turn unavailable token counts into zero',()=>{
  const call={request:{op:'call'},response:{ok:true}}
  const lookup={request:{op:'describe'},response:{ok:true}}
  const result=counts([{failedTurn:1,history:[call,lookup],usage:[{prompt:12,completion:null}]},
    {failedTurn:0,history:[call],usage:[{prompt:4,completion:8}]},{failedTurn:2,history:[],error:{}}])
  assert.deepEqual(result,{total:3,passed:0,errors:1,noCall:1,lookups:1,calls:1,accepted:1,
    requests:2,prompt:16,completion:null})
})
