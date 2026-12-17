import type { DatabaseSync } from 'node:sqlite'
import type { PlanStep } from '../../../contracts/conversation.js'
import { validPath } from './project.js'

export function parseSteps(raw:unknown):PlanStep[] {
  if (!Array.isArray(raw) || !raw.length || raw.length>8) throw new Error('INVALID_PLAN')
  const targets=new Set<string>()
  return raw.map((entry:unknown,index)=>{
    if (typeof entry!=='object' || !entry) throw new Error('INVALID_PLAN')
    const {goal,target,after}=entry as Record<string,unknown>
    if (typeof goal!=='string' || !goal.trim() || goal.length>1000 || !validPath(target) ||
      targets.has(target.toLowerCase()) || typeof after!=='number' || !Number.isSafeInteger(after) ||
      after<0 || after>index) throw new Error('INVALID_PLAN')
    targets.add(target.toLowerCase())
    return {goal:goal.trim(),target,after}
  })
}

export function savePlan(db:DatabaseSync,branchId:string,turnId:string,steps:PlanStep[]) {
  db.prepare(`INSERT INTO workspace_plans(turn_id,branch_id,version,steps)
    SELECT ?,?,coalesce(max(version),0)+1,? FROM workspace_plans WHERE branch_id=?`)
    .run(turnId,branchId,JSON.stringify(parseSteps(steps)),branchId)
  db.prepare("UPDATE turns SET status='done',outcome='plan_saved' WHERE id=?").run(turnId)
}

export function storedPlan(db:DatabaseSync,turnId:string) {
  const row=db.prepare('SELECT version,steps FROM workspace_plans WHERE turn_id=?').get(turnId)
  return row?{version:Number(row.version),steps:parseSteps(JSON.parse(String(row.steps)))}:undefined
}
