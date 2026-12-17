import type {DatabaseSync} from 'node:sqlite'
import {appendTaskEvent} from '../storage/task-events.js'
import {transaction} from './store.js'

export function guide(db:DatabaseSync,workspace:string,taskId:string,text:string,requestId:string) {
  return transaction(db,()=>{
    const row=db.prepare(`SELECT l.conversation_id,t.status FROM tasks t JOIN plan_work p ON t.id=p.task_id
      JOIN turn_tasks l ON l.task_id=t.id JOIN turns u ON l.turn_id=u.id JOIN branches b ON u.branch_id=b.id AND b.label='main' WHERE t.id=? AND t.workspace=?`).get(taskId,workspace)
    if(!row) throw new Error('HEAD_CHANGED')
    const previous=db.prepare('SELECT body,task_id FROM work_guidance WHERE request_id=?').get(requestId)
    if(previous) {
      if(previous.task_id!==taskId||previous.body!==text) throw new Error('REQUEST_CONFLICT')
      return String(row.conversation_id)
    }
    if(row.status!=='ready'&&row.status!=='running') throw new Error('HEAD_CHANGED')
    const saved=db.prepare('INSERT OR IGNORE INTO work_guidance(request_id,task_id,body) VALUES(?,?,?)').run(requestId,taskId,text)
    if(!saved.changes) throw new Error('HEAD_CHANGED')
    appendTaskEvent(db,taskId,'guidance.pending','补充指导已排队，等待下一次模型请求')
    return String(row.conversation_id)
  })
}

export function takeGuide(db:DatabaseSync,taskId:string,runId:string) {
  return transaction(db,()=>{
    const row=db.prepare(`UPDATE work_guidance SET applied_run=? WHERE task_id=? AND applied_run IS NULL AND missed=0
      AND EXISTS(SELECT 1 FROM runs r JOIN steps s ON r.step_id=s.id WHERE r.id=? AND r.status='running' AND s.task_id=?)
      RETURNING request_id,body`).get(runId,taskId,runId,taskId)
    if(!row) return null
    appendTaskEvent(db,taskId,'guidance.applied','补充指导 '+String(row.request_id)+' 已加入执行 '+runId+' 的模型请求')
    return String(row.body)
  })
}
