import {test} from 'node:test'
import assert from 'node:assert/strict'
import {diagnose} from './model-diagnostics.mjs'

test('separate provider failures from model stopping and repeated rejected calls',()=>{
  const entry={request:{op:'call',name:'bad',args:{}},response:{ok:false}}
  const row={score:{status:'closed'},history:[entry,structuredClone(entry)]}
  for (const [error,stop] of [['MODEL_NO_TOOL_CALL','no_tool_call'],['MODEL_HTTP_503','transport_error'],
    ['MODEL_TIMEOUT','transport_error'],['MODEL_TRUNCATED','protocol_error']]) {
    const r=diagnose({...row,error})
    assert.equal(r.stop,stop)
    assert.equal(r.repeated,1)
    assert.equal(r.rejected,2)
  }
})
