import {branches,deliveries,lineage} from './branches.js'
import { storedPlan } from './plans.js'
import { evidence } from './project.js'
import { options } from './references.js'
import type { DatabaseSync } from 'node:sqlite'
import type { ConversationEvent, ConversationResult, Message, Turn } from '../../../contracts/conversation.js'
import { getConversation, transaction } from './store.js'
import { intent } from './protocol.js'

type Snapshot = Extract<ConversationResult,{kind:'snapshot'}>
type Events = Extract<ConversationResult,{kind:'events'}>

export function readSnapshot(db:DatabaseSync, workspace:string, id:string, before:number|null, limit:number): Snapshot {
  return transaction(db,() => {
    const conversation = getConversation(db,workspace,id)
    const cursor = Number(db.prepare('SELECT max(seq) AS n FROM conversation_events WHERE conversation_id=?').get(id)?.n)
    const rows = db.prepare(lineage+` SELECT m.id,m.seq,o.origin_id,m.parent_id,m.turn_id,m.role,m.state,m.call_id,t.branch_id,t.intent,t.status,t.outcome FROM messages m JOIN path ON path.id=m.id LEFT JOIN message_origins o ON m.id=o.message_id
      JOIN turns t ON t.id=m.turn_id WHERE m.conversation_id=? AND m.seq<? ORDER BY m.seq DESC LIMIT ?`)
      .all(conversation.branchId,id,id,before ?? Number.MAX_SAFE_INTEGER,limit+1)
    const messages: Message[] = []
    const turns = new Map<string,Turn>()
    const parts = db.prepare('SELECT kind,text FROM message_parts WHERE message_id=? ORDER BY position')
    for (const r of rows.slice(0,limit).reverse()) {
      const turnId = String(r.turn_id)
      if (!intent(r.intent) || (r.status !== 'queued' && r.status !== 'running' && r.status !== 'done' && r.status !== 'failed' &&
        r.status !== 'interrupted' && r.status !== 'cancelled' && r.status !== 'waiting_for_user') ||
        (r.role !== 'user' && r.role !== 'assistant') || (r.state !== 'partial' && r.state !== 'streaming' && r.state !== 'final')) throw new Error('INVALID_STORED_MESSAGE')
      const plan=r.branch_id===conversation.branchId&&r.outcome==='plan_saved'?storedPlan(db,turnId):undefined
      const q=r.status==='queued'?db.prepare('SELECT hold,movable FROM turn_queue WHERE turn_id=?').get(turnId):undefined
      turns.set(turnId,{id:turnId,...(r.branch_id!==conversation.branchId?{inherited:true}:{}),...(q?{queue:{hold:String(q.hold??''),movable:!!q.movable}}:{}),...(plan?{plan}:{}),...(r.intent!=='chat'?{sources:evidence(db,turnId)}:{}),...(r.branch_id===conversation.branchId&&r.status==='waiting_for_user'?{question:{id:turnId,options:options(db,turnId)}}:{}),intent:r.intent,status:r.status,outcome:r.outcome===null?null:String(r.outcome)})
      const candidates=r.role==='assistant'&&r.intent==='chat'?db.prepare(`SELECT m.id,t.branch_id,
        (SELECT sum(input_tokens+output_tokens) FROM model_calls WHERE turn_id=t.id) tokens
        FROM messages m JOIN turns t ON m.turn_id=t.id WHERE m.parent_id=? AND m.role='assistant'
        AND m.conversation_id=? AND t.outcome IS NOT 'WITHDRAWN' ORDER BY m.seq`).all(String(r.parent_id),id)
        .map(item=>({id:String(item.id),branchId:String(item.branch_id),tokens:item.tokens===null?null:Number(item.tokens)})):undefined
      messages.push({id:String(r.id),...(candidates?{candidates}:{}),...(r.origin_id?{originId:String(r.origin_id)}:{}),turnId,parentId:r.parent_id === null ? null : String(r.parent_id),role:r.role,state:r.state,callId:r.call_id===null?null:String(r.call_id),seq:Number(r.seq),
        parts:parts.all(String(r.id)).map(p => p.kind === 'text' ? {kind:'text',text:String(p.text)} : {kind:'unsupported',originalKind:String(p.kind)})})
    }
    return {kind:'snapshot',branches:branches(db,id),deliveries:deliveries(db,conversation,workspace),conversation,cursor,turns:[...turns.values()],messages,hasMore:rows.length>limit}
  },true)
}

export function eventsAfter(db:DatabaseSync, workspace:string, id:string, after:number, limit:number): Events {
  return transaction(db,() => {
    getConversation(db,workspace,id)
    const rows = db.prepare(`SELECT seq,kind,turn_id,message_id,call_id,chunk_offset,body FROM conversation_events
      WHERE conversation_id=? AND seq>? ORDER BY seq LIMIT ?`).all(id,after,limit+1)
    const events = rows.slice(0,limit).map((r):ConversationEvent => {
      const base = {seq:Number(r.seq),conversationId:id}
      if (r.kind === 'conversation.created'||r.kind==='branch.changed') return {...base,kind:r.kind}
      if (r.kind==='queue.changed'||r.kind==='turn.started'||r.kind==='model.started'||r.kind==='message.delta'||r.kind==='turn.finished') {
        return {...base,kind:r.kind,turnId:String(r.turn_id),messageId:String(r.message_id),callId:r.call_id===null?null:String(r.call_id),
          offset:r.chunk_offset===null?null:Number(r.chunk_offset),body:r.body===null?null:String(r.body)}
      }
      if (r.kind !== 'turn.accepted') throw new Error('INVALID_STORED_EVENT')
      return {...base,kind:r.kind,turnId:String(r.turn_id),messageId:String(r.message_id)}
    })
    return {kind:'events',events,cursor:events.at(-1)?.seq ?? after,hasMore:rows.length>limit}
  },true)
}
