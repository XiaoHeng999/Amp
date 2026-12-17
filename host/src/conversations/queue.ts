import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { QueueChange } from '../../../contracts/conversation.js'
import { getConversation, transaction } from './store.js'
import { emit } from './stream.js'

export function changeQueue(db:DatabaseSync, workspace:string, input:QueueChange) {
  const {conversationId,turnId,revision,op}=input
  transaction(db,()=>{
    const c=getConversation(db,workspace,conversationId)
    if(db.prepare('SELECT archived_at FROM conversations WHERE id=?').get(conversationId)?.archived_at) throw new Error('HEAD_CHANGED')
    const rows=db.prepare(`SELECT t.id,m.id mid,m.seq,m.parent_id,q.predecessor,q.movable,q.hold
      FROM turns t JOIN turn_queue q ON q.turn_id=t.id JOIN messages m ON m.turn_id=t.id
      WHERE t.branch_id=? AND t.status='queued' AND q.owner IS NULL ORDER BY m.seq`).all(c.branchId)
    const index=rows.findIndex(r=>r.id===turnId)
    const row=rows[index]
    if (!row || revision!==c.revision) throw new Error('HEAD_CHANGED')
    const messageId=String(row.mid)
    if (op==='up'||op==='down') {
      const i=op==='up'?index-1:index
      const a=rows[i],b=rows[i+1]
      if (!a?.movable || !b?.movable || a.hold || b.hold || b.parent_id!==a.mid || b.predecessor!==a.id)
        throw new Error('HEAD_CHANGED')
      const move=db.prepare('UPDATE messages SET seq=?,parent_id=? WHERE id=?')
      db.prepare('UPDATE messages SET parent_id=NULL WHERE id=?').run(String(b.mid))
      db.prepare('UPDATE messages SET seq=(SELECT max(seq)+2 FROM messages WHERE conversation_id=?) WHERE id=?').run(conversationId,String(a.mid))
      move.run(Number(a.seq),a.parent_id??null,String(b.mid))
      move.run(Number(b.seq),String(b.mid),String(a.mid))
      db.prepare('UPDATE messages SET parent_id=? WHERE parent_id=? AND id<>?').run(String(a.mid),String(b.mid),String(a.mid))
      db.prepare('UPDATE branches SET head_message_id=? WHERE id=? AND head_message_id=?').run(String(a.mid),c.branchId,String(b.mid))
      const link=db.prepare('UPDATE turn_queue SET predecessor=? WHERE turn_id=?')
      db.prepare('UPDATE turn_queue SET predecessor=? WHERE predecessor=?').run(String(a.id),String(b.id))
      link.run(a.predecessor??null,String(b.id))
      link.run(String(b.id),String(a.id))
    } else if (op==='edit') {
      if (!row.movable || !input.text?.trim()) throw new Error('HEAD_CHANGED')
      db.prepare('UPDATE message_parts SET text=? WHERE message_id=? AND position=0').run(input.text,messageId)
    } else if (op==='withdraw') {
      db.prepare("UPDATE turns SET status='cancelled',outcome='WITHDRAWN' WHERE id=?").run(turnId)
      db.prepare("UPDATE messages SET parent_id=NULL WHERE id=?").run(messageId)
      db.prepare(`UPDATE messages SET parent_id=? WHERE parent_id=? AND turn_id IN
        (SELECT id FROM turns WHERE branch_id=? AND status='queued')`).run(row.parent_id??null,messageId,c.branchId)
      db.prepare('UPDATE branches SET head_message_id=? WHERE id=? AND head_message_id=?').run(row.parent_id??null,c.branchId,messageId)
      db.prepare(`UPDATE turn_queue SET predecessor=?,hold=CASE WHEN ? IS NULL OR ?='paused' THEN hold ELSE ? END
        WHERE predecessor=?`).run(row.predecessor??null,row.hold??null,row.hold??null,row.hold??null,turnId)
    } else if (op==='confirm' && row.hold && row.hold!=='branch' && row.hold!=='paused' && index===0) {
      db.prepare('UPDATE turn_queue SET hold=NULL,predecessor=NULL WHERE turn_id=?').run(turnId)
    } else if (op==='pause' && !row.hold) {
      db.prepare("UPDATE turn_queue SET hold='paused' WHERE turn_id=?").run(turnId)
    } else if (op==='resume' && row.hold==='paused') {
      db.prepare('UPDATE turn_queue SET hold=NULL WHERE turn_id=?').run(turnId)
    } else throw new Error('HEAD_CHANGED')
    db.prepare('UPDATE branches SET revision=revision+1 WHERE id=?').run(c.branchId)
    emit(db,{conversationId,turnId,messageId,branchId:c.branchId},op==='withdraw'?'turn.finished':'queue.changed',randomUUID(),null,null,op)
  })
}
