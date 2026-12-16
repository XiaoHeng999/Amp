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
    const rows = db.prepare(`SELECT m.id,m.seq,m.parent_id,m.turn_id,m.role,t.intent,t.status FROM messages m
      JOIN turns t ON t.id=m.turn_id WHERE m.conversation_id=? AND m.seq<? ORDER BY m.seq DESC LIMIT ?`)
      .all(id,before ?? Number.MAX_SAFE_INTEGER,limit+1)
    const messages: Message[] = []
    const turns = new Map<string,Turn>()
    const parts = db.prepare('SELECT kind,text FROM message_parts WHERE message_id=? ORDER BY position')
    for (const r of rows.slice(0,limit).reverse()) {
      const turnId = String(r.turn_id)
      if (!intent(r.intent) || r.status !== 'queued' || r.role !== 'user') throw new Error('INVALID_STORED_MESSAGE')
      turns.set(turnId,{id:turnId,intent:r.intent,status:r.status})
      messages.push({id:String(r.id),turnId,parentId:r.parent_id === null ? null : String(r.parent_id),role:r.role,seq:Number(r.seq),
        parts:parts.all(String(r.id)).map(p => p.kind === 'text' ? {kind:'text',text:String(p.text)} : {kind:'unsupported',originalKind:String(p.kind)})})
    }
    return {kind:'snapshot',conversation,cursor,turns:[...turns.values()],messages,hasMore:rows.length>limit}
  },true)
}

export function eventsAfter(db:DatabaseSync, workspace:string, id:string, after:number, limit:number): Events {
  return transaction(db,() => {
    getConversation(db,workspace,id)
    const rows = db.prepare(`SELECT seq,kind,turn_id,message_id FROM conversation_events
      WHERE conversation_id=? AND seq>? ORDER BY seq LIMIT ?`).all(id,after,limit+1)
    const events = rows.slice(0,limit).map((r):ConversationEvent => {
      const base = {seq:Number(r.seq),conversationId:id}
      if (r.kind === 'conversation.created') return {...base,kind:r.kind}
      if (r.kind !== 'turn.accepted') throw new Error('INVALID_STORED_EVENT')
      return {...base,kind:r.kind,turnId:String(r.turn_id),messageId:String(r.message_id)}
    })
    return {kind:'events',events,cursor:events.at(-1)?.seq ?? after,hasMore:rows.length>limit}
  },true)
}
