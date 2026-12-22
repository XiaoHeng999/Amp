import {test} from 'node:test'
import assert from 'node:assert/strict'
import {orderHypothesis} from '../src/tasks/order-hypotheses.js'

const cases=[
  [[["x",3],["y",1]],["x","y"]],
  [[['x',2],['y',0],['x',-1]],['y','x']],
  [[['x',-2],['y',0],['x',1]],['x','y']],
  [[['x',0],['y',0]],['y','x']],
  [[['x',0],['y',0],['x',0]],['x','y']],
] as const
await test('independent evidence identifies value selection and both sort directions',()=>{
  assert.match(orderHypothesis(cases)??'',/last value descending, then by last occurrence index descending/)
  const reversed=cases.map(([input,expected])=>[input,[...expected].reverse()] as const)
  assert.match(orderHypothesis(reversed)??'',/last value ascending, then by last occurrence index ascending/)
  const mirror=cases.map(([input,expected])=>[[...input].reverse(),expected] as const)
  assert.match(orderHypothesis(mirror)??'',/first value descending, then by first occurrence index ascending/)
})
await test('ambiguous, contradictory, malformed and oversized suites yield no rule',()=>{
  assert.equal(orderHypothesis(cases.slice(0,4)),undefined)
  for (const extra of [[cases[0][0],["y","x"]],[cases[0][0],['x','x']],[[['y',Infinity]],['y']],
    [[['x',3]],[]],[Array<unknown>(4097),[]],[null,null]] as const) {
    assert.equal(orderHypothesis([...cases,extra]),undefined)
  }
  assert.equal(orderHypothesis(Array<typeof cases[number]>(257).fill(cases[0])),undefined)
})
