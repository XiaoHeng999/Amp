import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ConversationRequest, Receipt, Submit } from '../../../contracts/conversation.js'
import { getConversation, insertConversation, transaction } from './store.js'

type Write = Extract<ConversationRequest,{command:'turn.submit'|'conversation.create'}>

export function readReceipt(db:DatabaseSync, workspace:string, requestId:string, digest?:string): Receipt | null {
  const r = db.prepare(`SELECT r.*,s.task_id FROM conversation_receipts r
    LEFT JOIN conversation_sources s ON r.conversation_id=s.conversation_id
    WHERE r.workspace=? AND r.request_id=?`).get(workspace,requestId)
  if (!r) return null
  if (digest && r.payload_hash !== digest) throw new Error('REQUEST_CONFLICT')
  const branchId = String(r.branch_id)
  const revision = Number(r.revision)
  const id = String(r.conversation_id)
  const head = r.head_message_id === null ? null : String(r.head_message_id)
  if (r.turn_id === null) return {kind:'created',conversation:{id,title:String(r.title),branchId,revision,headMessageId:head,
    sourceTaskId:r.task_id === null ? null : String(r.task_id)}}
  return {kind:'accepted',accepted:{conversationId:id,branchId,revision,turnId:String(r.turn_id),messageId:String(head),cursor:Number(r.cursor)}}
}

function accept(db:DatabaseSync, workspace:string, request:Submit): Receipt {
  const {conversationId,branchId,expectedHead,revision,requestId,intent,parts} = request
  const current = getConversation(db,workspace,conversationId)
  if (current.branchId !== branchId || current.headMessageId !== expectedHead || current.revision !== revision) throw new Error('HEAD_CHANGED')
  const turnId = randomUUID()
  const messageId = randomUUID()
  const now = Date.now()
  db.prepare(`INSERT INTO turns(id,conversation_id,branch_id,request_id,intent,status,created_at)
    VALUES(?,?,?,?,?,'queued',?)`).run(turnId,conversationId,branchId,requestId,intent,now)
  db.prepare(`INSERT INTO messages(id,conversation_id,turn_id,parent_id,role,seq)
    VALUES(?,?,?,?,'user',(SELECT coalesce(max(seq),0)+1 FROM messages WHERE conversation_id=?))`)
    .run(messageId,conversationId,turnId,expectedHead,conversationId)
  const insert = db.prepare('INSERT INTO message_parts(message_id,position,kind,text) VALUES(?,?,?,?)')
  parts.forEach((part,index) => insert.run(messageId,index,part.kind,part.text))
  db.prepare('UPDATE branches SET revision=revision+1,head_message_id=? WHERE id=?').run(messageId,branchId)
  db.prepare('UPDATE conversations SET last_activity=? WHERE id=?').run(now,conversationId)
  const row = db.prepare(`INSERT INTO conversation_events(conversation_id,seq,kind,turn_id,message_id,source_key)
    VALUES(?,(SELECT max(seq)+1 FROM conversation_events WHERE conversation_id=?),'turn.accepted',?,?,?) RETURNING seq`)
    .get(conversationId,conversationId,turnId,messageId,'turn:'+turnId)
  return {kind:'accepted',accepted:{conversationId,branchId,turnId,messageId,revision:revision+1,cursor:Number(row?.seq)}}
}

export function writeConversation(db:DatabaseSync, workspace:string, request:Write): Receipt {
  const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex')
  return transaction(db,() => {
    const saved = readReceipt(db,workspace,request.requestId,digest)
    if (saved) return saved
    const result: Receipt = request.command === 'turn.submit' ? accept(db,workspace,request)
      : {kind:'created',conversation:insertConversation(db,workspace,request.title)}
    const insert = db.prepare(`INSERT INTO conversation_receipts(workspace,request_id,payload_hash,conversation_id,
      branch_id,revision,head_message_id,title,turn_id,cursor) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    if (result.kind === 'created') {
      const c = result.conversation
      insert.run(workspace,request.requestId,digest,c.id,c.branchId,c.revision,c.headMessageId,c.title,null,null)
    } else {
      const a = result.accepted
      insert.run(workspace,request.requestId,digest,a.conversationId,a.branchId,a.revision,a.messageId,null,a.turnId,a.cursor)
    }
    return result
  })
}
