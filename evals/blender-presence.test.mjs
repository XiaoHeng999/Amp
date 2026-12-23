import {test} from 'node:test'
import assert from 'node:assert/strict'
import {answer,wrongAnswer,accepts} from './blender-scoring.mjs'

test('presence requires the requested object and either outcome has a negative control',()=>{
  const hit={status:'found',name:'Marker_A'}
  assert.equal(answer('missing',hit,'Marker_B'),null)
  const found=answer('missing',hit,'Marker_A')
  const absent=answer('missing',{status:'not_found',total:0},'Marker_A')
  assert.deepEqual(found,{status:'found',count:1})
  assert.deepEqual(absent,{status:'not_found',count:0})
  for (const key of [found,absent]) {
    assert.equal(accepts('missing',wrongAnswer('missing',key),key),false)
  }
})
