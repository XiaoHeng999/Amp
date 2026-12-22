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
