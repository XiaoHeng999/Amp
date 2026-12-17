import type { DatabaseSync } from 'node:sqlite'
import type { Conversation } from '../../../contracts/conversation.js'

// Parameters are always an authorized branch ID and its conversation ID.
export const lineage=`WITH RECURSIVE path(id,parent_id,seq) AS (
  SELECT m.id,m.parent_id,m.seq FROM branches b JOIN messages m ON b.head_message_id=m.id
  WHERE b.id=? AND b.conversation_id=?
  UNION ALL SELECT m.id,m.parent_id,m.seq FROM messages m JOIN path p ON m.id=p.parent_id
  WHERE m.seq<p.seq
)`

export function anchor(db:DatabaseSync,c:Conversation,id:string) {
  const row=db.prepare(lineage+` SELECT m.id,m.parent_id,m.turn_id,m.role,m.state,t.intent,t.status,t.outcome
    FROM path p JOIN messages m ON p.id=m.id JOIN turns t ON t.id=m.turn_id WHERE m.id=?`).get(c.branchId,c.id,id)
  if(!row || row.state==='streaming' || row.status==='queued'||row.status==='running') throw new Error('HEAD_CHANGED')
  return row
}
