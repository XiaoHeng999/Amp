import type {DatabaseSync} from 'node:sqlite'
import type {ModelConfig} from '../config.js'
import {getTask} from '../tasks/task-service.js'
import {executeStart} from '../tasks/execute-start.js'
import {transaction} from './store.js'
import {appendTaskEvent} from '../storage/task-events.js'

export function scheduleWork(db:DatabaseSync,workspace:string,taskId:string,actor:string,enable:boolean) {
  return transaction(db,()=>{
    const row=db.prepare(`SELECT b.conversation_id,prev.task_id prerequisite,t.status FROM plan_work w
      JOIN workspace_plans p ON w.plan_id=p.turn_id JOIN branches b ON b.id=p.branch_id
      JOIN conversations c ON c.id=b.conversation_id JOIN tasks current ON current.id=w.task_id
      JOIN plan_work prev ON prev.plan_id=p.turn_id AND prev.position=json_extract(p.steps,'$['||(w.position-1)||'].after')
      JOIN tasks t ON prev.task_id=t.id WHERE w.task_id=? AND c.workspace=? AND c.archived_at IS NULL
      AND b.label='main' AND current.status='ready' AND p.version=(SELECT max(version) FROM workspace_plans WHERE branch_id=b.id)`).get(taskId,workspace)
    if(!row || ['failed','cancelled','completed'].includes(String(row.status))) throw new Error('HEAD_CHANGED')
    if(enable) db.prepare('INSERT OR IGNORE INTO work_schedule VALUES(?,?,?)').run(taskId,String(row.prerequisite),actor)
    else db.prepare('DELETE FROM work_schedule WHERE task_id=?').run(taskId)
    appendTaskEvent(db,taskId,'schedule.changed',enable?'前置交付后自动启动一次':'已撤回自动启动')
    return String(row.conversation_id)
  })
}

// Only a live, verified approval wakes its direct dependents. Never scan on boot.
export async function startDependents(db:DatabaseSync,workspace:string,prerequisite:string,actor:string,model:ModelConfig,candidates:ModelConfig[]) {
  const rows=db.prepare('SELECT task_id FROM work_schedule WHERE prerequisite=? AND actor=? ORDER BY rowid').all(prerequisite,actor)
  for(const row of rows) {
    const id=String(row.task_id)
    const task=getTask(db,workspace,id)
    if(!task || task.status!=='ready' || !db.prepare('DELETE FROM work_schedule WHERE task_id=? AND actor=? AND prerequisite=?').run(id,actor,prerequisite).changes) continue
    try {await executeStart(db,workspace,task,{},actor,true,model,candidates)}
    catch {appendTaskEvent(db,id,'schedule.paused','自动启动中断，请核实任务状态')}
  }
}
