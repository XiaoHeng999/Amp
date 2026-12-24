import {test} from 'node:test'
import assert from 'node:assert/strict'
import {levels,measure} from './native-difficulty.mjs'

test('count successful replans separately from rejected calls and discovery',()=>{
  const plan={request:{name:'plan_material_edit',op:'call'},response:{ok:true}}
  const reject={request:plan.request,response:{ok:false}}
  const describe={request:{op:'describe',name:'plan_material_edit'},response:{ok:true}}
  const history=[describe,reject,plan]
  assert.deepEqual(measure(history,levels[1]),{turns:3,calls:2,errors:1,replans:0})
  assert.throws(()=>measure(history,levels[2]),/LEVEL_MISMATCH/)
  assert.equal(measure([...history,plan],levels[2]).replans,1)
  assert.equal(measure([plan],levels[0]).errors,0)
  assert.equal(measure([plan,plan,...Array(4).fill(reject)],levels[3]).errors,4)
})
