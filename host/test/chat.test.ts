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

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { writeConversation } from '../src/conversations/commands.js'
import { beginCall, endCall } from '../src/conversations/meter.js'
import type { TestContext } from 'node:test'

const config = {provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:2} as const
function setup(t:TestContext) {
  const w = mkdtempSync(join(tmpdir(),'amp-chat-'))
  const db = openDatabase(w)
  t.after(()=>{db.close();rmSync(w,{recursive:true,force:true})})
  const created = writeConversation(db,w,{version:1,command:'conversation.create',requestId:'c',title:'chat'})
  assert.ok(created.kind==='created')
  const c = created.conversation
  const r = writeConversation(db,w,{version:1,command:'turn.submit',conversationId:c.id,branchId:c.branchId,revision:0,
    expectedHead:null,requestId:'q',intent:'chat',parts:[{kind:'text',text:'第一条'}]})
  assert.ok(r.kind==='accepted')
  return {db,w,c,...r.accepted}
}

await test('15.B03 retry budget and per-provider usage survive failures',t=>{
  const {db,turnId} = setup(t)
  endCall(db,beginCall(db,turnId,config))
  const id = beginCall(db,turnId,{...config,model:'second'})
  endCall(db,id,{stopReason:'stop',usage:{input:4,cacheRead:1,cacheWrite:0,output:3,totalTokens:8,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}})
  endCall(db,id)
  assert.throws(()=>beginCall(db,turnId,config),/BUDGET_EXHAUSTED/)
  assert.deepEqual(db.prepare('SELECT * FROM model_calls ORDER BY attempt').all().map(r=>[r.model,r.stop_reason,r.input_tokens,r.output_tokens]),
    [['deepseek-flash','error',null,null],['second','stop',5,3]])
})
