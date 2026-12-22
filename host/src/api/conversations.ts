import {preview,applyRestore,results} from '../restore/batch.js'
import {scheduleWork} from '../conversations/schedule.js'
import {guide} from '../conversations/guidance.js'
import { changeQueue } from '../conversations/queue.js'
import { modelQuestion,resumeModel } from '../tasks/answer-model.js'
import { workItems,workPreview } from '../conversations/work.js'
import { browse } from '../conversations/project.js'
import { workspaceAllowed } from './http.js'
import { realpathSync } from 'node:fs'
import { stopChat, type ChatWorker } from "../conversations/worker.js"
import type { ModelConfig } from '../config.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { ConversationRequest, ConversationResult } from '../../../contracts/conversation.js'
import { readReceipt, writeConversation } from '../conversations/commands.js'
import { eventsAfter, readSnapshot } from '../conversations/queries.js'
import { listConversations } from '../conversations/store.js'
import { parseConversationRequest } from '../conversations/protocol.js'
import { send,taskHeader } from './http.js'

function dispatch(db:DatabaseSync, workspace:string, input:Exclude<ConversationRequest,{command:'project.browse'|'work.preview'|'work.schedule'|'checkpoint.preview'|'checkpoint.apply'|'checkpoint.receipt'}>, models:ModelConfig[]): ConversationResult {
  switch (input.command) {
    case 'work.guide': return {kind:'work',items:workItems(db,workspace,guide(db,workspace,input.taskId,input.text,input.requestId))}
    case 'conversation.work': return {kind:'work',items:workItems(db,workspace,input.conversationId)}
    case 'queue.change':
      changeQueue(db,workspace,input)
      return readSnapshot(db,workspace,input.conversationId,null,100)
    case 'turn.cancel':
    case "turn.stop":
      stopChat(db,workspace,input.conversationId,input.turnId)
      return readSnapshot(db,workspace,input.conversationId,null,100)
    case 'conversation.models': return {kind:'models',models:models.map(({provider,model})=>({provider,model}))}
    case 'turn.submit':
      if (!readReceipt(db,workspace,input.requestId)) {
        if (!['chat','analyze','plan','review','execute'].includes(input.intent)) throw new Error('INTENT_UNAVAILABLE')
        if (!models.length && !input.taskQuestion) throw new Error('MODEL_NOT_CONFIGURED')
      }
      return writeConversation(db,workspace,input)
    case 'conversation.search': {
      const rows = db.prepare(`SELECT m.conversation_id,m.id,t.branch_id,substr(p.text,max(1,instr(lower(p.text),lower(?))-24),110) AS excerpt
        FROM conversations c JOIN messages m ON c.id=m.conversation_id JOIN turns t ON m.turn_id=t.id JOIN message_parts p ON m.id=p.message_id
        WHERE c.workspace=? AND c.archived_at IS NULL AND NOT EXISTS
          (SELECT 1 FROM turns WHERE id=m.turn_id AND outcome='WITHDRAWN') AND p.kind='text' AND instr(lower(p.text),lower(?))>0
        ORDER BY c.last_activity DESC,m.seq DESC LIMIT 50`).all(input.text,workspace,input.text)
      return {kind:'hits',hits:rows.map(r=>({conversationId:String(r.conversation_id),messageId:String(r.id),branchId:String(r.branch_id),excerpt:String(r.excerpt)}))}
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

export async function handleConversation(db:DatabaseSync, workspace:string, request:IncomingMessage, response:ServerResponse, models:ModelConfig[],chat?:ChatWorker,root?:string): Promise<boolean> {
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
    if (command.command==='project.browse' || (command.command==='turn.submit' && command.intent!=='chat')) {
      if (!workspaceAllowed(workspace,root) || realpathSync(workspace)!==workspace) {
        send(response,403,{code:'WORKSPACE_NOT_ALLOWED'});return true
      }
      if (command.command==='project.browse') {
        try {send(response,200,{kind:'files',items:await browse(workspace,command.folder)})}
        catch {send(response,400,{code:'INVALID_FOLDER'})}
        return true
      }
    }
    const actor=taskHeader(request,'x-amp-user')
    if(command.command==='work.preview'||command.command==='checkpoint.preview'||command.command==='checkpoint.apply'||command.command==='checkpoint.receipt') {
      if(!actor||!workspaceAllowed(workspace,root)||realpathSync(workspace)!==workspace) {
        send(response,403,{code:'WORKSPACE_NOT_ALLOWED'});return true
      }
      if(command.command==='work.preview') send(response,200,workPreview(db,workspace,command.taskId,command.branchId,command.candidateId,command.draftVersion))
      else if(command.command==='checkpoint.preview') send(response,200,{kind:'checkpoints',...preview(db,workspace,actor,command.taskId,command.branchId)})
      else send(response,200,{kind:'restored',items:command.command==='checkpoint.apply'?
        applyRestore(db,workspace,actor,command.id,command.selected,command.deletions):results(db,workspace,actor,command.id)})
      return true
    }
    if(command.command==='work.schedule') {
      if(!actor || !models[0] || !workspaceAllowed(workspace,root)) {send(response,403,{code:'WORKSPACE_NOT_ALLOWED'});return true}
      const id=scheduleWork(db,workspace,command.taskId,actor,command.enable)
      send(response,200,{kind:'work',items:workItems(db,workspace,id)})
      return true
    }
    const resume=command.command==='turn.submit' && command.taskQuestion && modelQuestion(db,workspace,command.taskQuestion)
    if (resume && (!models[0] || !actor)) {send(response,422,{code:'MODEL_NOT_CONFIGURED'});return true}
    const result = dispatch(db,workspace,command,models)
    send(response,200,result)
    if (command.command==='queue.change' && models[0]) chat?.schedule(workspace,command.conversationId,models[0])
    if (result.kind==='accepted' && resume && actor && models[0]) {
      await resumeModel(db,workspace,'turn:'+result.accepted.turnId,models[0],actor)
      return true
    }
    if (result.kind==="accepted"  && models[0]) chat?.schedule(workspace,result.accepted.conversationId,models[0])
  } catch (error) {
    if (!(error instanceof Error)) throw error
    const code = error.message
    if (code==='INVALID_PLAN' || code==='INVALID_TARGET') send(response,422,{code})
    else if (code === 'MODEL_NOT_CONFIGURED' || code === 'INTENT_UNAVAILABLE') send(response,422,{code})
    else if (code === 'STALE_CANDIDATE' || code === 'INVALID_PATCH_SNAPSHOT' || code === 'QUESTION_NOT_OPEN' || code === 'INVALID_CHOICE' || code === 'QUESTION_OPEN' || code === 'HEAD_CHANGED' || code === 'REQUEST_CONFLICT') send(response,409,{code})
    else if (code === 'TASK_NOT_FOUND' || code === 'CONVERSATION_NOT_FOUND') send(response,404,{code})
    else throw error
  }
  return true
}
