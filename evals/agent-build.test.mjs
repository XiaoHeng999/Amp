import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkCoverage,validatePairs} from './agent-build.mjs'

const source={instruction:'find',domain:'search',split:'test',primary:'docs',goal:'goal'}
const catalog=new Map([['query',source]])
const direct={id:'query',domain:'search',split:'test',initial:{instruction:'find'},
  policy:'scripted-direct',passed:true,decision:'answered',history:[]}
const retry={...direct,policy:'scripted-recovery'}
test('a build requires every expected task and all reference runs to pass',()=>{
  checkCoverage([direct],catalog)
  for (const bad of [[],[direct,direct],[{...direct,id:'other'}]]) {
    assert.throws(()=>checkCoverage(bad,catalog),/INCOMPLETE_CATALOG/)
  }
  assert.throws(()=>checkCoverage([{...direct,passed:false}],catalog),/BASELINE_FAILED/)
})
test('gate on divergent decisions, missing policies and cross-split reuse',()=>{
  assert.equal(validatePairs([direct,retry],catalog).overall.controls,1)
  assert.throws(()=>validatePairs([direct],catalog),/UNPAIRED/)
  assert.throws(()=>validatePairs([direct,{...retry,decision:'failed'}],catalog),/PAIR_GATE_FAILED/)
  const other={...source,split:'dev'}
  const items=new Map([...catalog,['query2',other]])
  const extra=[direct,retry].map(r=>({...r,id:'query2',split:'dev'}))
  assert.throws(()=>validatePairs([direct,retry,...extra],items),/OVERLAP_GATE_FAILED/)
})
