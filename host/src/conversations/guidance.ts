import type {DatabaseSync} from 'node:sqlite'
import {appendTaskEvent} from '../storage/task-events.js'
import {transaction} from './store.js'

export function guide(db:DatabaseSync,workspace:string,taskId:string,text:string) {
  return transaction(db,()=>{
    const row=db.prepare(`SELECT l.conversation_id FROM tasks t JOIN plan_work p ON t.id=p.task_id
      JOIN turn_tasks l ON l.task_id=t.id WHERE t.id=? AND t.workspace=? AND t.status IN ('ready','running')`).get(taskId,workspace)
    if(!row) throw new Error('HEAD_CHANGED')
    const saved=db.prepare(`INSERT INTO work_guidance VALUES(?,?,NULL,0)
      ON CONFLICT(task_id) DO UPDATE SET body=excluded.body, applied_run=NULL, missed=0
      WHERE applied_run IS NOT NULL OR missed=1`).run(taskId,text)
    if(!saved.changes) throw new Error('HEAD_CHANGED')
    appendTaskEvent(db,taskId,'guidance.pending','补充指导已排队，等待下一次模型请求')
    return String(row.conversation_id)
  })
}

export function takeGuide(db:DatabaseSync,taskId:string,runId:string) {
  return transaction(db,()=>{
    const row=db.prepare(`UPDATE work_guidance SET applied_run=? WHERE task_id=? AND applied_run IS NULL AND missed=0
      AND EXISTS(SELECT 1 FROM runs r JOIN steps s ON r.step_id=s.id WHERE r.id=? AND r.status='running' AND s.task_id=?)
      RETURNING body`).get(runId,taskId,runId,taskId)
    if(!row) return null
    appendTaskEvent(db,taskId,'guidance.applied','补充指导已加入模型请求')
    return String(row.body)
  })
}
