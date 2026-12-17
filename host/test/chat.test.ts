import assert from 'node:assert/strict'
import { test } from 'node:test'
import { completionPolicy } from '../src/conversations/completion.js'

await test('15.B02 only complete, tool-free final answers can succeed',()=>{
  const content = [{type:'text',text:'答复'} as const]
  assert.equal(completionPolicy({stopReason:'stop',content}).outcome,'answered')
  for (const stopReason of ['error','toolUse','length','aborted','pending','deferred'] as const) {
    assert.notEqual(completionPolicy({stopReason,content}).status,'done')
  }
  assert.equal(completionPolicy({stopReason:'stop',content:[{type:'text',text:'  '}]}).outcome,'EMPTY_RESPONSE')
  assert.equal(completionPolicy({stopReason:'stop',content:[...content,{type:'toolCall',name:'write',id:'x',arguments:{}}]}).status,'failed')
})
