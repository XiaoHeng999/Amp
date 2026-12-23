import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkPair} from './read-pair-gate.mjs'

test('matched questions require opposite presence and unchanged non-target answers',()=>{
  const [a,b]=['found','not_found'].map(primary=>({domain:'pcb',primary,
    tasks:[{family:'absent',instruction:'U99?'},{family:'pads',instruction:'J1?'}],
    oracles:[{expected:primary},{expected:['GND']}]}))
  assert.equal(checkPair([a,b]),null)
  assert.equal(checkPair([a]),'PAIR_SIZE')
  assert.equal(checkPair([a,a]),'SAME_PRIMARY')
  b.oracles[1].expected=['VCC']
  assert.equal(checkPair([a,b]),'UNRELATED_ANSWER_DRIFT')
  b.oracles[0].expected='found'
  assert.equal(checkPair([a,b]),'PRESENCE_LABELS')
  b.tasks[0].instruction='U98?'
  assert.equal(checkPair([a,b]),'PROMPT_DRIFT')
})

import {match} from './read-pair-compare.mjs'
test('comparison preserves seed assignments and rejects origin drift',()=>{
  const a={origin:'a'},b={origin:'b'},c={origin:'c'}
  const groups=match([a],[b],[b,a,b,a])
  assert.deepEqual(groups.get('test'),[b,b])
  assert.deepEqual(groups.get('dev'),[a,a])
  assert.throws(()=>match([a],[b],[a,a,c,c]),/UNMATCHED/)
  assert.throws(()=>match([a],[a],[a,a]),/DUPLICATE/)
})

import {confirmationErrors} from './read-pair-gate.mjs'
test('strict confirmation rejects reused seeds and numeric prompt rewrites',()=>{
  const sample=(id,origin,instruction)=>({
    projects:[{id,origin,primary:id,behavior:id,source_digest:id}],
    tasks:[{domain:'pcb',family:'absent',instruction}]
  })
  const reference=sample('a','seed1','find U99')
  const errors=confirmationErrors(reference,sample('b','seed1','Find U98'))
  assert.deepEqual(errors.map(e=>e.reason),['REFERENCE_OVERLAP','REFERENCE_TEMPLATE'])
  assert.deepEqual(confirmationErrors(reference,sample('c','seed2','locate U99')),[])
})
