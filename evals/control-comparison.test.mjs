import {test} from 'node:test'
import assert from 'node:assert/strict'
import {counts,paired,contrasts} from './control-comparison.mjs'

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

test('compare shared domains with equal weight despite different corpus sizes',()=>{
  const left={dir:'dev.a.full',group:'dev',strategy:'full',client:'a',errors:0,
    domains:{code:{passed:1,total:1},pcb:{passed:0,total:3},extra:{passed:1,total:1}}}
  const right={...left,dir:'holdout.a.full',group:'holdout',
    domains:{code:{passed:1,total:2},pcb:{passed:1,total:2}}}
  const out=contrasts([left,right,{...right,client:'b'},{...right,strategy:'preview'}])
  assert.equal(out.length,1)
  assert.deepEqual(out[0].domainDelta,{code:-0.5,pcb:0.5})
  assert.equal(out[0].macroDelta,0)
})

test('offline overview escapes model labels and links to per-dataset traces',async()=>{
  const {overview}=await import('./comparison-index.mjs')
  const r={group:'dev',dir:'dev.a.full',model:'<script>bad()</script>',strategy:'full',client:'a',
    passed:1,total:2,domains:{code:{passed:1,total:2}}}
  const html=overview({results:[r],pairs:[],contrasts:[]})
  assert.ok(html.includes('href="./dev.html"'))
  assert.ok(!html.includes('<script>'))
  assert.ok(html.includes('--w:50.0%'))
})
