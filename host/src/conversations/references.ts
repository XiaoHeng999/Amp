import type { DatabaseSync } from 'node:sqlite'
import type { Submit, ReferenceOption } from '../../../contracts/conversation.js'

export function options(db:DatabaseSync,turnId:string):ReferenceOption[] {
  return db.prepare(`SELECT a.* FROM chat_choices c JOIN artifacts a ON c.artifact_id=a.id
    WHERE c.turn_id=? ORDER BY a.target,a.version DESC`).all(turnId).map(a=>({
      artifactId:String(a.id),path:String(a.target),version:Number(a.version),digest:String(a.actual_id)
    }))
}

// Resolve metadata from confirmed artifacts only. Never scan the filesystem for a chat prompt.
export function resolveReference(db:DatabaseSync,workspace:string,request:Submit,turnId:string) {
  const {conversationId,branchId,replyTo,artifactIds} = request
  const pending = db.prepare("SELECT id FROM turns WHERE conversation_id=? AND branch_id=? AND status='waiting_for_user'").get(conversationId,branchId)
  if (replyTo) {
    if (pending?.id!==replyTo.questionId || !options(db,replyTo.questionId).some(o=>o.artifactId===replyTo.artifactId)) throw new Error('INVALID_CHOICE')
    db.prepare("UPDATE turns SET status='done',outcome='superseded' WHERE id=?").run(replyTo.questionId)
    db.prepare('INSERT INTO chat_selections VALUES(?,?,?)').run(turnId,replyTo.artifactId,replyTo.questionId)
    return
  }
  if (pending) throw new Error('QUESTION_OPEN')
  let ids = artifactIds ?? []
  const text = request.parts.map(part=>part.text).join('')
  if (!ids.length && /那份|刚才的文件|that report/i.test(text)) {
    ids = db.prepare(`SELECT a.id FROM artifacts a WHERE a.task_id IN (
      SELECT task_id FROM conversation_sources WHERE conversation_id=? AND workspace=?
      UNION SELECT task_id FROM turn_tasks WHERE conversation_id=? AND workspace=?)
      ORDER BY a.version DESC`).all(conversationId,workspace,conversationId,workspace).map(r=>String(r.id))
  }
  for (const id of ids) {
    if (!db.prepare(`SELECT 1 FROM artifacts a JOIN tasks t ON a.task_id=t.id WHERE a.id=? AND t.workspace=?`).get(id,workspace)) {
      throw new Error('INVALID_CHOICE')
    }
  }
  if (ids.length===1) db.prepare('INSERT INTO chat_selections VALUES(?,?,NULL)').run(turnId,String(ids[0]))
  if (ids.length>1) {
    for (const id of ids) db.prepare('INSERT INTO chat_choices VALUES(?,?)').run(turnId,id)
    db.prepare("UPDATE turns SET status='waiting_for_user' WHERE id=?").run(turnId)
  }
}

export function selectedVersion(db:DatabaseSync,turnId:string):string {
  const row = db.prepare(`SELECT a.target,a.version,a.actual_id FROM chat_selections s
    JOIN artifacts a ON a.id=s.artifact_id WHERE s.turn_id=?`).get(turnId)
  return row ? JSON.stringify({path:row.target,version:row.version,digest:row.actual_id}) : ''
}
