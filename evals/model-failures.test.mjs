import {test} from 'node:test'
import assert from 'node:assert/strict'
import {extract} from './model-failures.mjs'

const item={turn:1,request:{op:'call',name:'inspect_board'},response:{ok:false,code:'INVALID_ARGUMENT'}}
const row={id:'pcb-1',domain:'pcb',passed:false,history:[item],error:'MODEL_NO_TOOL_CALL',score:{status:'closed'}}
test('retain public failure evidence and distinguish policy conditions',()=>{
  const record=extract(row,{name:'a'})
  assert.equal(record.stop,'no_tool_call')
  assert.equal(record.firstFeedback,1)
  assert.equal(record.events[0].category,'argument')
  assert.notEqual(record.key,extract(row,{name:'b'}).key)
  assert.equal(extract({...row,passed:true},{}),null)
})
test('transport, environment, empty and protocol failures stay out of behavioral data',()=>{
  for (const patch of [{error:'MODEL_HTTP_503'},{error:'MODEL_TIMEOUT'},{history:[]},
    {error:'MODEL_INVALID_CALL'},{history:[{...item,response:{ok:false,code:'SOURCE_CHANGED'}}]}])
    assert.equal(extract({...row,...patch},{}).excluded,true)
})
