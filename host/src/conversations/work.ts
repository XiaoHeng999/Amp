import type { DatabaseSync } from 'node:sqlite'
import { workScope } from './plans.js'
import { getConversation } from './store.js'

// Project from authoritative task rows. Re-reading after a crash never creates duplicate timeline entries.
export function workItems(db:DatabaseSync,workspace:string,conversationId:string) {
  const conversation=getConversation(db,workspace,conversationId)
  const rows=db.prepare(`SELECT t.id,t.status,t.goal,w.position,w.plan_id,
    (SELECT turn_id FROM turn_tasks WHERE task_id=t.id AND conversation_id=? ORDER BY rowid DESC LIMIT 1) AS origin,
    (SELECT count(*) FROM task_events WHERE task_id=t.id AND kind='tool.read') AS reads,
    (SELECT count(*) FROM task_events WHERE task_id=t.id AND kind='model.requested') AS calls,
    (SELECT sum((julianday(coalesce(r.ended_at,'now'))-julianday(r.started_at))*86400000)
      FROM runs r JOIN steps s ON s.id=r.step_id WHERE s.task_id=t.id) AS elapsed
    FROM tasks t LEFT JOIN plan_work w ON w.task_id=t.id
    WHERE t.workspace=? AND (t.id=? OR t.id IN (SELECT task_id FROM turn_tasks WHERE conversation_id=?))
    ORDER BY t.rowid DESC`).all(conversationId,workspace,conversation.sourceTaskId,conversationId)
  return rows.map(row=>{
    const taskId=String(row.id)
    const scope=workScope(db,taskId)
    return {taskId,status:String(row.status),title:scope?.target ?? String(row.goal).slice(0,100),
      messageId:row.origin?String(db.prepare("SELECT id FROM messages WHERE turn_id=? AND role='user'").get(row.origin)?.id ?? ''):'',
      turnId:String(row.origin ?? ''),planId:String(row.plan_id ?? ''),position:Number(row.position),
      blocked:scope?.blocked ?? false,reads:Number(row.reads),calls:Number(row.calls),elapsedMs:Math.max(0,Math.round(Number(row.elapsed)))}
  })
}
