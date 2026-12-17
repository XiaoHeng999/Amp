import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { Conversation } from '../../../contracts/conversation.js'

export function transaction<T>(db:DatabaseSync, apply:()=>T, readOnly=false): T {
  db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE')
  try {
    const result = apply()
    db.exec('COMMIT')
    return result
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

const select = `SELECT c.id,c.title,c.pinned,b.id AS branch_id,b.revision,b.head_message_id,s.task_id
  FROM conversations c JOIN branches b ON b.conversation_id=c.id AND b.label='main'
  LEFT JOIN conversation_sources s ON s.conversation_id=c.id AND NOT EXISTS(SELECT 1 FROM branch_origins o WHERE o.branch_id=b.id)
  WHERE c.workspace=?`

function view(row:Record<string,SQLOutputValue>): Conversation {
  return { ...(row.pinned?{pinned:true}:{}),id:String(row.id), title:String(row.title), branchId:String(row.branch_id), revision:Number(row.revision),
    headMessageId:row.head_message_id === null ? null : String(row.head_message_id),
    sourceTaskId:row.task_id === null ? null : String(row.task_id) }
}

export function listConversations(db:DatabaseSync, workspace:string, archived=false): Conversation[] {
  return db.prepare(select+' AND c.archived_at IS '+(archived?'NOT ':'')+'NULL ORDER BY c.pinned DESC,c.last_activity DESC,c.rowid DESC').all(workspace).map(view)
}

export function getConversation(db:DatabaseSync, workspace:string, id:string): Conversation {
  const row = db.prepare(select+' AND c.id=?').get(workspace,id)
  if (!row) throw new Error('CONVERSATION_NOT_FOUND')
  return view(row)
}

// Called inside the command transaction, so neither an empty shell nor a missing root can escape.
export function insertConversation(db:DatabaseSync, workspace:string, title:string): Conversation {
  if (!db.isTransaction) throw new Error('TRANSACTION_REQUIRED')
  const id = randomUUID()
  db.prepare('INSERT INTO conversations(id,workspace,title,last_activity) VALUES(?,?,?,?)').run(id,workspace,title,Date.now())
  db.prepare("INSERT INTO branches(id,conversation_id,label) VALUES(?,?,'main')").run(randomUUID(),id)
  db.prepare("INSERT INTO conversation_events(conversation_id,seq,kind,source_key) VALUES(?,1,'conversation.created','created')").run(id)
  return getConversation(db,workspace,id)
}
