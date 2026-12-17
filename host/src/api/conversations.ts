import { stopChat, type ChatWorker } from "../conversations/worker.js"
import type { ModelConfig } from '../config.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { ConversationRequest, ConversationResult } from '../../../contracts/conversation.js'
import { readReceipt, writeConversation } from '../conversations/commands.js'
import { eventsAfter, readSnapshot } from '../conversations/queries.js'
import { listConversations } from '../conversations/store.js'
import { parseConversationRequest } from '../conversations/protocol.js'
import { send } from './http.js'

function dispatch(db:DatabaseSync, workspace:string, input:ConversationRequest, models:ModelConfig[]): ConversationResult {
  switch (input.command) {
    case "turn.stop":
      stopChat(db,workspace,input.conversationId,input.turnId)
      return readSnapshot(db,workspace,input.conversationId,null,100)
    case 'conversation.models': return {kind:'models',models:models.map(({provider,model})=>({provider,model}))}
    case 'turn.submit':
      if (!readReceipt(db,workspace,input.requestId)) {
        if (input.intent!=='chat') throw new Error('INTENT_UNAVAILABLE')
        if (!models.length) throw new Error('MODEL_NOT_CONFIGURED')
      }
      return writeConversation(db,workspace,input)
    case 'conversation.search': {
      const rows = db.prepare(`SELECT m.conversation_id,m.id,substr(p.text,max(1,instr(lower(p.text),lower(?))-24),110) AS excerpt
        FROM conversations c JOIN messages m ON c.id=m.conversation_id JOIN message_parts p ON m.id=p.message_id
        WHERE c.workspace=? AND c.archived_at IS NULL AND p.kind='text' AND instr(lower(p.text),lower(?))>0
        ORDER BY c.last_activity DESC,m.seq DESC LIMIT 50`).all(input.text,workspace,input.text)
      return {kind:'hits',hits:rows.map(r=>({conversationId:String(r.conversation_id),messageId:String(r.id),excerpt:String(r.excerpt)}))}
    }
    case 'conversation.edit': {
      const change = input.change
      const [column,value] = 'title' in change ? ['title',change.title] as const :
        'pinned' in change ? ['pinned',Number(change.pinned)] as const : ['archived_at',change.archived?Date.now():null] as const
      if (!db.prepare('UPDATE conversations SET '+column+'=? WHERE workspace=? AND id=?').run(value,workspace,input.conversationId).changes)
        throw new Error('CONVERSATION_NOT_FOUND')
      return {kind:'list',conversations:listConversations(db,workspace)}
    }
    case 'conversation.list': return {kind:'list',conversations:listConversations(db,workspace,input.archived)}
    case 'conversation.snapshot': return readSnapshot(db,workspace,input.conversationId,input.before,input.limit)
    case 'conversation.events': return eventsAfter(db,workspace,input.conversationId,input.after,input.limit)
    case 'conversation.receipt': return {kind:'receipt',receipt:readReceipt(db,workspace,input.requestId)}
    default: return writeConversation(db,workspace,input)
  }
}

export async function handleConversation(db:DatabaseSync, workspace:string, request:IncomingMessage, response:ServerResponse, models:ModelConfig[],chat?:ChatWorker): Promise<boolean> {
  if (request.method !== 'POST') { send(response,405,{code:'METHOD_NOT_ALLOWED'}); return true }
  let command: ConversationRequest
  try {
    let body = ''
    request.setEncoding('utf8')
    for await (const chunk of request) {
      body += String(chunk)
      if (body.length > 65536) throw new Error('INVALID_REQUEST')
    }
    command = parseConversationRequest(JSON.parse(body))
  } catch { send(response,400,{code:'INVALID_REQUEST'}); return true }
  try {
    const result = dispatch(db,workspace,command,models)
    send(response,200,result)
    if (result.kind==="accepted" && models[0]) chat?.schedule(workspace,result.accepted.conversationId,models[0])
  } catch (error) {
    if (!(error instanceof Error)) throw error
    const code = error.message
    if (code === 'MODEL_NOT_CONFIGURED' || code === 'INTENT_UNAVAILABLE') send(response,422,{code})
    else if (code === 'INVALID_CHOICE' || code === 'QUESTION_OPEN' || code === 'HEAD_CHANGED' || code === 'REQUEST_CONFLICT') send(response,409,{code})
    else if (code === 'TASK_NOT_FOUND' || code === 'CONVERSATION_NOT_FOUND') send(response,404,{code})
    else throw error
  }
  return true
}
