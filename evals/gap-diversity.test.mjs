import {test} from 'node:test'
import assert from 'node:assert/strict'
import {diversity,family} from './gap-diversity.mjs'

function fixture(id,source,state) {
  const item={request:{name:'submit_answer',args:{state,delayMs:42}},response:{ok:true}}
  return {id,source,domain:'search',initial:{instruction:'query',limit:12},
    trials:[{history:[item]},null,{history:[{...item,response:{ok:false,code:'INVALID_ARGUMENT'}},item]}]}
}
test('report exact and source overlap separately from structural grouping',()=>{
  const a=fixture('a','one','resolved'),b=fixture('b','two','resolved'),c=fixture('c','three','conflict')
  const baseline=[{...a,split:'dev'},{...b,initial:{instruction:'other'},split:'test'}]
  const report=diversity([b,c,a],baseline)
  assert.equal(report.overall.reusedSource,2)
  assert.equal(report.overall.sameInput,1)
  assert.equal(report.overall.families,2)
  assert.deepEqual(report.representatives,['a','c'])
  assert.deepEqual(report.cases[0].sourceSplits,['test'])
  assert.deepEqual(report.overall.extraTurns,{1:3})
  assert.deepEqual(report.overall.remaining,{10:3})
})
test('different rejection codes or file targets require different families',()=>{
  const a=fixture('a','one','resolved'),b=structuredClone(a)
  b.trials[2].history[0].response.code='WRONG_TARGET'
  assert.notEqual(family(a),family(b))
  b.trials[2].history[0].response.code='INVALID_ARGUMENT'
  b.trials[2].history[0].request.args.file='convert.py'
  assert.notEqual(family(a),family(b))
})
test('do not collapse opposing moves or split identical goals on float noise',()=>{
  const scene=x=>{
    const row=fixture('s','one','resolved')
    row.domain='blender'
    row.trials[0].history=[{request:{name:'plan_spatial_edit',args:{meters:[x,0,0]}}}]
    return row
  }
  assert.equal(family(scene(0.06000001)),family(scene(0.05999999)))
  assert.notEqual(family(scene(-0.06)),family(scene(0.06)))
})
