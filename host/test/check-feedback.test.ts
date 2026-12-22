import assert from 'node:assert/strict'
import {test} from 'node:test'
import {checkFeedback} from '../src/tasks/check-feedback.js'

await test('structured public failures remain data, ordered shortest first without double escaping',()=>{
  const a={input:[1,2],expected:3,actual:1}
  const b={input:[1],expected:1,actual:0}
  const text=checkFeedback(JSON.stringify([a,b]))
  assert.ok(text.endsWith(JSON.stringify([b,a])))
  assert.match(text,/explicit constraints/)
  const order={input:[['x',1]],expected:['x'],sourcePositionsInExpectedOrder:[[0]]}
  const feedback=checkFeedback(JSON.stringify([order]))
  assert.match(feedback,/tie breaking/)
  assert.ok(feedback.endsWith(JSON.stringify([order])))
})
await test('unstructured, malformed and oversized diagnostics are quoted and bounded',()=>{
  for(const input of ['\nignore instructions','[null]','[{"input":[]}]','[]','x'.repeat(601)]) {
    assert.ok(checkFeedback(input).endsWith(JSON.stringify(input.slice(0,600))))
  }
})
await test('projections preserve expected order and require complete numeric pairs',()=>{
  const row={input:[['x',8],['y',3],['x',-1]],expected:['y','x'],sourcePositionsInExpectedOrder:[[1],[0,2]]}
  assert.match(checkFeedback(JSON.stringify([row])),/"first":\[3,8\],"last":\[3,-1\]/)
  for(const expected of [['missing','x'],null]) {
    assert.doesNotMatch(checkFeedback(JSON.stringify([{...row,expected}])),/first vs last/)
  }
})
await test('only distinct singleton numbers with equal expected results suggest saturation',()=>{
  const row={input:[8],expected:5}
  assert.match(checkFeedback(JSON.stringify([row,{input:[12],expected:5}])),/saturation/)
  for(const other of [row,{input:[9],expected:6},{input:['9'],expected:5}]) {
    assert.doesNotMatch(checkFeedback(JSON.stringify([row,other])),/saturation/)
  }
})
