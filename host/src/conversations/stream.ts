import {changed} from './notify.js'
import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { transaction } from './store.js'
import type { completionPolicy } from './completion.js'

export interface ActiveTurn {
  conversationId:string
  turnId:string
  messageId:string
  branchId:string
}

export function emit(db:DatabaseSync, turn:ActiveTurn, kind:string, key:string, callId:string|null=null, offset:number|null=null, body:string|null=null) {
  changed(turn.conversationId)
  db.prepare(`INSERT INTO conversation_events(conversation_id,seq,kind,turn_id,message_id,source_key,call_id,chunk_offset,body)
    VALUES(?,(SELECT max(seq)+1 FROM conversation_events WHERE conversation_id=?),?,?,?,?,?,?,?)`)
    .run(turn.conversationId,turn.conversationId,kind,turn.turnId,turn.messageId,key,callId,offset,body)
}

// Leave later queued input on the same branch, after its predecessor's answer.
export function startAnswer(db:DatabaseSync,turnId:string): ActiveTurn {
  return transaction(db,()=>{
    const row = db.prepare(`SELECT t.conversation_id,t.branch_id,m.id,m.seq,m.role FROM turns t JOIN messages m ON m.turn_id=t.id
      WHERE t.id=? AND t.status='queued' AND t.intent IN ('chat','analyze','plan','review')`).get(turnId)
    if (!row) throw new Error('TURN_NOT_QUEUED')
    const conversationId = String(row.conversation_id)
    if (db.prepare("SELECT 1 FROM turns WHERE conversation_id=? AND status='running'").get(conversationId)) throw new Error('TURN_BUSY')
    if (Number(db.prepare("SELECT count(*) n FROM turn_queue WHERE owner IS NOT NULL").get()?.n)>=2) throw new Error('TURN_BUSY')
    const branchId = String(row.branch_id)
    const lease=db.prepare(`UPDATE turn_queue SET owner=?,claimed_at=? WHERE turn_id=? AND owner IS NULL AND hold IS NULL
      AND NOT EXISTS(SELECT 1 FROM turns WHERE id=turn_queue.predecessor AND status!='done')
      AND NOT EXISTS(SELECT 1 FROM turns t JOIN messages m ON m.turn_id=t.id
        WHERE t.branch_id=? AND t.status='queued' AND m.seq<?)
      AND EXISTS(SELECT 1 FROM branches b JOIN conversations c ON c.id=b.conversation_id
        WHERE b.id=? AND b.label='main' AND c.archived_at IS NULL)`)
      .run(randomUUID(),Date.now(),turnId,branchId,Number(row.seq),branchId)
    if (!lease.changes) throw new Error('QUEUE_BLOCKED')
    const messageId = row.role==='assistant'?String(row.id):randomUUID()
    const turn = {conversationId,turnId,messageId,branchId}
    db.prepare("UPDATE turns SET status='running' WHERE id=?").run(turnId)
    if(row.role==='assistant') {
      db.prepare("UPDATE messages SET state='streaming' WHERE id=?").run(messageId)
      emit(db,turn,'turn.started','start:'+turnId)
      return turn
    }
    db.prepare(`INSERT INTO messages(id,conversation_id,turn_id,parent_id,seq,role,state)
      VALUES(?,?,?,?,?,'assistant','streaming')`).run(messageId,conversationId,turnId,String(row.id),Number(row.seq)+1)
    db.prepare("INSERT INTO message_parts VALUES(?,0,'text','')").run(messageId)
    db.prepare(`UPDATE messages SET parent_id=? WHERE parent_id=? AND role='user'
      AND turn_id IN (SELECT id FROM turns WHERE branch_id=?)`).run(messageId,String(row.id),branchId)
    db.prepare('UPDATE branches SET head_message_id=?,revision=revision+1 WHERE id=? AND head_message_id=?').run(messageId,branchId,String(row.id))
    emit(db,turn,'turn.started','start:'+turnId)
    return turn
  })
}

export function bindCall(db:DatabaseSync,t:ActiveTurn,call:string) {
  transaction(db,()=>{
    const updated = db.prepare(`UPDATE messages SET call_id=? WHERE id=? AND state='streaming'
      AND turn_id=? AND EXISTS(SELECT 1 FROM model_calls WHERE id=? AND turn_id=? AND ended_at IS NULL)`)
      .run(call,t.messageId,t.turnId,call,t.turnId)
    if (!updated.changes) throw new Error('INVALID_CHAT_CALL')
    db.prepare("UPDATE message_parts SET text='' WHERE message_id=?").run(t.messageId)
    emit(db,t,'model.started','call:'+call,call)
  })
}

// Offsets count UTF-16 code units, matching JavaScript string slicing in Electron.
export function appendDelta(db:DatabaseSync,t:ActiveTurn,call:string,offset:number,text:string) {
  return transaction(db,()=>{
    const row = db.prepare(`SELECT p.text FROM messages m JOIN message_parts p ON p.message_id=m.id
      WHERE m.id=? AND m.call_id=? AND m.state='streaming'`).get(t.messageId,call)
    if (!row || !text) return false
    const length = String(row.text).length
    if (offset<length) return false
    if (offset!==length) throw new Error('DELTA_GAP')
    db.prepare('UPDATE message_parts SET text=text||? WHERE message_id=?').run(text,t.messageId)
    emit(db,t,'message.delta',call+':'+offset,call,offset,text)
    return true
  })
}

export function finishAnswer(db:DatabaseSync,t:ActiveTurn,result:ReturnType<typeof completionPolicy>|{
  status:'failed'|'interrupted'|'cancelled'; outcome:string; text:string
}) {
  return transaction(db,()=>{
    const row = db.prepare("SELECT call_id FROM messages WHERE id=? AND state='streaming'").get(t.messageId)
    if (!row) return false
    const call = row.call_id === null ? null : String(row.call_id)
    const final = result.status==='done'
    db.prepare('UPDATE messages SET state=? WHERE id=?').run(final?'final':'partial',t.messageId)
    if (result.text) db.prepare('UPDATE message_parts SET text=? WHERE message_id=?').run(result.text,t.messageId)
    db.prepare('UPDATE turns SET status=?,outcome=? WHERE id=?').run(result.status,result.outcome,t.turnId)
    emit(db,t,'turn.finished','finish:'+t.turnId,call,null,result.outcome)
    return true
  })
}
