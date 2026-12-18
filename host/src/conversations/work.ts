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
    WHERE t.workspace=? AND t.id IN (SELECT task_id FROM branch_tasks WHERE branch_id=?)
    ORDER BY t.rowid DESC`).all(conversationId,workspace,conversation.branchId)
  return rows.map(row=>{
    const taskId=String(row.id)
    const scope=workScope(db,taskId)
    const guidance=db.prepare('SELECT * FROM work_guidance WHERE task_id=? ORDER BY rowid DESC LIMIT 1').get(taskId)
    const scheduled=!!db.prepare("SELECT 1 FROM work_schedule WHERE task_id=?").get(taskId)
    return {taskId,branchId:conversation.branchId,scheduled,...(guidance?{guidance:{text:String(guidance.body),applied:!!guidance.applied_run,missed:!!guidance.missed}}:{}),status:String(row.status),title:scope?.target ?? String(row.goal).slice(0,100),
      messageId:row.origin?String(db.prepare("SELECT id FROM messages WHERE turn_id=? AND role='user'").get(row.origin)?.id ?? ''):'',
      turnId:String(row.origin ?? ''),planId:String(row.plan_id ?? ''),position:Number(row.position),
      blocked:scope?.blocked ?? false,reads:Number(row.reads),calls:Number(row.calls),elapsedMs:Math.max(0,Math.round(Number(row.elapsed)))}
  })
}

// Include only work on this ancestor turn. A pending or rejected proposal is never a delivery.
export function workFacts(db:DatabaseSync,workspace:string,turnId:string) {
  const rows=db.prepare(`SELECT t.status,t.id,w.position,
      (SELECT a.status FROM actions a WHERE a.task_id=t.id ORDER BY a.rowid DESC LIMIT 1) AS approval
    FROM turn_tasks l JOIN tasks t ON l.task_id=t.id AND t.workspace=l.workspace
    LEFT JOIN plan_work w ON w.task_id=t.id
    WHERE l.workspace=? AND l.turn_id=? ORDER BY w.position`).all(workspace,turnId)
  return rows.map(r=>{
    const delivered=db.prepare(`SELECT f.target,f.version,f.actual_id FROM file_checkpoints p JOIN artifacts f ON p.artifact_id=f.id
      WHERE p.seq=(SELECT max(x.seq) FROM file_checkpoints x JOIN actions a ON x.action_id=a.id WHERE a.task_id=?)`).get(String(r.id))
    return {taskId:String(r.id),step:Number(r.position),status:String(r.status),approval:r.approval===null?null:String(r.approval),
      delivered:delivered?{path:String(delivered.target),version:Number(delivered.version),digest:String(delivered.actual_id)}:null}
  })
}
