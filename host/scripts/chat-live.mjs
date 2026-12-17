// Explicit paid check. Run after building Host with node --env-file=.env host/scripts/chat-live.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../dist/src/storage/database.js'
import { writeConversation } from '../dist/src/conversations/commands.js'
import { startAnswer, finishAnswer } from '../dist/src/conversations/stream.js'
import { completionPolicy } from '../dist/src/conversations/completion.js'
import { chatHistory } from '../dist/src/conversations/context.js'
import { chatCall } from '../dist/src/conversations/chat.js'

const root = mkdtempSync(join(tmpdir(),'amp-chat-'))
const db = openDatabase(root)
try {
  const {conversation:c} = writeConversation(db,root,{command:'conversation.create',version:1,requestId:'create',title:'chat'})
  const text = '用一句话说明什么是毛利润。'
  const {accepted:a} = writeConversation(db,root,{command:'turn.submit',version:1,conversationId:c.id,branchId:c.branchId,
    revision:0,expectedHead:null,requestId:'ask',intent:'chat',parts:[{kind:'text',text}]})
  const turn = startAnswer(db,a.turnId)
  const config = {provider:"deepseek",model:"deepseek-flash",credentialRef:"DEEPSEEK_API_KEY",maxTurns:1}
  const result = await chatCall(db,turn,config,chatHistory(db,root,turn,config))
  assert.equal(result.stopReason,'stop')
  const answer = completionPolicy(result)
  assert.ok(answer.text.includes('成本'))
  assert.ok(finishAnswer(db,turn,answer))
  assert.ok(db.prepare("SELECT count(*) AS n FROM conversation_events WHERE kind='message.delta'").get().n>0)
  assert.equal(db.prepare('SELECT run_id FROM model_calls WHERE turn_id=?').get(a.turnId).run_id,null)
  for (const table of ['tasks','actions','artifacts']) assert.equal(db.prepare('SELECT count(*) AS n FROM '+table).get().n,0)
  console.log('PASS: one tool-free DeepSeek answer, no task or file activity')
} finally { db.close(); rmSync(root,{recursive:true,force:true}) }
