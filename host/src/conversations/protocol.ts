import { parseSteps } from './plans.js'
import { validPath } from './project.js'
import type { ConversationRequest, Intent, TextPart } from '../../../contracts/conversation.js'

function record(value: unknown): value is Record<string,unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function id(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value)
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function page(value: unknown): value is number { return count(value) && value > 0 && value <= 100 }
function part(value: unknown): value is TextPart {
  return record(value) && value.kind === 'text' && typeof value.text === 'string' && Object.keys(value).length === 2
}
export function intent(value: unknown): value is Intent {
  return value === 'chat' || value === 'analyze' || value === 'plan' || value === 'execute' || value === 'review' || value === 'restore'
}

// Construct in a fixed order so equivalent JSON objects share a request digest.
export function parseConversationRequest(value: unknown): ConversationRequest {
  if (!record(value) || value.version !== 1 || 'role' in value) throw new Error('INVALID_REQUEST')
  const {command,requestId,title,taskId,conversationId,branchId,expectedHead,revision,parts,after,before,limit} = value
  const version = 1
  if(command==='checkpoint.preview'&&id(taskId)&&(branchId===undefined||id(branchId)))
    return {version,command,taskId,...(branchId?{branchId}:{})}
  if(command==='checkpoint.receipt'&&id(value.id)) return {version,command,id:value.id}
  if(command==='checkpoint.apply'&&id(value.id)&&Array.isArray(value.selected)&&value.selected.length<=32&&
    value.selected.every(id)&&Array.isArray(value.deletions)&&value.deletions.every(id))
    return {version,command,id:value.id,selected:value.selected,deletions:value.deletions}
  if(command==='branch.change' && id(requestId) && id(conversationId) && id(branchId) && count(revision)
    && (value.op==='switch'||value.op==='fork') && id(value.target))
    return {version,command,requestId,conversationId,branchId,revision,op:value.op,target:value.target}
  if(command==='queue.change' && id(conversationId) && id(value.turnId) && count(revision)) {
    const {op,text}=value
    const base={version,command,conversationId,turnId:value.turnId,revision} as const
    if(op==='edit' && typeof text==='string' && text.trim() && text.length<=10000) return {...base,op,text}
    if(op==='pause'||op==='resume'||op==='withdraw'||op==='up'||op==='down'||op==='confirm') return {...base,op}
    throw new Error('INVALID_REQUEST')
  }
  if(command==='work.preview' && id(taskId) && id(branchId) && id(value.candidateId) && count(value.draftVersion) && value.draftVersion>0)
    return {version,command,taskId,branchId,candidateId:value.candidateId,draftVersion:value.draftVersion}
  if(command==='work.schedule' && id(taskId) && typeof value.enable==='boolean') return {version,command,taskId,enable:value.enable}
  if(command==='work.guide' && id(requestId) && id(taskId) && typeof value.text==='string' && value.text.trim() && value.text.length<=2000)
    return {version,command,taskId,requestId,text:value.text}
  if(command==='conversation.work' && id(conversationId)) return {version,command,conversationId}
  if (command==='project.browse' && (value.folder==='' || validPath(value.folder))) return {version,command,folder:value.folder}
  if ((command==='turn.stop'||command==='turn.cancel') && id(conversationId) && id(value.turnId)) return {version,command,conversationId,turnId:value.turnId}
  if (command==='conversation.list') return {version,command,...(value.archived===true?{archived:true}:{})}
  if (command==='conversation.search' && typeof value.text==='string' && value.text.trim() && value.text.length<=200)
    return {version,command,text:value.text.trim()}
  if (command==='conversation.edit' && id(conversationId) && record(value.change)) {
    const {title,pinned,archived} = value.change
    if (typeof title==='string' && title.trim() && title.length<=200) return {version,command,conversationId,change:{title:title.trim()}}
    if (typeof pinned==='boolean') return {version,command,conversationId,change:{pinned}}
    if (typeof archived==='boolean') return {version,command,conversationId,change:{archived}}
  }
  if (command === 'conversation.models') return {version,command}
  if (command === 'conversation.events' && id(conversationId) && count(after) && page(limit)) return {version,command,conversationId,after,limit}
  if (command === 'conversation.snapshot' && id(conversationId) && (before === null || count(before)) && page(limit)) return {version,command,conversationId,before,limit}
  if (!id(requestId)) throw new Error('INVALID_REQUEST')
  if (command === 'conversation.receipt') return {version,command,requestId}
  if (command === 'conversation.create' && typeof title === 'string' && title.trim() && title.length <= 200) return {version,command,requestId,title:title.trim()}
  if (command === 'conversation.continue' && id(taskId)) return {version,command,requestId,taskId}
  if (command === 'turn.submit' && id(conversationId) && id(branchId) && (expectedHead === null || id(expectedHead))
    && count(revision) && intent(value.intent) && Array.isArray(parts) && parts.length <= 64 && parts.every(part)) {
    const {artifactIds,replyTo,sources} = value
    let history
    if(value.history!==undefined) {
      if(!record(value.history)||!id(value.history.messageId)||(value.history.op!=='edit'&&value.history.op!=='regenerate'&&value.history.op!=='retry'&&value.history.op!=='continue')||
        (value.intent!=='chat'&&value.history.op!=='retry'&&value.history.op!=='regenerate')||artifactIds||replyTo||sources||value.taskQuestion||value.steps||value.launch) throw new Error('INVALID_REQUEST')
      history={op:value.history.op,messageId:value.history.messageId} as const
    }
    if (sources!==undefined && (!Array.isArray(sources) || sources.length>6 || !sources.every(validPath)
      || new Set(sources).size!==sources.length || !['analyze','review','plan'].includes(value.intent))) throw new Error('INVALID_REQUEST')
    if (history?.op!=='retry' && history?.op!=='regenerate' && (value.intent==='analyze'||value.intent==='review') && (!sources || !sources.length)) throw new Error('INVALID_REQUEST')
    if (artifactIds!==undefined && (!Array.isArray(artifactIds) || !artifactIds.every(id) || artifactIds.length>32 ||
      artifactIds.length<1 || new Set(artifactIds).size!==artifactIds.length)) throw new Error('INVALID_REQUEST')
    if (replyTo!==undefined && (artifactIds || !record(replyTo) || !id(replyTo.questionId) || !id(replyTo.artifactId))) throw new Error('INVALID_REQUEST')
    if (value.steps!==undefined && (value.intent!=='plan'||replyTo||artifactIds)) throw new Error('INVALID_PLAN')
    let launch
    const taskQuestion=value.taskQuestion
    if(taskQuestion!==undefined) {
      if(!id(taskQuestion) || value.intent!=='execute' || value.launch || sources || artifactIds || replyTo) throw new Error('INVALID_REQUEST')
    } else if (value.intent==='execute') {
      if (!record(value.launch) || !id(value.launch.planId) || sources || artifactIds || replyTo) throw new Error('INVALID_PLAN')
      const positions:unknown=value.launch.positions
      if (!Array.isArray(positions) || !positions.length || positions.length>8 || !positions.every(count) || new Set(positions).size!==positions.length) throw new Error('INVALID_PLAN')
      launch={planId:value.launch.planId,positions:positions.slice().sort((a,b)=>a-b)}
    } else if (value.launch!==undefined) throw new Error('INVALID_PLAN')
    const steps=value.steps===undefined?undefined:parseSteps(value.steps)
    const body = parts.map(p => p.text).join('')
    if (body.trim() && body.length <= 10000) return {version,command,requestId,conversationId,branchId,expectedHead,revision,intent:value.intent,
      ...(history?{history}:{}),
      ...(taskQuestion?{taskQuestion}:{}),
      ...(launch?{launch}:{}),
      ...(steps?{steps}:{}),
      ...(sources ? {sources} : {}),
      ...(artifactIds ? {artifactIds} : {}),
      ...(replyTo ? {replyTo:{questionId:String(replyTo.questionId),artifactId:String(replyTo.artifactId)}} : {}),
      parts:parts.map(p => ({kind:'text',text:p.text}))}
  }
  throw new Error('INVALID_REQUEST')
}
